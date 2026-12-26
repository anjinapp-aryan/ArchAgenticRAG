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
    const responseHeaders: Record<string, string> = {
      "Content-Type":
        result.response.headers.get("content-type") || "application/json",
    };
    const retryAfter = result.response.headers.get("retry-after");
    if (retryAfter) {
      responseHeaders["Retry-After"] = retryAfter;
    }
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
