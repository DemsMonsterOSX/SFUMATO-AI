"use client";

import { Bot, RotateCcw, ShieldCheck, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, CardHeader, Empty, ErrorNote, PageHeader, Skeleton } from "@/components/ui";
import { useApi } from "@/hooks/useApi";

type Funnel =
  | { published: false }
  | { published: true; days: number; period: string; connections: number; raw_alerts: number; auto_closed: number; to_analysts: number;
      confirmed: number; false_alarms: number; raw_precision: number; precision: number; attacks_missed: number };
type Data = Extract<Funnel, { published: true }>;

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/** Figure that counts up from zero each time `run` changes. */
function Count({ to, run, delay = 0, format = n }: { to: number; run: number; delay?: number; format?: (v: number) => string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(to); return; }
    let raf = 0;
    const t0 = performance.now() + delay;
    setV(0);
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1600));
      setV(to * (1 - Math.pow(1 - k, 4)));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, run, delay]);
  return <>{format(v)}</>;
}

/** Dots travelling along a path: their number shows the share of alerts taking that way. */
function Stream({ path, color, dots, seconds, r = 3.2 }: { path: string; color: string; dots: number; seconds: number; r?: number }) {
  return (
    <g>
      <path d={path} fill="none" stroke={color} strokeOpacity={0.16} strokeWidth={Math.max(6, dots * 1.6)} strokeLinecap="round" />
      {Array.from({ length: dots }, (_, i) => (
        <circle key={i} r={r} fill={color} cy={((i % 5) - 2) * Math.min(4, dots / 6)} className="motion-reduce:hidden">
          <animateMotion dur={`${seconds}s`} begin={`-${(i * seconds) / dots}s`} repeatCount="indefinite" path={path} />
        </circle>
      ))}
    </g>
  );
}

function Node({ x, y, w, color, value, label, sub }: { x: number; y: number; w: number; color: string; value: React.ReactNode; label: string; sub: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={96} rx={18} fill="#0b1430" stroke={color} strokeOpacity={0.55} />
      <text x={x + w / 2} y={y + 40} textAnchor="middle" fill={color} fontSize={28} fontWeight={700}>{value}</text>
      <text x={x + w / 2} y={y + 63} textAnchor="middle" fill="#e2e8f0" fontSize={13} fontWeight={600}>{label}</text>
      <text x={x + w / 2} y={y + 81} textAnchor="middle" fill="#94a3b8" fontSize={11}>{sub}</text>
    </g>
  );
}

function Flow({ d, run }: { d: Data; run: number }) {
  return (
    <div className="overflow-x-auto">
      <svg viewBox="0 0 1120 440" className="w-full min-w-[860px]" role="img"
        aria-label={`${n(d.raw_alerts)} raw alerts: ${n(d.auto_closed)} closed automatically, ${n(d.to_analysts)} sent to analysts`}>
        <Stream path="M190 220 C240 220 250 220 300 220" color="#64748b" dots={34} seconds={1.6} r={2.4} />
        <Stream path="M470 220 C505 220 515 220 548 220" color="#f87171" dots={26} seconds={1.4} />
        <Stream path="M652 200 C720 170 730 86 840 86" color="#34d399" dots={38} seconds={2.4} />
        <Stream path="M652 240 C720 270 730 330 840 330" color="#fbbf24" dots={2} seconds={3.2} r={4.5} />
        <Node x={20} y={172} w={170} color="#94a3b8" value={<Count to={d.connections / 1e6} run={run} format={(v) => `${v.toFixed(1)} M`} />} label="Connections analysed" sub={`${d.days} days of traffic`} />
        <Node x={300} y={172} w={170} color="#f87171" value={<Count to={d.raw_alerts} run={run} delay={350} />} label="Raw alerts" sub="volume rule alone" />
        <g>
          <circle cx={600} cy={220} r={52} fill="#0b1430" stroke="#22d3ee" strokeWidth={2} />
          <circle cx={600} cy={220} r={52} fill="none" stroke="#22d3ee" className="motion-reduce:hidden">
            <animate attributeName="r" values="52;72" dur="2s" repeatCount="indefinite" />
            <animate attributeName="stroke-opacity" values="0.7;0" dur="2s" repeatCount="indefinite" />
          </circle>
          <text x={600} y={216} textAnchor="middle" fill="#22d3ee" fontSize={17} fontWeight={700}>SFUMATO</text>
          <text x={600} y={236} textAnchor="middle" fill="#94a3b8" fontSize={11}>per-source filter</text>
        </g>
        <Node x={840} y={38} w={260} color="#34d399" value={<Count to={d.auto_closed} run={run} delay={900} />} label="Handled automatically"
          sub={`${pct(d.auto_closed / d.raw_alerts)} of raw alerts, nobody opens them`} />
        <Node x={840} y={282} w={260} color="#fbbf24" value={<Count to={d.to_analysts} run={run} delay={1300} />} label="In the analysts' hands"
          sub={`${pct(d.to_analysts / d.raw_alerts)}, about ${n(d.to_analysts / d.days)} a day`} />
        <text x={970} y={404} textAnchor="middle" fill="#e2e8f0" fontSize={13}>
          {n(d.confirmed)} confirmed attack windows · {n(d.false_alarms)} false alarms
        </text>
      </svg>
    </div>
  );
}

