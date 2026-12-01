"""#96 — THE INTENT LANES + THE MODEL SELECTOR + THE VISION FIDELITY LAWS.

Pins the four systems this chunk rebuilt:
- THE TWO AUTHOR LANES: author_document's `lane` picks the constitution —
  "create" (plan-first etiquette + worked few-shots) vs "copy" (faithful
  digital-perfect reproduction, the zoom-first protocol). Prompts are
  cached per lane and carry the lane-specific laws.
- THE LANE PICK (the intelligent intent analysis): the chat brain's
  author_document `lane` function-call arg decides; the explicit copy
  words + an attachment FORCE copy deterministically; a design-reference
  photo with a new-paper ask stays create.
- THE MODEL SELECTOR: the Pro tier (gemini-3.1-pro-preview) is a legal
  pick in BOTH registries (chat + paper); unknown ids still fall back.
- THE TEMPERATURE + VISION LAWS: author 0.0, chat 0.1; photo turns ride
  MEDIA_RESOLUTION_HIGH on current engines — never on legacy 2.5 or the
  gemma family (both reject the knob on the wire).

No network — every model call is patched.
"""

import pytest

from app.services import compose_agent as ca
from app.services import document_architect as arch


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

GOOD_HTML = (
    "<!DOCTYPE html><html><head><style>.page{width:210mm}</style></head>"
    "<body><div class=\"page\"><h1>Leave Application</h1>"
    "<p>Respected Sir, I am suffering from fever.</p></div></body></html>"
)


class _FakeResponse:
    def __init__(self, text="", function_calls=None):
        self.text = text
        self.function_calls = function_calls or []
        self.candidates = []


