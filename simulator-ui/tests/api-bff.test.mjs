import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SIMULATOR_UI_ROOT = path.resolve(TESTS_DIR, "..");
const SRC_ROOT = path.join(SIMULATOR_UI_ROOT, "src");

// Resolve @/* aliases, extensionless TS relative imports, and next/server under Node 24.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    if (specifier.startsWith("@/")) {
      const target = path.join(SRC_ROOT, specifier.slice(2));
      const tsCandidate = target.endsWith(".ts") ? target : `${target}.ts`;
      if (fs.existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true };
      }
      const indexCandidate = path.join(target, "index.ts");
      if (fs.existsSync(indexCandidate)) {
        return { url: pathToFileURL(indexCandidate).href, shortCircuit: true };
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !path.extname(specifier) &&
      context.parentURL?.endsWith(".ts")
    ) {
      const candidate = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        `${specifier}.ts`
      );
      if (fs.existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  getPlaygroundApiToken,
  isBackendConfigured,
  resolveSimulatorApiConfig,
} = await import("../src/app/config.ts");

const { resolveUpstreamConfig } = await import("../src/lib/llm.ts");

const {
  CHAT_SIMULATE_MAX_BODY_BYTES,
  PLAYGROUND_MAX_BODY_BYTES,
  checkBffRateLimit,
  fetchBackend,
  readBoundedJsonBody,
  resetBffRateLimits,
  validateOriginIfPresent,
} = await import("../src/lib/bff-security.ts");

const healthRoute = await import("../src/app/api/health/route.ts");
const metaRoute = await import("../src/app/api/playground/meta/route.ts");
const graphStatusRoute = await import(
  "../src/app/api/playground/graph/status/route.ts"
);
const graphIndexRoute = await import(
  "../src/app/api/playground/graph/index/route.ts"
);
const runRoute = await import("../src/app/api/playground/run/route.ts");
const streamRoute = await import("../src/app/api/playground/stream/route.ts");
const toolsStreamRoute = await import(
  "../src/app/api/playground/tools/stream/route.ts"
);
const executionsRoute = await import(
  "../src/app/api/playground/executions/[executionId]/route.ts"
);
const compareRoute = await import("../src/app/api/playground/compare/route.ts");
const pipelinesRoute = await import("../src/app/api/pipelines/route.ts");
const simulateRoute = await import("../src/app/api/simulate/route.ts");
const chatRoute = await import("../src/app/api/chat/route.ts");

const ENV_KEYS = [
  "SIMULATOR_API_URL",
  "NEXT_PUBLIC_SIMULATOR_API_URL",
  "PLAYGROUND_API_TOKEN",
  "VERCEL",
  "VERCEL_ENV",
  "BFF_RATE_LIMIT_RPM",
];

function withEnv(overrides, fn) {
  const snapshot = {};
  for (const key of ENV_KEYS) {
    snapshot[key] = process.env[key];
    delete process.env[key];
  }
  for (const [key, val] of Object.entries(overrides)) {
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
  const restore = () => {
    for (const key of ENV_KEYS) {
      if (snapshot[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = snapshot[key];
      }
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === "function") {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

async function withMockFetch(mockImpl, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockImpl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("resolveSimulatorApiConfig falls back to localhost:8000 only in local non-Vercel env", () => {
  withEnv({}, () => {
    const cfg = resolveSimulatorApiConfig();
    assert.deepEqual(cfg, {
      ok: true,
      baseUrl: "http://localhost:8000",
      source: "local_fallback",
    });
    assert.equal(isBackendConfigured(), true);
  });
});

test("resolveSimulatorApiConfig ignores NEXT_PUBLIC_SIMULATOR_API_URL and returns BACKEND_NOT_CONFIGURED on Vercel", () => {
  withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_SIMULATOR_API_URL: "https://public-leak.example.com",
    },
    () => {
      const cfg = resolveSimulatorApiConfig();
      assert.equal(cfg.ok, false);
      assert.equal(cfg.code, "BACKEND_NOT_CONFIGURED");
      assert.equal(isBackendConfigured(), false);
    }
  );
});

test("resolveSimulatorApiConfig enforces HTTPS and rejects localhost/127.0.0.1 in Vercel production", () => {
  withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: "http://arch-rag.onrender.com",
    },
    () => {
      const cfg = resolveSimulatorApiConfig();
      assert.equal(cfg.ok, false);
      assert.equal(cfg.code, "BACKEND_INVALID_CONFIG");
    }
  );

  for (const loopback of [
    "https://localhost:8000",
    "https://127.0.0.1:8000",
  ]) {
    withEnv(
      {
        VERCEL: "1",
        VERCEL_ENV: "production",
        SIMULATOR_API_URL: loopback,
      },
      () => {
        const cfg = resolveSimulatorApiConfig();
        assert.equal(cfg.ok, false);
        assert.equal(cfg.code, "BACKEND_INVALID_CONFIG");
      }
    );
  }

  withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: "ftp://arch-rag.onrender.com",
    },
    () => {
      const cfg = resolveSimulatorApiConfig();
      assert.equal(cfg.ok, false);
      assert.equal(cfg.code, "BACKEND_INVALID_CONFIG");
    }
  );

  withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: "https://arch-rag.onrender.com/",
      PLAYGROUND_API_TOKEN: "  secret-token-123  ",
    },
    () => {
      const cfg = resolveSimulatorApiConfig();
      assert.deepEqual(cfg, {
        ok: true,
        baseUrl: "https://arch-rag.onrender.com",
        source: "env",
      });
      assert.equal(getPlaygroundApiToken(), "secret-token-123");
      const upstream = resolveUpstreamConfig();
      assert.deepEqual(upstream, {
        ok: true,
        baseUrl: "https://arch-rag.onrender.com",
        source: "env",
        token: "secret-token-123",
      });
    }
  );
});

