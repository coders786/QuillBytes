"""Job transparency endpoints: SSE live stream + full log replay."""

import asyncio
import json
from typing import Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.services import ocr_stream

router = APIRouter(prefix="/jobs", tags=["Jobs"])


@router.get("/{job_id}/events")
async def job_events(job_id: str, since: Optional[int] = None):
    """SSE stream of a job's events. Replays from `since` (default 0) so a
    (re)connecting console never misses anything, pings while idle, and closes
    cleanly on done/error."""
    start = since if since is not None else 0

    async def gen():
        cursor = start
        # terminal states recovered from the sidecar still need their tail replayed
        for _ in range(0, 1):
            pass
        idle_ticks = 0
        while True:
            batch = ocr_stream.events_since(job_id, cursor)
            for ev in batch:
                cursor = max(cursor, ev.get("seq", cursor))
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
            status = ocr_stream.get_status(job_id)
            if status in ("done", "error"):
                # flush anything recorded after the terminal check
                final = ocr_stream.events_since(job_id, cursor)
                for ev in final:
                    cursor = max(cursor, ev.get("seq", cursor))
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
                yield f"event: close\ndata: {{\"status\": \"{status}\"}}\n\n"
                return
            if not batch:
                idle_ticks += 1
                if idle_ticks % 15 == 0:
                    yield ": ping\n\n"
                if idle_ticks > 3600:  # ~30 min hard cap
                    yield f"event: close\ndata: {{\"status\": \"timeout\"}}\n\n"
                    return
            else:
                idle_ticks = 0
            await asyncio.sleep(0.5)

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@router.get("/{job_id}/log")
def job_log(job_id: str):
    """Full JSONL log (used to render finished jobs statically)."""
    return {"job_id": job_id, "status": ocr_stream.get_status(job_id), "events": ocr_stream.full_log(job_id)}


@router.post("/{job_id}/cancel")
def job_cancel(job_id: str):
    """USER CANCEL: ask a running extraction job to stop sending requests.

    Cooperative cancellation — the worker polls the flag at every safe point
    (between pages, before each engine dispatch, every stream chunk, during
    backoff waits) and stops BEFORE dispatching anything new. The engine
    call already in flight finishes (its result is kept) and the run ends
    with a terminal 'cancelled' event, so the user can change the model and
    manually retry instead of waiting for the job budget to burn out.

    409 (honest refusal):
    - job already finished (done/error/cancelled) — nothing to cancel;
    - job unknown on THIS serverless instance — the event sidecar is
      instance-local (/tmp), so a cancel aimed at a job running on another
      instance cannot reach it. The client is told the run will self-terminate
      at its job budget and that Extract (with saved progress) remains
      available."""
    status = ocr_stream.get_status(job_id)
    if status in ("done", "error", "cancelled"):
        raise HTTPException(
            status_code=409,
            detail=f"Job already finished (status: {status}) — nothing to cancel.",
        )
    if status == "unknown":
        # Either a bogus id, or a real run living on a DIFFERENT serverless
        # instance (cold instance here has no sidecar for it). Be honest.
        raise HTTPException(
            status_code=409,
            detail=(
                "Cancel signal could not reach the instance running this job "
                "(serverless instances keep isolated storage). The run still stops "
                "itself at its job budget; already-extracted pages are saved and "
                "Extract can resume from them."
            ),
        )
    accepted = ocr_stream.request_cancel(job_id)
    return {
        "job_id": job_id,
        "status": ocr_stream.get_status(job_id),
        "accepted": bool(accepted),
        "note": "Cancelling — the run stops after the current engine call; no further requests will be sent.",
    }
