import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const creds = store.googleCreds.get(institutionId);
  return NextResponse.json({
    connected: Boolean(creds?.connected && creds?.access_token),
    oauth_configured: false,
    expires_at: creds?.expires_at || null,
    has_refresh: Boolean(creds?.refresh_token),
  });
}
