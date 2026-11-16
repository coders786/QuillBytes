"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  FileText,
  LayoutGrid,
  Loader2,
  Palette,
  Sparkles,
  X,
} from "lucide-react";
import type { TemplateDef } from "@/lib/api";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * CategoryTemplateFlow — STEP 1 + STEP 2 OF THE FIXED UX FLOW.
 *
 * THE CRITICAL FIX (user mandate): Document Categories and Templates are
 * SEPARATE things.
 *   Stage 1 — the teacher picks a DOCUMENT CATEGORY (Application, Exam
 *             Paper, Letter...). The category the AI detected from their
 *             words wears a "Recommended" badge.
 *   Stage 2 — the ONLY the picked category's 4 TEMPLATES appear. A template
 *             is a variation in formatting / layout / tone (casual vs
 *             formal) / user role (student vs employee) — NEVER a different
 *             category. Tapping "Application" can never surface an exam
 *             paper again.
 * Tapping a template opens the pop-up question modal (parent-driven).
 */

const A4_W = 794;
const CARD_W = 176; // the template card width
const THUMB_SCALE = CARD_W / A4_W;

export interface CategoryDef {
  id: string;
  label: string;
  blurb?: string;
}

interface CategoryTemplateFlowProps {
  templates: TemplateDef[];
  categories: CategoryDef[];
  /** The category the AI detected from the teacher's words (Recommended). */
  detectedCategory: string;
  /** The teacher's words EXPLICITLY named this type ("leave application")
   *  — Step 1 is skipped; the card opens directly on that shelf. A quiet
   *  "Change type" link still reveals the grid (honest escape hatch). */
  categoryLocked?: boolean;
  pickedTemplateId: string | null;
  busy?: boolean;
  onPickCategory?: (catId: string) => void;
  /** Template tapped → the question modal opens. */
  onOpenQuestions: (t: TemplateDef) => void;
  /** BUILD YOUR OWN DESIGN (user mandate): no template — the AI plans the
   *  layout itself from what the teacher already said. */
  onBuildOwn?: () => void;
}

function TemplateThumb({ html, title }: { html: string; title: string }) {
  return (
    <div
      className="relative w-full overflow-hidden rounded-t-[14px] bg-zinc-100"
      style={{ height: Math.round(1123 * THUMB_SCALE * 0.78) }}
    >
      <iframe
        title={`Template preview: ${title}`}
        srcDoc={html}
        sandbox="allow-same-origin"
        scrolling="no"
        tabIndex={-1}
        aria-hidden="true"
        style={{
          width: `${A4_W}px`,
          height: `${Math.round(1123 * 0.78)}px`,
          border: "0",
          transform: `scale(${THUMB_SCALE})`,
          transformOrigin: "top left",
          pointerEvents: "none",
          display: "block",
        }}
      />
    </div>
  );
}

