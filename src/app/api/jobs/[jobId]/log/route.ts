import { NextResponse } from "next/server";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await context.params;
  const job = store.jobs.get(jobId);
  if (!job) {
    return NextResponse.json({ detail: "Job not found" }, { status: 404 });
  }
  return NextResponse.json({
    job_id: job.job_id,
    status: job.status,
    events: job.events,
  });
}
