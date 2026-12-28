/** Turn a FastAPI `detail` value (string, validation list or object) into one readable line. */
export function formatApiErrorDetail(detail: unknown, status: number): string {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          const { loc, msg } = item as { loc?: unknown; msg: unknown };
          const path = Array.isArray(loc) ? loc.filter((part) => part !== "body").join(".") : "";
          return path ? `${path}: ${String(msg)}` : String(msg);
        }
        return JSON.stringify(item);
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join("; ");
  }
  if (detail && typeof detail === "object") return JSON.stringify(detail);
  return `HTTP ${status}`;
}

/** Read a JSON object body, or fail with the status when the server returned something else. */
export async function readJsonObject(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Unexpected response from server (HTTP ${res.status})`);
  }
}
