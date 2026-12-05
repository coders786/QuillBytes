import { GET as getLiveCapabilities } from "../../live/capabilities/route";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return getLiveCapabilities(req);
}
