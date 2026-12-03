"use client";

import { Maximize2, Rocket, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { PowerTest } from "@/components/power-test";
import { Empty, ErrorNote, Skeleton } from "@/components/ui";
import { useApi } from "@/hooks/useApi";

type Funnel = { published: boolean; days: number; period: string; connections: number; raw_alerts: number; auto_closed: number; to_analysts: number;
  confirmed: number; false_alarms: number; raw_precision: number; precision: number; attacks_missed: number };
type Status = "live" | "key" | "compatible" | "roadmap";
type Item = { key: string; name: string; group: "sources" | "ai" | "intel" | "response"; status: Status; how: string };
type Stream = { active: boolean; totals: { throughput_per_s: number } };
type Physical = { mqtt?: { connected: boolean; messages: number } };

const TONE: Record<Status, { color: string; label: string }> = {
  live: { color: "#2dd4bf", label: "Live here" },
  key: { color: "#60a5fa", label: "Connector ready, needs a key" },
  compatible: { color: "#fbbf24", label: "Compatible, not tested" },
  roadmap: { color: "#64748b", label: "Roadmap" },
};
const BRAND: Record<string, string> = { gcp: "#8ab4f8", aws: "#ff9900", azure: "#3ba0ff", meraki: "#78be20", flows: "#e2e8f0", rest: "#c4b5fd",
  virustotal: "#6ea8ff", bedrock: "#ff9900", foundry: "#3ba0ff", gemini: "#8ab4f8", qwen: "#a78bfa" };
const n = (v: number) => Math.round(v).toLocaleString("en-US");

function useCount(to: number, run: number, delay = 0) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(to); return; }
    let raf = 0;
    const t0 = performance.now() + delay;
    setV(0);
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1800));
      setV(to * (1 - Math.pow(1 - k, 4)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, run, delay]);
  return v;
}

function Dots({ path, color, count, seconds, r = 2.6, spread = 3 }: { path: string; color: string; count: number; seconds: number; r?: number; spread?: number }) {
  return (
    <g className="motion-reduce:hidden">
      {Array.from({ length: count }, (_, i) => (
        <circle key={i} r={r} fill={color} cy={((i * 7) % 5 - 2) * spread} filter="url(#glow)">
          <animateMotion dur={`${seconds + (i % 3) * 0.25}s`} begin={`-${(i * seconds) / count}s`} repeatCount="indefinite" path={path} />
        </circle>
      ))}
    </g>
  );
}

/** The turning rings of the engine, with alerts of several colours falling into it. */
function Engine({ x, y }: { x: number; y: number }) {
  const rings = [{ r: 88, k: 44, c: "#2dd4bf", s: 40, d: 3.1 }, { r: 68, k: 34, c: "#2dd4bf", s: 28, d: 2.6 }, { r: 47, k: 22, c: "#fbbf24", s: 20, d: 1.9 }, { r: 27, k: 12, c: "#60a5fa", s: 14, d: 1.7 }];
  return (
    <g>
      <circle cx={x} cy={y} r={170} fill="none" stroke="#2dd4bf" strokeOpacity={0.12} strokeWidth={26} strokeDasharray="2 9" />
      <circle cx={x} cy={y} r={132} fill="url(#core)" />
      {[116, -116].map((o, i) => (
        <path key={o} d={`M ${x - 82} ${y - o} A 142 142 0 0 ${i ? 0 : 1} ${x + 82} ${y - o}`} fill="none" stroke="#2dd4bf" strokeWidth={2.5} strokeOpacity={0.75} />
      ))}
      {rings.map((g, j) => (
        <g key={g.r}>
          {Array.from({ length: g.k }, (_, i) => {
            const a = (i / g.k) * Math.PI * 2;
            return <circle key={i} cx={x + Math.cos(a) * g.r} cy={y + Math.sin(a) * g.r} r={g.d} fill={j > 1 && i % 4 === 0 ? "#f87171" : g.c} opacity={0.45 + ((i * 3) % 5) / 9} />;
          })}
          <animateTransform attributeName="transform" type="rotate" from={`0 ${x} ${y}`} to={`${j % 2 ? -360 : 360} ${x} ${y}`} dur={`${g.s}s`} repeatCount="indefinite" />
        </g>
      ))}
      <circle cx={x} cy={y} r={20} fill="none" stroke="#2dd4bf" className="motion-reduce:hidden">
        <animate attributeName="r" values="10;104" dur="2.4s" repeatCount="indefinite" />
        <animate attributeName="stroke-opacity" values="0.8;0" dur="2.4s" repeatCount="indefinite" />
      </circle>
    </g>
  );
}

