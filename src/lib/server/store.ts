import type {
  ComposeChatMessage,
  ComposeIntake,
  DocumentArtifact,
  LiveDocument,
  SavedTemplateRecord,
  TeacherMemoryProfile,
} from "@/lib/api";
import type { Batch, ExamPaperExtraction, MemoryEntry } from "@/lib/types";

export interface ServerComposeSession {
  id: string;
  institution_id: string;
  title: string;
  language: string;
  mode: string;
  paper: ExamPaperExtraction | null;
  document: LiveDocument | null;
  intake: ComposeIntake | null;
  messages: ComposeChatMessage[];
  template_picked?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServerComposeFile {
  id: string;
  institution_id: string;
  session_id: string;
  filename: string;
  pages: number;
  contentBase64: string;
  mime: string;
}

export interface ServerBatch extends Batch {
  institution_id: string;
  extractions: Record<string, any>;
}

export interface ServerJob {
  job_id: string;
  batch_id: string;
  status: "running" | "done" | "error" | "cancelled";
  cancelled: boolean;
  events: Array<Record<string, any>>;
}

export interface ServerGoogleCreds {
  connected: boolean;
  access_token?: string;
  refresh_token?: string;
  expires_at?: string | null;
}

export interface TopicRadarCacheEntry {
  status: string;
  videos: Array<{ kind: string; title: string; url: string; excerpt?: string }>;
  pdfs: Array<{ kind: string; title: string; url: string; excerpt?: string }>;
  queries: string[];
  cachedAt: number;
}

interface QuillBytesStore {
  sessions: Map<string, ServerComposeSession>;
  files: Map<string, ServerComposeFile>;
  teacherMemory: Map<string, TeacherMemoryProfile>;
  savedTemplates: Map<string, SavedTemplateRecord[]>;
  memories: Map<string, MemoryEntry[]>;
  batches: Map<string, ServerBatch>;
  jobs: Map<string, ServerJob>;
  storageBlobs: Map<string, { bytes: Buffer; mime: string }>;
  googleCreds: Map<string, ServerGoogleCreds>;
  topicRadarCache: Map<string, TopicRadarCacheEntry>;
}

const g = globalThis as unknown as { __quillBytesStore?: QuillBytesStore };

if (!g.__quillBytesStore) {
  g.__quillBytesStore = {
    sessions: new Map(),
    files: new Map(),
    teacherMemory: new Map(),
    savedTemplates: new Map(),
    memories: new Map(),
    batches: new Map(),
    jobs: new Map(),
    storageBlobs: new Map(),
    googleCreds: new Map(),
    topicRadarCache: new Map(),
  };
} else if (!g.__quillBytesStore.topicRadarCache) {
  g.__quillBytesStore.topicRadarCache = new Map();
}

export const store: QuillBytesStore = g.__quillBytesStore;

export function getInstitutionId(req: Request): string {
  return (req.headers.get("x-institution-id") || "default-institution").trim() || "default-institution";
}

export function newId(prefix = ""): string {
  const id = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}${id}` : id;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function isDocumentArtifact(d: LiveDocument | null | undefined): d is DocumentArtifact {
  return !!d && (d as DocumentArtifact).kind === "html" && typeof (d as DocumentArtifact).html === "string";
}
