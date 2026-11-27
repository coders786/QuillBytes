"""THE ONE VOICE ROSTER (#91) — the single source every voice surface reads.

USER MANDATE (verbatim): "the voice is being male for a single second and the
accent is fucked up use gemini 3.5 flash live to generate some voices of pre
recorded things and use gemini 3.5 live and add it's settings like voice
options. becuase selection the mard option doesn't do a single thing and also
remove hindi and sindhi from voice completely."

THE THREE DEFECTS THIS FILE KILLS:
1. THE PICK DID NOTHING: the #88 Mard/Aurat choice lived in the browser's
   localStorage and shaped only the DEVICE voice scorer — the relayed call
   (the premium leg!) never saw it, and on devices with no male Urdu voice
   the scorer's only lever was a pitch tweak. One roster, validated
   server-side, delivered BY NAME to the live session AND the TTS engine,
   means a selection is a real audible change everywhere.
2. THE ACCENT: the device scorer's Urdu tier was really a Hindi voice
   (same script) — "male for a single second" (the Roman segment rode an
   English male) then a Hindi-accented female took over the Urdu segment.
   The device fallback is now ENGLISH-ONLY, and the primary mouth is a
   Gemini prebuilt voice — one voice, the whole reply, both tongues.
3. HINDI/SINDHI VOICES: banned. This roster carries six Gemini prebuilt
   voices — no Hindi, no Sindhi, no device voice can be picked by name.

The curated six (not all 30) serve the 45-70+ audience: three male, three
female, one-line Roman-Urdu character notes, first of each gender is the
default. Call relay, TTS endpoint and capabilities ALL read this list.
"""

from typing import Dict

DEFAULT_VOICE = "Charon"

# name -> ("male" | "female", one-line Roman-Urdu character note)
GEMINI_VOICES: Dict[str, tuple] = {
    "Charon": ("male", "Gehri, bharpoor awaaz — bharose wali (default)"),
    "Puck": ("male", "Chulak aur josh wali awaaz"),
    "Fenrir": ("male", "Seedhi, saaf aur wazay awaaz"),
    "Kore": ("female", "Mazboot, wazay andaz ki awaaz (default)"),
    "Leda": ("female", "Naram aur mulaim awaaz"),
    "Aoede": ("female", "Halke, khule andaz ki awaaz"),
}

VOICE_GENDERS = {name: g for name, (g, _) in GEMINI_VOICES.items()}
VOICE_NOTES = {name: note for name, (_, note) in GEMINI_VOICES.items()}

# THE PRE-RECORDED LINE: one fixed bilingual sample per voice — the first
# tap records it server-side (the TTS cache holds it), every tap after is
# an instant replay. Half Roman Urdu + half English so the teacher hears
# the voice's real accent in both tongues in one sample.
VOICE_SAMPLE_LINE = (
    "Assalam-o-alaikum! Main Quill hoon, aap ka dost. "
    "Tell me the class and subject — main aap ka paper bana dunga."
)

# The device TTS fallback is ENGLISH-ONLY — a Hindi/Sindhi device voice may
# never speak again (the mandate bans them completely). This line is what
# the fallback demo says when Gemini audio is unavailable.
FALLBACK_SAMPLE_LINE = "Main Quill hoon. Awaaz ke liye internet chahiye — filhal yeh awaaz sun raha hai."


def voice_gender(name: str) -> str:
    """The voice's gender ('male' default for unknown/absent names)."""
    return VOICE_GENDERS.get((name or "").strip(), "male")


def validate_voice(name: str) -> str:
    """Roster-or-default: any unknown, empty or hostile name collapses to
    the default. A pick the server cannot honor silently is a defect, so
    the caller echoes the RESOLVED name back to the client."""
    v = (name or "").strip()
    return v if v in GEMINI_VOICES else DEFAULT_VOICE


def voice_roster() -> Dict[str, Dict[str, str]]:
    """The wire shape: [{id, gender, note}] in roster order."""
    return [
        {"id": name, "gender": g, "note": note}
        for name, (g, note) in GEMINI_VOICES.items()
    ]
