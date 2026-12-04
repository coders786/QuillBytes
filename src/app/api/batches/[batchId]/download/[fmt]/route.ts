import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";
import {
  escapeHtmlText,
  renderHtmlToPdfBuffer,
  sanitizePdfFilename,
} from "@/lib/server/pdfGenerator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(
  req: Request,
  context: { params: Promise<{ batchId: string; fmt: string }> }
) {
  const { batchId, fmt } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }

  const ordered = [...batch.pages]
    .sort((a, b) => a.sequence_order - b.sequence_order)
    .map((p) => batch.extractions[p.id]?.structured_data || null)
    .filter(Boolean);

  const safeTitle = sanitizePdfFilename(batch.title || `quillbytes-${batchId}`);

  if (fmt === "json") {
    return new Response(JSON.stringify(ordered, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${safeTitle}.json"`,
      },
    });
  }

  if (fmt === "html" || fmt === "pdf") {
    const body = ordered
      .map((sd: any) => {
        const secs = (sd.sections || [])
          .map(
            (s: any) =>
              `<h3>${escapeHtmlText(s.section_title || "")}</h3>` +
              (s.items || [])
                .map((it: any) => `<p>${escapeHtmlText(it.question_text_verbatim || "")}</p>`)
                .join("")
          )
          .join("");
        return `<div class="page"><h2>${escapeHtmlText(sd.header?.exam_title || batch.title)}</h2>${secs}</div>`;
      })
      .join("");
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtmlText(batch.title)}</title><style>@page{size:A4;margin:12mm}.page{page-break-after:always;padding:12mm;box-sizing:border-box;font-family:Georgia,serif;color:#111827;line-height:1.55}.page:last-child{page-break-after:auto}h2{margin:0 0 10px;font-size:15pt;border-bottom:1.5px solid #111827;padding-bottom:4px}h3{margin:12px 0 6px;font-size:12pt}p{margin:0 0 6px;font-size:10.5pt}</style></head><body>${body}</body></html>`;

    if (fmt === "pdf") {
      try {
        const pdf = await renderHtmlToPdfBuffer(html, batch.title);
        return new Response(new Uint8Array(pdf), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${safeTitle}.pdf"`,
            "Cache-Control": "no-store",
          },
        });
      } catch {
        // fallback to HTML if headless Chromium fails
      }
    }

    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeTitle}.html"`,
      },
    });
  }

  return NextResponse.json({ detail: "Unsupported format" }, { status: 400 });
}