function CommandMap({ d, items, run, onPick }: { d: Funnel; items: Item[]; run: number; onPick: (i: Item) => void }) {
  const raw = useCount(d.raw_alerts, run, 250);
  const auto = useCount(d.auto_closed, run, 1000);
  const human = useCount(d.to_analysts, run, 1300);
  const sources = ["flows", "meraki", "gcp", "aws", "azure", "rest", "virustotal", "cisa_kev", "elastic"]
    .map((k) => items.find((i) => i.key === k)).filter((i): i is Item => !!i);
  const num = { fontSize: 38, fontWeight: 300, fill: "#f1f5f9" } as const;
  const cap = { fontSize: 14, fill: "#94a3b8" } as const;
  const autoPath = "M 905 322 C 985 310 990 170 1085 170";
  const humanPath = "M 905 360 C 985 372 990 520 1085 520";
  return (
    <div className="overflow-x-auto">
      <svg viewBox="0 0 1440 690" className="w-full min-w-[720px] select-none" role="img"
        aria-label={`${n(d.raw_alerts)} raw alerts, ${n(d.auto_closed)} handled automatically, ${n(d.to_analysts)} to analysts`}>
        <defs>
          <filter id="glow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="2" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          <radialGradient id="core"><stop offset="0%" stopColor="#14b8a6" stopOpacity="0.28" /><stop offset="100%" stopColor="#14b8a6" stopOpacity="0" /></radialGradient>
        </defs>

        {/* sources, converging on the engine */}
        <path d="M 232 70 C 310 200 310 480 232 612" fill="none" stroke="#a16207" strokeOpacity={0.5} />
        {sources.map((s, i) => {
          const y = 82 + i * 65;
          const bow = 232 + 58 * Math.sin((i / (sources.length - 1)) * Math.PI);
          const path = `M ${bow} ${y} C ${bow + 110} ${y} 350 341 455 341`;
          const on = s.status === "live" || s.key === "virustotal" || s.key === "cisa_kev";
          return (
            <g key={s.key} className="cursor-pointer" onClick={() => onPick(s)} tabIndex={0} role="button" aria-label={`${s.name}: ${TONE[s.status].label}`}
              onKeyDown={(e) => { if (e.key === "Enter") onPick(s); }}>
              <rect x={6} y={y - 22} width={bow + 6} height={44} fill="transparent" />
              <text x={bow - 20} y={y + 5} textAnchor="end" fontSize={15} fontWeight={600} fill={BRAND[s.key] ?? "#e2e8f0"}>{s.name.replace(" (Kafka)", "").replace(" ingestion API", " API")}</text>
              <path d={path} fill="none" stroke="#64748b" strokeOpacity={s.status === "live" ? 0.5 : 0.28} strokeWidth={s.status === "live" ? 5 : 1.5}
                strokeDasharray={s.status === "live" ? undefined : "4 6"} />
              {on && s.status === "live" && <Dots path={path} color={TONE.live.color} count={s.key === "flows" ? 9 : 4} seconds={2.4} spread={0.6} r={s.key === "flows" ? 2.8 : 2} />}
              <circle cx={bow} cy={y} r={7} fill="#0a1128" stroke={TONE[s.status].color} strokeWidth={2.5} />
            </g>
          );
        })}

        {/* assistant banner */}
        <path d="M 430 78 Q 700 38 970 78" fill="none" stroke="#2dd4bf" strokeOpacity={0.4} />
        <text x={700} y={44} textAnchor="middle" fontSize={15} letterSpacing={5} fill="#e2e8f0" fontWeight={600}>DA VINCI AGENTIC ASSISTANT</text>

        {/* raw alerts into the engine */}
        <Dots path="M 405 341 C 500 300 560 380 660 345" color="#f87171" count={16} seconds={1.9} spread={11} r={2.2} />
        <Dots path="M 405 341 C 500 390 560 300 660 335" color="#fbbf24" count={12} seconds={2.2} spread={9} r={2} />
        <Dots path="M 420 341 C 520 330 570 360 660 341" color="#60a5fa" count={9} seconds={2.6} spread={13} r={1.8} />
        <Engine x={700} y={341} />
        <rect x={408} y={300} width={150} height={92} rx={14} fill="#070d20" opacity={0.82} />
        <text x={483} y={346} textAnchor="middle" {...num}>{n(raw)}</text>
        <text x={483} y={374} textAnchor="middle" {...cap}>Raw alerts</text>
        <rect x={850} y={300} width={112} height={92} rx={14} fill="#070d20" opacity={0.85} />
        <text x={906} y={346} textAnchor="middle" {...num}>{n(human)}</text>
        <text x={906} y={374} textAnchor="middle" {...cap}>Cases</text>
        <Dots path="M 770 341 L 850 341" color="#2dd4bf" count={5} seconds={1.3} spread={4} />

        {/* automated branch */}
        <path d={autoPath} fill="none" stroke="#0f766e" strokeWidth={24} strokeOpacity={0.75} />
        <path d="M 1085 170 L 1405 170" stroke="#0f766e" strokeWidth={22} strokeOpacity={0.75} />
        <Dots path="M 800 300 C 900 250 960 170 1085 170 L 1405 170" color="#5eead4" count={26} seconds={3.4} spread={3.4} />
        <circle cx={1085} cy={170} r={29} fill="#0a1128" stroke="#2dd4bf" strokeWidth={2.5} />
        <path d="M1077 162h16v14h-16z M1085 155v7 M1080 168h2 M1088 168h2" stroke="#5eead4" strokeWidth={2.2} fill="none" />
        <text x={1085} y={80} textAnchor="middle" {...num}>{n(auto)}</text>
        <text x={1085} y={106} textAnchor="middle" {...cap}>Handled automatically</text>
        <path d="M1085 116v24" stroke="#2dd4bf" strokeDasharray="2 3" />
        <text x={1405} y={146} textAnchor="end" fontSize={15} fill="#5eead4" fontWeight={600}>{((d.auto_closed / d.raw_alerts) * 100).toFixed(1)}% closed</text>

        {/* analyst branch */}
        <path d={humanPath} fill="none" stroke="#64748b" strokeWidth={9} strokeOpacity={0.6} />
        <Dots path={humanPath} color="#fbbf24" count={3} seconds={2.8} spread={0.5} r={3.2} />
        <circle cx={1085} cy={520} r={29} fill="#0a1128" stroke="#cbd5e1" strokeWidth={2.5} />
        <circle cx={1085} cy={512} r={7} fill="#e2e8f0" /><path d="M1071 534c2-13 26-13 28 0z" fill="#e2e8f0" />
        <path d="M1085 550v20" stroke="#cbd5e1" strokeDasharray="2 3" />
        <text x={1085} y={610} textAnchor="middle" {...num}>{n(human)}</text>
        <text x={1085} y={636} textAnchor="middle" {...cap}>In the analysts&apos; hands</text>
        {[{ y: 470, v: d.confirmed, t: "confirmed attacks", c: "#f87171" }, { y: 570, v: d.false_alarms, t: "false alarms", c: "#60a5fa" }].map((o) => {
          const p = `M 1114 520 C 1170 520 1160 ${o.y} 1230 ${o.y}`;
          return (
            <g key={o.t}>
              <path d={p} fill="none" stroke={o.c} strokeOpacity={0.55} strokeWidth={2} />
              <Dots path={p} color={o.c} count={o.v > 100 ? 5 : 1} seconds={2} spread={0} />
              <path d={`M1236 ${o.y + 5}l9-10 9 10 M1236 ${o.y - 3}l9-10 9 10`} stroke={o.c} strokeWidth={2.4} fill="none" />
              <text x={1266} y={o.y + 3} fontSize={24} fill="#f1f5f9" fontWeight={300}>{n(o.v)}</text>
              <text x={1266} y={o.y + 22} fontSize={12} fill="#94a3b8">{o.t}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const GROUPS: { key: Item["group"]; title: string }[] = [
  { key: "sources", title: "Data sources" }, { key: "ai", title: "AI engines" }, { key: "intel", title: "Threat intelligence" }, { key: "response", title: "Response and ITSM" },
];

export default function CommandCenterDemo() {
  const { data: d, error } = useApi<Funnel>("bigdata/demo-funnel");
  const { data: integ } = useApi<{ items: Item[] }>("bigdata/integrations", 20000);
  const { data: stream } = useApi<Stream>("stream/overview", 4000);
  const { data: phys } = useApi<Physical>("physical/overview", 5000);
  const [run, setRun] = useState(1);
  const [picked, setPicked] = useState<Item | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const items = useMemo(() => integ?.items ?? [], [integ]);
  const counts = useMemo(() => items.reduce((a, i) => ({ ...a, [i.status]: (a[i.status] ?? 0) + 1 }), {} as Record<string, number>), [items]);
  const kpis = d?.published ? [
    { label: "Connections analysed", value: `${(d.connections / 1e6).toFixed(1)} M`, sub: `${d.days} replayed days` },
    { label: "Live stream", value: stream?.active ? `${n(stream.totals.throughput_per_s)}/s` : "idle", sub: "flows being scored now" },
    { label: "Capacity measured", value: "100K/s", sub: "3 workers, 2 December" },
    { label: "Camera messages", value: phys?.mqtt ? n(phys.mqtt.messages) : "n/a", sub: phys?.mqtt?.connected ? "MQTT connected" : "MQTT not connected" },
    { label: "Alert quality", value: `${(d.precision * 100).toFixed(1)}%`, sub: `against ${(d.raw_precision * 100).toFixed(1)}% before` },
  ] : [];

  return (
    <div ref={box} className="rounded-3xl [&:fullscreen]:overflow-y-auto border border-slate-700/30 bg-[#070d20] p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs text-slate-500">Demo · measured on public data</div>
          <h1 className="text-2xl font-light tracking-tight text-slate-50 md:text-3xl">SFUMATO Command Center</h1>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-full border border-slate-600/60 px-3 py-1.5 text-slate-300">{d?.published ? `${d.days} days replayed` : "…"}</span>
          <button onClick={() => document.getElementById("power")?.scrollIntoView({ behavior: "smooth" })} className="flex items-center gap-1.5 rounded-full bg-teal-300 px-3 py-1.5 font-semibold text-slate-950 hover:bg-teal-200"><Rocket className="h-3.5 w-3.5" />Power test</button>
          <button onClick={() => setRun((r) => r + 1)} className="flex items-center gap-1.5 rounded-full border border-slate-600/60 px-3 py-1.5 text-slate-200 hover:border-teal-300/70"><RotateCcw className="h-3.5 w-3.5" />Replay</button>
          <button onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())} className="flex items-center gap-1.5 rounded-full border border-slate-600/60 px-3 py-1.5 text-slate-200 hover:border-teal-300/70"><Maximize2 className="h-3.5 w-3.5" />Full screen</button>
        </div>
      </div>
      <ErrorNote error={error} />
      {!d && !error && <Skeleton className="mt-4 h-[520px]" />}
      {d && !d.published && <Empty title="No funnel results published">ml/scale/flink_source7_alerts.json is missing on the server.</Empty>}
      {d?.published && (
        <>
          <CommandMap d={d} items={items} run={run} onPick={setPicked} />
          <div className="grid gap-px overflow-hidden rounded-2xl bg-slate-700/30 sm:grid-cols-3 lg:grid-cols-5">
            {kpis.map((k) => (
              <div key={k.label} className="bg-[#0a1128] px-4 py-3">
                <div className="text-xs text-slate-400">{k.label}</div>
                <div className="text-2xl font-light tabular-nums text-slate-50">{k.value}</div>
                <div className="text-[11px] text-slate-500">{k.sub}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <Link href="/incidents" className="rounded-xl bg-teal-300 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-teal-200">Investigate the cases</Link>
          </div>
        </>
      )}

      <PowerTest />

      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-light text-slate-50">Plugs into your stack</h2>
        <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
          {(Object.keys(TONE) as Status[]).map((s) => <span key={s} className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: TONE[s].color }} />{TONE[s].label} ({counts[s] ?? 0})</span>)}
        </div>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {GROUPS.map((g) => (
          <section key={g.key} className="rounded-2xl border border-slate-700/40 p-3">
            <h3 className="mb-2 text-xs text-slate-400">{g.title}</h3>
            <div className="flex flex-wrap gap-2">
              {items.filter((i) => i.group === g.key).map((i) => (
                <button key={i.key} onClick={() => setPicked(i)} className="flex items-center gap-2 rounded-full border bg-[#0a1128] px-3 py-1.5 text-xs font-medium transition hover:-translate-y-0.5"
                  style={{ borderColor: `${TONE[i.status].color}66`, color: BRAND[i.key] ?? "#e2e8f0", borderStyle: i.status === "roadmap" || i.status === "compatible" ? "dashed" : "solid" }}>
                  <i className={`h-2 w-2 rounded-full ${i.status === "live" ? "animate-pulse" : ""}`} style={{ background: TONE[i.status].color }} />{i.name}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      {picked && (
        <div className="mt-3 flex items-start justify-between gap-3 rounded-2xl border p-4" style={{ borderColor: `${TONE[picked.status].color}66` }} aria-live="polite">
          <div>
            <div className="text-sm font-semibold text-slate-50">{picked.name} <span className="ml-2 text-xs font-normal" style={{ color: TONE[picked.status].color }}>{TONE[picked.status].label}</span></div>
            <p className="mt-1 text-sm text-slate-300">{picked.how}</p>
          </div>
          <button onClick={() => setPicked(null)} aria-label="Close" className="rounded-lg p-1 text-slate-500 hover:text-slate-200"><X className="h-4 w-4" /></button>
        </div>
      )}
      {d?.published && (
        <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
          Figures: replay of {d.period}. &quot;Handled automatically&quot; means not retained by the per-source analysis (60-second windows per source address, a Flink rule) compared with a
          volume rule; thresholds were chosen after looking at the first day. Attack windows lost by that filter: {d.attacks_missed}. Dashed lines are not connected in this deployment.
        </p>
      )}
    </div>
  );
}
