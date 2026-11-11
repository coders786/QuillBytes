"use client";

import type { PaperLayout, SchoolDocument } from "@/lib/api";

/** RTL sniffing — mirrors the backend's print-language rule: Sindhi letters
 *  or the Arabic block render right-to-left; Latin script stays LTR. */
const SINDHI_LETTERS = /[ڪڏٿٽڄڙڱڻ]/;
const ARABIC_BLOCK = /[\u0600-\u06FF]/;

function isRtl(doc: SchoolDocument): boolean {
  const text = [
    doc.title,
    doc.subject_line,
    doc.salutation,
    ...(doc.body || []),
    ...(doc.bullets || []),
  ].join(" ");
  if (SINDHI_LETTERS.test(text)) return true;
  if (ARABIC_BLOCK.test(text)) return true;
  return doc.language === "sindhi" || doc.language === "urdu";
}

/** LAYOUT (the set_layout skill) — the preview honours the same knobs the
 *  server-side document PDF does: text size, line spacing, margins. */
const DOC_LAYOUT: Record<
  string,
  { text: string; pad: string; leading: string; gap: string }
> = {
  "small":   { text: "text-[13.5px]", pad: "",                     leading: "leading-normal",   gap: "space-y-3" },
  "normal":  { text: "text-[15px]",   pad: "",                     leading: "leading-relaxed",  gap: "space-y-4" },
  "large":   { text: "text-[17px]",   pad: "",                     leading: "leading-relaxed",  gap: "space-y-5" },
  "compact": { text: "",              pad: "",                     leading: "leading-snug",     gap: "space-y-3" },
  "relaxed": { text: "",              pad: "",                     leading: "leading-loose",    gap: "space-y-6" },
  "narrow":  { text: "",              pad: "px-5 sm:px-8 py-7",   leading: "",                 gap: "" },
  "wide":    { text: "",              pad: "px-10 sm:px-20 py-14", leading: "",                 gap: "" },
};

function docLayoutClasses(layout?: PaperLayout | null) {
  const size = DOC_LAYOUT[layout?.text_size || "normal"];
  const gap = DOC_LAYOUT[layout?.line_spacing || "normal"];
  const margin = DOC_LAYOUT[layout?.margins || "normal"];
  return {
    text: size.text,
    pad: margin.pad || "px-7 sm:px-14 py-10 sm:py-14",
    leading: gap.leading || "leading-relaxed",
    bodyGap: gap.gap || "space-y-4",
    /** NUMERIC MARGINS ("margins 0.12") — inches beat the preset here too,
     *  applied as an inline style by the caller (Tailwind cannot express a
     *  runtime number; mirrors pdf_generator's +12pt letter breathing). */
    numericPadMm:
      Number(layout?.margin_in) > 0 && Number.isFinite(Number(layout?.margin_in))
        ? +(Number(layout?.margin_in) * 25.4).toFixed(2)
        : null,
  };
}

/**
 * DocumentPaper — the print view of a template school document (letter,
 * application, notice, certificate…). An A4-proportioned white sheet with
 * the same letterhead structure the PDF renderer prints: school, title,
 * date/recipient block, subject, salutation, body, bullets, signature.
 * RTL documents mirror the whole layout.
 */
export default function DocumentPaper({ doc }: { doc: SchoolDocument }) {
  const rtl = isRtl(doc);
  const lines = (s: string) => (s || "").trim().length > 0;
  const lc = docLayoutClasses(doc.layout);
  const numericPad = lc.numericPadMm;

  return (
    <div
      dir={rtl ? "rtl" : "ltr"}
      className={`bg-white text-zinc-900 shadow-sm border border-zinc-200 rounded-sm ${lc.pad} ${lc.text} ${lc.leading}`}
      style={
        numericPad
          ? { padding: `${numericPad}mm` }
          : undefined
      }
    >
      {lines(doc.school_name) && (
        <div className="text-center">
          <h2 className="text-xl font-bold">{doc.school_name}</h2>
          <div className="mt-2 h-[2px] w-full bg-zinc-900" />
        </div>
      )}

      {lines(doc.title) && (
        <h3 className="text-center font-bold text-lg mt-6 underline underline-offset-4 decoration-1">
          {doc.title}
        </h3>
      )}

      <div className={`mt-6 space-y-1 text-sm text-zinc-800 ${rtl ? "text-left" : "text-right"}`}>
        {lines(doc.date_line) && <p>{doc.date_line}</p>}
      </div>

      <div className={`mt-4 space-y-1 ${rtl ? "text-right" : "text-left"}`}>
        {lines(doc.to_line) && <p>{doc.to_line}</p>}
        {lines(doc.from_line) && <p>{doc.from_line}</p>}
        {lines(doc.subject_line) && <p className="font-bold">{doc.subject_line}</p>}
      </div>

      {lines(doc.salutation) && <p className="mt-6 font-medium">{doc.salutation}</p>}

      <div className={`mt-4 ${lc.bodyGap} ${rtl ? "text-right" : "text-left"}`}>
        {(doc.body || []).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
        {(doc.bullets || []).length > 0 && (
          <ul className={`list-disc space-y-1.5 ${rtl ? "pr-6" : "pl-6"}`}>
            {doc.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        )}
      </div>

      {lines(doc.closing) && (
        <p className={`mt-8 ${rtl ? "text-right" : "text-left"}`}>{doc.closing}</p>
      )}
      {(lines(doc.signature_name) || lines(doc.signature_role)) && (
        <div className={`mt-10 ${rtl ? "text-left" : "text-right"}`}>
          {lines(doc.signature_name) && <p className="font-semibold">{doc.signature_name}</p>}
          {lines(doc.signature_role) && <p className="text-sm text-zinc-600">{doc.signature_role}</p>}
        </div>
      )}
      {lines(doc.cc_line) && (
        <p className={`mt-8 text-xs text-zinc-500 ${rtl ? "text-right" : "text-left"}`}>
          {rtl ? doc.cc_line : `CC: ${doc.cc_line}`}
        </p>
      )}
    </div>
  );
}
