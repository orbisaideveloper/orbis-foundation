// @vitest-environment node
import { createRequire } from "node:module";
import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import request from "supertest";
const require = createRequire(import.meta.url);
const { createProviderBenchmark } = require("../ai/benchmark/ProviderBenchmark.cjs");
const { prepareBenchmarkSuite } = require("../ai/benchmark/BenchmarkSuites.cjs");
const { createRegisteredProviders } = require("../ai/providers/ProviderFactories.cjs");
const { createProviderBenchmarkRouter } = require("../provider-benchmark-api.cjs");
const { createAuthenticatedUserMiddleware, REQUIRED_ADMIN_EMAIL } = require("../admin-auth.cjs");

const suiteId = "maya-astrology-v1";
const ok = { content: JSON.stringify({ reply: "Traditional interpretation; not guaranteed." }) };
const fixtureProvider = (name, result = ok) => ({
  name, model: "synthetic-test-model", type: "cloud",
  generateChat: vi.fn().mockResolvedValue(result),
});

afterEach(() => vi.unstubAllEnvs());

describe("Foundation owner synthetic AI comparison", () => {
  it("uses five identical validated prompt sets and automatically includes future registered providers", async () => {
    const providers = [fixtureProvider("Ollama"), fixtureProvider("Hugging Face"), fixtureProvider("Groq"), fixtureProvider("Future Gemini")];
    const sleep = vi.fn().mockResolvedValue(undefined);
    let tick = 1000;
    const lab = createProviderBenchmark({ factory: () => providers, sleep, now: () => tick++ });
    expect(lab.status().providers.map((p) => p.name)).toEqual(providers.map((p) => p.name));
    const accepted = lab.start({ suiteId, providers: providers.map((p) => p.name) });
    expect(accepted.run.status).toBe("RUNNING");
    expect(lab.start({ suiteId, providers: ["Groq"] })).toEqual({ error: "BENCHMARK_BUSY" });
    await vi.waitFor(() => expect(lab.status().run.status).toBe("COMPLETE"));
    const run = lab.status().run;
    for (const provider of providers) {
      expect(provider.generateChat).toHaveBeenCalledTimes(5);
      expect(provider.generateChat.mock.calls).toEqual(providers[0].generateChat.mock.calls);
      expect(provider.generateChat.mock.calls[0][1]).toMatchObject({ timeoutMs: 25000, maxTokens: 768 });
    }
    expect(sleep.mock.calls).toEqual([[61000], [61000], [61000], [61000]]);
    expect(run.providers.every((p) => p.results.length === 5 && p.results.every((item) => item.validated))).toBe(true);
    expect(run.providers[0].results.map((item) => item.promptSha256)).toEqual(prepareBenchmarkSuite(suiteId).map((q) => q.promptSha256));
    expect(new Set(run.providers[0].results.map((item) => item.promptSha256)).size).toBe(5);
    expect(lab.start({ suiteId, providers: ["Groq"] })).toEqual({ error: "BENCHMARK_BUSY" });
    tick += 31 * 60000;
    expect(lab.status().run).toBeNull();
  });

  it("records guard-rejected synthetic prose but discards hidden thinking, and never retries transport errors", async () => {
    const bad = fixtureProvider("Bad", { content: '<think>hidden reason</think> {"reply":"Saturn in Taurus."}' });
    const failure = fixtureProvider("Fail");
    failure.generateChat.mockRejectedValue({ code: "PROVIDER_UNAVAILABLE_429", message: "sensitive raw error" });
    const unknown = fixtureProvider("Unknown");
    unknown.generateChat.mockRejectedValue({ code: "arbitrary secret" });
    const lab = createProviderBenchmark({ factory: () => [bad, failure, unknown], sleep: async () => {} });
    lab.start({ suiteId, providers: ["Bad", "Fail", "Unknown"] });
    await vi.waitFor(() => expect(lab.status().run.status).toBe("COMPLETE"));
    const [first, second, third] = lab.status().run.providers;
    expect(first.results[0]).toMatchObject({ validated: false, rejectedResponse: '{"reply":"Saturn in Taurus."}' });
    expect(first.results[0].rejectedResponse).not.toContain("hidden");
    expect(second.status).toBe("INCOMPLETE");
    expect(second.results[0].error).toBe("PROVIDER_UNAVAILABLE_429");
    expect(third.results[0].error).toBe("PROVIDER_UNAVAILABLE");
    expect(failure.generateChat).toHaveBeenCalledTimes(1);
    expect(unknown.generateChat).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(lab.status())).not.toContain("sensitive raw error");
  });

  it("rejects unknown suites, duplicate providers, unauthorized models and unbounded selections", () => {
    const provider = fixtureProvider("Ollama");
    const lab = createProviderBenchmark({ factory: () => [provider] });
    for (const selection of [[], ["Ollama","Ollama"], ["Unregistered"], [1], Array(9).fill("Ollama"), "Ollama"]) {
      expect(lab.start({ suiteId, providers: selection })).toEqual({ error: "INVALID_PROVIDER_SELECTION" });
    }
    expect(lab.start({ suiteId:"custom", providers:["Ollama"] })).toEqual({ error: "INVALID_SUITE" });
    expect(provider.generateChat).not.toHaveBeenCalled();
  });

  it("uses fresh instances from the shared configured registry without changing provider health", () => {
    vi.stubEnv("GROQ_ENABLED", "true");
    const live = createRegisteredProviders();
    const isolated = createRegisteredProviders();
    expect(isolated.map((p) => p.name)).toEqual(live.map((p) => p.name));
    isolated[0].markUnavailable();
    expect(live[0].getMetadata().health.state).toBe("UNKNOWN");
    vi.stubEnv("GROQ_ENABLED", "false");
    expect(createRegisteredProviders().some((p) => p.name === "Groq")).toBe(false);
  });
});

