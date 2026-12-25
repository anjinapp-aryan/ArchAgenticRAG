import test from "node:test";
import assert from "node:assert/strict";
import {
  EDUCATION_COMPARISON_PAIRS,
  EDUCATION_MATRIX_ROWS,
  FALLBACK_STRATEGIES,
  JINA_EXPERIMENTAL_NOTICE,
  JINA_RERANKER_ID,
  buildNodeLabelMap,
  buildDirectChatUpstreamPayload,
  buildUseChatUpstreamPayload,
  countRetrievalAttempts,
  extractChatQuery,
  formatVercelDataStreamText,
  getModularCompatibilityWarnings,
  getTraversedEdges,
  isTimeoutError,
  mergeStrategyWithFallback,
  upstreamErrorDetail,
  upstreamErrorStatus,
  validateAgentGuardrails,
} from "../src/app/playground/helpers.ts";

test("extractChatQuery handles direct query payloads", () => {
  const res = extractChatQuery({ query: "  What is PEP 518?  " });
  assert.deepEqual(res, {
    ok: true,
    query: "What is PEP 518?",
    isUseChat: false,
  });
});

test("extractChatQuery extracts last user message for useChat payloads", () => {
  const res = extractChatQuery({
    messages: [
      { role: "user", content: "First question" },
      { role: "assistant", content: "Answer" },
      { role: "user", content: "  Follow-up question  " },
    ],
    system: "You are a helpful assistant.",
  });
  assert.deepEqual(res, {
    ok: true,
    query: "Follow-up question",
    isUseChat: true,
  });
});

test("extractChatQuery rejects empty or missing queries and user messages", () => {
  assert.equal(extractChatQuery(null).ok, false);
  assert.equal(extractChatQuery({}).ok, false);
  assert.equal(extractChatQuery({ query: "   " }).ok, false);
  assert.equal(
    extractChatQuery({
      messages: [
        { role: "assistant", content: "No user message here" },
        { role: "user", content: "   " },
      ],
    }).ok,
    false
  );
});

test("buildUseChatUpstreamPayload maps fields to /api/simulate contract", () => {
  const built = buildUseChatUpstreamPayload(
    {
      system: "Context text",
      modelConfig: { temperature: 0.2, maxTokens: 300 },
    },
    "How does RRF work?"
  );
  assert.deepEqual(built, {
    query: "How does RRF work?",
    strategy: "naive",
    document_text: "Context text",
    temperature: 0.2,
    max_tokens: 300,
  });

  const minimal = buildUseChatUpstreamPayload({ system: "" }, "Minimal query");
  assert.deepEqual(minimal, {
    query: "Minimal query",
    strategy: "naive",
  });
});

test("buildDirectChatUpstreamPayload allowlists SimulateRequest fields only", () => {
  const built = buildDirectChatUpstreamPayload(
    {
      strategy: "hybrid",
      top_k: 4,
      unexpected_admin_flag: true,
      nested_extra: { bad: 1 },
      temperature: 0.1,
    },
    "How does BM25 work?"
  );
  assert.deepEqual(built, {
    query: "How does BM25 work?",
    strategy: "hybrid",
    top_k: 4,
    temperature: 0.1,
  });
  assert.equal("unexpected_admin_flag" in built, false);
  assert.equal("nested_extra" in built, false);
});

test("formatVercelDataStreamText formats JSON-escaped AI SDK v1 text chunk", () => {
  const chunk = formatVercelDataStreamText('Line 1\n"Quoted"');
  assert.equal(chunk, '0:"Line 1\\n\\"Quoted\\""\n');
});

test("upstream error and timeout helpers map TimeoutError/AbortError to 504 else 502", () => {
  const timeoutErr = new Error("timed out");
  timeoutErr.name = "TimeoutError";
  const abortErr = new Error("aborted");
  abortErr.name = "AbortError";
  const networkErr = new Error("ECONNREFUSED");

  assert.equal(isTimeoutError(timeoutErr), true);
  assert.equal(isTimeoutError(abortErr), true);
  assert.equal(isTimeoutError(networkErr), false);

  assert.equal(upstreamErrorStatus(timeoutErr), 504);
  assert.equal(upstreamErrorStatus(abortErr), 504);
  assert.equal(upstreamErrorStatus(networkErr), 502);
  assert.equal(upstreamErrorStatus("unknown"), 502);

  assert.match(upstreamErrorDetail(timeoutErr, "Simulator API"), /timed out/i);
  assert.match(upstreamErrorDetail(networkErr, "Playground API"), /unreachable/i);
});