export default function DemoPage() {
  const { data, error } = useApi<Funnel>("bigdata/demo-funnel");
  const [run, setRun] = useState(1);
  const d = data?.published ? data : null;
  return (
    <div>
      <PageHeader kicker="Demo" title="From alert flood to analyst queue"
        description="What reaches a human once SFUMATO has filtered the noise: every figure below comes from a measured run of the platform."
        right={<div className="flex items-center gap-2"><Badge color="#a78bfa">Demo on public data</Badge><Button variant="outline" onClick={() => setRun((r) => r + 1)}><RotateCcw className="mr-1 h-4 w-4" />Replay</Button></div>} />
      <ErrorNote error={error} />
      {!data && !error && <Skeleton className="h-96" />}
      {data && !data.published && <Empty title="No funnel results published">ml/scale/flink_source7_alerts.json is missing on the server.</Empty>}
      {d && (
        <>
          <Card className="mb-5">
            <CardHeader title="Alert funnel" subtitle={`Period replayed: ${d.period}`} />
            <Flow d={d} run={run} />
          </Card>
          <div className="mb-5 grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader title="Automation" icon={<Bot className="h-4 w-4" />} />
              <div className="text-4xl font-semibold text-emerald-300"><Count to={(d.auto_closed / d.raw_alerts) * 100} run={run} delay={900} format={(v) => `${v.toFixed(1)}%`} /></div>
              <p className="mt-2 text-sm text-slate-400">of the raw alerts never reach a person.</p>
            </Card>
            <Card>
              <CardHeader title="Analyst workload" icon={<UserRound className="h-4 w-4" />} />
              <div className="text-4xl font-semibold text-amber-300">÷ <Count to={d.raw_alerts / d.to_analysts} run={run} delay={1100} format={(v) => v.toFixed(0)} /></div>
              <p className="mt-2 text-sm text-slate-400">fewer alerts to open than with the volume rule alone.</p>
            </Card>
            <Card>
              <CardHeader title="Alert quality" icon={<ShieldCheck className="h-4 w-4" />} />
              <div className="text-4xl font-semibold text-cyan-300"><Count to={d.precision * 100} run={run} delay={1300} format={(v) => `${v.toFixed(1)}%`} /></div>
              <p className="mt-2 text-sm text-slate-400">of the analysts&apos; alerts are real attacks, against {pct(d.raw_precision)} before. Attack windows lost by the filter: {n(d.attacks_missed)}.</p>
            </Card>
          </div>
          <p className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-xs text-amber-200">
            How to read this honestly: this is not a customer&apos;s last month but a replay of {d.days} days of a public dataset. The automatic filter is an analysis of 60-second
            windows per source address (a rule run in Flink), compared with a rule on volume alone; its thresholds were chosen after looking at the first day.
          </p>
        </>
      )}
    </div>
  );
}
