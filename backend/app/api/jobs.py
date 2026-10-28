"""Job transparency endpoints: SSE live stream + full log replay."""

import asyncio
import json
from typing import Optional

from fastapi import APIRouter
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
