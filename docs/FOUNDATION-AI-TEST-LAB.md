# Foundation AI Test Lab — owner diagnostic only

## Scope
The Foundation Models screen contains a separate, explicit owner-only diagnostic.
The existing public Maya gateway, automatic model selection, customer identity,
accounting, model health and routing records stay unchanged. Preview visitors
cannot open the diagnostic. Server verifies Foundation Supabase identity,
confirmed email and the existing configured owner allowlist on every request;
an unrelated administrator is denied.

## Provider and suite extension
`orbis-server/ai/providers/ProviderFactories.cjs` is the common registry of
configured providers. Both the live manager and each benchmark get fresh
instances; diagnostics cannot change live provider state. Add a supported new
provider to that registry only after it is genuinely configured and approved.
It then becomes selectable automatically. Gemini is currently not registered in
the verified Foundation runtime. No new keys, model subscriptions or provider
routing settings are introduced by this lab.

`orbis-server/ai/benchmark/BenchmarkSuites.cjs` defines reviewed fixed synthetic
suites. The first is Maya astrology and language: five equal questions, selected
Bengali/Hindi/English, one immutable precomputed synthetic birth-chart fixture
(the existing contract-test fixture), same prompt digest per question across all
providers. New suites must use synthetic data and explicit expected facts. The
route does not accept user prompts, arbitrary model IDs, custom URLs, uploads
or real profiles. There is no model training or provider substitution.

## Execution contract
- Owner GET `/api/admin/ai-test`: registered provider metadata, suite definitions,
  current in-memory result. POST accepts exactly `suiteId` and selected provider
  names; 202 starts one run, 409 if busy/cooling down. Authentication and owner
  membership are server-side. Responses are non-cacheable.
- One run per process; no automatic triggers. Max eight providers and five calls
  per current suite, each capped at 768 tokens/25 seconds. Groq calls at least
  61 seconds apart. Stop a provider on transport, authentication or quota failure;
  do not retry or silently substitute a model. Cooldown at least 61 seconds.
- Actual returned synthetic final answers and timings are displayed with schema /
  chart consistency rejection status and expected facts. No hidden reasoning,
  raw errors, credentials, or real customer data. Results are memory-only with
  30-minute expiry; a process restart clears them. Export evidence privately
  after testing; no database writes or automatic external sharing.
- Review factual correctness (0–5), selected language (0–2), explanation and
  limits (0–3), and latency separately. A guard pass is not semantic proof and
  a failed/incomplete run cannot be ranked as a winner based on unequal data.

## Mapping and executable evidence
- UI: Foundation Admin > Models > Foundation AI Test Lab, open/refresh, suite
  select, provider checkboxes, Run selected AI tests, individual results.
- API: owner GET/POST /api/admin/ai-test; verified user, owner allowlist, safe
  request shape, single active job, release/cooldown, no cache.
- Unit: `orbis-server/__tests__/provider-benchmark.test.mjs` (fixed prompt
  parity, fresh registry, future provider, rejection, unavailable, owner/busy/
  invalid input). `src/admin/dashboard/sections/__tests__/ProviderBenchmarkPanel.test.tsx`
  (explicit open, single-provider selection, result visibility, preview denial).
- Existing registered browser suite: `tests/e2e/provider-benchmark-mobile.spec.ts`
  (@smoke public preview cannot run or invoke lab API). Owner-authenticated
  production synthetic comparison is verified separately after approved deploy.
- No change to native Android mappings or Khata/Maya customer navigation.