test("fetchBackend forwards X-Playground-Token and Content-Type when configured", async () => {
  await withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: "https://backend.example.com",
      PLAYGROUND_API_TOKEN: "tok-xyz",
    },
    async () => {
      let capturedUrl = "";
      let capturedHeaders = null;
      await withMockFetch(
        async (url, init) => {
          capturedUrl = String(url);
          capturedHeaders = new Headers(init?.headers);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
        async () => {
          const res = await fetchBackend(
            "/api/playground/meta",
            { method: "GET" },
            5_000
          );
          assert.equal(res.ok, true);
          assert.equal(
            capturedUrl,
            "https://backend.example.com/api/playground/meta"
          );
          assert.equal(
            capturedHeaders.get("content-type"),
            "application/json"
          );
          assert.equal(capturedHeaders.get("x-playground-token"), "tok-xyz");
        }
      );
    }
  );

  await withEnv(
    {
      SIMULATOR_API_URL: "http://127.0.0.1:8000",
    },
    async () => {
      let capturedHeaders = null;
      await withMockFetch(
        async (_url, init) => {
          capturedHeaders = new Headers(init?.headers);
          return new Response("{}", { status: 200 });
        },
        async () => {
          const res = await fetchBackend("/api/pipelines", { method: "GET" }, 5_000);
          assert.equal(res.ok, true);
          assert.equal(capturedHeaders.get("x-playground-token"), null);
        }
      );
    }
  );
});

test("validateOriginIfPresent enforces same-host Origin on hosted POST requests (403)", async () => {
  await withEnv({ VERCEL: "1", VERCEL_ENV: "production" }, async () => {
    const mismatchReq = new Request("https://ui.example.com/api/playground/run", {
      method: "POST",
      headers: {
        host: "ui.example.com",
        origin: "https://attacker.example.net",
      },
    });
    const blocked = validateOriginIfPresent(mismatchReq);
    assert.ok(blocked);
    assert.equal(blocked.status, 403);

    const nullOriginReq = new Request("https://ui.example.com/api/playground/run", {
      method: "POST",
      headers: {
        host: "ui.example.com",
        origin: "null",
      },
    });
    const blockedNull = validateOriginIfPresent(nullOriginReq);
    assert.ok(blockedNull);
    assert.equal(blockedNull.status, 403);

    const matchingForwardedReq = new Request(
      "https://internal.vercel.app/api/playground/run",
      {
        method: "POST",
        headers: {
          host: "internal.vercel.app",
          "x-forwarded-host": "custom.example.com",
          origin: "https://custom.example.com",
        },
      }
    );
    assert.equal(validateOriginIfPresent(matchingForwardedReq), null);

    const noOriginReq = new Request("https://ui.example.com/api/playground/run", {
      method: "POST",
      headers: { host: "ui.example.com" },
    });
    assert.equal(validateOriginIfPresent(noOriginReq), null);
  });

  await withEnv({}, async () => {
    const localCrossOrigin = new Request("http://localhost:3000/api/playground/run", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "http://evil.local",
      },
    });
    assert.equal(validateOriginIfPresent(localCrossOrigin), null);
  });
});

