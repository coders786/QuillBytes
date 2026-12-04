import { NextResponse } from "next/server";
import { getOrCreateTeacherProfile } from "@/lib/server/onboarding";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const profile = getOrCreateTeacherProfile(institutionId);
  return NextResponse.json({
    profile,
    durable: false,
    digest_chars: JSON.stringify(profile).length,
  });
}

export async function PUT(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = await req.json().catch(() => ({})) as {
    school_name?: string;
    teacher_name?: string;
    reset?: boolean;
  };
  if (body.reset) {
    store.teacherMemory.delete(institutionId);
  }
  const profile = getOrCreateTeacherProfile(institutionId);
  if (typeof body.school_name === "string") {
    profile.school_name = body.school_name.trim().slice(0, 120);
  }
  if (typeof body.teacher_name === "string") {
    profile.teacher_name = body.teacher_name.trim().slice(0, 80);
  }
  profile.updated_at = nowIso();
  return NextResponse.json({ profile, durable: false });
}

export async function DELETE(req: Request) {
  const institutionId = getInstitutionId(req);
  store.teacherMemory.delete(institutionId);
  return NextResponse.json({ ok: true });
}
