"use client";

import { useMemo, useState } from "react";
import { FileText, PenLine, BookOpen, StickyNote, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  isRtlText,
  looksLikeHtmlDoc,
  sanitizePaperHtml,
} from "@/lib/sonar/templates";
import type { DocMeta } from "@/lib/sonar/types";

const KIND_ICON: Record<string, typeof FileText> = {
  paper: FileText,
  worksheet: PenLine,
  letter: BookOpen,
  notes: StickyNote,
};

export function PapersTab({
  documents,
  onOpenDoc,
}: {
  documents: DocMeta[];
  onOpenDoc: (id: string) => void;
}) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((d) => d.title.toLowerCase().includes(q));
  }, [documents, query]);

  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-4">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Papers talash karein..."
          className="min-h-12 pl-10 text-base"
          aria-label="Papers search karein"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-10 text-center">
          <FileText className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden />
          <p className="mt-3 font-semibold">
            {documents.length === 0 ? "Abhi koi paper nahi" : "Kuch nahi mila"}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {documents.length === 0
              ? "Chat mein ya Golu Live se boliye — jo paper bana, yahan save hoga."
              : "Doosre lafz se search karein."}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.map((d) => {
            const Icon = KIND_ICON[d.kind] ?? FileText;
            return (
              <li key={d.id}>
                <button
                  onClick={() => onOpenDoc(d.id)}
                  className="flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left transition hover:border-emerald-600/60 hover:bg-accent"
                  aria-label={`Kholein: ${d.title}`}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-neutral-900">
                    <Icon className="h-5 w-5 text-white" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{d.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {d.kind} · v{d.version} ·{" "}
                      {new Date(d.updatedAt).toLocaleDateString()}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                    Kholein
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function PaperViewer({
  doc,
  onClose,
}: {
  doc: { id: string; title: string; kind: string; version: number; content: string } | null;
  onClose: () => void;
}) {
  if (!doc) return null;
  const isHtmlDoc = looksLikeHtmlDoc(doc.content);

  const print = () => {
    const w = window.open("", "_blank");
    if (!w) return;
    if (isHtmlDoc) {
      /* The paper fragment is self-contained (inline styles) — print it as-is. */
      w.document.write(
        `<!doctype html><html><head><meta charset="utf-8"><title>${doc.title
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")}</title><style>
          body{margin:0;background:#ffffff;font-family:Georgia,'Traditional Arabic',serif;}
          @page{margin:14mm;}
        </style></head><body>${sanitizePaperHtml(doc.content)}</body></html>`
      );
    } else {
      w.document.write(
        `<html><head><title>${doc.title}</title><style>
        body{font-family:Georgia,serif;max-width:720px;margin:40px auto;padding:0 24px;line-height:1.5;}
        pre{white-space:pre-wrap;font-family:inherit;font-size:15px;}
        h1{font-size:20px;border-bottom:2px solid #222;padding-bottom:8px;}
      </style></head><body>
      <h1>${doc.title}</h1><pre>${doc.content
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</pre>
      </body></html>`
      );
    }
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/50 p-0 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Paper: ${doc?.title ?? ""}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col bg-background md:mx-auto md:max-w-2xl md:rounded-2xl md:border md:shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold">{doc?.title}</h2>
            <p className="text-xs text-muted-foreground">
              {doc?.kind} · v{doc?.version} · A4 print ready
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="lg"
              onClick={print}
              className="min-h-12 px-4 font-semibold"
            >
              Print
            </Button>
            <Button
              variant="outline"
              size="lg"
              asChild
              className="min-h-12 px-3 font-semibold"
            >
              <a
                href={`/api/documents/${doc.id}/export?format=txt`}
                download
                aria-label={`TXT download: ${doc.title}`}
                data-testid="export-txt"
              >
                TXT
              </a>
            </Button>
            <Button
              variant="outline"
              size="lg"
              asChild
              className="min-h-12 px-3 font-semibold"
            >
              <a
                href={`/api/documents/${doc.id}/export?format=docx`}
                download
                aria-label={`DOCX download: ${doc.title}`}
                data-testid="export-docx"
              >
                DOCX
              </a>
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={onClose}
              aria-label="Band karein"
              className="min-h-12 px-4 font-semibold"
            >
              Band
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto live-scroll px-3 py-4 sm:px-5">
          {doc && isHtmlDoc ? (
            /* THE MODEL-PAPER SHEET — the paper's own layout, mounted on the
               app's card token (no grey, no offset: white sheet on token bg). */
            <div
              className="mx-auto max-w-[720px] overflow-hidden rounded-xl border bg-card shadow-sm"
              data-testid="paper-html-sheet"
              dangerouslySetInnerHTML={{
                __html: sanitizePaperHtml(doc.content),
              }}
            />
          ) : (
            <pre
              dir="auto"
              className={`whitespace-pre-wrap font-sans text-[17px] leading-relaxed md:text-base ${
                isRtlText(doc?.content ?? "") ? "font-urdu" : ""
              }`}
            >
              {doc?.content}
            </pre>
          )}
        </div>
        <footer className="border-t px-4 py-2 text-center text-xs text-muted-foreground">
          Jo aap dekh rahe hain wahi print hoga.
        </footer>
      </div>
    </div>
  );
}
