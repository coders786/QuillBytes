import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { buildDocx, buildTxt, exportFilename } from "@/lib/sonar/exporters";

export const dynamic = "force-dynamic";

/**
 * GET /api/documents/[id]/export?format=txt|docx
 * Downloads the paper as a TXT or DOCX file (the teacher's sharing formats).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const doc = await db.document.findUnique({ where: { id } });
    if (!doc) {
      return NextResponse.json({ error: "Paper nahi mila" }, { status: 404 });
    }
    const format = (new URL(req.url).searchParams.get("format") ?? "").toLowerCase();

    if (format === "txt") {
      const text = buildTxt(doc.title, doc.content);
      const name = exportFilename(doc.title, "txt");
      return new Response(text, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${name.utf8}`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (format === "docx") {
      const buf = await buildDocx(doc.title, doc.content);
      const name = exportFilename(doc.title, "docx");
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${name.utf8}`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json(
      { error: "Format sirf txt ya docx ho sakta hai" },
      { status: 400 }
    );
  } catch (e) {
    console.error("[api/documents/:id/export] failed", e);
    return NextResponse.json({ error: "Export fail hua" }, { status: 500 });
  }
}
