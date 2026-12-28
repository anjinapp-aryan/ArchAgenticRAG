import test from "node:test";
import assert from "node:assert/strict";
import { readAnswerStream, readErrorDetail } from "../src/lib/answer-stream.ts";
import { describeProviderError } from "../src/app/experiment/utils/provider-error.ts";

const encoder = new TextEncoder();

/** A ReadableStream that yields each string as its own network chunk. */
const streamOf = (...parts) =>
  new ReadableStream({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(typeof part === "string" ? encoder.encode(part) : part);
      }
      controller.close();
    },
  });

const collect = async (...parts) => {
  const deltas = [];
  await readAnswerStream(streamOf(...parts), { onText: (d) => deltas.push(d) });
  return deltas;
};

test("readAnswerStream emits each text frame in order", async () => {
  const deltas = await collect('0:"Hello"\n0:", world"\nd:{"finishReason":"stop"}\n');
  assert.deepEqual(deltas, ["Hello", ", world"]);
});

test("readAnswerStream ignores finish frames and unknown frame types", async () => {
  const deltas = await collect('d:{"finishReason":"stop"}\n8:[{"a":1}]\nnot a frame\n0:"ok"\n');
  assert.deepEqual(deltas, ["ok"]);
});

test("readAnswerStream joins a frame split across network chunks", async () => {
  const deltas = await collect('0:"Hel', 'lo"\n0:"', 'again"\n');
  assert.deepEqual(deltas, ["Hello", "again"]);
});

test("readAnswerStream keeps a multi-byte character split across chunks intact", async () => {
  const bytes = encoder.encode('0:"é"\n');
  // Split inside the two-byte é.
  const deltas = await collect(bytes.slice(0, 4), bytes.slice(4));
  assert.deepEqual(deltas, ["é"]);
});

test("readAnswerStream handles a final frame with no trailing newline", async () => {
  const deltas = await collect('0:"a"\n0:"b"');
  assert.deepEqual(deltas, ["a", "b"]);
});

test("readAnswerStream decodes escaped newlines inside a text frame", async () => {
  const deltas = await collect('0:"line one\\nline two"\n');
  assert.deepEqual(deltas, ["line one\nline two"]);
});

test("readAnswerStream throws the message of an error frame, after earlier text", async () => {
  const deltas = [];
  await assert.rejects(
    readAnswerStream(streamOf('0:"partial"\n3:"Rate limited"\n0:"never"\n'), {
      onText: (d) => deltas.push(d),
    }),
    { message: "Rate limited" }
  );
  assert.deepEqual(deltas, ["partial"]);
});

test("readAnswerStream falls back to a generic message for an empty error frame", async () => {
  await assert.rejects(readAnswerStream(streamOf('3:""\n'), { onText: () => {} }), {
    message: "The model returned an error.",
  });
});

test("readAnswerStream rejects a malformed frame", async () => {
  await assert.rejects(readAnswerStream(streamOf('0:"unterminated\n'), { onText: () => {} }), {
    message: "The answer stream returned a malformed frame.",
  });
});

test("readAnswerStream ignores non-string text payloads", async () => {
  const deltas = await collect("0:42\n0:null\n0:\"ok\"\n");
  assert.deepEqual(deltas, ["ok"]);
});

test("readAnswerStream returns normally for an empty stream", async () => {
  assert.deepEqual(await collect(), []);
});

test("readErrorDetail prefers the JSON detail of the response", async () => {
  const res = new Response(JSON.stringify({ detail: "No configured LLM provider found." }), {
    status: 503,
  });
  assert.equal(await readErrorDetail(res), "No configured LLM provider found.");
});

test("readErrorDetail falls back to the status line for non-JSON bodies", async () => {
  assert.equal(await readErrorDetail(new Response("<html>bad gateway</html>", { status: 502 })), "Request failed (HTTP 502).");
  assert.equal(await readErrorDetail(new Response(JSON.stringify({ detail: 7 }), { status: 500 })), "Request failed (HTTP 500).");
});

test("describeProviderError explains the missing-provider error and keeps the original text", () => {
  const raw =
    "No configured LLM provider found. Set GROQ_API_KEY, GEMINI_API_KEY, NVIDIA_API_KEY, or OPENROUTER_API_KEY in .env.";
  const described = describeProviderError(raw, "Simulation failed");
  assert.equal(described.title, "No LLM provider is configured");
  assert.equal(described.message, raw);
  assert.match(described.hint, /GROQ_API_KEY/);
  assert.match(described.hint, /ollama/);
});

test("describeProviderError passes other errors through unchanged", () => {
  const described = describeProviderError("HTTP 500", "Simulation failed");
  assert.deepEqual(described, { title: "Simulation failed", message: "HTTP 500" });
});
