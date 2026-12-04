"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle, Check, Loader2, MousePointerClick, PencilLine, PlusCircle, Save, Trash2, Undo2, Wand2 } from "@/components/icons";
import {
  editDocSelection,
  isHtmlArtifact,
  saveComposeArtifact,
  sniffPaperLanguage,
  type ComposeSessionState,
  type DocumentArtifact,
  type SchoolDocument,
} from "@/lib/api";
import type { ExamPaperExtraction } from "@/lib/types";
import { buildPreviewDoc } from "@/components/chat/A4Preview";
import CardDocEditor from "@/components/chat/CardDocEditor";
import { EditorSaveBar } from "@/components/chat/EditorSaveBar";

/**
 * SheetEditor — THE IN-APP EDITOR (#67, user mandate: "add in app editor
 * and only certain words writing not the whole page generation. again.").
 *
 * For years the sheet was a pure viewer ("the sheet is never an editor" was
 * the law) and every change had to be asked for in the chat. The teacher's
 * mandate flips that law: the sheet edits NOW, right in the app.
 *
 * Three artifact shapes, one editor:
 *   - html        — the Architect A4 artifact edits IN PLACE: the same
 *                   true-WYSIWYG iframe flips into designMode and the
 *                   teacher types directly on the sheet. A save lands as a
 *                   NEW version of the artifact (audit trail intact).
 *   - document    — the legacy SchoolDocument's flat fields become labeled
 *                   editable boxes (body paragraphs and bullets included).
 *   - paper       — the exam paper's header / sections / question cards
 *                   become editable fields (text, options, marks).
 *
 * THE ONE LAW ("only certain words writing, not the whole page
 * generation"): whenever Quill helps, the teacher first SELECTS a few words
 * and says what to do. The backend word_editor answers with ONLY the
 * replacement words — the client splices them into the selected range, so
 * the rest of the page is untouched BY CONSTRUCTION. No compose turn, no
 * artifact rewrite, no drift, nothing to truncate. A one-step "Wapas" undo
 * covers every applied edit.
 *
 * Roman Urdu throughout; 16px inputs (no iOS zoom); ≥44px touch targets;
 * RTL honored on every editable surface.
 */

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Editable text surfaces: the field editors mix textareas and inputs —
 *  selection/apply mechanics are identical on both. */
type TaEl = HTMLTextAreaElement | HTMLInputElement;