class _CaptureAuthorClient:
    """Captures every generate_content call; replies from a queue."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []
        self.configs = []
        self.models = self  # arch calls client.models.generate_content

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append(contents)
        self.configs.append(config)
        return self.responses.pop(0)


class _CaptureGenerateClient:
    """Captures the raw chat-loop generate call (config included)."""

    def __init__(self, response):
        self._response = response
        self.configs = []
        self.models = self

    def generate_content(self, model=None, contents=None, config=None, **kw):
        self.configs.append(config)
        return self._response

    def generate_content_stream(self, *a, **kw):  # pragma: no cover
        raise AssertionError("streaming not expected in these pins")


# ---------------------------------------------------------------------------
# the two author lanes — the constitutions
# ---------------------------------------------------------------------------

def test_create_lane_prompt_carries_the_plan_etiquette_and_fewshots():
    """THE PAPER ETIQUETTE (user mandate: "the paper maker AI just starts
    without any planning"): the CREATE lane constitution carries the
    plan-first law, the exam-structure rule, and the long worked few-shots
    (complete thought, prediction math with code execution, web source)."""
    p = arch._author_system_prompt(arch.AUTHOR_LANE_CREATE)
    assert "PLAN FIRST, THEN WRITE" in p
    assert "BLUEPRINT" in p and "ARITHMETIC CHECK" in p
    assert "WORKED EXAMPLE — THE COMPLETE THOUGHT" in p
    assert "WORKED EXAMPLE — THE PREDICTION MATH" in p
    assert "WORKED EXAMPLE — THE WEB SOURCE" in p
    assert "```python" in p  # the code-execution few-shot is real
    assert "RULE 6" in p  # exam structure lives in the create lane
    assert "ZOOM-FIRST" not in p  # the zoom protocol is the COPY lane's law


def test_copy_lane_prompt_carries_the_faithful_copy_laws():
    """OCR paper making is DIFFERENT (user mandate: "only required to copy
    the given paper into a digital perfect format so load it"): the COPY
    lane constitution carries the verbatim law, the zoom-first protocol
    with its python crop few-shot, and the diff check."""
    p = arch._author_system_prompt(arch.AUTHOR_LANE_COPY)
    assert "DIGITAL-PERFECT" in p.upper()
    assert "THE ZOOM-FIRST READING PROTOCOL" in p
    assert "NUQTA AUDIT" in p
    assert "DIFF CHECK" in p
    assert "from PIL import Image" in p  # the crop few-shot is real
    assert "RULE 8" in p  # the sheet is the law lives in the copy lane
    assert "PLAN FIRST" not in p  # the planning etiquette is CREATE's law


def test_lane_prompts_are_cached_per_lane():
    """Built once per lane — the same object returns (byte-stable prompts
    keep the implicit context cache alive across turns)."""
    a = arch._author_system_prompt("create")
    b = arch._author_system_prompt("create")
    c = arch._author_system_prompt("copy")
    assert a is b
    assert a is not c
    assert arch._author_system_prompt("nonsense") is a  # unknown -> create


def test_author_lane_selects_the_system_prompt_on_the_wire():
    """The lane param actually LOADS the matching constitution on the call:
    lane='copy' ships the zoom-first prompt; lane='create' ships the
    plan-first one."""
    _genai, types = ca._ensure_sdk()
    create_client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    copy_client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(
        create_client, types, [], instruction="naya paper", lane="create"
    )
    arch.author_document(
        copy_client, types, [], instruction="yeh copy karo", lane="copy"
    )
    create_sys = getattr(create_client.configs[0], "system_instruction", "") or ""
    copy_sys = getattr(copy_client.configs[0], "system_instruction", "") or ""
    assert "PLAN FIRST" in create_sys and "ZOOM-FIRST" not in create_sys
    assert "ZOOM-FIRST" in copy_sys and "PLAN FIRST" not in copy_sys


# ---------------------------------------------------------------------------
# the lane pick — intelligent intent + the deterministic backstop
# ---------------------------------------------------------------------------

def test_lane_backstop_forces_copy_on_explicit_words_with_attachment():
    """A paraphrase-proof guard: explicit copy/digitize words + an
    attachment force the copy lane even when the model said create."""
    assert (
        ca.resolve_author_lane("create", "yeh digital copy banao", "", True)
        == "copy"
    )
    assert (
        ca.resolve_author_lane(None, "isay same to same copy karo", "", True)
        == "copy"
    )
    assert (
        ca.resolve_author_lane("create", "digitize this paper", "copy the sheet", True)
        == "copy"
    )


def test_lane_stays_create_without_attachment_even_with_copy_words():
    """The backstop needs a source: copy WORDS with nothing attached keep
    the model's lane (a 'copy this design' ask with no sheet cannot be a
    transcription job)."""
    assert (
        ca.resolve_author_lane(None, "make a paper in this design", "", False)
        == "create"
    )


def test_lane_design_reference_photo_stays_create():
    """A photo riding as FORMAT REFERENCE with a new-paper ask stays on
    create (the content is new; the sheet is the design)."""
    assert (
        ca.resolve_author_lane(
            None, "is format mein naya computer paper banao class 9", "", True
        )
        == "create"
    )


def test_tool_declaration_declares_the_lane_enum():
    """The chat brain picks the lane with its FUNCTION CALL (#96, user
    mandate: "attach the appropriate prompt based on inteligent intent
    analyze of general chat model with function call"): the
    author_document declaration carries the lane enum on the wire."""
    _genai, types = ca._ensure_sdk()
    by_name = {
        fc.name: fc
        for tool in ca._build_tools(types)
        for fc in (tool.function_declarations or [])
    }
    lane_schema = by_name["author_document"].parameters.properties["lane"]
    assert list(lane_schema.enum) == ["create", "copy"]
    assert set(by_name["author_document"].parameters.required) == {"operation", "instruction"}


# ---------------------------------------------------------------------------
# the model selector — the Pro tier lands in both registries
# ---------------------------------------------------------------------------

def test_verified_models_are_legal_chat_and_paper_picks():
    """THE VERIFIED ROSTER (rebuilt 2026-12): only ids quoted from
    docs/research/gemini-api.md are selectable for BOTH brains; the
    nonexistent id (3.7-flash), the 404-DEAD pro preview and unknown ids
    fall back / stay unselectable."""
    assert "gemini-3.6-flash" in ca.CHAT_MODEL_REGISTRY
    assert "gemini-3.6-flash" in ca.PAPER_MODEL_REGISTRY
    assert ca.resolve_chat_model("gemini-3.6-flash") == "gemini-3.6-flash"
    assert ca.resolve_paper_model("gemini-3.6-flash") == "gemini-3.6-flash"
    # The Gemini 4 family is NOT teacher-selectable (research: capacity
    # class, and no free-of-charge row was fetchable for them).
    assert "gemini-4-hydrogen" not in ca.CHAT_MODEL_REGISTRY
    assert "gemini-4-neon" not in ca.CHAT_MODEL_REGISTRY
    assert "gemini-4-carbon" not in ca.CHAT_MODEL_REGISTRY
    assert "gemini-4-hydrogen" not in ca.PAPER_MODEL_REGISTRY
    assert "gemini-4-neon" not in ca.PAPER_MODEL_REGISTRY
    assert "gemini-4-carbon" not in ca.PAPER_MODEL_REGISTRY
    # THE NONEXISTENT ID (docs/research/gemini-api.md: 0 occurrences) is
    # NOT selectable — and an unknown pick falls back.
    assert "gemini-3.7-flash" not in ca.CHAT_MODEL_REGISTRY
    assert "gemini-3.7-flash" not in ca.PAPER_MODEL_REGISTRY
    assert "gemini-3.1-pro-preview" not in ca.CHAT_MODEL_REGISTRY
    assert "gemini-3.1-pro-preview" not in ca.PAPER_MODEL_REGISTRY
    assert ca.resolve_chat_model("gemini-3.7-flash") == ca.DEFAULT_CHAT_MODEL
    assert ca.resolve_chat_model("unknown-model") == ca.DEFAULT_CHAT_MODEL
    assert ca.resolve_paper_model("unknown-model") == ca.DEFAULT_PAPER_MODEL


def test_chat_registry_carries_the_upgrades():
    """The selector's honest rows: 3.6 (vision-strong) and 3.8 both ride
    the chat registry next to lite — all VERIFIED ids."""
    assert "gemini-3.6-flash" in ca.CHAT_MODEL_REGISTRY
    assert "gemini-3.8-flash" in ca.CHAT_MODEL_REGISTRY
    assert ca.resolve_chat_model("gemini-3.6-flash") == "gemini-3.6-flash"
    assert ca.resolve_chat_model("gemini-3.8-flash") == "gemini-3.8-flash"


# ---------------------------------------------------------------------------
# the temperature laws — lowest possible (user mandate, #96)
# ---------------------------------------------------------------------------

def test_author_temperature_is_zero():
    """The author engine writes precision products: temperature 0.0 on the
    wire (was 0.15)."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(client, types, [], instruction="make it")
    assert client.configs[0].temperature == 0.0


def test_chat_loop_temperature_is_point_one():
    """The chat brain routes, plans and speaks: temperature 0.1 on the wire
    (was 0.3) — the lowest a conversational reply can carry."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureGenerateClient(_FakeResponse(text="ok"))
    ca._agent_generate(client, types, "ping", "sys", [], has_images=False)
    assert client.configs[0].temperature == 0.1


# ---------------------------------------------------------------------------
# the vision fidelity laws — MEDIA_RESOLUTION_HIGH on photo turns
# ---------------------------------------------------------------------------

def test_author_photos_ride_media_resolution_high():
    """THE VISION FIX (#96, user mandate: "mostly its vision ability is not
    working correctly"): an author round WITH photos rides
    MEDIA_RESOLUTION_HIGH — the nuqta clusters live in the fine detail the
    default resolution discards."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(client, types, [], instruction="copy this", has_images=True)
    assert getattr(client.configs[0], "media_resolution", None) == "MEDIA_RESOLUTION_HIGH"


def test_author_without_photos_keeps_the_default_resolution():
    """No photos on the round -> no resolution knob (the text-only path is
    unchanged; the knob costs nothing only when it buys something)."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(client, types, [], instruction="make it", has_images=False)
    assert getattr(client.configs[0], "media_resolution", None) is None


def test_author_media_resolution_omitted_on_legacy_and_gemma():
    """Legacy 2.5 and the gemma family REJECT media_resolution on the wire
    (probe-proven) — the knob stays off for them even with photos, or the
    whole round would 400."""
    _genai, types = ca._ensure_sdk()
    legacy_client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(
        legacy_client, types, [], instruction="copy", has_images=True,
        model="gemini-2.5-flash",
    )
    assert getattr(legacy_client.configs[0], "media_resolution", None) is None
    gemma_client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    arch.author_document(
        gemma_client, types, [], instruction="copy", has_images=True,
        model="gemma-4-31b-it",
    )
    assert getattr(gemma_client.configs[0], "media_resolution", None) is None


def test_chat_photo_turns_ride_media_resolution_high():
    """The chat loop's own eyes get the same fix: has_images=True raises
    the photo turn to HIGH; a plain-talk turn keeps the omission."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureGenerateClient(_FakeResponse(text="ok"))
    ca._agent_generate(client, types, "ping", "sys", [], has_images=True)
    assert getattr(client.configs[0], "media_resolution", None) == "MEDIA_RESOLUTION_HIGH"
    client2 = _CaptureGenerateClient(_FakeResponse(text="ok"))
    ca._agent_generate(client2, types, "ping", "sys", [], has_images=False)
    assert getattr(client2.configs[0], "media_resolution", None) is None


def test_chat_media_resolution_omitted_on_legacy():
    """Legacy 2.5 chat engines keep the omission even with photos."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureGenerateClient(_FakeResponse(text="ok"))
    ca._agent_generate(
        client, types, "ping", "sys", [], model="gemini-2.5-flash", has_images=True
    )
    assert getattr(client.configs[0], "media_resolution", None) is None


# ---------------------------------------------------------------------------
# the batch reader rides the same vision law
# ---------------------------------------------------------------------------

def test_batch_reader_config_declares_high_resolution():
    """The per-page transcription worker (the digitizer's engine) rides
    MEDIA_RESOLUTION_HIGH on current engines — temperature stays 0.0."""
    _genai, types = ca._ensure_sdk()

    class _Client:
        def __init__(self):
            self.configs = []
            self.models = self

        def generate_content(self, model=None, contents=None, config=None, **kw):
            self.configs.append(config)
            return _FakeResponse(text="page text")

    client = _Client()
    ca._batch_read_page(client, types, b"blob", "image/jpeg", "")
    assert getattr(client.configs[0], "media_resolution", None) == "MEDIA_RESOLUTION_HIGH"
    assert client.configs[0].temperature == 0.0

    legacy = _Client()
    ca._batch_read_page(legacy, types, b"blob", "image/jpeg", "", model="gemini-2.5-flash")
    assert getattr(legacy.configs[0], "media_resolution", None) is None
