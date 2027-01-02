const { randomUUID } = require("node:crypto");
const { createRegisteredProviders } = require("../providers/ProviderFactories.cjs");
const { listBenchmarkSuites, prepareBenchmarkSuite } = require("./BenchmarkSuites.cjs");

const MAX_PROVIDERS = 8;
const MAX_TOKENS = 768;
const TIMEOUT_MS = 25_000;
const GROQ_GAP_MS = 61_000;
const COOLDOWN_MS = 61_000;
const RETENTION_MS = 30 * 60_000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function metadata(provider) {
  return { name: provider.name, model: provider.model, type: provider.type };
}

function sanitizedError(error) {
  const code = error?.code;
  return typeof code === "string" && /^PROVIDER_[A-Z0-9_]{1,60}$/u.test(code)
    ? code : "PROVIDER_UNAVAILABLE";
}

function finalSyntheticText(content) {
  if (typeof content !== "string") return "";
  // No thinking traces, tool calls, response headers, or provider credentials.
  let text = content.trim();
  if (text.startsWith("<think>")) {
    const closing = text.indexOf("</think>");
    if (closing === -1) return "";
    text = text.slice(closing + 8).trim();
  }
  return text.slice(0, 16_000);
}

async function oneCase(provider, question, now) {
  const started = now();
  try {
    const response = await provider.generateChat(structuredClone(question.messages), {
      timeoutMs: TIMEOUT_MS, maxTokens: MAX_TOKENS, responseFormat: "json_object",
    });
    const parsed = question.validate(response);
    return {
      caseId: question.id, promptSha256: question.promptSha256,
      durationMs: Math.max(0, now() - started), validated: Boolean(parsed),
      reply: finalSyntheticText(parsed?.reply),
      rejectedResponse: parsed ? "" : finalSyntheticText(response?.content),
    };
  } catch (error) {
    return {
      caseId: question.id, promptSha256: question.promptSha256,
      durationMs: Math.max(0, now() - started), validated: false,
      error: sanitizedError(error),
    };
  }
}

async function runProvider(provider, questions, result, now, sleep) {
  for (const [index, question] of questions.entries()) {
    const attempt = await oneCase(provider, question, now);
    result.results.push(attempt);
    if (attempt.error) break; // quota, auth, or transport: no retry.
    if (provider.name === "Groq" && index < questions.length - 1) {
      await sleep(GROQ_GAP_MS);
    }
  }
  result.status = result.results.length === questions.length &&
    result.results.every((item) => !item.error) ? "COMPLETE" : "INCOMPLETE";
}

function createProviderBenchmark({ factory = createRegisteredProviders, now = Date.now, sleep = delay } = {}) {
  let run = null;
  let cooldownUntil = 0;

  function status() {
    if (run?.finishedAt && now() - run.finishedAt >= RETENTION_MS) run = null;
    return {
      providers: factory().map(metadata), suites: listBenchmarkSuites(),
      cooldownUntil, run: run ? structuredClone(run) : null,
    };
  }

  async function execute(selected, questions, target) {
    try {
      // Sequential runs bound resource use; they cannot compete for each other's quota.
      for (const [index, provider] of selected.entries()) {
        await runProvider(provider, questions, target.providers[index], now, sleep);
      }
      target.status = "COMPLETE";
    } catch {
      target.status = "INCOMPLETE";
    } finally {
      target.finishedAt = now();
      cooldownUntil = target.finishedAt + COOLDOWN_MS;
    }
  }

  function start({ suiteId, providers }) {
    if (run?.status === "RUNNING" || now() < cooldownUntil) return { error: "BENCHMARK_BUSY" };
    if (!Array.isArray(providers) || !providers.length || providers.length > MAX_PROVIDERS ||
        new Set(providers).size !== providers.length || providers.some((name) => typeof name !== "string")) {
      return { error: "INVALID_PROVIDER_SELECTION" };
    }
    const available = new Map(factory().map((provider) => [provider.name, provider]));
    const selected = providers.map((name) => available.get(name));
    if (selected.some((provider) => !provider)) return { error: "INVALID_PROVIDER_SELECTION" };
    const questions = prepareBenchmarkSuite(suiteId);
    if (!questions) return { error: "INVALID_SUITE" };
    run = {
      id: randomUUID(), suiteId, status: "RUNNING", startedAt: now(), finishedAt: null,
      providers: selected.map((provider) => ({ ...metadata(provider), status: "RUNNING", results: [] })),
    };
    void execute(selected, questions, run);
    return { run: structuredClone(run) };
  }

  return { status, start };
}

module.exports = { createProviderBenchmark };