function truncate(s: string, n: number): string {
  const t = (s || "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** One selection → the brain's ask + the splice that applies the answer. */
interface EditRequest {
  /** The field/paragraph text the selection lives in (context only). */
  context: string;
  /** The exact selected words — the ONLY thing that gets rewritten. */
  selection: string;
  /** Applies the replacement words into the selection; returns the undo. */
  apply: (replacement: string) => void | (() => void);
}

const INSTRUCTION_CHIPS: Array<{ label: string; instruction: string }> = [
  { label: "Asan lafz", instruction: "Aasan aur saral lafz mein likho — matlab wahi rahe" },
  { label: "Professional", instruction: "Zyada professional aur formal tone mein likho" },
  { label: "Chhota", instruction: "Mukhtasir karo — matlab wahi, lafz kam" },
  { label: "Sahi karo", instruction: "Spelling aur grammar ki ghaltiyan theek karo" },
];

// ---------------------------------------------------------------------------
// The shared AI word bar — the mandate's visible promise: selection in,
// replacement words out, the page never regenerated.
// ---------------------------------------------------------------------------

function AiWordBar({
  getEditRequest,
  readSelection,
  language,
}: {
  /** Fresh at submit time — reads live selections from refs, never state. */
  getEditRequest: () => EditRequest | null;
  /** Live selected-words preview (polled; works for textareas + iframe). */
  readSelection: () => string | null;
  language?: string;
}) {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [selPreview, setSelPreview] = useState<string | null>(null);
  const undoRef = useRef<(() => void) | null>(null);

  // The live selection preview — a cheap DOM read (textarea selectionStart /
  // iframe getSelection), no state round trips.
  useEffect(() => {
    const t = window.setInterval(() => {
      try {
        const sel = readSelection();
        setSelPreview(sel && sel.trim() ? sel : null);
      } catch {
        setSelPreview(null);
      }
    }, 600);
    return () => window.clearInterval(t);
  }, [readSelection]);

  const submit = useCallback(async () => {
    if (busy) return;
    const req = getEditRequest();
    if (!req) {
      setError("Pehle sheet se kuch lafz select karein — phir Badlein dabayen.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const replacement = await editDocSelection(
        req.context,
        req.selection,
        instruction,
        language
      );
      const undo = req.apply(replacement);
      undoRef.current = typeof undo === "function" ? undo : null;
      setNote(`Sirf "${truncate(req.selection, 42)}" badla — page ka baqi sab waisa hi.`);
    } catch (e) {
      const detail = e instanceof Error ? e.message : "AI lafz nahi badal saka";
      setError(detail);
    } finally {
      setBusy(false);
    }
  }, [busy, getEditRequest, instruction, language]);

  const undo = useCallback(() => {
    const fn = undoRef.current;
    if (!fn) return;
    try {
      fn();
    } catch {
      /* the undo target may have unmounted — harmless */
    }
    undoRef.current = null;
    setNote(null);
  }, []);

  return (
    <div
      className="shrink-0 border-t border-zinc-200 bg-zinc-50 px-3 pt-2 pb-2"
      aria-label="Quill word editor"
    >
      <div className="flex items-center gap-1.5 overflow-x-auto sd-chat-scroll pb-1.5">
        {INSTRUCTION_CHIPS.map((c) => (
          <button
            key={c.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setInstruction(c.instruction)}
            className={`h-8 px-2.5 shrink-0 rounded-full text-[11px] font-bold border transition ${
              instruction === c.instruction
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-100"
            }`}
            title={c.instruction}
          >
            {c.label}
          </button>
        ))}
      </div>

      {selPreview ? (
        <div className="text-[11px] text-zinc-700 mb-1.5 truncate" dir="auto">
          <MousePointerClick className="inline w-3 h-3 mr-1 -mt-0.5 text-zinc-400" aria-hidden />
          Select: <span className="italic font-semibold">&ldquo;{truncate(selPreview, 70)}&rdquo;</span>
        </div>
      ) : (
        <div className="text-[11px] text-zinc-500 mb-1.5">
          Sheet se lafz select karein — Quill sirf wohi badlega.
        </div>
      )}

      <div className="flex items-center gap-1.5">
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          placeholder="Kya karna hai? (fe: asan lafz)"
          dir="auto"
          aria-label="Selection ke liye hukm"
          className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-300 px-3 text-[16px] bg-white text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400"
        />
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void submit()}
          disabled={busy}
          className="h-11 shrink-0 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center gap-1.5 transition disabled:opacity-60"
          title="Sirf select kiye lafz badlega — poora page kabhi nahi dobara banega"
          aria-label="Sirf select kiye lafz badlein"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          <span>Badlein</span>
        </button>
      </div>

      <div className="text-[10.5px] text-zinc-500 mt-1.5 flex items-center gap-1">
        <Wand2 className="w-3 h-3 shrink-0 text-zinc-400" aria-hidden />
        Quill sirf select kiye lafz likhta hai — poora page dobara KABHI nahi banta.
      </div>

      {note && (
        <div
          className="mt-1.5 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 flex items-center gap-1.5"
          role="status"
        >
          <Check className="w-3.5 h-3.5 shrink-0 text-emerald-700" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{note}</span>
          {undoRef.current && (
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={undo}
              className="shrink-0 h-7 px-2 rounded-md border border-emerald-300 bg-white text-emerald-900 text-[10.5px] font-bold flex items-center gap-1 hover:bg-emerald-100 transition"
              title="Pichli tabdeeli wapas karein"
              aria-label="Pichli tabdeeli wapas karein"
            >
              <Undo2 className="w-3 h-3" aria-hidden />
              Wapas
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          className="mt-1.5 text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-lg px-2 py-1 flex items-start gap-1.5"
          role="alert"
        >
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-red-600" aria-hidden />
          <span className="min-w-0">{error}</span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// (The sticky save bar moved to EditorSaveBar.tsx — both editors share it.)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Shared field primitives (doc + paper editors)
// ---------------------------------------------------------------------------

const TA_CLASS =
  "w-full min-h-[44px] rounded-lg border border-zinc-300 px-3 py-2 text-[16px] leading-snug bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-400 resize-y";

function FieldCard({
  label,
  children,
  onRemove,
}: {
  label: string;
  children: ReactNode;
  onRemove?: () => void;
}) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-2.5">
      <div className="flex items-center gap-1.5 mb-1.5">
        <span className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500">
          {label}
        </span>
        <span className="flex-1" />
        {onRemove && (
          <button
            onClick={onRemove}
            className="w-8 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-red-700 hover:bg-red-50 transition"
            title="Ye line hatayen"
            aria-label={`${label} hatayen`}
          >
            <Trash2 className="w-4 h-4" aria-hidden />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

function ArrayAddRow({ label, onAdd }: { label: string; onAdd: () => void }) {
  return (
    <button
      onClick={onAdd}
      className="w-full h-10 rounded-xl border border-dashed border-zinc-300 text-zinc-500 hover:text-zinc-800 hover:bg-zinc-50 text-[12px] font-bold flex items-center justify-center gap-1.5 transition"
      title={`${label} add karein`}
      aria-label={`${label} add karein`}
    >
      <PlusCircle className="w-4 h-4" aria-hidden />
      {label} add karein
    </button>
  );
}

// ---------------------------------------------------------------------------
// Mode 1: the Architect A4 artifact — in-place WYSIWYG editing
// ---------------------------------------------------------------------------

function HtmlSheetEditor({
  session,
  artifact,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  artifact: DocumentArtifact;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(0.65);
  const [zoomLevel, setZoomLevel] = useState<"fit" | 75 | 100 | 120>("fit");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [showAiBar, setShowAiBar] = useState(false);
  const dirtyRef = useRef(false);

  // Scale-to-fit: 794px is the A4 sheet at 96dpi.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth - 32;
      if (w > 80) setFit(Math.min(1.1, Math.max(0.45, w / 794)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const effectiveScale = useMemo(() => {
    if (zoomLevel === 75) return 0.75;
    if (zoomLevel === 100) return 1.0;
    if (zoomLevel === 120) return 1.2;
    return fit;
  }, [fit, zoomLevel]);

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setDirty(true);
    const frame = frameRef.current;
    const idoc = frame?.contentDocument;
    if (idoc && frame) {
      const h = idoc.body?.scrollHeight || 0;
      if (h > 0) frame.style.height = `${h + 36}px`;
    }
  }, []);

  const handleLoad = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    try {
      const idoc = frame.contentDocument;
      if (!idoc) return;
      // THE FLIP: the same true-WYSIWYG sheet becomes an editable page.
      idoc.designMode = "on";
      const grow = () => {
        const h = idoc.body?.scrollHeight || 0;
        if (h > 0) frame.style.height = `${h + 36}px`;
      };
      grow();
      setTimeout(grow, 300);
      idoc.addEventListener("input", markDirty);
      setReady(true);
    } catch {
      /* sandboxed math */
    }
  }, [markDirty]);

  const execCmd = useCallback(
    (cmd: string, val: string | undefined = undefined) => {
      const frame = frameRef.current;
      const win = frame?.contentWindow;
      const idoc = frame?.contentDocument;
      if (!win || !idoc) return;
      win.focus();
      try {
        idoc.execCommand(cmd, false, val);
      } catch {
        /* command fallback */
      }
      markDirty();
    },
    [markDirty]
  );

  const insertTable = useCallback(() => {
    const frame = frameRef.current;
    const win = frame?.contentWindow;
    const idoc = frame?.contentDocument;
    if (!win || !idoc) return;
    win.focus();
    const tableHtml = `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:10.5pt;background:#fff;">
      <thead><tr style="background:#f4f4f5;"><th style="border:1.5px solid #222;padding:6px 8px;text-align:left;">#</th><th style="border:1.5px solid #222;padding:6px 8px;text-align:left;">Topic / Question</th><th style="border:1.5px solid #222;padding:6px 8px;text-align:left;">Details / Explanation</th><th style="border:1.5px solid #222;padding:6px 8px;text-align:left;">Marks</th></tr></thead>
      <tbody>
        <tr><td style="border:1px solid #444;padding:6px 8px;">1</td><td style="border:1px solid #444;padding:6px 8px;">First concept</td><td style="border:1px solid #444;padding:6px 8px;">Explanation here...</td><td style="border:1px solid #444;padding:6px 8px;">(05)</td></tr>
        <tr><td style="border:1px solid #444;padding:6px 8px;">2</td><td style="border:1px solid #444;padding:6px 8px;">Second concept</td><td style="border:1px solid #444;padding:6px 8px;">Explanation here...</td><td style="border:1px solid #444;padding:6px 8px;">(05)</td></tr>
      </tbody>
    </table><p><br></p>`;
    try {
      idoc.execCommand("insertHTML", false, tableHtml);
    } catch {
      /* ignore */
    }
    markDirty();
  }, [markDirty]);

  const insertQuestionBlock = useCallback(() => {
    const frame = frameRef.current;
    const win = frame?.contentWindow;
    const idoc = frame?.contentDocument;
    if (!win || !idoc) return;
    win.focus();
    const qHtml = `<div class="q-block" style="margin:12px 0;padding:6px 0;display:flex;gap:10px;align-items:flex-start;">
      <strong style="min-width:44px;font-size:11pt;">Q.</strong>
      <div style="flex:1;"><p style="margin:0;font-size:11pt;">Naya sawal yahan type karein...</p></div>
      <strong style="white-space:nowrap;font-size:11pt;">(05)</strong>
    </div><p><br></p>`;
    try {
      idoc.execCommand("insertHTML", false, qHtml);
    } catch {
      /* ignore */
    }
    markDirty();
  }, [markDirty]);

  const toggleDirection = useCallback(
    (dir: "rtl" | "ltr") => {
      const idoc = frameRef.current?.contentDocument;
      if (!idoc) return;
      const pages = idoc.querySelectorAll(".page");
      pages.forEach((p) => {
        (p as HTMLElement).dir = dir;
        (p as HTMLElement).style.direction = dir;
      });
      if (idoc.body) {
        idoc.body.dir = dir;
        idoc.body.style.direction = dir;
      }
      markDirty();
    },
    [markDirty]
  );

  const doc = useMemo(() => buildPreviewDoc(artifact.html || ""), [artifact.html]);

  const readSelection = useCallback((): string | null => {
    try {
      const sel = frameRef.current?.contentWindow?.getSelection();
      return sel ? sel.toString() : null;
    } catch {
      return null;
    }
  }, []);

  const getEditRequest = useCallback((): EditRequest | null => {
    const frame = frameRef.current;
    const win = frame?.contentWindow;
    const idoc = frame?.contentDocument;
    if (!win || !idoc) return null;
    const sel = win.getSelection();
    const text = sel ? sel.toString() : "";
    if (!text.trim()) return null;
    const anchorNode = sel ? sel.anchorNode : null;
    const anchorEl =
      anchorNode instanceof HTMLElement
        ? anchorNode
        : ((anchorNode?.parentElement as HTMLElement | null) || null);
    const context =
      (anchorEl?.innerText && anchorEl.innerText.slice(0, 8000)) ||
      (idoc.body?.innerText || "").slice(0, 8000);
    return {
      context,
      selection: text.slice(0, 800),
      apply: (replacement) => {
        win.focus();
        let ok = false;
        try {
          ok = idoc.execCommand("insertText", false, replacement);
        } catch {
          ok = false;
        }
        if (!ok) {
          try {
            const s = win.getSelection();
            if (s && s.rangeCount > 0) {
              const r = s.getRangeAt(0);
              r.deleteContents();
              r.insertNode(idoc.createTextNode(replacement));
            }
          } catch {
            /* ignore */
          }
        }
        markDirty();
        return () => {
          try {
            win.focus();
            idoc.execCommand("undo");
          } catch {
            /* ignore */
          }
        };
      },
    };
  }, [markDirty]);

  const readHtml = useCallback((): string => {
    const idoc = frameRef.current?.contentDocument;
    if (!idoc) return artifact.html;
    idoc
      .querySelectorAll("style[data-sd-frame],style[data-sd-print]")
      .forEach((el) => el.remove());
    const out = idoc.documentElement.outerHTML;
    return /^<!DOCTYPE/i.test(artifact.html || "")
      ? `<!DOCTYPE html>\n${out}`
      : out;
  }, [artifact.html]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const html = readHtml();
      const next = await saveComposeArtifact(session.id, {
        html,
        note: "Word Processor App Editor",
      });
      onSaved(next);
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Save nahi hui — dobara koshish karein";
      setError(detail);
    } finally {
      setSaving(false);
    }
  }, [readHtml, saving, session.id, onSaved]);

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-zinc-100 select-none">
      {/* ================================================================= */}
      {/* ELDER-FRIENDLY WORD PROCESSOR TOP RIBBON (FULL MANUAL TOOLBAR)     */}
      {/* ================================================================= */}
      <div className="shrink-0 bg-white border-b-2 border-zinc-300 shadow-sm px-3 py-2 flex flex-col gap-2">
        {/* Row 1: Document title + Primary Actions (Save & Cancel) */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white font-bold flex items-center justify-center text-sm shadow">
              W
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-zinc-900 leading-tight truncate">
                {artifact.title || "School Document Editor"}
              </h2>
              <div className="flex items-center gap-2 text-[12px] text-zinc-500 font-medium">
                <span>Word Processor Mode</span>
                <span>•</span>
                {dirty ? (
                  <span className="text-amber-700 font-bold bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                    Tabdeeli hui hai — Save dabayen
                  </span>
                ) : (
                  <span className="text-emerald-700 font-medium">Mahfooz hai (Saved)</span>
                )}
              </div>
            </div>
          </div>

          {/* Large, high-contrast action buttons */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowAiBar((prev) => !prev)}
              className={`h-11 px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition cursor-pointer shadow-sm ${
                showAiBar
                  ? "bg-purple-900 text-white border-purple-900"
                  : "bg-purple-50 text-purple-900 border-purple-200 hover:bg-purple-100"
              }`}
              title="Quill AI lafz badalne wala tool kholen"
            >
              <Wand2 className="w-4 h-4 text-purple-500" />
              <span>AI Lafz Editor</span>
            </button>

            <button
              onClick={onClose}
              className="h-11 px-4 rounded-xl text-xs font-bold border border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 transition cursor-pointer"
            >
              Wapas
            </button>

            <button
              onClick={() => void save()}
              disabled={saving}
              className="h-11 px-5 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-2 transition shadow-md cursor-pointer disabled:opacity-50"
              title="Tamam tabdeelian document mein mahfooz karein"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Mahfooz karein (Save)</span>
            </button>
          </div>
        </div>

        {/* Row 2: Comprehensive Word Processor Formatting Tools */}
        <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-zinc-200 text-zinc-800">
          {/* Undo & Redo */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("undo")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-700 flex items-center gap-1 cursor-pointer transition active:scale-95"
              title="Peeche jayein (Undo)"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Wapas</span>
            </button>
            <button
              onClick={() => execCmd("redo")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-700 flex items-center gap-1 cursor-pointer transition active:scale-95 border-l border-zinc-200"
              title="Aage jayein (Redo)"
            >
              <span>Aage</span>
            </button>
          </div>

          {/* Heading / Style dropdown */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("formatBlock", "<h1>")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition"
              title="Bada Title (H1)"
            >
              Bada Title
            </button>
            <button
              onClick={() => execCmd("formatBlock", "<h2>")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="Section Header (H2)"
            >
              Section
            </button>
            <button
              onClick={() => execCmd("formatBlock", "<h3>")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="Sawal Heading (H3)"
            >
              Sawal
            </button>
            <button
              onClick={() => execCmd("formatBlock", "<p>")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="Aam Lafz (Paragraph)"
            >
              Normal
            </button>
          </div>

          {/* Font Styles: Bold, Italic, Underline */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("bold")}
              className="h-9 w-9 rounded-md font-extrabold text-sm hover:bg-white text-zinc-900 flex items-center justify-center cursor-pointer transition active:scale-95"
              title="Mota lafz (Bold: Ctrl+B)"
            >
              B
            </button>
            <button
              onClick={() => execCmd("italic")}
              className="h-9 w-9 rounded-md italic font-bold text-sm hover:bg-white text-zinc-900 flex items-center justify-center cursor-pointer transition active:scale-95 border-l border-zinc-200"
              title="Tircha lafz (Italic: Ctrl+I)"
            >
              I
            </button>
            <button
              onClick={() => execCmd("underline")}
              className="h-9 w-9 rounded-md underline font-bold text-sm hover:bg-white text-zinc-900 flex items-center justify-center cursor-pointer transition active:scale-95 border-l border-zinc-200"
              title="Line khenchein (Underline: Ctrl+U)"
            >
              U
            </button>
            <button
              onClick={() => execCmd("strikeThrough")}
              className="h-9 w-9 rounded-md line-through font-bold text-sm hover:bg-white text-zinc-700 flex items-center justify-center cursor-pointer transition active:scale-95 border-l border-zinc-200"
              title="Kati hui line (Strikethrough)"
            >
              S
            </button>
          </div>

          {/* Font Size A+ / A- */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("fontSize", "4")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 flex items-center gap-1 cursor-pointer transition active:scale-95"
              title="Lafz bada karein"
            >
              A+ Bada
            </button>
            <button
              onClick={() => execCmd("fontSize", "2")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 flex items-center gap-1 cursor-pointer transition active:scale-95 border-l border-zinc-200"
              title="Lafz chhota karein"
            >
              A- Chhota
            </button>
          </div>

          {/* Alignment */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("justifyLeft")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition"
              title="Baen taraf (Left Align)"
            >
              ≡ Baen
            </button>
            <button
              onClick={() => execCmd("justifyCenter")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="Darmiyan mein (Center)"
            >
              ≡ Center
            </button>
            <button
              onClick={() => execCmd("justifyRight")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="Daen taraf / Urdu (Right Align)"
            >
              ≡ Daen
            </button>
          </div>

          {/* Lists: Bullets & Numbers */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => execCmd("insertUnorderedList")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 flex items-center gap-1 cursor-pointer transition"
              title="Nuqte wali list (Bullet List)"
            >
              <span>•</span>
              <span>Nuqte</span>
            </button>
            <button
              onClick={() => execCmd("insertOrderedList")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 flex items-center gap-1 cursor-pointer transition border-l border-zinc-200"
              title="Numbers wali list (Numbered List)"
            >
              <span>1.</span>
              <span>Numbers</span>
            </button>
          </div>

          {/* Insert: Table, Question Block, Divider */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={insertTable}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-emerald-800 flex items-center gap-1 cursor-pointer transition"
              title="Jadwal / Table shamil karein"
            >
              <span>⊞</span>
              <span>Table</span>
            </button>
            <button
              onClick={insertQuestionBlock}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-blue-800 flex items-center gap-1 cursor-pointer transition border-l border-zinc-200"
              title="Naya sawal shamil karein"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Sawal</span>
            </button>
            <button
              onClick={() => execCmd("insertHorizontalRule")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-700 cursor-pointer transition border-l border-zinc-200"
              title="Divider line lagayein"
            >
              ― Line
            </button>
          </div>

          {/* Language Direction (Urdu RTL / English LTR) */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm">
            <button
              onClick={() => toggleDirection("rtl")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition"
              title="Urdu / Arabic / Sindhi Direction (Right to Left)"
            >
              اردو (RTL)
            </button>
            <button
              onClick={() => toggleDirection("ltr")}
              className="h-9 px-2.5 rounded-md text-xs font-bold hover:bg-white text-zinc-800 cursor-pointer transition border-l border-zinc-200"
              title="English Direction (Left to Right)"
            >
              English (LTR)
            </button>
          </div>

          {/* Clear Format */}
          <button
            onClick={() => execCmd("removeFormat")}
            className="h-9 px-2.5 rounded-lg border border-zinc-300 bg-zinc-50 hover:bg-white text-zinc-600 text-xs font-bold cursor-pointer transition"
            title="Formatting saaf karein"
          >
            Format Saaf
          </button>

          {/* Zoom controls for elderly teachers */}
          <div className="flex items-center rounded-lg border border-zinc-300 bg-zinc-50 p-0.5 shadow-sm ml-auto">
            <span className="text-[11px] font-bold text-zinc-500 px-2">Zoom:</span>
            <button
              onClick={() => setZoomLevel("fit")}
              className={`h-8 px-2 rounded-md text-xs font-bold cursor-pointer transition ${
                zoomLevel === "fit" ? "bg-zinc-800 text-white" : "hover:bg-white text-zinc-700"
              }`}
            >
              Fit
            </button>
            <button
              onClick={() => setZoomLevel(75)}
              className={`h-8 px-2 rounded-md text-xs font-bold cursor-pointer transition ${
                zoomLevel === 75 ? "bg-zinc-800 text-white" : "hover:bg-white text-zinc-700"
              }`}
            >
              75%
            </button>
            <button
              onClick={() => setZoomLevel(100)}
              className={`h-8 px-2 rounded-md text-xs font-bold cursor-pointer transition ${
                zoomLevel === 100 ? "bg-zinc-800 text-white" : "hover:bg-white text-zinc-700"
              }`}
              title="Asli Print Size (Bada aur saaf)"
            >
              100% (Asli)
            </button>
            <button
              onClick={() => setZoomLevel(120)}
              className={`h-8 px-2 rounded-md text-xs font-bold cursor-pointer transition ${
                zoomLevel === 120 ? "bg-zinc-800 text-white" : "hover:bg-white text-zinc-700"
              }`}
              title="Extra Bada Size"
            >
              120%
            </button>
          </div>
        </div>
      </div>

      {/* Helpful Elderly Guidance Bar */}
      <div
        className="shrink-0 flex items-center justify-between px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 text-[12px] font-semibold text-emerald-900"
        role="status"
      >
        <div className="flex items-center gap-2">
          <PencilLine className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden />
          <span>
            <strong>Asan Tariqa:</strong> Sheet par jahan badalna ho wahan click karke seedha
            type karein. Upar ribbon se mota, bada ya table shamil karein.
          </span>
        </div>
        <span className="text-[11px] text-emerald-800 bg-white px-2 py-0.5 rounded border border-emerald-300">
          A4 Print Preview Ready
        </span>
      </div>

      {/* Main Interactive A4 Document Sheet */}
      <div
        ref={wrapRef}
        className="flex-1 min-h-0 overflow-auto sd-chat-scroll bg-zinc-200/80 px-4 py-6"
      >
        <div
          className="relative mx-auto origin-top transition-transform duration-150"
          style={{ width: `${794 * effectiveScale}px` }}
        >
          {!ready && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <Loader2 className="w-6 h-6 animate-spin text-zinc-400" aria-hidden />
            </div>
          )}
          <iframe
            ref={frameRef}
            title="A4 Word Processor — seedha is page par likhein"
            srcDoc={doc}
            onLoad={handleLoad}
            sandbox="allow-same-origin allow-modals"
            className="shadow-2xl rounded-sm"
            style={{
              width: "794px",
              minHeight: "1123px",
              border: "1px solid #d4d4d8",
              transform: `scale(${effectiveScale})`,
              transformOrigin: "top left",
              background: "#ffffff",
              display: "block",
              visibility: ready ? "visible" : "hidden",
            }}
          />
        </div>
      </div>

      {error && (
        <div
          className="shrink-0 px-4 py-2 bg-red-50 border-t border-red-200 text-red-800 text-sm font-bold text-center"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Collapsible AI Word Surgery Bar */}
      {showAiBar && (
        <AiWordBar
          getEditRequest={getEditRequest}
          readSelection={readSelection}
          language={artifact.language || session.language}
        />
      )}

      {/* Bottom Sticky Action Bar */}
      <EditorSaveBar saving={saving} onSave={() => void save()} onCancel={onClose} dirty={dirty} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mode 2: the legacy SchoolDocument — labeled field editing
// ---------------------------------------------------------------------------

const DOC_LINE_FIELDS: Array<{ key: keyof SchoolDocument; label: string }> = [
  { key: "school_name", label: "School ka naam" },
  { key: "title", label: "Title" },
  { key: "date_line", label: "Date line" },
  { key: "to_line", label: "Kis ke naam (To)" },
  { key: "from_line", label: "Kis se (From)" },
  { key: "subject_line", label: "Subject" },
  { key: "salutation", label: "Salam / Khitab" },
  { key: "closing", label: "Aakhri jumla (Closing)" },
  { key: "signature_name", label: "Sign ka naam" },
  { key: "signature_role", label: "Sign ka ohda" },
  { key: "cc_line", label: "CC line" },
];

const SINDHI_LETTERS = /[ڪڏٿٽڄڙڱڻ]/;
const ARABIC_BLOCK = /[\u0600-\u06FF]/;

function docIsRtl(doc: SchoolDocument): boolean {
  const text = [
    doc.title,
    doc.subject_line,
    doc.salutation,
    ...(doc.body || []),
    ...(doc.bullets || []),
  ]
    .join(" ");
  if (SINDHI_LETTERS.test(text)) return true;
  if (ARABIC_BLOCK.test(text)) return true;
  return doc.language === "sindhi" || doc.language === "urdu";
}

function DocFieldsEditor({
  session,
  doc,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  doc: SchoolDocument;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  const [draft, setDraft] = useState<SchoolDocument>(() => clone(doc));
  const draftRef = useRef<SchoolDocument>(draft);
  draftRef.current = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const rtl = useMemo(() => docIsRtl(doc), [doc]);
  const taRefs = useRef<Record<string, TaEl | null>>({});
  const lastFocusedKeyRef = useRef<string | null>(null);

  const setLine = useCallback((key: keyof SchoolDocument, v: string) => {
    setDraft((p) => ({ ...p, [key]: v }));
    setDirty(true);
  }, []);

  const setListItem = useCallback(
    (list: "body" | "bullets", idx: number, v: string) => {
      setDraft((p) => {
        const arr = [...(p[list] || [])];
        arr[idx] = v;
        return { ...p, [list]: arr };
      });
      setDirty(true);
    },
    []
  );

  const addListItem = useCallback((list: "body" | "bullets") => {
    setDraft((p) => ({ ...p, [list]: [...(p[list] || []), ""] }));
    setDirty(true);
  }, []);

  const removeListItem = useCallback((list: "body" | "bullets", idx: number) => {
    setDraft((p) => {
      const arr = [...(p[list] || [])];
      arr.splice(idx, 1);
      return { ...p, [list]: arr };
    });
    setDirty(true);
  }, []);

  const valueOf = useCallback((key: string): { text: string; where: "line" | "body" | "bullets"; idx?: number } => {
    if (key.startsWith("body:")) {
      const idx = Number(key.slice(5));
      return { text: (draftRef.current.body || [])[idx] || "", where: "body", idx };
    }
    if (key.startsWith("bullets:")) {
      const idx = Number(key.slice(8));
      return { text: (draftRef.current.bullets || [])[idx] || "", where: "bullets", idx };
    }
    return { text: String((draftRef.current as unknown as Record<string, unknown>)[key] ?? ""), where: "line" };
  }, []);

  const writeValue = useCallback(
    (key: string, text: string) => {
      if (key.startsWith("body:")) setListItem("body", Number(key.slice(5)), text);
      else if (key.startsWith("bullets:")) setListItem("bullets", Number(key.slice(8)), text);
      else setLine(key as keyof SchoolDocument, text);
    },
    [setLine, setListItem]
  );

  const trackFocus = useCallback((key: string) => {
    lastFocusedKeyRef.current = key;
  }, []);

  const readSelection = useCallback((): string | null => {
    const key = lastFocusedKeyRef.current;
    if (!key) return null;
    const el = taRefs.current[key];
    if (!el) return null;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return null;
    return el.value.slice(start, end);
  }, []);

  const getEditRequest = useCallback((): EditRequest | null => {
    const key = lastFocusedKeyRef.current;
    if (!key) return null;
    const el = taRefs.current[key];
    if (!el) return null;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return null;
    const info = valueOf(key);
    const original = info.text;
    return {
      context: original,
      selection: original.slice(start, end),
      apply: (replacement) => {
        const spliced = original.slice(0, start) + replacement + original.slice(end);
        writeValue(key, spliced);
        return () => writeValue(key, original);
      },
    };
  }, [valueOf, writeValue]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await saveComposeArtifact(session.id, {
        document: clone(draftRef.current),
      });
      onSaved(next);
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Save nahi hui — dobara koshish karein";
      setError(detail);
    } finally {
      setSaving(false);
    }
  }, [saving, session.id, onSaved]);

  const dirProps = { dir: rtl ? ("rtl" as const) : ("ltr" as const) };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div
        className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-zinc-50 border-b border-zinc-200 text-[11.5px] font-semibold text-zinc-700"
        role="status"
      >
        <PencilLine className="w-3.5 h-3.5 shrink-0 text-zinc-500" aria-hidden />
        <span className="min-w-0 flex-1">
          Har field seedha likhein. Lafz select karke Quill se sirf wohi badwaein — poora document
          nahi banega.
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll bg-zinc-100 px-3 py-3 space-y-2.5">
        {DOC_LINE_FIELDS.map((f) => (
          <FieldCard key={f.key} label={f.label}>
            <textarea
              {...dirProps}
              ref={(el) => {
                taRefs.current[f.key as string] = el;
              }}
              rows={1}
              value={String((draft as unknown as Record<string, unknown>)[f.key] ?? "")}
              onChange={(e) => setLine(f.key, e.target.value)}
              onFocus={() => trackFocus(f.key as string)}
              onSelect={() => trackFocus(f.key as string)}
              aria-label={`${f.label} — seedha likhein`}
              className={TA_CLASS}
            />
          </FieldCard>
        ))}

        <div className="pt-1">
          <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500 mb-1.5">
            Body paragraphs
          </div>
          <div className="space-y-2">
            {(draft.body || []).map((p, i) => (
              <FieldCard
                key={`body-${i}`}
                label={`Paragraph ${i + 1}`}
                onRemove={() => removeListItem("body", i)}
              >
                <textarea
                  {...dirProps}
                  ref={(el) => {
                    taRefs.current[`body:${i}`] = el;
                  }}
                  rows={3}
                  value={p}
                  onChange={(e) => setListItem("body", i, e.target.value)}
                  onFocus={() => trackFocus(`body:${i}`)}
                  onSelect={() => trackFocus(`body:${i}`)}
                  aria-label={`Paragraph ${i + 1} — seedha likhein`}
                  className={TA_CLASS}
                />
              </FieldCard>
            ))}
            <ArrayAddRow label="Paragraph" onAdd={() => addListItem("body")} />
          </div>
        </div>

        <div className="pt-1">
          <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500 mb-1.5">
            Bullets
          </div>
          <div className="space-y-2">
            {(draft.bullets || []).map((b, i) => (
              <FieldCard
                key={`bullet-${i}`}
                label={`Bullet ${i + 1}`}
                onRemove={() => removeListItem("bullets", i)}
              >
                <textarea
                  {...dirProps}
                  ref={(el) => {
                    taRefs.current[`bullets:${i}`] = el;
                  }}
                  rows={1}
                  value={b}
                  onChange={(e) => setListItem("bullets", i, e.target.value)}
                  onFocus={() => trackFocus(`bullets:${i}`)}
                  onSelect={() => trackFocus(`bullets:${i}`)}
                  aria-label={`Bullet ${i + 1} — seedha likhein`}
                  className={TA_CLASS}
                />
              </FieldCard>
            ))}
            <ArrayAddRow label="Bullet" onAdd={() => addListItem("bullets")} />
          </div>
        </div>
      </div>

      {error && (
        <div
          className="shrink-0 px-3 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium text-center"
          role="alert"
        >
          {error}
        </div>
      )}

      <AiWordBar
        getEditRequest={getEditRequest}
        readSelection={readSelection}
        language={draft.language || session.language}
      />
      <EditorSaveBar saving={saving} onSave={() => void save()} onCancel={onClose} dirty={dirty} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mode 3: the exam paper — header / sections / question cards
// ---------------------------------------------------------------------------

function paperIsRtl(paper: ExamPaperExtraction): boolean {
  return sniffPaperLanguage(paper) !== "english";
}

function PaperFieldsEditor({
  session,
  paper,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  paper: ExamPaperExtraction;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  const [draft, setDraft] = useState<ExamPaperExtraction>(() => clone(paper));
  const draftRef = useRef<ExamPaperExtraction>(draft);
  draftRef.current = draft;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const rtl = useMemo(() => paperIsRtl(paper), [paper]);
  const taRefs = useRef<Record<string, TaEl | null>>({});
  const lastFocusedKeyRef = useRef<string | null>(null);

  const touch = useCallback(() => setDirty(true), []);

  const setHeaderStr = useCallback((field: string, v: string) => {
    setDraft((p) => ({ ...p, header: { ...p.header, [field]: v } }));
    touch();
  }, [touch]);

  const setHeaderMarks = useCallback((v: string) => {
    setDraft((p) => {
      const n = parseFloat(v);
      return { ...p, header: { ...p.header, total_marks: Number.isFinite(n) ? n : undefined } };
    });
    touch();
  }, [touch]);

  const setSection = useCallback((si: number, field: "section_title" | "section_instructions", v: string) => {
    setDraft((p) => {
      const sections = [...p.sections];
      const sec = { ...sections[si], [field]: v };
      sections[si] = sec as ExamPaperExtraction["sections"][number];
      return { ...p, sections };
    });
    touch();
  }, [touch]);

  const mutateItem = useCallback(
    (si: number, ii: number, fn: (item: ExamPaperExtraction["sections"][number]["items"][number]) => void) => {
      setDraft((p) => {
        const sections = p.sections.map((s, i) => {
          if (i !== si) return s;
          const items = s.items.map((it, j) => {
            if (j !== ii) return it;
            const copy = { ...it };
            fn(copy);
            return copy;
          });
          return { ...s, items };
        });
        return { ...p, sections };
      });
      touch();
    },
    [touch]
  );

  const trackFocus = useCallback((key: string) => {
    lastFocusedKeyRef.current = key;
  }, []);

  const readSelection = useCallback((): string | null => {
    const key = lastFocusedKeyRef.current;
    if (!key) return null;
    const el = taRefs.current[key];
    if (!el) return null;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return null;
    return el.value.slice(start, end);
  }, []);

  /** Selection → splice request. `target` maps the focused element back to
   *  the draft path (header / section / question / option fields). */
  const getEditRequest = useCallback((): EditRequest | null => {
    const key = lastFocusedKeyRef.current;
    if (!key) return null;
    const el = taRefs.current[key];
    if (!el) return null;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return null;
    const original = el.value;
    const writeBack = (text: string) => {
      const m = key.match(/^(h:|htotal|s:|q:)/);
      if (!m) return;
      if (key.startsWith("h:")) setHeaderStr(key.slice(2), text);
      else if (key.startsWith("s:")) {
        const [, si, field] = key.split(":");
        setSection(Number(si), field === "title" ? "section_title" : "section_instructions", text);
      } else if (key.startsWith("q:")) {
        const [, si, ii, kind, oi] = key.split(":");
        const siN = Number(si);
        const iiN = Number(ii);
        if (kind === "num") mutateItem(siN, iiN, (it) => (it.question_number = text));
        else if (kind === "text") mutateItem(siN, iiN, (it) => (it.question_text_verbatim = text));
        else if (kind === "trans") mutateItem(siN, iiN, (it) => (it.translation_verbatim = text));
        else if (kind === "opt") mutateItem(siN, iiN, (it) => {
          const opts = [...(it.options || [])];
          opts[Number(oi)] = text;
          it.options = opts;
        });
      }
    };
    return {
      context: original,
      selection: original.slice(start, end),
      apply: (replacement) => {
        const spliced = original.slice(0, start) + replacement + original.slice(end);
        writeBack(spliced);
        return () => writeBack(original);
      },
    };
  }, [mutateItem, setHeaderStr, setSection]);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await saveComposeArtifact(session.id, {
        paper: clone(draftRef.current),
      });
      onSaved(next);
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Save nahi hui — dobara koshish karein";
      setError(detail);
    } finally {
      setSaving(false);
    }
  }, [saving, session.id, onSaved]);

  const dirProps = { dir: rtl ? ("rtl" as const) : ("ltr" as const) };

  const focusProps = (key: string) => ({
    onFocus: () => trackFocus(key),
    onSelect: () => trackFocus(key),
  });

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div
        className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-zinc-50 border-b border-zinc-200 text-[11.5px] font-semibold text-zinc-700"
        role="status"
      >
        <PencilLine className="w-3.5 h-3.5 shrink-0 text-zinc-500" aria-hidden />
        <span className="min-w-0 flex-1">
          Paper ke har field seedha likhein — sawal, options, marks. Lafz select karke Quill sirf
          wohi badlega.
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll bg-zinc-100 px-3 py-3 space-y-2.5">
        {/* HEADER */}
        <div className="rounded-xl border border-zinc-200 bg-white p-2.5 space-y-2">
          <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500">
            Paper header
          </div>
          {(
            [
              ["institution_name_verbatim", "School ka naam"],
              ["exam_title", "Exam ka naam"],
              ["class_or_grade", "Class"],
              ["subject_name", "Subject"],
              ["date_or_session", "Date / session"],
            ] as Array<[string, string]>
          ).map(([field, label]) => (
            <div key={field}>
              <label className="sr-only" htmlFor={`h-${field}`}>{label}</label>
              <textarea
                {...dirProps}
                id={`h-${field}`}
                ref={(el) => {
                  taRefs.current[`h:${field}`] = el;
                }}
                rows={1}
                value={String((draft.header as Record<string, unknown>)[field] ?? "")}
                onChange={(e) => setHeaderStr(field, e.target.value)}
                {...focusProps(`h:${field}`)}
                aria-label={`${label} — seedha likhein`}
                placeholder={label}
                className={TA_CLASS}
              />
            </div>
          ))}
          <div>
            <label className="sr-only" htmlFor="htotal">Total marks</label>
            <input
              id="htotal"
              inputMode="decimal"
              value={draft.header.total_marks != null ? String(draft.header.total_marks) : ""}
              onChange={(e) => setHeaderMarks(e.target.value)}
              {...focusProps("htotal")}
              aria-label="Total marks — seedha likhein"
              placeholder="Total marks"
              className={TA_CLASS}
            />
          </div>
        </div>

        {/* SECTIONS + QUESTIONS */}
        {(draft.sections || []).map((sec, si) => (
          <div key={`sec-${si}`} className="space-y-2">
            <div className="rounded-xl border border-zinc-200 bg-white p-2.5 space-y-2">
              <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500">
                Section {si + 1}
              </div>
              <textarea
                {...dirProps}
                ref={(el) => {
                  taRefs.current[`s:${si}:title`] = el;
                }}
                rows={1}
                value={sec.section_title || ""}
                onChange={(e) => setSection(si, "section_title", e.target.value)}
                {...focusProps(`s:${si}:title`)}
                aria-label={`Section ${si + 1} ka title`}
                placeholder="Section title"
                className={TA_CLASS}
              />
              <textarea
                {...dirProps}
                ref={(el) => {
                  taRefs.current[`s:${si}:inst`] = el;
                }}
                rows={1}
                value={sec.section_instructions || ""}
                onChange={(e) => setSection(si, "section_instructions", e.target.value)}
                {...focusProps(`s:${si}:inst`)}
                aria-label={`Section ${si + 1} ki hidayat`}
                placeholder="Section ki hidayat (ikhtiyari)"
                className={TA_CLASS}
              />
            </div>

            {sec.items.map((item, ii) => (
              <div key={`q-${si}-${ii}`} className="rounded-xl border border-zinc-200 bg-white p-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500">
                    Sawal {ii + 1}
                  </span>
                  <span className="flex-1" />
                  <input
                    {...dirProps}
                    ref={(el) => {
                      taRefs.current[`q:${si}:${ii}:num`] = el;
                    }}
                    value={item.question_number || ""}
                    onChange={(e) => mutateItem(si, ii, (it) => (it.question_number = e.target.value))}
                    {...focusProps(`q:${si}:${ii}:num`)}
                    aria-label={`Sawal ${ii + 1} ka number`}
                    placeholder="No."
                    className="w-20 h-9 rounded-lg border border-zinc-300 px-2 text-[14px] bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-400"
                  />
                  <input
                    inputMode="decimal"
                    value={item.assigned_marks != null ? String(item.assigned_marks) : ""}
                    onChange={(e) => {
                      const n = parseFloat(e.target.value);
                      mutateItem(si, ii, (it) => (it.assigned_marks = Number.isFinite(n) ? n : undefined));
                    }}
                    {...focusProps(`q:${si}:${ii}:marks`)}
                    aria-label={`Sawal ${ii + 1} ke marks`}
                    placeholder="Marks"
                    className="w-20 h-9 rounded-lg border border-zinc-300 px-2 text-[14px] bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-400"
                  />
                </div>
                <textarea
                  {...dirProps}
                  ref={(el) => {
                    taRefs.current[`q:${si}:${ii}:text`] = el;
                  }}
                  rows={2}
                  value={item.question_text_verbatim || ""}
                  onChange={(e) =>
                    mutateItem(si, ii, (it) => (it.question_text_verbatim = e.target.value))
                  }
                  {...focusProps(`q:${si}:${ii}:text`)}
                  aria-label={`Sawal ${ii + 1} ka text`}
                  placeholder="Sawal ka text"
                  className={TA_CLASS}
                />
                {(item.options || []).map((opt, oi) => (
                  <div key={`opt-${si}-${ii}-${oi}`} className="flex items-center gap-1.5">
                    <textarea
                      {...dirProps}
                      ref={(el) => {
                        taRefs.current[`q:${si}:${ii}:opt:${oi}`] = el;
                      }}
                      rows={1}
                      value={opt}
                      onChange={(e) =>
                        mutateItem(si, ii, (it) => {
                          const opts = [...(it.options || [])];
                          opts[oi] = e.target.value;
                          it.options = opts;
                        })
                      }
                      {...focusProps(`q:${si}:${ii}:opt:${oi}`)}
                      aria-label={`Sawal ${ii + 1}, option ${oi + 1}`}
                      placeholder={`Option ${oi + 1}`}
                      className={`${TA_CLASS} flex-1 min-w-0`}
                    />
                    <button
                      onClick={() =>
                        mutateItem(si, ii, (it) => {
                          const opts = [...(it.options || [])];
                          opts.splice(oi, 1);
                          it.options = opts;
                        })
                      }
                      className="w-9 h-9 shrink-0 rounded-md flex items-center justify-center text-zinc-400 hover:text-red-700 hover:bg-red-50 transition"
                      title="Ye option hatayen"
                      aria-label={`Option ${oi + 1} hatayen`}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden />
                    </button>
                  </div>
                ))}
                <ArrayAddRow
                  label="Option"
                  onAdd={() =>
                    mutateItem(si, ii, (it) => {
                      it.options = [...(it.options || []), ""];
                    })
                  }
                />
                <textarea
                  {...dirProps}
                  ref={(el) => {
                    taRefs.current[`q:${si}:${ii}:trans`] = el;
                  }}
                  rows={1}
                  value={item.translation_verbatim || ""}
                  onChange={(e) =>
                    mutateItem(si, ii, (it) => (it.translation_verbatim = e.target.value))
                  }
                  {...focusProps(`q:${si}:${ii}:trans`)}
                  aria-label={`Sawal ${ii + 1} ka tarjuma`}
                  placeholder="Tarjuma (ikhtiyari)"
                  className={TA_CLASS}
                />
              </div>
            ))}
          </div>
        ))}
      </div>

      {error && (
        <div
          className="shrink-0 px-3 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium text-center"
          role="alert"
        >
          {error}
        </div>
      )}

      <AiWordBar
        getEditRequest={getEditRequest}
        readSelection={readSelection}
        language={sniffPaperLanguage(draft)}
      />
      <EditorSaveBar saving={saving} onSave={() => void save()} onCancel={onClose} dirty={dirty} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// THE ARCHITECT A4 SHELL — two tabs, one artifact (Chunk 4, user mandate:
// "Rebuild 'Edit' into a mobile-first Question & Section Card Editor").
// Cards is the DEFAULT on every screen: tap whole lines, multi-select,
// plain-language actions, 1-tap Wapas. "Seedha likhein" keeps the old
// designMode WYSIWYG for desktop precision — same save door, same
// version trail, nothing moves behind the teacher's back.
// ---------------------------------------------------------------------------

function HtmlEditorTabs({
  session,
  artifact,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  artifact: DocumentArtifact;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  const [tab, setTab] = useState<"cards" | "sheet">("cards");
  const seg = (active: boolean) =>
    `h-11 px-3.5 rounded-xl text-[12.5px] font-bold flex items-center gap-1.5 transition border ${
      active
        ? "bg-zinc-900 text-white border-zinc-900"
        : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-100"
    }`;
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div
        className="shrink-0 flex items-center gap-1.5 px-3 pt-2 pb-1.5 bg-zinc-50 border-b border-zinc-200"
        role="tablist"
        aria-label="Editor ka tareeqa"
      >
        <button
          role="tab"
          aria-selected={tab === "cards"}
          onClick={() => setTab("cards")}
          className={seg(tab === "cards")}
          title="Lines chun kar badlein — mobile ke liye sab se aasan"
        >
          Sawal cards
        </button>
        <button
          role="tab"
          aria-selected={tab === "sheet"}
          onClick={() => setTab("sheet")}
          className={seg(tab === "sheet")}
          title="Seedha A4 sheet par likhein (desktop)"
        >
          Seedha likhein
        </button>
        <span className="flex-1" />
        <span className="hidden sm:inline text-[10px] font-semibold text-zinc-400 pr-1">
          dono tarah save nayi version banati hai
        </span>
      </div>
      {tab === "cards" ? (
        <CardDocEditor session={session} artifact={artifact} onClose={onClose} onSaved={onSaved} />
      ) : (
        <HtmlSheetEditor
          session={session}
          artifact={artifact}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The shell — one editor, three artifact shapes
// ---------------------------------------------------------------------------

export default function SheetEditor({
  session,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  const htmlArtifact = isHtmlArtifact(session.document ?? null)
    ? (session.document as DocumentArtifact)
    : null;
  const sdDoc =
    session.document && !isHtmlArtifact(session.document)
      ? (session.document as SchoolDocument)
      : null;
  const paper = session.paper;

  const saved = useCallback(
    (next: ComposeSessionState) => {
      // The close button in the shell header doubles as the cancel door —
      // after a save the parent swaps the session and the editor unmounts.
      onSaved(next);
    },
    [onSaved]
  );

  if (htmlArtifact) {
    return (
      <HtmlEditorTabs
        session={session}
        artifact={htmlArtifact}
        onClose={onClose}
        onSaved={saved}
      />
    );
  }
  if (sdDoc) {
    return (
      <DocFieldsEditor session={session} doc={sdDoc} onClose={onClose} onSaved={saved} />
    );
  }
  if (paper) {
    return (
      <PaperFieldsEditor session={session} paper={paper} onClose={onClose} onSaved={saved} />
    );
  }
  // No artifact — the sheet editor is not meant to mount at all.
  return null;
}
