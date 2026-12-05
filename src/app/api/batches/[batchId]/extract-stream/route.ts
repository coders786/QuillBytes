import { NextResponse } from "next/server";
import { extractApiKeyFromRequest } from "@/lib/server/ai/models";
import { runBatchOcrWorkflow } from "@/lib/server/ai/ocrWorkflow";
import { getInstitutionId, newId, store, type ServerJob } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const clientKey = extractApiKeyFromRequest(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const url = new URL(req.url);
  const model = url.searchParams.get("model") || "";
  const jobId = newId("job-");
  const job: ServerJob = {
    job_id: jobId,
    batch_id: batchId,
    status: "running",
    cancelled: false,
    events: [{ seq: 1, ts: Date.now() / 1000, type: "status", stage: "queued", message: "Job queued" }],
  };
  store.jobs.set(jobId, job);

  void runBatchOcrWorkflow(batch, job, model, clientKey);

  return NextResponse.json({
    job_id: jobId,
    batch_id: batchId,
    status_url: `/api/jobs/${jobId}/events`,
    log_url: `/api/jobs/${jobId}/log`,
  });
}