test("readBoundedJsonBody enforces Content-Length and UTF-8 byte limits (413) and JSON validity (400)", async () => {
  assert.equal(PLAYGROUND_MAX_BODY_BYTES, 512 * 1024);
  assert.equal(CHAT_SIMULATE_MAX_BODY_BYTES, 512 * 1024);

  const declaredHuge = new Request("http://localhost:3000/api/test", {
    method: "POST",
    headers: { "content-length": String(600 * 1024) },
    body: JSON.stringify({ query: "hi" }),
  });
  const resDeclared = await readBoundedJsonBody(declaredHuge, PLAYGROUND_MAX_BODY_BYTES);
  assert.equal(resDeclared.ok, false);
  assert.equal(resDeclared.response.status, 413);

  const multiBytePayload = JSON.stringify({ text: "é".repeat(120) });
  assert.ok(Buffer.byteLength(multiBytePayload, "utf8") > 200);
  const actualOversized = new Request("http://localhost:3000/api/test", {
    method: "POST",
    body: multiBytePayload,
  });
  const resActual = await readBoundedJsonBody(actualOversized, 200);
  assert.equal(resActual.ok, false);
  assert.equal(resActual.response.status, 413);

  const badJson = new Request("http://localhost:3000/api/test", {
    method: "POST",
    body: "{not-json",
  });
  const resInvalid = await readBoundedJsonBody(badJson, 256 * 1024);
  assert.equal(resInvalid.ok, false);
  assert.equal(resInvalid.response.status, 400);

  const validJson = new Request("http://localhost:3000/api/test", {
    method: "POST",
    body: JSON.stringify({ query: "PEP 518" }),
  });
  const resValid = await readBoundedJsonBody(validJson, 256 * 1024);
  assert.equal(resValid.ok, true);
  assert.deepEqual(resValid.data, { query: "PEP 518" });
});

test("checkBffRateLimit enforces sliding window per IP + bucket with 429 and Retry-After", () => {
  resetBffRateLimits();
  withEnv({}, () => {
    const mkReq = (ip) =>
      new Request("http://localhost:3000/api/playground/run", {
        method: "POST",
        headers: { "x-forwarded-for": `${ip}, 10.0.0.1` },
      });

    assert.equal(checkBffRateLimit(mkReq("203.0.113.10"), "run", 2), null);
    assert.equal(checkBffRateLimit(mkReq("203.0.113.10"), "run", 2), null);
    const limited = checkBffRateLimit(mkReq("203.0.113.10"), "run", 2);
    assert.ok(limited);
    assert.equal(limited.status, 429);
    const retryAfter = Number(limited.headers.get("retry-after"));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60);

    // Different IP or different bucket remains allowed.
    assert.equal(checkBffRateLimit(mkReq("203.0.113.11"), "run", 2), null);
    assert.equal(checkBffRateLimit(mkReq("203.0.113.10"), "compare", 2), null);
  });

  resetBffRateLimits();
  withEnv({ BFF_RATE_LIMIT_RPM: "1" }, () => {
    const req = new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { "x-real-ip": "198.51.100.5" },
    });
    assert.equal(checkBffRateLimit(req, "chat", 20), null);
    const limited = checkBffRateLimit(req, "chat", 20);
    assert.ok(limited);
    assert.equal(limited.status, 429);
  });
  resetBffRateLimits();
});

