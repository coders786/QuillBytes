import { NextResponse } from "next/server";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  const { fileId } = await context.params;
  const f = store.files.get(fileId);
  if (!f) {
    return NextResponse.json(
      { detail: "That file isn't available right now — produce it again in the chat." },
      { status: 404 }
    );
  }
  const bytes = Buffer.from(f.contentBase64, "base64");
  return new Response(bytes, {
    headers: {
      "Content-Type": f.mime || "application/pdf",
      "Content-Disposition": `attachment; filename="${f.filename}"`,
    },
  });
}
