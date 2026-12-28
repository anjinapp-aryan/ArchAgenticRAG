/**
 * Reader for the `/api/chat` text stream. The BFF emits three frame types, one per line:
 * `0:"text"` (text delta), `3:"message"` (error) and `d:{...}` (finish).
 */
export interface AnswerStreamHandlers {
  onText: (delta: string) => void;
}

const handleFrame = (line: string, handlers: AnswerStreamHandlers): void => {
  const separator = line.indexOf(":");
  if (separator < 0) return;
  const type = line.slice(0, separator);
  if (type !== "0" && type !== "3") return;

  let value: unknown;
  try {
    value = JSON.parse(line.slice(separator + 1));
  } catch {
    throw new Error("The answer stream returned a malformed frame.");
  }
  if (type === "3") {
    throw new Error(typeof value === "string" && value ? value : "The model returned an error.");
  }
  if (typeof value === "string") handlers.onText(value);
};

export async function readAnswerStream(
  body: ReadableStream<Uint8Array>,
  handlers: AnswerStreamHandlers
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach((line) => handleFrame(line, handlers));
      if (done) break;
    }
    if (buffer) handleFrame(buffer, handlers);
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/** Turn a non-2xx BFF response into a readable message. */
export async function readErrorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
  } catch {
    // Not JSON: fall through to the status line.
  }
  return `Request failed (HTTP ${res.status}).`;
}