export default function CategoryTemplateFlow({
  templates,
  categories,
  detectedCategory,
  categoryLocked = false,
  pickedTemplateId,
  busy = false,
  onPickCategory,
  onOpenQuestions,
  onBuildOwn,
}: CategoryTemplateFlowProps) {
  const [cat, setCat] = useState<string | null>(categoryLocked ? detectedCategory : null);
  /** The locked category follows the extractor when it refines live (the
   *  model's block can still correct it before the final pins). */
  useEffect(() => {
    if (categoryLocked && detectedCategory) setCat(detectedCategory);
  }, [categoryLocked, detectedCategory]);
  /** The escape hatch: a locked card can still reveal the full grid. */
  const [gridOpen, setGridOpen] = useState(false);
  /** The close button (user mandate: every card must close) — collapses the
   *  picker into a slim chip so the chat never feels trapped in a step. */
  const [collapsed, setCollapsed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stage2Ref = useRef<HTMLDivElement | null>(null);
  const pulsedRef = useRef(false);
  const autoScrolledRef = useRef(false);

  // The arrival pulse: the category grid flashes with the Step 1 badge —
  // or, on a locked card, the shelf itself is the first step.
  useEffect(() => {
    if (pulsedRef.current) return;
    pulsedRef.current = true;
    const t = window.setTimeout(() => {
      if (categoryLocked) {
        triggerGuidancePop(stage2Ref.current, "Design tap karein — type pehle se chuna hai", "blue", {
          badgeId: "sd-badge-flow-step2",
          badgeMs: 3000,
        });
      } else {
        triggerGuidancePop(rootRef.current, "Step 1: Document type chunein", "blue", {
          badgeId: "sd-badge-flow-step1",
          badgeMs: 3000,
        });
      }
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Only the picked category's templates — the whole point of the fix.
  const catTemplates = useMemo(
    () => templates.filter((t) => t.category === cat),
    [templates, cat]
  );

  const pickCategory = (id: string) => {
    if (busy) return;
    setCat(id);
    onPickCategory?.(id);
    window.setTimeout(() => {
      if (stage2Ref.current) {
        triggerGuidancePop(stage2Ref.current, "Step 2: Design tap karein", "blue", {
          badgeId: "sd-badge-flow-step2",
          badgeMs: 2600,
        });
      }
    }, 200);
  };

  const pickedTemplate = templates.find((t) => t.id === pickedTemplateId) || null;
  const catLabel = categories.find((c) => c.id === cat)?.label || cat;
  /** A locked card renders ONLY the shelf (Step 1 is the teacher's own
   *  words) unless they tap "Change type". */
  const showGrid = !categoryLocked || gridOpen;

  if (!templates.length || !categories.length) {
    return (
      <div className="mt-2 w-full max-w-full rounded-2xl border border-zinc-200 bg-white px-3.5 py-3 flex items-center gap-2 text-xs text-zinc-500 shadow-sm animate-pop-in">
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        Document designs load ho rahe hain…
      </div>
    );
  }

  // COLLAPSED — the closed state: a slim, quiet chip that reopens the
  // picker on tap. The step never traps the chat.
  if (collapsed) {
    return (
      <button
        onClick={() => setCollapsed(false)}
        disabled={busy}
        className="mt-2 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-zinc-300 bg-white text-zinc-500 hover:text-zinc-900 hover:border-zinc-500 text-[12px] font-bold transition disabled:opacity-60"
        title="Document designs dobara kholein"
      >
        <LayoutGrid className="w-3.5 h-3.5" />
        Design chunein
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      className="mt-2 w-full max-w-full rounded-2xl border border-zinc-200 bg-white shadow-sm overflow-hidden animate-pop-in"
    >
      {/* ---------------- STAGE 1 — the document categories ----------------
          HIDDEN when the teacher's own words locked the category. ------- */}
      {showGrid && (
        <>
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-1.5">
        <LayoutGrid className="w-4 h-4 text-zinc-400 shrink-0" />
        <p className="text-[13px] font-semibold text-zinc-800 flex-1 min-w-0">
          Step 1 · Aap kya banana chahte hain?
        </p>
        <button
          onClick={() => setCollapsed(true)}
          disabled={busy}
          className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition disabled:opacity-50"
          title="Band karein — jab chahein dobara kholein"
          aria-label="Design picker band karein"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="px-3.5 pb-3.5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {categories.map((c) => {
            // THE TYPE QUESTION: a badge only when the teacher's OWN words
            // named a type — an empty detection never pre-picks anything.
            const recommended = !!detectedCategory && c.id === detectedCategory;
            const active = cat === c.id;
            return (
              <button
                key={c.id}
                role="option"
                aria-selected={active}
                disabled={busy}
                onClick={() => pickCategory(c.id)}
                className={`relative min-h-[64px] rounded-xl border px-2.5 py-2 text-left transition disabled:opacity-60 ${
                  active
                    ? "border-zinc-800 bg-zinc-900 text-white shadow-sm"
                    : recommended
                    ? "border-emerald-300 bg-emerald-50/50 hover:border-emerald-400 text-zinc-900"
                    : "border-zinc-200 bg-white hover:border-zinc-400 hover:shadow-sm text-zinc-900"
                }`}
              >
                {recommended && !active && (
                  <span className="absolute -top-2 right-1.5 rounded-full bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 shadow-sm">
                    Recommended
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <FileText className={`w-4 h-4 shrink-0 ${active ? "text-zinc-300" : "text-zinc-400"}`} />
                  <span className="text-[14px] font-semibold leading-tight">{c.label}</span>
                </span>
                <span
                  className={`mt-0.5 block text-[10.5px] leading-snug ${
                    active ? "text-zinc-300" : "text-zinc-400"
                  } line-clamp-2`}
                >
                  {c.blurb || "4 designs"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
          </>
      )}

      {/* ---------------- STAGE 2 — ONLY this category's 4 templates ------- */}
      {cat && (
        <div ref={stage2Ref} className="border-t border-zinc-100 px-3.5 py-3">
          <div className="flex items-center gap-2 pb-2.5">
            <button
              onClick={() => (categoryLocked ? setGridOpen((g) => !g) : setCat(null))}
              disabled={busy}
              className="shrink-0 h-8 w-8 rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 flex items-center justify-center transition disabled:opacity-50"
              title={categoryLocked ? "Yeh type nahi? Doosra chunein" : "Wapis sab document types pe"}
              aria-label={categoryLocked ? "Doosra document type chunein" : "Wapis sab document types pe"}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <p className="text-[13px] font-semibold text-zinc-800">
              {catLabel} · design chunein
            </p>
            {categoryLocked && !showGrid && (
              <span className="hidden sm:inline text-[10.5px] font-semibold text-zinc-400">
                aap ke message se
              </span>
            )}
            {pickedTemplate && (
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                <BadgeCheck className="w-3.5 h-3.5" /> locked
              </span>
            )}
          </div>

          <div
            className="flex gap-2.5 overflow-x-auto pb-1 sd-chat-scroll"
            role="listbox"
            aria-label={`${catLabel} designs — tap karein`}
          >
            {catTemplates.map((t) => {
              const picked = pickedTemplateId === t.id;
              return (
                <button
                  key={t.id}
                  role="option"
                  aria-selected={picked}
                  disabled={busy}
                  onClick={() => onOpenQuestions(t)}
                  title={t.description}
                  className={`group shrink-0 text-left rounded-2xl border transition disabled:opacity-60 ${
                    picked
                      ? "border-zinc-800 shadow-md"
                      : "border-zinc-200 hover:border-zinc-400 hover:shadow-sm"
                  }`}
                  style={{ width: CARD_W }}
                >
                  <div className="relative">
                    <TemplateThumb html={t.html} title={t.name} />
                    {picked && (
                      <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-zinc-900 text-white flex items-center justify-center shadow-md">
                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                      </span>
                    )}
                  </div>
                  <div className="px-2.5 pt-2 pb-1.5">
                    <p className="text-[13px] font-semibold text-zinc-900 leading-tight truncate">
                      {t.name}
                    </p>
                    <p className="text-[10px] text-zinc-400 leading-snug line-clamp-2 pt-0.5">
                      {t.description}
                    </p>
                  </div>
                  <div className="px-2.5 pb-2.5">
                    <span className="flex items-center justify-center gap-1.5 w-full h-8 rounded-lg bg-zinc-50 text-zinc-500 text-[11.5px] font-semibold transition group-hover:bg-zinc-900 group-hover:text-white">
                      <Sparkles className="w-3.5 h-3.5" />
                      Yeh design use karein
                    </span>
                  </div>
                </button>
              );
            })}

            {/* BUILD YOUR OWN DESIGN (user mandate): the escape from every
                canned design — the AI plans the layout itself from the
                details the teacher already gave. */}
            {onBuildOwn && (
              <button
                role="option"
                aria-selected={false}
                disabled={busy}
                onClick={onBuildOwn}
                title="Koi template nahi — AI aap ki baat se khud design banayega"
                className="group shrink-0 text-left rounded-2xl border border-dashed border-zinc-300 hover:border-zinc-500 hover:shadow-sm transition disabled:opacity-60"
                style={{ width: CARD_W }}
              >
                <div className="h-[213px] rounded-t-[14px] bg-zinc-50 flex flex-col items-center justify-center gap-2 px-4">
                  <span className="w-11 h-11 rounded-2xl bg-white border border-zinc-200 flex items-center justify-center shadow-sm">
                    <Palette className="w-5 h-5 text-zinc-500" strokeWidth={1.75} />
                  </span>
                  <p className="text-[12px] font-semibold text-zinc-500 text-center leading-snug">
                    AI khud layout plan karta hai
                  </p>
                </div>
                <div className="px-2.5 pt-2 pb-1.5">
                  <p className="text-[13px] font-semibold text-zinc-900 leading-tight">
                    Apna design khud banayen
                  </p>
                  <p className="text-[10px] text-zinc-400 leading-snug pt-0.5">
                    Koi fixed template nahi — aap ki baat se naya
                  </p>
                </div>
                <div className="px-2.5 pb-2.5">
                  <span className="flex items-center justify-center gap-1.5 w-full h-8 rounded-lg bg-zinc-50 text-zinc-500 text-[11.5px] font-semibold transition group-hover:bg-zinc-900 group-hover:text-white">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI ko design karne dein
                  </span>
                </div>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
