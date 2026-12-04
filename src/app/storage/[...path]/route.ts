import { NextResponse } from "next/server";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  const key = (path || []).join("/");
  const blob = store.storageBlobs.get(key);
  if (!blob) {
    return NextResponse.json({ detail: "Artifact not found" }, { status: 404 });
  }
  return new Response(new Uint8Array(blob.bytes), {
    headers: {
      "Content-Type": blob.mime || "application/octet-stream",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
