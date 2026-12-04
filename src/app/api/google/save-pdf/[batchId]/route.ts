import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";
import {
  escapeHtmlText,
  renderHtmlToPdfBuffer,
  sanitizePdfFilename,
} from "@/lib/server/pdfGenerator";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json(
      { saved: false, error: "Batch document not found on this server instance." },
      { status: 404 }
    );
  }

  const creds = store.googleCreds.get(institutionId);
  const token = creds?.access_token?.trim();
  if (!token) {
    return NextResponse.json(
      {
        saved: false,
        error:
          "Google Drive is not connected. Please connect your Google account or paste an access token with drive.file scope in the Google Docs panel.",
      },
      { status: 400 }
    );
  }

  const title = sanitizePdfFilename(batch.title || `quillbytes-${batchId}`);

  try {
    const ordered = [...batch.pages]
      .sort((a, b) => a.sequence_order - b.sequence_order)
      .map((p) => batch.extractions[p.id]?.structured_data || null)
      .filter(Boolean);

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

    const pdfBuffer = await renderHtmlToPdfBuffer(html, batch.title);

    // Upload directly to Google Drive via multipart
    const metadata = {
      name: `${title}.pdf`,
      mimeType: "application/pdf",
    };

    const boundary = "-------314159265358979323846";
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    const multipartRequestBody = Buffer.concat([
      Buffer.from(
        delimiter +
          "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
          JSON.stringify(metadata) +
          delimiter +
          "Content-Type: application/pdf\r\n\r\n"
      ),
      pdfBuffer,
      Buffer.from(closeDelimiter),
    ]);

    const uploadRes = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body: multipartRequestBody,
      }
    );

    if (!uploadRes.ok) {
      const errJson = await uploadRes.json().catch(() => ({}));
      const msg = errJson?.error?.message || `Google Drive upload failed with status ${uploadRes.status}`;
      return NextResponse.json({ saved: false, error: msg }, { status: 400 });
    }

    const driveFile = (await uploadRes.json()) as { id: string; webViewLink?: string };

    return NextResponse.json({
      saved: true,
      file_id: driveFile.id,
      url: driveFile.webViewLink || `https://drive.google.com/file/d/${driveFile.id}/view`,
      page_size: "A4",
      batch_id: batchId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { saved: false, error: err?.message || "Failed to render and upload PDF to Google Drive." },
      { status: 500 }
    );
  }
}
