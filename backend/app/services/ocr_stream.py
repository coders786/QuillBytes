"""
ocr_stream — thread-safe in-memory job event bus + JSONL sidecar persistence.

Every extraction runs as a "job". The worker and the AI providers append
structured events (thoughts, AI-written python, execution results, crops,
corrections, validator flags, status transitions) to a per-job stream. The
SSE endpoint (/api/jobs/{id}/events) replays the stream from a given seq so
the LiveOcrConsole can render the run transparently, live or post-hoc.

Persistence: every event is appended to storage/uploads/jobs/<job_id>.jsonl
so finished jobs survive backend restarts. status() falls back to scanning
the jsonl tail when the in-memory registry is cold (done/error recovery).
"""

import json
import os
import threading
import time
import uuid
from typing import Any, Dict, List, Optional

from app.config import settings

_JOBS_DIR = os.path.join(settings.STORAGE_DIR, "jobs")
os.makedirs(_JOBS_DIR, exist_ok=True)

_lock = threading.Lock()
_buffers: Dict[str, List[Dict[str, Any]]] = {}
_seqs: Dict[str, int] = {}
# job lifecycle: running -> cancelling -> cancelled | done | error
# ('cancelling' is non-terminal: the worker finishes its current engine call,
#  then stops BEFORE dispatching anything new — see request_cancel below.)
_status: Dict[str, str] = {}  # job_id -> running|cancelling|done|error|cancelled


def new_job_id() -> str:
    return uuid.uuid4().hex[:12]


def _sidecar_path(job_id: str) -> str:
    return os.path.join(_JOBS_DIR, f"{job_id}.jsonl")


def emit(job_id: str, type: str, **fields: Any) -> Dict[str, Any]:
    """Append one event to the job stream (memory + jsonl sidecar)."""
    with _lock:
        seq = _seqs.get(job_id, 0) + 1
        _seqs[job_id] = seq
        event = {"seq": seq, "ts": round(time.time(), 3), "type": type, **fields}
        _buffers.setdefault(job_id, []).append(event)
    try:
        with open(_sidecar_path(job_id), "a", encoding="utf-8") as f:
            f.write(json.dumps(event, ensure_ascii=False) + "\n")
    except Exception:
        pass  # sidecar is best-effort; the memory buffer stays authoritative
    return event


def set_status(job_id: str, status: str) -> None:
    with _lock:
        _status[job_id] = status


def request_cancel(job_id: str) -> bool:
    """Request cooperative cancellation of a running job (USER action).

    Writes a visible 'cancelling' event + status so the console immediately
    shows the wind-down, and the worker (which polls is_cancel_requested at
    every safe point) stops BEFORE dispatching any new engine request.
    Idempotent. Returns False only when the job is already terminal — the
    caller (cancel endpoint) turns that into an honest 409."""
    with _lock:
        st = _status.get(job_id)
    if st in ("done", "error", "cancelled"):
        return False
    if st == "cancelling":
        return True
    emit(
        job_id,
        "status",
        stage="cancelling",
        message=(
            "Cancellation requested — the run stops AFTER the current engine "
            "call finishes; no further requests will be sent"
        ),
    )
    set_status(job_id, "cancelling")
    return True


def is_cancel_requested(job_id: str) -> bool:
    """Worker-side check: has the user asked this job to stop?"""
    with _lock:
        st = _status.get(job_id)
    return st == "cancelling"


def get_status(job_id: str) -> str:
    with _lock:
        st = _status.get(job_id)
    if st:
        return st
    # cold registry (backend restarted): recover terminal state from sidecar tail
    try:
        with open(_sidecar_path(job_id), "r", encoding="utf-8") as f:
            for line in reversed(f.readlines()[-80:]):
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                if ev.get("type") == "status" and ev.get("stage") in ("done", "error", "cancelled"):
                    return ev["stage"]
    except Exception:
        pass
    return "unknown"


def events_since(job_id: str, since_seq: int = 0) -> List[Dict[str, Any]]:
    with _lock:
        buf = list(_buffers.get(job_id, []))
    if buf and buf[-1].get("seq", 0) >= since_seq:
        return [e for e in buf if e.get("seq", 0) > since_seq]
    # memory buffer missing/short (restart) — replay from the sidecar
    out: List[Dict[str, Any]] = []
    try:
        with open(_sidecar_path(job_id), "r", encoding="utf-8") as f:
            for line in f:
                try:
                    ev = json.loads(line)
                except Exception:
                    continue
                if ev.get("seq", 0) > since_seq:
                    out.append(ev)
    except Exception:
        pass
    return out


def full_log(job_id: str) -> List[Dict[str, Any]]:
    return events_since(job_id, 0)