test("/api/playground/compare enforces strategies array non-empty and <= 5 items (400)", async () => {
  resetBffRateLimits();
  await withEnv({}, async () => {
    for (const badBody of [
      { query: "PEP 518" },
      { query: "PEP 518", strategies: [] },
      {
        query: "PEP 518",
        strategies: ["naive", "advanced", "modular", "graph", "agentic", "extra"],
      },
    ]) {
      const req = new Request("http://localhost:3000/api/playground/compare", {
        method: "POST",
        body: JSON.stringify(badBody),
      });
      const res = await compareRoute.POST(req);
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.detail, /strategies/i);
    }

    await withMockFetch(
      async () =>
        new Response(JSON.stringify({ rows: [], provider_used: "mock" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      async () => {
        const validReq = new Request(
          "http://localhost:3000/api/playground/compare",
          {
            method: "POST",
            body: JSON.stringify({
              query: "PEP 518",
              strategies: ["naive", "advanced", "modular", "graph", "agentic"],
            }),
          }
        );
        const res = await compareRoute.POST(validReq);
        assert.equal(res.status, 200);
      }
    );
  });
});

test("error sanitization: 503 unconfigured, 504 timeout, and 502 unreachable never leak SIMULATOR_API_URL or raw errors", async () => {
  resetBffRateLimits();
  const secretUrl = "https://secret-internal-render-service.onrender.com:9443";

  // 503 when hosted without SIMULATOR_API_URL
  await withEnv({ VERCEL: "1", VERCEL_ENV: "production" }, async () => {
    const res = await metaRoute.GET(
      new Request("https://ui.example.com/api/playground/meta")
    );
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, "BACKEND_NOT_CONFIGURED");
    assert.equal(JSON.stringify(body).includes("localhost"), false);
  });

  // 504 on TimeoutError with cold-start note and no URL/error leak
  await withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: secretUrl,
    },
    async () => {
      await withMockFetch(
        async () => {
          const err = new Error(`connect timeout to ${secretUrl}/api/pipelines`);
          err.name = "TimeoutError";
          throw err;
        },
        async () => {
          const res = await pipelinesRoute.GET(
            new Request("https://ui.example.com/api/pipelines")
          );
          assert.equal(res.status, 504);
          const text = await res.text();
          assert.match(text, /cold start/i);
          assert.equal(text.includes(secretUrl), false);
          assert.equal(text.includes("connect timeout"), false);
        }
      );

      // 502 on network failure without leaking raw String(err) or URL
      await withMockFetch(
        async () => {
          throw new Error(`ECONNREFUSED ${secretUrl} /internal/stack/trace`);
        },
        async () => {
          const req = new Request("https://ui.example.com/api/simulate", {
            method: "POST",
            headers: { host: "ui.example.com" },
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await simulateRoute.POST(req);
          assert.equal(res.status, 502);
          const text = await res.text();
          assert.equal(text.includes(secretUrl), false);
          assert.equal(text.includes("ECONNREFUSED"), false);
          assert.equal(text.includes("/internal/stack/trace"), false);
        }
      );
    }
  );
});

test("/api/chat preserves X-Vercel-AI-Data-Stream: v1 header and stream body for useChat payloads", async () => {
  resetBffRateLimits();
  await withEnv({ SIMULATOR_API_URL: "http://127.0.0.1:8000" }, async () => {
    await withMockFetch(
      async () =>
        new Response(JSON.stringify({ answer: "PEP 518 introduces pyproject.toml." }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      async () => {
        const req = new Request("http://localhost:3000/api/chat", {
          method: "POST",
          body: JSON.stringify({
            messages: [{ role: "user", content: "What is PEP 518?" }],
          }),
        });
        const res = await chatRoute.POST(req);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("x-vercel-ai-data-stream"), "v1");
        assert.equal(
          await res.text(),
          '0:"PEP 518 introduces pyproject.toml."\n'
        );
      }
    );
  });
});

test("/api/health returns 200 with backendConfigured and never leaks SIMULATOR_API_URL", async () => {
  await withEnv({ VERCEL: "1", VERCEL_ENV: "production" }, async () => {
    const res = await healthRoute.GET();
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data, {
      status: "ok",
      service: "archagenticrag-simulator-ui",
      backendConfigured: false,
    });
  });

  const secretUrl = "https://private-backend.onrender.com";
  await withEnv(
    {
      VERCEL: "1",
      VERCEL_ENV: "production",
      SIMULATOR_API_URL: secretUrl,
      PLAYGROUND_API_TOKEN: "super-secret-token",
    },
    async () => {
      const res = await healthRoute.GET();
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.equal(raw.includes(secretUrl), false);
      assert.equal(raw.includes("super-secret-token"), false);
      assert.deepEqual(JSON.parse(raw), {
        status: "ok",
        service: "archagenticrag-simulator-ui",
        backendConfigured: true,
      });
    }
  );
});

test("all API routes export Vercel Fluid Compute maxDuration <= 300 and preserve Retry-After", async () => {
  assert.equal(metaRoute.maxDuration, 90);
  assert.equal(graphStatusRoute.maxDuration, 90);
  assert.equal(pipelinesRoute.maxDuration, 90);
  assert.equal(simulateRoute.maxDuration, 90);
  assert.equal(chatRoute.maxDuration, 90);
  assert.equal(runRoute.maxDuration, 300);
  assert.equal(streamRoute.maxDuration, 300);
  assert.equal(graphIndexRoute.maxDuration, 300);
  assert.equal(compareRoute.maxDuration, 300);

  resetBffRateLimits();
  await withEnv({ SIMULATOR_API_URL: "http://127.0.0.1:8000" }, async () => {
    await withMockFetch(
      async () =>
        new Response(JSON.stringify({ detail: "Too many requests" }), {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "42",
          },
        }),
      async () => {
        const res = await metaRoute.GET(
          new Request("http://localhost:3000/api/playground/meta")
        );
        assert.equal(res.status, 429);
        assert.equal(res.headers.get("retry-after"), "42");
      }
    );
  });
});

