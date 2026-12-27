import { NextResponse } from "next/server";
import { isVercelHosted } from "@/app/config";
import { resolveUpstreamConfig } from "@/lib/llm";

export const PLAYGROUND_MAX_BODY_BYTES = 512 * 1024;
export const CHAT_SIMULATE_MAX_BODY_BYTES = 512 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_KEYS = 5_000;

/**
 * In-memory sliding-window store keyed by `<clientIp>:<bucket>`.
 *
 * Note: In-memory rate limiting in Vercel serverless functions is per-instance
 * (not globally distributed across instances). It provides per-instance burst
 * protection without introducing an external state dependency.
 */
const rateLimitBuckets = new Map<string, number[]>();

export function resetBffRateLimits(): void {
  rateLimitBuckets.clear();
}

function safeUrlHost(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

export function validateOriginIfPresent(req: Request): NextResponse | null {
  if (!isVercelHosted() || req.method.toUpperCase() !== "POST") {
    return null;
  }

  const origin = req.headers.get("origin");
  if (!origin) {
    return null;
  }

  let originHost: string;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return NextResponse.json(
        { detail: "Cross-origin POST requests are not allowed." },
        { status: 403 }
      );
    }
    originHost = parsed.host.toLowerCase();
  } catch {
    return NextResponse.json(
      { detail: "Cross-origin POST requests are not allowed." },
      { status: 403 }
    );
  }

  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const hostHeader = req.headers.get("host")?.trim().toLowerCase();
  const expectedHost = forwardedHost || hostHeader || safeUrlHost(req.url);

  if (!expectedHost || originHost !== expectedHost) {
    return NextResponse.json(
      { detail: "Cross-origin POST requests are not allowed." },
      { status: 403 }
    );
  }

  return null;
}

function concatUint8Arrays(chunks: Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function payloadTooLargeResponse(): NextResponse {
  return NextResponse.json(
    { detail: "Request body exceeds maximum allowed size." },
    { status: 413 }
  );
}

function invalidJsonResponse(): NextResponse {
  return NextResponse.json(
    { detail: "Invalid JSON request body." },
    { status: 400 }
  );
}

export type BoundedJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; response: NextResponse };

export async function readBoundedJsonBody(
  req: Request,
  maxBytes: number = PLAYGROUND_MAX_BODY_BYTES
): Promise<BoundedJsonResult> {
  const contentLengthRaw = req.headers.get("content-length");
  if (contentLengthRaw !== null) {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return { ok: false, response: payloadTooLargeResponse() };
    }
  }

  let rawBytes: Uint8Array;
  if (req.body) {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return { ok: false, response: payloadTooLargeResponse() };
          }
          chunks.push(value);
        }
      }
    } catch {
      return { ok: false, response: invalidJsonResponse() };
    }
    rawBytes = concatUint8Arrays(chunks, totalBytes);
  } else {
    let text = "";
    try {
      text = await req.text();
    } catch {
      return { ok: false, response: invalidJsonResponse() };
    }
    rawBytes = new TextEncoder().encode(text);
    if (rawBytes.byteLength > maxBytes) {
      return { ok: false, response: payloadTooLargeResponse() };
    }
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
  try {
    const data: unknown = JSON.parse(rawText);
    return { ok: true, data };
  } catch {
    return { ok: false, response: invalidJsonResponse() };
  }
}

