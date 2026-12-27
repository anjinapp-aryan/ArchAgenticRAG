import { proxyBackendResponse } from "@/lib/bff-security";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET(req: Request) {
  return proxyBackendResponse(
    "/api/playground/graph/status",
    { method: "GET", reqSignal: req.signal },
    65_000,
    "Playground API"
  );
}
