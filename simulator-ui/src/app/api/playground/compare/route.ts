import { NextResponse } from "next/server";
import {
  PLAYGROUND_MAX_BODY_BYTES,
  checkBffRateLimit,
  proxyBackendResponse,
  readBoundedJsonBody,
  validateOriginIfPresent,
} from "@/lib/bff-security";

export const maxDuration = 300;

export async function POST(req: Request) {
  const originError = validateOriginIfPresent(req);
  if (originError) return originError;

  const rateLimitError = checkBffRateLimit(req, "playground-compare", 6);
  if (rateLimitError) return rateLimitError;

  const bodyResult = await readBoundedJsonBody(req, PLAYGROUND_MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const payload = bodyResult.data;
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !Array.isArray((payload as Record<string, unknown>).strategies) ||
    (payload as { strategies: unknown[] }).strategies.length === 0 ||
    (payload as { strategies: unknown[] }).strategies.length > 5
  ) {
    return NextResponse.json(
      { detail: "strategies must be a non-empty array with at most 5 items." },
      { status: 400 }
    );
  }

  return proxyBackendResponse(
    "/api/playground/compare",
    {
      method: "POST",
      body: JSON.stringify(payload),
      reqSignal: req.signal,
    },
    285_000,
    "Playground API"
  );
}
