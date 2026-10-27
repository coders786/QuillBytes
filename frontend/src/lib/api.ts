import { Batch, MemoryEntry, MemoryCategory } from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";
const DEFAULT_INSTITUTION_ID = "default-institution";

function getHeaders(customHeaders: Record<string, string> = {}) {
  return {
    "x-institution-id": DEFAULT_INSTITUTION_ID,
    ...customHeaders,
  };
}

export async function fetchHealth(): Promise<{ status: string; gemini_model: string }> {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error("Backend offline");
  return res.json();
}

export async function fetchBatches(): Promise<Batch[]> {
  const res = await fetch(`${API_BASE}/batches`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load batches");
  return res.json();
}

export async function fetchBatch(batchId: string): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches/${batchId}`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load batch details");
  return res.json();
}

export async function createBatch(formData: FormData): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches`, {
    method: "POST",
    headers: getHeaders(),
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Upload failed" }));
    throw new Error(err.detail || "Upload failed");
  }
  return res.json();
}

export async function reorderBatchPages(
  batchId: string,
  pageOrders: { page_id: string; sequence_order: number }[]
): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches/${batchId}/reorder`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ pages: pageOrders }),
  });
  if (!res.ok) throw new Error("Failed to save page order");
  return res.json();
}

export async function triggerExtraction(batchId: string): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches/${batchId}/extract`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Extraction trigger failed" }));
    throw new Error(err.detail || "Extraction trigger failed");
  }
  return res.json();
}

export async function fetchPageExtraction(batchId: string, pageId: string) {
  const res = await fetch(`${API_BASE}/batches/${batchId}/pages/${pageId}/extraction`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Extraction not ready for this page");
  return res.json();
}

export async function updateFieldCorrection(
  batchId: string,
  pageId: string,
  payload: {
    field_path: string;
    original_value?: string;
    corrected_value: string;
    promoted_to_memory?: boolean;
    memory_category?: string;
    memory_title?: string;
  }
) {
  const res = await fetch(`${API_BASE}/batches/${batchId}/pages/${pageId}/fields`, {
    method: "PATCH",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to save field correction");
  return res.json();
}

export async function approveBatch(batchId: string): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches/${batchId}/approve`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to approve batch");
  return res.json();
}

export async function generateBatchPdf(batchId: string): Promise<Batch> {
  const res = await fetch(`${API_BASE}/batches/${batchId}/pdf`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to generate PDF");
  return res.json();
}

export async function fetchMemories(search?: string, category?: string): Promise<MemoryEntry[]> {
  const params = new URLSearchParams();
  if (search) params.append("search", search);
  if (category && category !== "all") params.append("category", category);

  const res = await fetch(`${API_BASE}/memory?${params.toString()}`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load institutional memory");
  return res.json();
}

export async function createMemory(payload: {
  category: MemoryCategory;
  title: string;
  key_pattern: string;
  canonical_value: string;
  context_guidance?: string;
}): Promise<MemoryEntry> {
  const res = await fetch(`${API_BASE}/memory`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to create memory rule");
  return res.json();
}

export async function updateMemory(
  id: string,
  payload: Partial<MemoryEntry>
): Promise<MemoryEntry> {
  const res = await fetch(`${API_BASE}/memory/${id}`, {
    method: "PATCH",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to update memory rule");
  return res.json();
}

export async function toggleMemoryActive(id: string): Promise<MemoryEntry> {
  const res = await fetch(`${API_BASE}/memory/${id}/toggle`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to toggle memory rule");
  return res.json();
}

export async function deleteMemory(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/memory/${id}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to delete memory rule");
}