export function getClientIp(req: Request): string {
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstHop = forwardedFor.split(",")[0]?.trim();
    if (firstHop) return firstHop;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

function resolveEffectiveRateLimit(defaultLimitPerMin: number): number {
  const envRaw = process.env.BFF_RATE_LIMIT_RPM?.trim();
  if (!envRaw) return defaultLimitPerMin;
  const parsed = Number(envRaw);
  if (Number.isInteger(parsed) && parsed >= 1) {
    return parsed;
  }
  return defaultLimitPerMin;
}

export function checkBffRateLimit(
  req: Request,
  bucket: string,
  limitPerMin: number
): NextResponse | null {
  const effectiveLimit = resolveEffectiveRateLimit(limitPerMin);
  const clientIp = getClientIp(req);
  const key = `${clientIp}:${bucket}`;
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;

  if (rateLimitBuckets.size > MAX_RATE_LIMIT_KEYS) {
    rateLimitBuckets.forEach((stamps, k) => {
      if (stamps.length === 0 || stamps[stamps.length - 1] <= cutoff) {
        rateLimitBuckets.delete(k);
      }
    });
  }

  const existing = rateLimitBuckets.get(key) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= effectiveLimit) {
    rateLimitBuckets.set(key, recent);
    const retryAfterSec = Math.max(
      1,
      Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    return NextResponse.json(
      {
        detail:
          "Rate limit exceeded for this endpoint. Please wait before retrying.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSec) },
      }
    );
  }

  recent.push(now);
  rateLimitBuckets.set(key, recent);
  return null;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

export function backendTimeoutResponse(serviceLabel: string): NextResponse {
  return NextResponse.json(
    {
      detail: `${serviceLabel} request timed out. If the hosted backend is waking from a free-tier cold start (~60s), please retry in a moment.`,
    },
    { status: 504 }
  );
}

export function backendUnreachableResponse(serviceLabel: string): NextResponse {
  return NextResponse.json(
    {
      detail: `${serviceLabel} is currently unreachable. If the hosted backend is waking from a free-tier cold start (~60s), please retry shortly.`,
    },
    { status: 502 }
  );
}

export interface FetchBackendInit extends RequestInit {
  reqSignal?: AbortSignal | null;
}

export type FetchBackendResult =
  | { ok: true; response: Response }
  | { ok: false; response: NextResponse };

export async function fetchBackend(
  path: string,
  init: FetchBackendInit = {},
  timeoutMs: number = 65_000,
  serviceLabel: string = "Playground API"
): Promise<FetchBackendResult> {
  const config = resolveUpstreamConfig();
  if (!config.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { detail: config.message, code: config.code },
        { status: 503 }
      ),
    };
  }

  const suffix = path.startsWith("/") ? path : `/${path}`;
  const targetUrl = `${config.baseUrl}${suffix}`;

  const { reqSignal, signal: initSignal, headers: initHeaders, ...restInit } = init;
  const headers = new Headers(initHeaders);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (config.token) {
    headers.set("X-Playground-Token", config.token);
  }

  const callerSignal = reqSignal ?? initSignal ?? null;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    callerSignal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : callerSignal ?? timeoutSignal;

  try {
    const response = await fetch(targetUrl, {
      ...restInit,
      cache: restInit.cache ?? "no-store",
      headers,
      signal,
    });
    return { ok: true, response };
  } catch (err) {
    if (timeoutSignal.aborted || callerSignal?.aborted || isAbortOrTimeoutError(err)) {
      return { ok: false, response: backendTimeoutResponse(serviceLabel) };
    }
    return { ok: false, response: backendUnreachableResponse(serviceLabel) };
  }
}

const SAFE_HEADER_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Extract only allowlisted client-safe execution/idempotency headers.
 * Never forwards caller identity headers (X-User-Id, X-Approver-Id, etc.).
 */
export function extractSafeExecutionHeaders(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const idempotencyKey = (req.headers.get("idempotency-key") ?? "").trim();
  if (SAFE_HEADER_ID_RE.test(idempotencyKey)) {
    out["Idempotency-Key"] = idempotencyKey;
  }
  const executionId = (req.headers.get("x-execution-id") ?? "").trim();
  if (SAFE_HEADER_ID_RE.test(executionId)) {
    out["X-Execution-Id"] = executionId;
  }
  const approvalId = (req.headers.get("x-approval-id") ?? "").trim();
  if (SAFE_HEADER_ID_RE.test(approvalId)) {
    out["X-Approval-Id"] = approvalId;
  }
  const retryFailed = (req.headers.get("x-retry-failed") ?? "").trim().toLowerCase();
  if (retryFailed === "true" || retryFailed === "1" || retryFailed === "yes") {
    out["X-Retry-Failed"] = "true";
  }
  return out;
}

/**
 * Copy non-sensitive execution tracking headers from backend response to BFF response.
 */
export function pickForwardResponseHeaders(
  upstream: Response,
  base: Record<string, string> = {}
): Record<string, string> {
  const out: Record<string, string> = { ...base };
  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter) {
    out["Retry-After"] = retryAfter;
  }
  const executionId = upstream.headers.get("x-execution-id");
  if (executionId) {
    out["X-Execution-Id"] = executionId;
  }
  const replay = upstream.headers.get("x-idempotent-replay");
  if (replay) {
    out["X-Idempotent-Replay"] = replay;
  }
  return out;
}

