import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json(
    { detail: "Google Docs export is not configured on this deployment." },
    { status: 501 }
  );
}
