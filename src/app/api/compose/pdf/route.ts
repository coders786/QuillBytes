import { NextResponse } from "next/server";
import {
  renderHtmlToPdfBuffer,
  sanitizePdfFilename,
} from "@/lib/server/pdfGenerator";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => null)) as {
      html?: unknown;
      title?: unknown;
    } | null;
    const html = typeof body?.html === "string" ? body.html : "";
    const title = typeof body?.title === "string" ? body.title : "document";

    if (html.trim().length < 20) {
      return NextResponse.json(
        { detail: "Document content is too short to export." },
        { status: 400 }
      );
    }
    if (html.length > 3_000_000) {
      return NextResponse.json(
        { detail: "Document is too large for direct PDF conversion." },
        { status: 413 }
      );
    }

    const pdf = await renderHtmlToPdfBuffer(html, title);
    const filename = sanitizePdfFilename(title);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "PDF rendering failed";
    return NextResponse.json(
      { detail: `Vector PDF export unavailable: ${message}` },
      { status: 503 }
    );
  }
}
