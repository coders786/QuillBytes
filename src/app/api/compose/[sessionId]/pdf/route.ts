import { NextResponse } from "next/server";
import { getInstitutionId, isDocumentArtifact, store } from "@/lib/server/store";
import {
  buildStructuredPaperHtml,
  renderHtmlToPdfBuffer,
  sanitizePdfFilename,
} from "@/lib/server/pdfGenerator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Session not found" }, { status: 404 });
  }

  const filename = sanitizePdfFilename(s.title || "document");
  let html: string | null = null;
  if (isDocumentArtifact(s.document)) {
    html = s.document.html;
  } else if (s.paper && typeof s.paper === "object") {
    html = buildStructuredPaperHtml(s.paper as unknown as Record<string, unknown>, s.title);
  }

  if (!html) {
    return NextResponse.json(
      { detail: "This session does not have a printable document yet." },
      { status: 404 }
    );
  }

  try {
    const pdf = await renderHtmlToPdfBuffer(html, s.title);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}.html"`,
      },
    });
  }
}

