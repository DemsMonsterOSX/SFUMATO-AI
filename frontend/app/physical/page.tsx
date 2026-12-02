"use client";

import { Camera, Network, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, CardHeader, ErrorNote, KV, PageHeader, Skeleton, Stat } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { api } from "@/lib/api";

type Cam = { serial: string; mac: string; model: string; name: string; zone: string; claimed_in_org: boolean | null; status: string | null; lan_ip: string | null;
  sense: { persons?: number; objects?: number; lux?: number; audio_db?: number; last_incident?: string; age_s: number } | null };
type Overview = { site: string | null; address: string | null; uplink: string | null; switch: { serial: string; role: string } | null; cameras: Cam[]; live_note: string; live: boolean; mqtt: { connected: boolean; messages: number } };

function Feed({ serial, enabled }: { serial: string; enabled: boolean }) {
  const [tick, setTick] = useState(0);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => setTick((v) => v + 1), 5000);
    return () => clearInterval(t);
  }, [enabled]);
  if (!enabled) return <div className="mb-3 flex h-40 items-center justify-center rounded-lg bg-white/5 text-xs text-slate-400">No feed: camera not online in the Meraki cloud</div>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={tick} src={`/api/backend/physical/snapshot/${serial}?t=${tick}`} alt={`Live snapshot ${serial}`} onError={() => setBad(true)} onLoad={() => setBad(false)}
      className="mb-3 h-40 w-full rounded-lg bg-black/40 object-cover" title={bad ? "Snapshot not ready, retrying" : "Snapshot refreshed every 5 s from the last cloud image"} />
  );
}

export default function PhysicalPage() {
  const { data, error } = useApi<Overview>("physical/overview", 3000);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function raise(serial: string) {
    setErr(null);
    try {
      const r = await api<{ incident_id: string }>("physical/event", { method: "POST", body: JSON.stringify({ serial, kind: "motion" }) });
      setMsg(`Incident ${r.incident_id} created: it follows the normal triage and SOAR path.`);
    } catch (e) {
      setErr(String(e));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Physical Intrusion" kicker="Meraki MV cameras"
        description="Cameras of the lab network, behind the PoE switch on port 12 of the MX68. A camera event becomes a normal SFUMATO incident." />
      <ErrorNote error={error ? String(error) : err} />
      {!data ? <Skeleton className="h-40" /> : data.cameras.length === 0 ? <ErrorNote error="Camera list not found on the server (ml/physical/cameras.json)" /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <Stat label="Cameras" value={data.cameras.length} icon={<Camera className="h-4 w-4" />} />
            <Stat label="Online" value={data.live ? data.cameras.filter((c) => c.status === "online").length : "unknown"} sub={data.live_note} />
            <Stat label="MQTT messages" value={data.mqtt?.messages ?? 0} sub={data.mqtt?.connected ? "subscriber connected to the broker" : "subscriber not connected"} />
            <Stat label="Site" value={data.site ?? "unknown"} sub={data.address} icon={<Network className="h-4 w-4" />} />
          </div>
          <Card>
            <CardHeader title="Cameras" subtitle={`Uplink: ${data.uplink}`} icon={<Camera className="h-4 w-4" />} />
            <div className="grid gap-3 p-4 md:grid-cols-2">
              {data.cameras.map((c) => (
                <div key={c.serial} className="rounded-xl border border-white/10 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <b>{c.name}</b>
                    <Badge color={c.status === "online" ? "#34d399" : c.claimed_in_org === false ? "#f59e0b" : "#94a3b8"}>
                      {c.status ?? (c.claimed_in_org === false ? "not claimed" : "state unknown")}
                    </Badge>
                  </div>
                  <Feed serial={c.serial} enabled={c.status === "online"} />
                  {c.sense ? (
                    <>
                      <KV k="Persons in view" v={c.sense.persons ?? "—"} />
                      <KV k="Light" v={c.sense.lux !== undefined ? `${c.sense.lux} lux` : "—"} />
                      <KV k="Audio level" v={c.sense.audio_db !== undefined ? `${c.sense.audio_db} dB` : "—"} />
                      <KV k="Last MQTT message" v={`${c.sense.age_s} s ago`} />
                      {c.sense.last_incident && <KV k="Last incident" v={c.sense.last_incident} mono />}
                    </>
                  ) : <KV k="MQTT" v="no message received" />}
                  <KV k="Model" v={c.model} />
                  <KV k="Serial" v={c.serial} mono />
                  <KV k="MAC" v={c.mac} mono />
                  <KV k="Zone" v={c.zone} />
                  <div className="mt-3"><Button variant="outline" onClick={() => raise(c.serial)}><ShieldAlert className="mr-1 h-4 w-4" />Simulate intrusion event</Button></div>
                </div>
              ))}
            </div>
            {msg && <p className="px-4 pb-4 text-sm text-emerald-300">{msg}</p>}
          </Card>
          <Card>
            <CardHeader title="Network" subtitle="How the cameras reach SFUMATO" />
            <div className="p-4"><KV k="PoE switch" v={data.switch?.serial} mono /><KV k="Role" v={data.switch?.role} /></div>
          </Card>
        </>
      )}
    </div>
  );
}