export async function proxyBackendResponse(
  path: string,
  init: FetchBackendInit = {},
  timeoutMs: number = 65_000,
  serviceLabel: string = "Playground API"
): Promise<NextResponse> {
  const result = await fetchBackend(path, init, timeoutMs, serviceLabel);
  if (!result.ok) {
    return result.response;
  }

  try {
    const text = await result.response.text();
    const responseHeaders = pickForwardResponseHeaders(result.response, {
      "Content-Type":
        result.response.headers.get("content-type") || "application/json",
    });
    return new NextResponse(text, {
      status: result.response.status,
      headers: responseHeaders,
    });
  } catch (err) {
    if (init.reqSignal?.aborted || isAbortOrTimeoutError(err)) {
      return backendTimeoutResponse(serviceLabel);
    }
    return backendUnreachableResponse(serviceLabel);
  }
}

const TERMINAL_EVENT_TYPES = new Set(["RUN_FINISHED", "RUN_ERROR"]);

function parseSseDataPayload(block: string): string | null {
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return dataLines.join("\n");
}

/**
 * Forward an AG-UI SSE stream incrementally without full-response buffering.
 * Ensures malformed events, truncated streams, or disconnects never emit false RUN_FINISHED.
 */
export function pipeAguiSseStream(
  upstreamBody: ReadableStream<Uint8Array>,
  reqSignal?: AbortSignal | null
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEmitted = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let aborted = Boolean(reqSignal?.aborted);

  const encodeRunError = (code: string, message: string): Uint8Array =>
    encoder.encode(
      `data: ${JSON.stringify({
        type: "RUN_ERROR",
        code,
        message,
        timestamp: Date.now(),
      })}\n\n`
    );

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      reader = upstreamBody.getReader();
      const onAbort = () => {
        aborted = true;
        reader?.cancel().catch(() => {});
      };
      reqSignal?.addEventListener("abort", onAbort, { once: true });

      try {
        while (true) {
          if (aborted) {
            if (!terminalEmitted) {
              terminalEmitted = true;
              controller.enqueue(
                encodeRunError("CANCELLED", "Execution cancelled by client.")
              );
            }
            break;
          }
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const rawJson = parseSseDataPayload(frame);
            if (!rawJson) continue;
            let parsed: Record<string, unknown>;
            try {
              parsed = JSON.parse(rawJson) as Record<string, unknown>;
            } catch {
              if (!terminalEmitted) {
                terminalEmitted = true;
                controller.enqueue(
                  encodeRunError(
                    "MALFORMED_EVENT",
                    "Malformed event received from backend."
                  )
                );
              }
              await reader.cancel().catch(() => {});
              return;
            }
            const evType = typeof parsed.type === "string" ? parsed.type : "";
            if (TERMINAL_EVENT_TYPES.has(evType)) {
              if (terminalEmitted) continue;
              terminalEmitted = true;
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(parsed)}\n\n`));
          }
        }

        if (!aborted && buffer.trim()) {
          const rawJson = parseSseDataPayload(buffer);
          if (rawJson) {
            try {
              const parsed = JSON.parse(rawJson) as Record<string, unknown>;
              const evType = typeof parsed.type === "string" ? parsed.type : "";
              if (!TERMINAL_EVENT_TYPES.has(evType) || !terminalEmitted) {
                if (TERMINAL_EVENT_TYPES.has(evType)) terminalEmitted = true;
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify(parsed)}\n\n`)
                );
              }
            } catch {
              if (!terminalEmitted) {
                terminalEmitted = true;
                controller.enqueue(
                  encodeRunError(
                    "MALFORMED_EVENT",
                    "Malformed trailing event received from backend."
                  )
                );
              }
            }
          }
        }

        if (!terminalEmitted) {
          terminalEmitted = true;
          controller.enqueue(
            encodeRunError(
              aborted ? "CANCELLED" : "STREAM_INTERRUPTED",
              aborted
                ? "Execution cancelled by client."
                : "Backend stream closed before completion."
            )
          );
        }
      } catch {
        if (!terminalEmitted) {
          terminalEmitted = true;
          try {
            controller.enqueue(
              encodeRunError(
                aborted ? "CANCELLED" : "STREAM_ERROR",
                aborted
                  ? "Execution cancelled by client."
                  : "Streaming connection interrupted."
              )
            );
          } catch {
            // Stream controller already closed.
          }
        }
      } finally {
        reqSignal?.removeEventListener("abort", onAbort);
        reader?.releaseLock();
        try {
          controller.close();
        } catch {
          // Ignore already-closed stream.
        }
      }
    },
    async cancel() {
      aborted = true;
      await reader?.cancel().catch(() => {});
    },
  });
}

