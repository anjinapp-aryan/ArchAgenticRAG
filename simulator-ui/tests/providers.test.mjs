import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeAnsweringModel,
  getAnsweringProviders,
  getFailoverOrder,
  getProviderStatus,
  groupProviderAttempts,
  parseProviderAttempts,
} from "../src/app/playground/providers.ts";

const call = {
  provider: "groq",
  model: "m2",
  status: "success",
  attempts: [
    { provider: "gemini", model: "m1", outcome: "error", error_kind: "rate_limit", latency_ms: 5 },
    { provider: "groq", model: "m2", outcome: "success", error_kind: null, latency_ms: 20 },
  ],
};

test("a failover lists every provider tried, in order", () => {
  const attempts = parseProviderAttempts([call]);
  assert.deepEqual(attempts.map((a) => [a.provider, a.outcome, a.errorKind]), [
    ["gemini", "error", "rate_limit"],
    ["groq", "success", null],
  ]);
  assert.deepEqual(getAnsweringProviders([call]), ["groq"]);
});

test("a failed call is never shown as a success", () => {
  for (const status of ["failed", "exhausted"]) {
    const [attempt] = parseProviderAttempts([{ provider: "groq", status, error_kind: "timeout" }]);
    assert.equal(attempt.outcome, "error");
  }
  assert.deepEqual(parseProviderAttempts([{ status: "success" }]), []);
});

test("identical attempts are merged and their time added", () => {
  const groups = groupProviderAttempts(parseProviderAttempts([call, call]));
  assert.deepEqual(groups.map((g) => [g.provider, g.count, g.latencyMs]), [
    ["gemini", 2, 10],
    ["groq", 2, 40],
  ]);
});

test("older backends without status fields still map to a status", () => {
  assert.equal(getProviderStatus({ id: "groq", configured: false }), "missing_credentials");
  assert.equal(getProviderStatus({ id: "groq", configured: true }), "ready");
  assert.deepEqual(getFailoverOrder(null), ["gemini", "groq", "openrouter"]);
});

test("the answer is credited to the provider that wrote it", () => {
  const asked = { provider_used: "gemini", model_used: "m1" };
  assert.equal(describeAnsweringModel({ ...asked, usage: { provider_calls: [call] } }), "Groq (m2)");
  assert.equal(describeAnsweringModel({ ...asked, usage: { provider_calls: [] } }), "Gemini (m1)");
});
