import {
  getPlaygroundApiToken,
  isBackendConfigured,
  resolveSimulatorApiConfig,
  type SimulatorApiConfig,
} from "@/app/config";

export {
  getPlaygroundApiToken,
  isBackendConfigured,
  resolveSimulatorApiConfig,
  type SimulatorApiConfig,
};

export type UpstreamConfigResult =
  | {
      ok: true;
      baseUrl: string;
      source: "env" | "local_fallback";
      token: string | null;
    }
  | {
      ok: false;
      code: "BACKEND_NOT_CONFIGURED" | "BACKEND_INVALID_CONFIG";
      message: string;
    };

export function resolveUpstreamConfig(): UpstreamConfigResult {
  const resolved = resolveSimulatorApiConfig();
  if (!resolved.ok) {
    return resolved;
  }
  return {
    ok: true,
    baseUrl: resolved.baseUrl,
    source: resolved.source,
    token: getPlaygroundApiToken(),
  };
}

export function getSimulatorApiUrl(path: string): string {
  const resolved = resolveSimulatorApiConfig();
  if (!resolved.ok) {
    throw new Error(resolved.code);
  }
  const base = resolved.baseUrl.replace(/\/+$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}
