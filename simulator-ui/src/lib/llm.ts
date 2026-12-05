import AppConfig from "@/app/config";

export function getSimulatorApiUrl(path: string): string {
  const base = AppConfig.simulatorApiUrl.replace(/\/+$/, "");
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}
