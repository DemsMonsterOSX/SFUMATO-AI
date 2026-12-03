"use client";

import { Rocket, Server, Square, Zap } from "lucide-react";
import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "@/hooks/useApi";
import { api } from "@/lib/api";

type Row = { t: number; produced_per_s: number; consumed_per_s: number; lag: number; producing: boolean };
type Power = { reachable: boolean; reason?: string; status?: "idle" | "running" | "done" | "stopped" | "failed"; rate?: number; seconds?: number; error?: string;
  timeline?: Row[]; summary?: { sent: number; errors: number; peak_lag: number; final_lag: number } };
type Scorer = { host: string; active: boolean; throughput_per_s: number; partitions: number[]; latency_ms?: { p95: number | null } };
type Overview = { scorers: Scorer[] };

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const k = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 100_000 ? 0 : 1)}K` : n(v));
const LEVELS = [30_000, 60_000, 100_000];

export function PowerTest() {
  const { data: p, reload } = useApi<Power>("stream/power", 2000);
  const { data: s } = useApi<Overview>("stream/overview", 2000);
  const [rate, setRate] = useState(100_000);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const running = p?.status === "running";
  const rows = p?.timeline ?? [];
  const last = rows[rows.length - 1];
  const produced = running && last ? last.produced_per_s : 0;
  const consumed = running && last ? last.consumed_per_s : 0;
  const peak = rows.reduce((m, r) => Math.max(m, r.consumed_per_s), 0);
  const active = (s?.scorers ?? []).filter((x) => x.active);
  const vms = Array.from(active.reduce((m, x) => {
    const vm = x.host.replace(/^(sfumato-scorer-c4-\d+)-\d+$/, "$1");
    const cur = m.get(vm) ?? { rate: 0, procs: 0, parts: 0 };
    m.set(vm, { rate: cur.rate + x.throughput_per_s, procs: cur.procs + 1, parts: cur.parts + x.partitions.length });
    return m;
  }, new Map<string, { rate: number; procs: number; parts: number }>())).sort((a, b) => a[0].localeCompare(b[0]));

  async function launch() {
    if (!window.confirm(`Launch a power test at ${n(rate)} flows per second for 2 minutes?\n\nIt loads the real cluster and raises live alerts.`)) return;
    setBusy(true); setErr(null);
    try {
      await api("stream/power", { method: "POST", body: JSON.stringify({ rate, seconds: 120 }) });
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function stop() {
    setBusy(true); setErr(null);
    try { await api("stream/power/stop", { method: "POST" }); reload(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return (
    <section id="power" className="mt-6 scroll-mt-4 rounded-3xl border p-4 md:p-5" style={{ borderColor: running ? "#2dd4bf" : "rgba(100,116,139,0.35)", boxShadow: running ? "0 0 60px -20px rgba(45,212,191,0.55)" : undefined }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-light text-slate-50"><Zap className={`h-5 w-5 text-teal-300 ${running ? "animate-pulse" : ""}`} />Live power test</h2>
          <p className="text-xs text-slate-400">Real load on the cluster: 3 Kafka brokers, dedicated scorer workers, one load generator.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-slate-600/60 p-1" role="group" aria-label="Target rate">
            {LEVELS.map((l) => (
              <button key={l} disabled={running} onClick={() => setRate(l)} aria-pressed={rate === l}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition disabled:opacity-60 ${rate === l ? "bg-slate-100 text-slate-900" : "text-slate-300 hover:text-white"}`}>{k(l)}/s</button>
            ))}
          </div>
          {running ? (
            <button onClick={stop} disabled={busy} className="flex items-center gap-2 rounded-full bg-rose-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-rose-300 disabled:opacity-60"><Square className="h-4 w-4" />Stop</button>
          ) : (
            <button onClick={launch} disabled={busy || !p?.reachable} className="flex items-center gap-2 rounded-full bg-teal-300 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-teal-200 hover:shadow-[0_10px_30px_-8px_rgba(45,212,191,0.8)] disabled:cursor-not-allowed disabled:opacity-50"><Rocket className="h-4 w-4" />Full power</button>
          )}
        </div>
      </div>
      {p && !p.reachable && <p className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-xs text-amber-200">{p.reason}</p>}
      {(err || p?.error) && <p className="mt-3 rounded-xl border border-rose-400/30 bg-rose-400/5 p-3 text-xs text-rose-200">{err ?? p?.error}</p>}

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl bg-[#0a1128] p-4 lg:col-span-2">
          <div className="text-xs text-slate-400">Flows processed per second</div>
          <div className="text-6xl font-extralight tabular-nums tracking-tight text-teal-300 md:text-7xl" aria-live="polite">{n(running ? consumed : active.reduce((a, x) => a + x.throughput_per_s, 0))}</div>
          <div className="mt-1 text-xs text-slate-500">{running ? `sent ${n(produced)}/s · target ${n(p?.rate ?? 0)}/s · ${last?.t ?? 0} s of ${p?.seconds ?? 0}` : "regular traffic, no test running"}</div>
        </div>
        <div className="rounded-2xl bg-[#0a1128] p-4">
          <div className="text-xs text-slate-400">Peak of this test</div>
          <div className="text-4xl font-extralight tabular-nums text-slate-50">{peak ? n(peak) : "—"}</div>
          <div className="mt-1 text-xs text-slate-500">flows per second{p?.summary ? ` · ${n(p.summary.sent)} sent, ${n(p.summary.errors)} errors` : ""}</div>
        </div>
        <div className="rounded-2xl bg-[#0a1128] p-4">
          <div className="text-xs text-slate-400">Backlog</div>
          <div className={`text-4xl font-extralight tabular-nums ${last && p?.rate && last.lag > p.rate * 3 ? "text-rose-300" : "text-slate-50"}`}>{running && last ? n(last.lag) : "—"}</div>
          <div className="mt-1 text-xs text-slate-500">messages waiting in Kafka</div>
        </div>
      </div>

      <div className="mt-3 h-56 rounded-2xl bg-[#0a1128] p-2">
        {rows.length > 1 ? (
          <ResponsiveContainer>
            <AreaChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,178,255,0.08)" />
              <XAxis dataKey="t" tick={{ fill: "#94a3b8", fontSize: 11 }} unit=" s" />
              <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={k} width={46} />
              <Tooltip contentStyle={{ background: "#08102a", border: "1px solid rgba(148,178,255,0.15)", borderRadius: 12, fontSize: 12 }} formatter={(v: number) => n(v)} />
              <Area type="monotone" dataKey="produced_per_s" name="sent /s" stroke="#fbbf24" fill="#fbbf24" fillOpacity={0.08} isAnimationActive={false} />
              <Area type="monotone" dataKey="consumed_per_s" name="processed /s" stroke="#2dd4bf" fill="#2dd4bf" fillOpacity={0.28} strokeWidth={2} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        ) : <div className="flex h-full items-center justify-center text-sm text-slate-500">{running ? "Starting the producers…" : "Press Full power to see the curve rise."}</div>}
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {vms.length === 0 && <p className="text-sm text-slate-500 md:col-span-3">No scorer is reporting.</p>}
        {vms.map(([vm, w]) => (
          <div key={vm} className="rounded-2xl border border-slate-700/40 p-3">
            <div className="flex items-center justify-between text-xs text-slate-300"><span className="flex items-center gap-2"><Server className="h-3.5 w-3.5 text-teal-300" />{vm.replace("sfumato-", "")}</span><span className="text-slate-500">{w.procs} processes · {w.parts} partitions</span></div>
            <div className="mt-1 text-2xl font-light tabular-nums text-slate-50">{n(w.rate)}<span className="ml-1 text-xs text-slate-500">flows/s</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-teal-400 to-cyan-300 transition-[width] duration-700" style={{ width: `${Math.min(100, (w.rate / 45_000) * 100)}%` }} /></div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-slate-500">Reference measured on 2 December: 100,000 flows per second held with 3 workers (one run). Spot workers can be reclaimed by Google.</p>
    </section>
  );
}