test("getModularCompatibilityWarnings flags all four incompatible combinations", () => {
  const clean = getModularCompatibilityWarnings({
    retriever: "hybrid_rrf",
    queryTransform: "none",
    reranker: "none",
    contextBuilder: "standard",
    candidateK: 12,
    topK: 4,
    corpusMode: "demo_peps",
  });
  assert.deepEqual(clean, []);

  const hydeHybrid = getModularCompatibilityWarnings({
    retriever: "hybrid_rrf",
    queryTransform: "hyde",
    reranker: "none",
    contextBuilder: "standard",
    candidateK: 12,
    topK: 4,
  });
  assert.equal(hydeHybrid.length, 1);
  assert.match(hydeHybrid[0], /HyDE/i);

  const neighborCustom = getModularCompatibilityWarnings({
    retriever: "dense",
    queryTransform: "none",
    reranker: "none",
    contextBuilder: "neighbor_window",
    candidateK: 12,
    topK: 4,
    corpusMode: "custom",
  });
  assert.equal(neighborCustom.length, 1);
  assert.match(neighborCustom[0], /Neighbor Window/i);

  const rerankDecomposeAndSmallPool = getModularCompatibilityWarnings({
    retriever: "dense",
    queryTransform: "decompose",
    reranker: JINA_RERANKER_ID,
    contextBuilder: "standard",
    candidateK: 4,
    topK: 4,
  });
  assert.equal(rerankDecomposeAndSmallPool.length, 2);
  assert.match(rerankDecomposeAndSmallPool[0], /per sub-question/i);
  assert.match(rerankDecomposeAndSmallPool[1], /expands candidate_k/i);
});

test("validateAgentGuardrails enforces backend bounds (max_iterations 1..4, max_llm_calls 4..16)", () => {
  assert.equal(validateAgentGuardrails(2, 8).valid, true);
  assert.equal(validateAgentGuardrails(1, 4).valid, true);
  assert.equal(validateAgentGuardrails(4, 16).valid, true);

  assert.equal(validateAgentGuardrails(0, 8).valid, false);
  assert.equal(validateAgentGuardrails(5, 8).valid, false);
  assert.equal(validateAgentGuardrails(2, 3).valid, false);
  assert.equal(validateAgentGuardrails(2, 17).valid, false);
});

test("FALLBACK_STRATEGIES contains all 5 architectures with complete educational fields", () => {
  const ids = FALLBACK_STRATEGIES.map((s) => s.id);
  assert.deepEqual(ids, ["naive", "advanced", "modular", "graph", "agentic"]);

  for (const s of FALLBACK_STRATEGIES) {
    assert.ok(s.name.length > 0);
    assert.ok(s.description.length > 0);
    assert.ok(s.when_to_use.length > 0);
    assert.ok(s.steps.length >= 4);
    assert.ok(s.uses_existing_modules.length >= 1);
    assert.ok(Array.isArray(s.advantages) && s.advantages.length >= 2);
    assert.ok(Array.isArray(s.limitations) && s.limitations.length >= 2);
    assert.ok(typeof s.differs_from === "string" && s.differs_from.length > 0);
  }

  const merged = mergeStrategyWithFallback({
    id: "naive",
    name: "Naive RAG (API)",
    tagline: "t",
    description: "d",
    when_to_use: "w",
    trade_offs: [],
    steps: ["s1"],
    uses_existing_modules: ["m1"],
  });
  assert.equal(merged.name, "Naive RAG (API)");
  assert.ok(merged.advantages.length >= 2);
  assert.ok(merged.limitations.length >= 2);
  assert.ok(merged.differs_from.length > 0);
});

test("education comparison pairs and matrix cover all required comparisons", () => {
  const titles = EDUCATION_COMPARISON_PAIRS.map((p) => p.title);
  assert.deepEqual(titles, [
    "Naive vs Advanced RAG",
    "Advanced vs Modular RAG",
    "Modular vs Agentic RAG",
    "Vector Retrieval vs Graph Retrieval",
    "Traditional RAG vs Agentic RAG",
  ]);
  assert.equal(EDUCATION_MATRIX_ROWS.length, 5);
  assert.deepEqual(
    EDUCATION_MATRIX_ROWS.map((r) => r.id),
    ["naive", "advanced", "modular", "graph", "agentic"]
  );
  assert.match(JINA_EXPERIMENTAL_NOTICE, /Experiment 03/);
});

test("trace and graph helpers compute attempts, label map, and traversed edges", () => {
  const attempts = countRetrievalAttempts([
    { step: "analyze" },
    { step: "retrieve" },
    { step: "grade_evidence" },
    { step: "rewrite_query" },
    { step: "retrieve" },
    { step: "generate" },
  ]);
  assert.equal(attempts, 2);

  const labels = buildNodeLabelMap([
    { id: "pep_518", label: "PEP 518" },
    { id: "pyproject_toml", label: "pyproject.toml" },
  ]);
  assert.equal(labels.pep_518, "PEP 518");
  assert.equal(labels.pyproject_toml, "pyproject.toml");

  const traversed = getTraversedEdges([
    { source: "a", target: "b", traversed: true },
    { source: "b", target: "c", traversed: false },
    { source: "c", target: "d", traversed: true },
  ]);
  assert.equal(traversed.length, 2);
});