test("/api/playground/stream forwards AG-UI SSE incrementally, stops malformed/truncated streams safely, and avoids duplicate terminals", async () => {
  resetBffRateLimits();
  await withEnv(
    {
      SIMULATOR_API_URL: "http://127.0.0.1:8000",
      PLAYGROUND_API_TOKEN: "bff-stream-tok",
    },
    async () => {
      const enc = new TextEncoder();
      await withMockFetch(
        async (_url, init) => {
          const headers = new Headers(init?.headers);
          assert.equal(headers.get("x-playground-token"), "bff-stream-tok");
          const body = new ReadableStream({
            start(controller) {
              controller.enqueue(
                enc.encode(
                  'data: {"type":"RUN_STARTED","threadId":"t1","runId":"r1"}\n\n'
                )
              );
              controller.enqueue(
                enc.encode(
                  'data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m1","delta":"Hi"}\n\n'
                )
              );
              controller.enqueue(
                enc.encode(
                  'data: {"type":"RUN_FINISHED","threadId":"t1","runId":"r1"}\n\n'
                )
              );
              controller.enqueue(
                enc.encode(
                  'data: {"type":"RUN_FINISHED","threadId":"t1","runId":"r1"}\n\n'
                )
              );
              controller.close();
            },
          });
          return new Response(body, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/stream", {
            method: "POST",
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await streamRoute.POST(req);
          assert.equal(res.status, 200);
          assert.match(res.headers.get("content-type") || "", /text\/event-stream/);
          const raw = await res.text();
          const frames = raw
            .trim()
            .split("\n\n")
            .map((f) => JSON.parse(f.replace(/^data:\s*/, "")));
          assert.deepEqual(
            frames.map((f) => f.type),
            ["RUN_STARTED", "TEXT_MESSAGE_CONTENT", "RUN_FINISHED"]
          );
        }
      );

      // Truncated stream without terminal event must emit RUN_ERROR (STREAM_INTERRUPTED), never RUN_FINISHED
      await withMockFetch(
        async () => {
          const body = new ReadableStream({
            start(controller) {
              controller.enqueue(
                enc.encode('data: {"type":"RUN_STARTED","threadId":"t1","runId":"r2"}\n\n')
              );
              controller.close();
            },
          });
          return new Response(body, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/stream", {
            method: "POST",
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await streamRoute.POST(req);
          const raw = await res.text();
          const frames = raw
            .trim()
            .split("\n\n")
            .map((f) => JSON.parse(f.replace(/^data:\s*/, "")));
          assert.equal(frames.at(-1)?.type, "RUN_ERROR");
          assert.equal(frames.at(-1)?.code, "STREAM_INTERRUPTED");
          assert.equal(frames.some((f) => f.type === "RUN_FINISHED"), false);
        }
      );

      // Malformed event triggers RUN_ERROR (MALFORMED_EVENT)
      await withMockFetch(
        async () => {
          const body = new ReadableStream({
            start(controller) {
              controller.enqueue(enc.encode("data: {not-valid-json\n\n"));
              controller.close();
            },
          });
          return new Response(body, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          });
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/stream", {
            method: "POST",
            body: JSON.stringify({ query: "PEP 518" }),
          });
          const res = await streamRoute.POST(req);
          const raw = await res.text();
          const frames = raw
            .trim()
            .split("\n\n")
            .map((f) => JSON.parse(f.replace(/^data:\s*/, "")));
          assert.equal(frames[0]?.type, "RUN_ERROR");
          assert.equal(frames[0]?.code, "MALFORMED_EVENT");
        }
      );
    }
  );
});

