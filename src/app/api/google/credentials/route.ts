import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = (await req.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
  };
  const accessToken = (body.access_token || "").trim();
  if (!accessToken) {
    return NextResponse.json({ detail: "Access token required" }, { status: 422 });
  }
  store.googleCreds.set(institutionId, {
    connected: true,
    access_token: accessToken,
    refresh_token: body.refresh_token,
    expires_at: null,
  });
  return NextResponse.json({
    connected: true,
    oauth_configured: false,
    expires_at: null,
    has_refresh: Boolean(body.refresh_token),
  });
}

export async function DELETE(req: Request) {
  const institutionId = getInstitutionId(req);
  store.googleCreds.delete(institutionId);
  return NextResponse.json({
    connected: false,
    oauth_configured: false,
    expires_at: null,
    has_refresh: false,
  });
}
