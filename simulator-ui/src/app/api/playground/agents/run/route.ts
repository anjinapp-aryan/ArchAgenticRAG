import {
  PLAYGROUND_MAX_BODY_BYTES,
  checkBffRateLimit,
  extractSafeExecutionHeaders,
  proxyBackendResponse,
  readBoundedJsonBody,
  validateOriginIfPresent,
} from "@/lib/bff-security";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originError = validateOriginIfPresent(req);
  if (originError) return originError;

  const rateLimitError = checkBffRateLimit(req, "playground-agents-run", 20);
  if (rateLimitError) return rateLimitError;

  const bodyResult = await readBoundedJsonBody(req, PLAYGROUND_MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  return proxyBackendResponse(
    "/api/playground/agents/run",
    {
      method: "POST",
      headers: extractSafeExecutionHeaders(req),
      body: JSON.stringify(bodyResult.data),
      reqSignal: req.signal,
    },
    190_000,
    "Playground API"
  );
}
