import { NextResponse } from "next/server";
import {
  CHAT_SIMULATE_MAX_BODY_BYTES,
  backendTimeoutResponse,
  backendUnreachableResponse,
  checkBffRateLimit,
  fetchBackend,
  readBoundedJsonBody,
  validateOriginIfPresent,
} from "@/lib/bff-security";
import {
  buildDirectChatUpstreamPayload,
  buildUseChatUpstreamPayload,
  extractChatQuery,
  formatVercelDataStreamText,
  isTimeoutError,
} from "@/app/playground/helpers";

export const maxDuration = 90;

export async function POST(req: Request) {
  const originError = validateOriginIfPresent(req);
  if (originError) return originError;

  const rateLimitError = checkBffRateLimit(req, "chat", 20);
  if (rateLimitError) return rateLimitError;

  const bodyResult = await readBoundedJsonBody(req, CHAT_SIMULATE_MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const payload = bodyResult.data;
  const extracted = extractChatQuery(payload);
  if (!extracted.ok) {
    return NextResponse.json({ detail: extracted.error }, { status: 400 });
  }

  const upstreamBody = extracted.isUseChat
    ? buildUseChatUpstreamPayload(
        payload as Record<string, unknown>,
        extracted.query
      )
    : buildDirectChatUpstreamPayload(
        payload as Record<string, unknown>,
        extracted.query
      );

  const result = await fetchBackend(
    "/api/simulate",
    {
      method: "POST",
      body: JSON.stringify(upstreamBody),
      reqSignal: req.signal,
    },
    65_000,
    "Simulator API"
  );
  if (!result.ok) {
    return result.response;
  }

  const upstream = result.response;
  let text: string;
  try {
    text = await upstream.text();
  } catch (err) {
    if (req.signal.aborted || isTimeoutError(err)) {
      return backendTimeoutResponse("Simulator API");
    }
    return backendUnreachableResponse("Simulator API");
  }

  const contentType =
    upstream.headers.get("content-type") || "application/json";

  if (extracted.isUseChat && upstream.ok) {
    let answer: string | null = null;
    try {
      const data = JSON.parse(text) as Record<string, unknown>;
      if (typeof data.answer === "string") {
        answer = data.answer;
      }
    } catch {
      answer = null;
    }
    if (answer === null) {
      return NextResponse.json(
        { detail: "Simulator API returned an unexpected response format." },
        { status: 502 }
      );
    }
    return new NextResponse(formatVercelDataStreamText(answer), {
      status: upstream.status,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Vercel-AI-Data-Stream": "v1",
      },
    });
  }

  return new NextResponse(text, {
    status: upstream.status,
    headers: { "Content-Type": contentType },
  });
}
