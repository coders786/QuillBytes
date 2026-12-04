import { NextResponse } from "next/server";
import { getOnboardingStatus } from "@/lib/server/onboarding";
import { getInstitutionId } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  return NextResponse.json(getOnboardingStatus(institutionId));
}
