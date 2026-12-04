import { GET as getLiveCapabilities } from "../../live/capabilities/route";

export const dynamic = "force-dynamic";

export async function GET() {
  return getLiveCapabilities();
}
