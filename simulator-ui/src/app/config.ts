export type SimulatorApiConfig =
  | {
      ok: true;
      baseUrl: string;
      source: "env" | "local_fallback";
    }
  | {
      ok: false;
      code: "BACKEND_NOT_CONFIGURED" | "BACKEND_INVALID_CONFIG";
      message: string;
    };

const LOCAL_FALLBACK_URL = "http://localhost:8000";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isVercelHosted(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
}

/**
 * Resolves the server-only SIMULATOR_API_URL configuration.
 *
 * - Never reads NEXT_PUBLIC_* env vars.
 * - On Vercel hosted deployments, missing SIMULATOR_API_URL returns BACKEND_NOT_CONFIGURED
 *   instead of silently falling back to localhost.
 * - In Vercel production (VERCEL_ENV === "production"), requires HTTPS and rejects loopback hosts.
 */
export function resolveSimulatorApiConfig(): SimulatorApiConfig {
  const raw = process.env.SIMULATOR_API_URL?.trim();
  const hosted = isVercelHosted();
  const isProd = process.env.VERCEL_ENV === "production";

  if (!raw) {
    if (hosted) {
      return {
        ok: false,
        code: "BACKEND_NOT_CONFIGURED",
        message: "Playground backend service is not configured for this deployment.",
      };
    }
    return {
      ok: true,
      baseUrl: LOCAL_FALLBACK_URL,
      source: "local_fallback",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      code: "BACKEND_INVALID_CONFIG",
      message: "Backend service URL configuration is invalid.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "BACKEND_INVALID_CONFIG",
      message: "Backend service URL must use http or https.",
    };
  }

  if (isProd) {
    if (parsed.protocol !== "https:") {
      return {
        ok: false,
        code: "BACKEND_INVALID_CONFIG",
        message: "Production backend service URL must use HTTPS.",
      };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (LOOPBACK_HOSTS.has(hostname)) {
      return {
        ok: false,
        code: "BACKEND_INVALID_CONFIG",
        message: "Production backend service URL cannot target a loopback address.",
      };
    }
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return {
    ok: true,
    baseUrl: `${parsed.origin}${normalizedPath}`,
    source: "env",
  };
}

export function isBackendConfigured(): boolean {
  return resolveSimulatorApiConfig().ok;
}

export function getPlaygroundApiToken(): string | null {
  return process.env.PLAYGROUND_API_TOKEN?.trim() || null;
}

export default class AppConfig {
  static get simulatorApiUrl(): string {
    const resolved = resolveSimulatorApiConfig();
    if (!resolved.ok) {
      throw new Error(resolved.code);
    }
    return resolved.baseUrl;
  }
}
