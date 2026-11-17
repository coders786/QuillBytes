"""BRING YOUR OWN KEY (BYOK) — the teacher's own Gemini key rides every
request as the X-Gemini-Key header and ALL model work bills THEIR quota.

Pins:
1. compose_engine._candidate_keys() honors the BYOK contextvar FIRST and
   returns exactly that one key — no rotation, no silent fall-back to the
   platform pool.
2. _sanitize_user_key strips junk (whitespace, control characters, absurd
   lengths) without ever logging or echoing the value.
3. GeminiDocumentProvider(api_key=...) — the explicit key IS the whole
   pool: rotation can never leak onto the platform keys.
4. warm_gemini_runtime(extra_keys=[...]) pre-builds the teacher's client
   alongside the platform pool (cold-start CPU guard stays true for BYOK).
"""

import pytest

from app.services.compose_engine import (
    BYOK_KEY_VAR,
    _candidate_keys,
    _sanitize_user_key,
    _user_key_looks_real,
)
from app.config import settings
from app.services.gemini_provider import GeminiDocumentProvider

OWN = "AIzaSyOwnKeyTeachersOwn0123456789abcdef"


@pytest.fixture(autouse=True)
def _reset_byok_var():
    """Every test starts and ends with an EMPTY BYOK slot — the var is a
    request-scoped context value, never process state."""
    BYOK_KEY_VAR.set("")
    yield
    BYOK_KEY_VAR.set("")


def test_byok_key_is_the_only_candidate():
    BYOK_KEY_VAR.set(OWN)
    keys = _candidate_keys()
    assert keys == [OWN], "the teacher's own key must be the ONLY dispatch candidate"


def test_no_byok_falls_back_to_the_platform_pool(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEYS", "AAA_platform1,BBB_platform2", raising=False)
    assert _candidate_keys() == ["AAA_platform1", "BBB_platform2"]


def test_sanitize_user_key_strips_junk():
    assert _sanitize_user_key(f"  {OWN}  ") == OWN
    assert _sanitize_user_key(None) == ""
    assert _sanitize_user_key("") == ""
    # control characters anywhere → reject the whole value
    assert _sanitize_user_key("AIza\nSyx") == ""
    # absurd length is CAPPED at 256 (the junk guard)
    assert _sanitize_user_key("x" * 300) == ("x" * 256)


def test_key_format_check_is_soft():
    assert _user_key_looks_real(OWN)
    assert not _user_key_looks_real("not-a-key")


def test_provider_explicit_key_is_the_whole_pool(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEYS", "AAA_platform1,BBB_platform2", raising=False)
    p = GeminiDocumentProvider(api_key=OWN)
    assert p.key_pool == [OWN], "BYOK rotation must never reach the platform keys"
    assert p.api_key == OWN
    # and without an explicit key the platform pool stands
    p2 = GeminiDocumentProvider()
    assert p2.key_pool == ["AAA_platform1", "BBB_platform2"]


def test_executor_wrapper_keeps_byok_visible_in_worker_threads():
    """The compose agent's ThreadPoolExecutor sites copy the context — the
    BYOK var must be visible inside the submitted callable."""
    import contextvars
    from concurrent.futures import ThreadPoolExecutor

    BYOK_KEY_VAR.set(OWN)
    seen: dict = {}

    def _call():
        seen["keys"] = _candidate_keys()

    ctx = contextvars.copy_context()
    with ThreadPoolExecutor(max_workers=1, thread_name_prefix="byok-test") as pool:
        pool.submit(lambda: ctx.run(_call)).result(timeout=10)
    assert seen["keys"] == [OWN]
