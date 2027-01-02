import React, { useEffect, useState } from "react";
import { readAdminJson } from "../../auth/adminFetch";

const API = "/api/admin/ai-test";
const ACTIVE = "RUNNING";
interface CaseInfo {
  id: string;
  language: string;
  question: string;
  expected: string;
}
interface SuiteInfo { id: string; title: string; cases: CaseInfo[] }
interface ProviderInfo { name: string; model: string; type: string }
interface Attempt {
  caseId: string;
  durationMs: number;
  validated: boolean;
  reply?: string;
  rejectedResponse?: string;
  error?: string;
}
interface ProviderResult extends ProviderInfo { status: string; results: Attempt[] }
interface BenchmarkRun { id: string; suiteId: string; status: string; providers: ProviderResult[] }
interface LabStatus {
  providers: ProviderInfo[];
  suites: SuiteInfo[];
  cooldownUntil: number;
  run: BenchmarkRun | null;
}

function CaseResult({ attempt, info }: Readonly<{ attempt: Attempt; info?: CaseInfo }>) {
  return (
    <article className="rounded-lg border border-slate-200 p-3">
      <h5 className="font-semibold">{attempt.caseId} · {info?.language} · {(attempt.durationMs / 1000).toFixed(2)}s</h5>
      {info && <><p className="mt-1 text-sm">{info.question}</p><p className="mt-1 text-xs text-slate-600">Expected: {info.expected}</p></>}
      <p className="mt-2 font-semibold text-sm">{attempt.error || (attempt.validated ? "Guard accepted" : "Guard rejected")}</p>
      <p className="whitespace-pre-wrap text-sm break-words">{attempt.reply || attempt.rejectedResponse || "No usable reply"}</p>
    </article>
  );
}

function RunResults({ run, suite }: Readonly<{ run: BenchmarkRun; suite?: SuiteInfo }>) {
  return (
    <section aria-label="Benchmark results" className="space-y-3">
      <p role="status" className="text-sm">Test status: {run.status}</p>
      {run.providers.map((provider) => (
        <div key={provider.name} className="border border-slate-200 rounded-xl p-3 space-y-2">
          <h4 className="font-semibold">{provider.name} · {provider.model}</h4>
          <p className="text-sm">{provider.results.filter((attempt) => attempt.validated).length}/{suite?.cases.length || 5} guard accepted · {provider.status}</p>
          {provider.results.map((attempt) => <CaseResult key={attempt.caseId} attempt={attempt} info={suite?.cases.find((item) => item.id === attempt.caseId)} />)}
        </div>
      ))}
      <p className="text-xs text-slate-600">Review factual correctness (5), selected language (2), clarity and traditional limitations (3). A guard pass alone is not a correctness score. Compare latency only alongside accuracy.</p>
    </section>
  );
}

function ProviderSelection({ providers, selected, toggle }: Readonly<{
  providers: ProviderInfo[];
  selected: string[];
  toggle: (name: string) => void;
}>) {
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold text-sm">Registered providers</legend>
      {providers.map((provider) => (
        <label key={provider.name} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={selected.includes(provider.name)} onChange={() => toggle(provider.name)} />
          <span>{provider.name} · {provider.model}</span>
        </label>
      ))}
      {!providers.length && <p>No registered provider available.</p>}
    </fieldset>
  );
}

export function ProviderBenchmarkPanel({ previewMode }: Readonly<{ previewMode?: boolean }>) {
  const [opened, setOpened] = useState(false);
  const [status, setStatus] = useState<LabStatus | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [suiteId, setSuiteId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function refresh(initial = false) {
    setLoading(true);
    setError("");
    try {
      const next = await readAdminJson<LabStatus>(API);
      setStatus(next);
      if (initial) {
        setSelected(next.providers.map((provider) => provider.name));
        setSuiteId(next.suites[0]?.id || "");
      }
    } catch {
      setError("AI Test Lab unavailable. Verified Foundation owner login is required.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!opened || status?.run?.status !== ACTIVE || error) return;
    const timer = window.setTimeout(() => { void refresh(); }, 5000);
    return () => window.clearTimeout(timer);
  }, [opened, status, error]);

  async function start() {
    setLoading(true);
    setError("");
    try {
      const response = await readAdminJson<{ run: BenchmarkRun }>(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suiteId, providers: selected }),
      });
      setStatus((previous) => previous ? { ...previous, run: response.run } : previous);
    } catch {
      setError("Test did not start. Refresh status before trying again.");
    } finally {
      setLoading(false);
    }
  }
  function toggle(name: string) {
    setSelected((previous) => previous.includes(name) ? previous.filter((item) => item !== name) : [...previous, name]);
  }
  const suite = status?.suites.find((item) => item.id === suiteId);
  const running = status?.run?.status === ACTIVE;
  const cooling = Boolean(status && Date.now() < status.cooldownUntil);
  return (
    <section className="rounded-2xl bg-white border border-emerald-100 p-4 text-slate-900 space-y-3" aria-label="Foundation AI Test Lab">
      <h3 className="font-bold text-lg">Foundation AI Test Lab</h3>
      <p className="text-sm text-slate-600">Owner-only synthetic comparison. No customer data or changes to live routing.</p>
      {!opened && <button type="button" disabled={previewMode} onClick={() => { setOpened(true); void refresh(true); }} className="rounded-lg px-3 py-2 bg-slate-900 text-white disabled:opacity-50">Open AI Test Lab</button>}
      {opened && <button type="button" disabled={loading} onClick={() => void refresh(!status)} className="rounded-lg border px-3 py-2">Refresh test status</button>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {opened && status && (
        <>
          <label className="block text-sm font-semibold">Test suite
            <select value={suiteId} onChange={(event) => setSuiteId(event.target.value)} className="block rounded border p-2">
              {status.suites.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          <ProviderSelection providers={status.providers} selected={selected} toggle={toggle} />
          <p className="text-sm">{selected.length * (suite?.cases.length || 0)} maximum provider calls; existing API allowance only. Tests run once with no retry on unavailable providers.</p>
          {cooling && <p className="text-sm">Cooldown active. Refresh after one minute.</p>}
          <button type="button" disabled={loading || running || cooling || !suite || !selected.length} onClick={() => void start()} className="rounded-lg px-3 py-2 bg-emerald-700 text-white disabled:opacity-50">Run selected AI tests</button>
          {status.run && <RunResults run={status.run} suite={status.suites.find((item) => item.id === status.run?.suiteId)} />}
        </>
      )}
    </section>
  );
}