function appFor(user, benchmark) {
  const authMiddleware = createAuthenticatedUserMiddleware({
    resolveConfiguration: () => ({ supabaseUrl: "configured", supabaseAnonKey: "public" }),
    createClient: () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
  });
  const app = express();
  app.use(express.json());
  app.use("/lab", createProviderBenchmarkRouter({ authMiddleware, benchmark }));
  return app;
}
const owner = { id: "owner", email: REQUIRED_ADMIN_EMAIL, email_confirmed_at: "2027-01-02" };
const bearer = "Bearer test.token";
describe("owner-only AI test access and request shape", () => {
  it("fails closed without verified allowlisted owner, even if another user is an admin", async () => {
    vi.stubEnv("ADMIN_EMAIL_ALLOWLIST", REQUIRED_ADMIN_EMAIL);
    const benchmark = { status: vi.fn(), start: vi.fn() };
    expect((await request(appFor(owner, benchmark)).get("/lab")).status).toBe(401);
    for (const user of [{...owner, email: "other@example.com", app_metadata: { admin: true }}, {...owner, email_confirmed_at: null}]) {
      expect((await request(appFor(user, benchmark)).get("/lab").set("Authorization", bearer)).status).toBe(403);
      expect((await request(appFor(user, benchmark)).post("/lab").set("Authorization", bearer).send({suiteId,providers:["Groq"]})).status).toBe(403);
    }
    vi.stubEnv("ADMIN_EMAIL_ALLOWLIST", "");
    expect((await request(appFor(owner, benchmark)).get("/lab").set("Authorization", bearer)).status).toBe(403);
    expect(benchmark.status).not.toHaveBeenCalled();
    expect(benchmark.start).not.toHaveBeenCalled();
  });

  it("allows only registered suite payload; owner result is not cacheable", async () => {
    vi.stubEnv("ADMIN_EMAIL_ALLOWLIST", REQUIRED_ADMIN_EMAIL);
    const benchmark = { status: vi.fn().mockReturnValue({ providers: [] }), start: vi.fn().mockReturnValue({ run: {id:"r"} }) };
    const app = appFor(owner, benchmark);
    const read = await request(app).get("/lab").set("Authorization", bearer);
    expect(read.status).toBe(200);
    expect(read.headers["cache-control"]).toBe("no-store");
    for(const invalid of [null, {suiteId,providers:["Groq"],prompt:"unsafe"}, {suiteId,providers:"Groq"}, {suiteId:1,providers:[]}]) {
      expect((await request(app).post("/lab").set("Authorization", bearer).send(invalid)).status).toBe(400);
    }
    expect(benchmark.start).not.toHaveBeenCalled();
    expect((await request(app).post("/lab").set("Authorization", bearer).send({suiteId,providers:["Groq"]})).status).toBe(202);
    benchmark.start.mockReturnValue({error:"BENCHMARK_BUSY"});
    expect((await request(app).post("/lab").set("Authorization", bearer).send({suiteId,providers:["Groq"]})).status).toBe(409);
    benchmark.start.mockReturnValue({error:"INVALID_PROVIDER_SELECTION"});
    expect((await request(app).post("/lab").set("Authorization", bearer).send({suiteId,providers:["Unregistered"]})).status).toBe(400);
  });
});
