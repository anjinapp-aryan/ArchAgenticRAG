import { NextResponse } from "next/server";
import {
  CHAT_SIMULATE_MAX_BODY_BYTES,
  backendTimeoutResponse,
  backendUnreachableResponse,
  checkBffRateLimit,
  createAguiToVercelDataStream,
  fetchBackend,
  pipeAguiSseStream,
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
export const dynamic = "force-dynamic";

function buildPlaygroundStreamPayload(
  payload: Record<string, unknown>,
  query: string
): Record<string, unknown> {
  const modelConfig =
    payload.modelConfig && typeof payload.modelConfig === "object"
      ? (payload.modelConfig as Record<string, unknown>)
      : {};
  const system =
    typeof payload.system === "string" && payload.system.trim().length > 0
      ? payload.system.slice(0, 100_000)
      : undefined;

  const body: Record<string, unknown> = {
    query: query.slice(0, 2000),
    strategy:
      typeof payload.strategy === "string" &&
      ["naive", "advanced", "modular", "graph", "agentic"].includes(
        payload.strategy
      )
        ? payload.strategy
        : "naive",
    corpus_mode: system ? "custom" : "demo_peps",
  };
  if (system) {
    body.document_text = system;
  }
  if (
    typeof payload.corpus_mode === "string" &&
    ["demo_peps", "all_peps", "custom", "qdrant"].includes(payload.corpus_mode)
  ) {
    body.corpus_mode = payload.corpus_mode;
  }
  if (typeof payload.provider === "string" && payload.provider.trim()) {
    body.provider = payload.provider.trim();
  }
  if (typeof payload.model === "string" && payload.model.trim()) {
    body.model = payload.model.trim();
  }
  if (typeof payload.top_k === "number" && Number.isFinite(payload.top_k)) {
    body.top_k = Math.min(12, Math.max(1, Math.round(payload.top_k)));
  }
  if (
    typeof modelConfig.temperature === "number" &&
    Number.isFinite(modelConfig.temperature)
  ) {
    body.temperature = Math.min(1.5, Math.max(0, modelConfig.temperature));
  }
  if (
    typeof modelConfig.maxTokens === "number" &&
    Number.isFinite(modelConfig.maxTokens)
  ) {
    body.max_tokens = Math.min(
      2048,
      Math.max(32, Math.round(modelConfig.maxTokens))
    );
  }
  return body;
}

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

  const record = payload as Record<string, unknown>;
  const wantsAguiSse =
    (req.headers.get("accept") || "")
      .toLowerCase()
      .includes("text/event-stream") || record.stream === "agui";

  if (wantsAguiSse) {
    const streamReq = buildPlaygroundStreamPayload(record, extracted.query);
    const result = await fetchBackend(
      "/api/playground/stream",
      {
        method: "POST",
        headers: { Accept: "text/event-stream" },
        body: JSON.stringify(streamReq),
        reqSignal: req.signal,
      },
      85_000,
      "Playground API"
    );
    if (!result.ok) return result.response;
    const upstream = result.response;
    if (!upstream.ok) {
      const headers: Record<string, string> = {
        "Content-Type":
          upstream.headers.get("content-type") || "application/json",
      };
      const retryAfter = upstream.headers.get("retry-after");
      if (retryAfter) headers["Retry-After"] = retryAfter;
      const text = await upstream.text().catch(() => "");
      return new NextResponse(text, { status: upstream.status, headers });
    }
    if (!upstream.body) return backendUnreachableResponse("Playground API");
    return new Response(pipeAguiSseStream(upstream.body, req.signal), {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  const upstreamBody = extracted.isUseChat
    ? buildUseChatUpstreamPayload(record, extracted.query)
    : buildDirectChatUpstreamPayload(record, extracted.query);

  let result = await fetchBackend(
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

  let upstream = result.response;
  // When deployed against the primary Playground backend (no /api/simulate),
  // stream incrementally from AG-UI /api/playground/stream instead of failing 404.
  if (upstream.status === 404 && extracted.isUseChat) {
    const pgPayload = buildPlaygroundStreamPayload(record, extracted.query);
    result = await fetchBackend(
      "/api/playground/stream",
      {
        method: "POST",
        headers: { Accept: "text/event-stream" },
        body: JSON.stringify(pgPayload),
        reqSignal: req.signal,
      },
      85_000,
      "Playground API"
    );
    if (!result.ok) return result.response;
    upstream = result.response;
  }

  const contentType =
    upstream.headers.get("content-type") || "application/json";

  if (
    upstream.ok &&
    upstream.body &&
    contentType.toLowerCase().includes("text/event-stream")
  ) {
    if (extracted.isUseChat) {
      const converted = createAguiToVercelDataStream(upstream.body, req.signal);
      return new Response(converted, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Vercel-AI-Data-Stream": "v1",
        },
      });
    }
    return new Response(pipeAguiSseStream(upstream.body, req.signal), {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  let text: string;
  try {
    text = await upstream.text();
  } catch (err) {
    if (req.signal.aborted || isTimeoutError(err)) {
      return backendTimeoutResponse("Simulator API");
    }
    return backendUnreachableResponse("Simulator API");
  }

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

  const passthroughHeaders: Record<string, string> = {
    "Content-Type": contentType,
  };
  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter) {
    passthroughHeaders["Retry-After"] = retryAfter;
  }
  return new NextResponse(text, {
    status: upstream.status,
    headers: passthroughHeaders,
  });
}