test("/api/chat converts AG-UI SSE incrementally to AI SDK v1 without buffering or false success on errors", async () => {
  resetBffRateLimits();
  await withEnv({ SIMULATOR_API_URL: "http://127.0.0.1:8000" }, async () => {
    const enc = new TextEncoder();
    // Simulate primary Playground deployment where /api/simulate returns 404 -> routes to /api/playground/stream
    await withMockFetch(
      async (url) => {
        if (String(url).endsWith("/api/simulate")) {
          return new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 });
        }
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(
              enc.encode('data: {"type":"RUN_STARTED","threadId":"t","runId":"r"}\n\n')
            );
            controller.enqueue(
              enc.encode('data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"Hello "}\n\n')
            );
            controller.enqueue(
              enc.encode('data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"world"}\n\n')
            );
            controller.enqueue(
              enc.encode('data: {"type":"RUN_FINISHED","threadId":"t","runId":"r"}\n\n')
            );
            controller.close();
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      },
      async () => {
        const req = new Request("http://localhost:3000/api/chat", {
          method: "POST",
          body: JSON.stringify({
            messages: [{ role: "user", content: "Explain PEP 518" }],
          }),
        });
        const res = await chatRoute.POST(req);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("x-vercel-ai-data-stream"), "v1");
        const bodyText = await res.text();
        assert.equal(bodyText, '0:"Hello "\n0:"world"\nd:{"finishReason":"stop"}\n');
      }
    );

    // Upstream RUN_ERROR emits error frame 3:..., never fake finishReason:stop
    await withMockFetch(
      async () => {
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(
              enc.encode('data: {"type":"RUN_ERROR","message":"LLM failure","code":"EXECUTION_ERROR"}\n\n')
            );
            controller.close();
          },
        });
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      },
      async () => {
        const req = new Request("http://localhost:3000/api/chat", {
          method: "POST",
          body: JSON.stringify({
            messages: [{ role: "user", content: "Fail cleanly" }],
          }),
        });
        const res = await chatRoute.POST(req);
        const bodyText = await res.text();
        assert.match(bodyText, /^3:"LLM failure"\n$/);
        assert.equal(bodyText.includes('"finishReason":"stop"'), false);
      }
    );
  });
});

