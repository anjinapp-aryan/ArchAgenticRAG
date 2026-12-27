import { checkBffRateLimit, proxyBackendResponse } from "@/lib/bff-security";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const rateLimitError = checkBffRateLimit(req, "playground-agents-list", 60);
  if (rateLimitError) return rateLimitError;

  return proxyBackendResponse(
    "/api/playground/agents",
    { method: "GET", reqSignal: req.signal },
    30_000,
    "Playground API"
  );
}
