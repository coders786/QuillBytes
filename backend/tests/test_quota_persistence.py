"""THE PERSISTENT QUOTA LEDGER + THE QUOTA CLASSIFIER (the research round,
2026-12 — "even i have rotated apis of my own and didn't work all 429 error
codes"):

Google's own laws the research pinned:
- "Rate limits are applied per project, not per API key" — rotating keys
  inside one project never changes the answer.
- The 429 body NAMES the quota (quotaId): PerMinute = a velocity window a
  short rest heals; PerDay / limit-0 = a daily allocation no retry heals
  (Google resets at midnight Pacific).
- The SDK's HttpRetryOptions carries `attempts` (NOT `max_retries`).

What must hold:
- the human-text seconds form parses ("Please retry in 9.8s");
- the classifier separates minute/day and ignores non-429s;
- a raw Gemini key NEVER reaches the ledger (hash bucket only);
- a 429 rest persists and REHYDRATES into a wiped process (the cold-start
  law — the "constantly showing rate limiting" cure);
- the per-day model rest outlives the 15-minute cap;
- a sibling key's success lifts velocity rests but keeps dead rests."""

import time

import pytest
from sqlalchemy.orm import sessionmaker

import app.database as adb
from app.models.quota_cooldown import QuotaCooldown  # noqa: F401 — registers Base
from app.services import compose_engine as ce
from app.services import quota_persistence as qp
from app.services.dispatch import parse_retry_delay, quota_kind


class _Fake429(Exception):
    """A stand-in carrying the 429 code in its text (upstream_status_code
    reads the message when the exception has no .code attribute)."""


def _quota_body(quota_id: str, limit: str = "5", retry_delay: str = '"9s"'):
    """The real RESOURCE_EXHAUSTED shape (research-verified): QuotaFailure
    violations + RetryInfo + the human sentence."""
    return (
        "429 You exceeded your current quota, please check your plan and "
        "billing details. Quota exceeded for metric "
        "generativelanguage.googleapis.com/generate_content_free_tier_requests, "
        f"limit: {limit}, model: gemini-3.5-flash-lite. Please retry in 9.8s. "
        "details: [{'@type': 'type.googleapis.com/google.rpc.QuotaFailure', "
        f"'violations': [{{'quotaId': '{quota_id}', 'quotaValue': '{limit}'}}]}}, "
        "{'@type': 'type.googleapis.com/google.rpc.RetryInfo', "
        f"'retryDelay': {retry_delay}}}]"
    )


@pytest.fixture()
def ledger_db(monkeypatch, db_engine):
    """Point the ledger at the test's in-memory engine — hermetic, the dev
    DB file stays untouched."""
    TestSession = sessionmaker(bind=db_engine)
    monkeypatch.setattr(adb, "SessionLocal", TestSession)
    qp._SCHEMA_READY = False
    yield
    monkeypatch.undo()


def test_parse_retry_delay_reads_the_human_seconds_form():
    exc = _Fake429('429 RESOURCE_EXHAUSTED "Please retry in 9.801146124s."')
    assert parse_retry_delay(exc) == pytest.approx(9.801146124, rel=1e-3)


def test_quota_kind_minute_vs_day():
    minute = _Fake429(
        _quota_body("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")
    )
    day = _Fake429(
        _quota_body(
            "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
            retry_delay='"34m"',
        )
    )
    assert quota_kind(minute) == "minute"
    assert quota_kind(day) == "day"
    assert quota_kind(_Fake429("503 UNAVAILABLE — engine busy")) is None
    assert quota_kind(None) is None


def test_key_bucket_never_stores_the_raw_key():
    raw = "AIzaSyFAKEKEY1234567890"
    bucket = qp.key_bucket(raw)
    assert bucket != raw
    assert "AIza" not in bucket
    assert len(bucket) == 16
    assert qp.key_bucket(raw) == bucket  # stable across calls


def test_note_key_429_persists_and_rehydrates_after_cold_start(ledger_db):
    ce.reset_key_cooldowns()
    ce.reset_model_cooldowns()
    exc = _Fake429(
        _quota_body("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")
    )
    ce.note_key_429("AIzaSyTESTKEY42", 30.0, exc=exc)
    row_id = f"key:{qp.key_bucket('AIzaSyTESTKEY42')}"
    rows = qp.load_cooldowns()
    assert any(r["id"] == row_id for r in rows)
    # THE COLD START: wipe the process memory, rehydrate from the ledger.
    ce._KEY_COOLDOWN_UNTIL.clear()
    ce._KEY_COOLDOWN_KIND.clear()
    ce._LEDGER_LOADED = False
    ce.ensure_cooldown_ledger_loaded()
    assert ce.key_cooldown_remaining("AIzaSyTESTKEY42") > 0.0
    ce.reset_key_cooldowns()
    assert ce.key_cooldown_remaining("AIzaSyTESTKEY42") == 0.0


def test_note_model_429_day_class_outlives_the_short_cap(ledger_db):
    ce.reset_model_cooldowns()
    exc = _Fake429(
        _quota_body(
            "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
            limit="0",
            retry_delay='"14400s"',
        )
    )
    ce.note_model_429("gemini-3.5-flash-lite", exc)
    until = ce._MODEL_COOLDOWN_UNTIL["gemini-3.5-flash-lite"]
    # THE DAY LAW: the rest rides Google's reset, not the 15-minute cap.
    assert until > time.time() + 900.0
    rows = qp.load_cooldowns()
    assert any(
        r["id"] == "model:gemini-3.5-flash-lite" and r["kind"] == "day"
        for r in rows
    )
    ce.reset_model_cooldowns()


def test_note_model_429_minute_class_uses_the_parsed_delay(ledger_db):
    ce.reset_model_cooldowns()
    exc = _Fake429(
        _quota_body("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")
    )
    wait = ce.note_model_429("gemini-3.5-flash-lite", exc)
    assert wait == pytest.approx(9.8, rel=0.05)
    assert 0 < ce.model_cooldown_remaining("gemini-3.5-flash-lite") <= 900.0
    ce.reset_model_cooldowns()


def test_clear_all_key_cooldowns_keeps_dead_rests(ledger_db):
    ce.reset_key_cooldowns()
    ce.note_key_429("AIzaSyONE", 30.0)
    ce.note_key_dead("AIzaSyDEAD")
    ce.clear_all_key_cooldowns()
    assert ce.key_cooldown_remaining("AIzaSyONE") == 0.0
    assert ce.key_cooldown_remaining("AIzaSyDEAD") > 0.0
    ce.reset_key_cooldowns()
