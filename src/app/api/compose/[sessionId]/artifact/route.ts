import { NextResponse } from "next/server";
import type { LiveDocument } from "@/lib/api";
import type { ExamPaperExtraction } from "@/lib/types";
import { sessionToOut } from "@/lib/server/ai/orchestratorWorkflow";
import { getInstitutionId, isDocumentArtifact, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Compose session not found on this server instance" }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    paper?: ExamPaperExtraction | null;
    document?: LiveDocument | null;
    html?: string;
    note?: string;
  };

  if (body.paper !== undefined && body.paper !== null) {
    s.paper = body.paper;
  } else if (body.document !== undefined && body.document !== null) {
    s.document = body.document;
  } else if (typeof body.html === "string" && body.html.trim()) {
    if (isDocumentArtifact(s.document)) {
      const nextV = (s.document.versions?.length || 0) + 1;
      s.document = {
        ...s.document,
        html: body.html,
        current: nextV,
        versions: [
          ...(s.document.versions || []),
          {
            v: nextV,
            note: body.note || "In-app edit",
            origin: "direct",
            at: nowIso(),
            html: body.html,
          },
        ].slice(-8),
      };
    } else {
      s.document = {
        kind: "html",
        doc_id: "doc_1",
        title: s.title || "Document",
        html: body.html,
        current: 1,
        versions: [{ v: 1, note: body.note || "In-app edit", origin: "direct", at: nowIso(), html: body.html }],
      };
    }
  }

  s.updated_at = nowIso();
  return NextResponse.json(sessionToOut(s));
}
