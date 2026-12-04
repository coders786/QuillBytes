import { NextResponse } from "next/server";
import { restartOnboardingFlow } from "@/lib/server/onboarding";
import { getInstitutionId } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  return NextResponse.json(restartOnboardingFlow(institutionId));
}