test("M3 BFF execution routes forward safe idempotency headers, block header spoofing, and validate execution IDs", async () => {
  resetBffRateLimits();
  await withEnv(
    { SIMULATOR_API_URL: "https://backend.example.com", PLAYGROUND_API_TOKEN: "tok-123" },
    async () => {
      let seenHeaders = null;
      await withMockFetch(
        async (_url, init) => {
          seenHeaders = new Headers(init?.headers);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "X-Execution-Id": "exec_abc_1",
              "X-Idempotent-Replay": "true",
            },
          });
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/run", {
            method: "POST",
            headers: {
              "Idempotency-Key": "idem-bff-1",
              "X-Execution-Id": "exec_abc_1",
              "X-Approval-Id": "appr_1",
              "X-Retry-Failed": "1",
              "X-User-Id": "spoofed-operator",
              "X-Approver-Id": "spoofed-approver",
            },
            body: JSON.stringify({ strategy: "naive", query: "test" }),
          });
          const res = await runRoute.POST(req);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("x-execution-id"), "exec_abc_1");
          assert.equal(res.headers.get("x-idempotent-replay"), "true");
          assert.equal(seenHeaders.get("idempotency-key"), "idem-bff-1");
          assert.equal(seenHeaders.get("x-execution-id"), "exec_abc_1");
          assert.equal(seenHeaders.get("x-approval-id"), "appr_1");
          assert.equal(seenHeaders.get("x-retry-failed"), "true");
          assert.equal(seenHeaders.get("x-user-id"), null);
          assert.equal(seenHeaders.get("x-approver-id"), null);
        }
      );

      // tools/stream preserves SSE replay headers
      const enc = new TextEncoder();
      await withMockFetch(
        async (url) => {
          assert.match(String(url), /\/api\/playground\/tools\/stream$/);
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  enc.encode('data: {"type":"RUN_STARTED","threadId":"t","runId":"exec_t1"}\n\n')
                );
                controller.enqueue(
                  enc.encode('data: {"type":"RUN_FINISHED","threadId":"t","runId":"exec_t1","result":{}}\n\n')
                );
                controller.close();
              },
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream",
                "X-Execution-Id": "exec_t1",
                "X-Idempotent-Replay": "true",
              },
            }
          );
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/tools/stream", {
            method: "POST",
            headers: { "Idempotency-Key": "idem-tool-sse" },
            body: JSON.stringify({ tool_id: "corpus.read_docs", arguments: { limit: 1 } }),
          });
          const res = await toolsStreamRoute.POST(req);
          assert.equal(res.status, 200);
          assert.equal(res.headers.get("x-execution-id"), "exec_t1");
          assert.equal(res.headers.get("x-idempotent-replay"), "true");
          const txt = await res.text();
          assert.match(txt, /"type":"RUN_FINISHED"/);
        }
      );

      // executions/[executionId] rejects malformed path traversal and proxies valid IDs
      const badGet = await executionsRoute.GET(
        new Request("http://localhost:3000/api/playground/executions/bad"),
        { params: { executionId: "../etc/passwd" } }
      );
      assert.equal(badGet.status, 400);

      await withMockFetch(
        async (url) => {
          assert.match(String(url), /\/api\/playground\/executions\/exec_t1$/);
          return new Response(JSON.stringify({ execution: { status: "COMPLETED" } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        },
        async () => {
          const okGet = await executionsRoute.GET(
            new Request("http://localhost:3000/api/playground/executions/exec_t1"),
            { params: { executionId: "exec_t1" } }
          );
          assert.equal(okGet.status, 200);
          const body = await okGet.json();
          assert.equal(body.execution.status, "COMPLETED");
        }
      );

      // /api/playground/graph/index forwards safe execution/approval headers and strips identity headers
      let seenGraphHeaders = null;
      await withMockFetch(
        async (_url, init) => {
          seenGraphHeaders = new Headers(init?.headers);
          return new Response(
            JSON.stringify({ detail: "Approval required", code: "APPROVAL_REQUIRED" }),
            {
              status: 409,
              headers: {
                "Content-Type": "application/json",
                "X-Execution-Id": "exec_gi_bff",
              },
            }
          );
        },
        async () => {
          const req = new Request("http://localhost:3000/api/playground/graph/index", {
            method: "POST",
            headers: {
              "Idempotency-Key": "idem-gi-1",
              "X-Execution-Id": "exec_gi_bff",
              "X-Approval-Id": "apr_gi_1",
              "X-User-Id": "spoofed-op",
              "X-Approver-Id": "spoofed-apr",
            },
            body: JSON.stringify({
              corpus_mode: "demo_peps",
              extractor: "heuristic",
              force_rebuild: true,
            }),
          });
          const res = await graphIndexRoute.POST(req);
          assert.equal(res.status, 409);
          assert.equal(res.headers.get("x-execution-id"), "exec_gi_bff");
          assert.equal(seenGraphHeaders.get("idempotency-key"), "idem-gi-1");
          assert.equal(seenGraphHeaders.get("x-execution-id"), "exec_gi_bff");
          assert.equal(seenGraphHeaders.get("x-approval-id"), "apr_gi_1");
          assert.equal(seenGraphHeaders.get("x-user-id"), null);
          assert.equal(seenGraphHeaders.get("x-approver-id"), null);
        }
      );

      // /api/chat wantsAguiSse preserves Retry-After and X-Execution-Id on upstream error
      await withMockFetch(
        async () =>
          new Response(JSON.stringify({ detail: "Rate limited" }), {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "17",
              "X-Execution-Id": "exec_chat_429",
            },
          }),
        async () => {
          const req = new Request("http://localhost:3000/api/chat", {
            method: "POST",
            body: JSON.stringify({
              query: "PEP 518",
              stream: "agui",
            }),
          });
          const res = await chatRoute.POST(req);
          assert.equal(res.status, 429);
          assert.equal(res.headers.get("retry-after"), "17");
          assert.equal(res.headers.get("x-execution-id"), "exec_chat_429");
        }
      );
    }
  );
});
