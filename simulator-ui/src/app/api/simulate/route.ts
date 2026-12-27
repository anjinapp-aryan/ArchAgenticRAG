import {
  CHAT_SIMULATE_MAX_BODY_BYTES,
  checkBffRateLimit,
  proxyBackendResponse,
  readBoundedJsonBody,
  validateOriginIfPresent,
} from "@/lib/bff-security";

export const maxDuration = 90;

export async function POST(req: Request) {
  const originError = validateOriginIfPresent(req);
  if (originError) return originError;

  const rateLimitError = checkBffRateLimit(req, "simulate", 20);
  if (rateLimitError) return rateLimitError;

  const bodyResult = await readBoundedJsonBody(req, CHAT_SIMULATE_MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  return proxyBackendResponse(
    "/api/simulate",
    {
      method: "POST",
      body: JSON.stringify(bodyResult.data),
      reqSignal: req.signal,
    },
    65_000,
    "Simulator API"
  );
}