/**
 * Incrementally convert AG-UI SSE events into Vercel AI Data Stream (v1) frames
 * without buffering the full upstream response or masking failures as completions.
 */
export function createAguiToVercelDataStream(
  upstreamBody: ReadableStream<Uint8Array>,
  reqSignal?: AbortSignal | null
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminalEmitted = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let aborted = Boolean(reqSignal?.aborted);

  const enqueueError = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    message: string
  ) => {
    if (terminalEmitted) return;
    terminalEmitted = true;
    controller.enqueue(encoder.encode(`3:${JSON.stringify(message)}\n`));
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      reader = upstreamBody.getReader();
      const onAbort = () => {
        aborted = true;
        reader?.cancel().catch(() => {});
      };
      reqSignal?.addEventListener("abort", onAbort, { once: true });

      const handleFrame = (frame: string): boolean => {
        if (terminalEmitted) return false;
        const rawJson = parseSseDataPayload(frame);
        if (!rawJson) return true;
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawJson) as Record<string, unknown>;
        } catch {
          enqueueError(controller, "Malformed backend stream event.");
          return false;
        }
        const evType = typeof parsed.type === "string" ? parsed.type : "";
        if (evType === "TEXT_MESSAGE_CONTENT" && typeof parsed.delta === "string") {
          controller.enqueue(encoder.encode(`0:${JSON.stringify(parsed.delta)}\n`));
        } else if (evType === "RUN_ERROR") {
          const msg =
            typeof parsed.message === "string" && parsed.message.trim()
              ? parsed.message
              : "Backend stream failed.";
          enqueueError(controller, msg);
          return false;
        } else if (evType === "RUN_FINISHED") {
          if (!terminalEmitted) {
            terminalEmitted = true;
            controller.enqueue(encoder.encode('d:{"finishReason":"stop"}\n'));
          }
          return false;
        }
        return true;
      };

      try {
        while (true) {
          if (aborted) {
            enqueueError(controller, "Generation cancelled.");
            break;
          }
          const { done, value } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            if (!handleFrame(frame)) {
              await reader.cancel().catch(() => {});
              return;
            }
          }
        }

        if (!aborted && !terminalEmitted && buffer.trim() && !handleFrame(buffer)) {
          return;
        }
        if (!terminalEmitted) {
          enqueueError(
            controller,
            aborted
              ? "Generation cancelled."
              : "Backend stream ended before completion."
          );
        }
      } catch {
        enqueueError(controller, "Streaming connection failed.");
      } finally {
        reqSignal?.removeEventListener("abort", onAbort);
        reader?.releaseLock();
        try {
          controller.close();
        } catch {
          // Ignore already-closed stream.
        }
      }
    },
    async cancel() {
      aborted = true;
      await reader?.cancel().catch(() => {});
    },
  });
}

/**
 * Shared hardened AG-UI SSE POST BFF handler for Playground stream endpoints.
 */
export async function proxyAguiStreamPost(
  req: Request,
  options: {
    backendPath: string;
    rateLimitBucket: string;
    rateLimitPerMin?: number;
    timeoutMs?: number;
    serviceLabel?: string;
  }
): Promise<Response> {
  const originError = validateOriginIfPresent(req);
  if (originError) return originError;

  const rateLimitError = checkBffRateLimit(
    req,
    options.rateLimitBucket,
    options.rateLimitPerMin ?? 20
  );
  if (rateLimitError) return rateLimitError;

  const bodyResult = await readBoundedJsonBody(req, PLAYGROUND_MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const serviceLabel = options.serviceLabel ?? "Playground API";
  const result = await fetchBackend(
    options.backendPath,
    {
      method: "POST",
      headers: {
        ...extractSafeExecutionHeaders(req),
        Accept: "text/event-stream",
      },
      body: JSON.stringify(bodyResult.data),
      reqSignal: req.signal,
    },
    options.timeoutMs ?? 285_000,
    serviceLabel
  );
  if (!result.ok) {
    return result.response;
  }

  const upstream = result.response;
  if (!upstream.ok) {
    const headers = pickForwardResponseHeaders(upstream, {
      "Content-Type":
        upstream.headers.get("content-type") || "application/json",
    });
    const text = await upstream.text().catch(() => "");
    return new NextResponse(text, { status: upstream.status, headers });
  }

  if (!upstream.body) {
    return backendUnreachableResponse(serviceLabel);
  }

  const stream = pipeAguiSseStream(upstream.body, req.signal);
  return new Response(stream, {
    status: 200,
    headers: pickForwardResponseHeaders(upstream, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    }),
  });
}
