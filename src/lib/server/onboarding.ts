import type { OnboardingOption, OnboardingQuestion, TeacherMemoryProfile } from "@/lib/api";
import { store } from "./store";

const WIZARD_ROLES: OnboardingOption[] = [
  { value: "school_teacher", label: "School teacher hoon" },
  { value: "academy_ustad", label: "Academy / tuition parhata hoon" },
  { value: "home_tutor", label: "Parent / ghar par tuition" },
  { value: "student", label: "Student hoon" },
];

const MEDIUMS: OnboardingOption[] = [
  { value: "english", label: "English medium" },
  { value: "urdu", label: "Urdu medium" },
  { value: "sindhi", label: "Sindhi medium" },
];

interface OnboardingNode {
  id: "who" | "setup";
  field: keyof TeacherMemoryProfile;
  prompt: string;
  hint: string;
  kind: "single" | "setup";
  options: OnboardingOption[];
}

const NODES: OnboardingNode[] = [
  {
    id: "who",
    field: "role",
    prompt: "Aap kaun hain?",
    hint: "Quill isi hisaab se aap ki har document tayyar karega.",
    kind: "single",
    options: WIZARD_ROLES,
  },
  {
    id: "setup",
    field: "medium",
    prompt: "Default medium aur school ka naam?",
    hint: "Papers isi zubaan mein banenge (English / Urdu / Sindhi) — school ka naam documents par chapta hai. Dono optional hain.",
    kind: "setup",
    options: MEDIUMS,
  },
];

export function getOrCreateTeacherProfile(institutionId: string): TeacherMemoryProfile {
  let profile = store.teacherMemory.get(institutionId);
  if (!profile) {
    profile = {
      subjects: [],
      topics_recent: [],
      recent_papers: [],
      onboarding: { done: false, skipped: false, answered: [] },
      updated_at: null,
    };
    store.teacherMemory.set(institutionId, profile);
  }
  return profile;
}

function isAnswered(profile: TeacherMemoryProfile, node: OnboardingNode): boolean {
  const answered = profile.onboarding?.answered || [];
  if (answered.includes(node.id)) return true;
  const val = profile[node.field];
  return Boolean(typeof val === "string" && val.trim());
}

function firstQuestion(profile: TeacherMemoryProfile): OnboardingNode | null {
  for (const n of NODES) {
    if (!isAnswered(profile, n)) return n;
  }
  return null;
}

function questionOut(profile: TeacherMemoryProfile, node: OnboardingNode): OnboardingQuestion {
  const total = NODES.length;
  const answeredCount = NODES.filter((n) => isAnswered(profile, n)).length;
  return {
    id: node.id,
    prompt: node.prompt,
    hint: node.hint,
    kind: node.kind,
    options: node.options,
    step: Math.min(total, answeredCount + 1),
    total,
  };
}

function alreadyTeaching(profile: TeacherMemoryProfile): boolean {
  const ob = profile.onboarding || {};
  if (ob.done || ob.skipped) return true;
  if (ob.redo) return false;
  if (profile.recent_papers && profile.recent_papers.length > 0) return true;
  if (profile.class_level && profile.subjects && profile.subjects.length > 0) return true;
  return false;
}

export function getOnboardingStatus(institutionId: string) {
  const profile = getOrCreateTeacherProfile(institutionId);
  if (alreadyTeaching(profile)) {
    return {
      done: true,
      skipped: Boolean(profile.onboarding?.skipped),
      question: null,
      profile,
      durable: false,
    };
  }
  const node = firstQuestion(profile);
  if (!node) {
    profile.onboarding = { ...(profile.onboarding || {}), done: true, redo: false };
    profile.updated_at = new Date().toISOString();
    return { done: true, skipped: false, question: null, profile, durable: false };
  }
  return {
    done: false,
    skipped: false,
    question: questionOut(profile, node),
    profile,
    durable: false,
  };
}

export function answerOnboardingStep(
  institutionId: string,
  questionId: string,
  value: unknown
) {
  const profile = getOrCreateTeacherProfile(institutionId);
  const node = NODES.find((n) => n.id === (questionId || "").trim());
  if (!node) {
    return { ...getOnboardingStatus(institutionId), saved: false };
  }

  const answered = new Set(profile.onboarding?.answered || []);
  if (node.kind === "setup") {
    if (value && typeof value === "object") {
      const obj = value as Record<string, unknown>;
      const medium = String(obj.medium || "").trim();
      if (MEDIUMS.some((m) => m.value === medium)) {
        profile.medium = medium;
      }
      const school = String(obj.school_name || "").trim().slice(0, 200);
      if (school) {
        profile.school_name = school;
      }
    }
    answered.add(node.id);
  } else {
    const raw = String(value || "").trim();
    if (raw) {
      profile.role = raw;
      answered.add(node.id);
    }
  }

  profile.onboarding = {
    ...(profile.onboarding || {}),
    answered: Array.from(answered),
  };
  profile.updated_at = new Date().toISOString();

  const nxt = firstQuestion(profile);
  if (!nxt) {
    profile.onboarding.done = true;
    profile.onboarding.redo = false;
    return { done: true, skipped: false, question: null, profile, saved: true };
  }
  return { done: false, skipped: false, question: questionOut(profile, nxt), profile, saved: true };
}

export function skipOnboardingFlow(institutionId: string) {
  const profile = getOrCreateTeacherProfile(institutionId);
  profile.onboarding = { ...(profile.onboarding || {}), skipped: true, redo: false };
  profile.updated_at = new Date().toISOString();
  return { done: true, skipped: true, question: null, profile };
}

export function backOnboardingFlow(institutionId: string) {
  const profile = getOrCreateTeacherProfile(institutionId);
  const answered = [...(profile.onboarding?.answered || [])];
  if (answered.length > 0) {
    const lastId = answered.pop();
    if (lastId === "who") delete profile.role;
    if (lastId === "setup") {
      delete profile.medium;
    }
    profile.onboarding = {
      ...(profile.onboarding || {}),
      answered,
      done: false,
      skipped: false,
    };
    profile.updated_at = new Date().toISOString();
  }
  const node = firstQuestion(profile);
  if (!node) {
    return { done: true, skipped: false, question: null, profile, saved: true };
  }
  return { done: false, skipped: false, question: questionOut(profile, node), profile, saved: true };
}

export function restartOnboardingFlow(institutionId: string) {
  const profile = getOrCreateTeacherProfile(institutionId);
  delete profile.role;
  delete profile.medium;
  profile.onboarding = { done: false, skipped: false, answered: [], redo: true };
  profile.updated_at = new Date().toISOString();
  return {
    done: false,
    skipped: false,
    question: questionOut(profile, NODES[0]),
    profile,
    saved: true,
  };
}
