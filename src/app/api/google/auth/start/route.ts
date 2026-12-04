import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      {
        detail:
          "Google OAuth is not configured with GOOGLE_CLIENT_ID on this server. You can paste an OAuth access token with Google Docs & Drive scopes in the Google Docs panel directly.",
      },
      { status: 400 }
    );
  }

  const url = new URL(req.url);
  const redirectUri = `${url.origin}/api/google/auth/callback`;
  const scopes = [
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/drive.file",
  ].join(" ");

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
    clientId
  )}&redirect_uri=${encodeURIComponent(
    redirectUri
  )}&response_type=code&scope=${encodeURIComponent(
    scopes
  )}&access_type=offline&prompt=consent`;

  return NextResponse.redirect(authUrl);
}
