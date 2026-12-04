import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { detail: "Google OAuth is not configured on this deployment." },
    { status: 501 }
  );
}
