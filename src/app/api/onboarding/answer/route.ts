import { NextResponse } from "next/server";
import { answerOnboardingStep } from "@/lib/server/onboarding";
import { getInstitutionId } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = await req.json().catch(() => ({})) as {
    question_id?: string;
    value?: unknown;
  };
  return NextResponse.json(
    answerOnboardingStep(institutionId, body.question_id || "", body.value)
  );
}
