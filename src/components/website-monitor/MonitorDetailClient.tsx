"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Download, ExternalLink, Link2, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AreaChart, Chip, EmptyState, KpiTile, PageHeader, Panel, Segmented } from "@/components/ds";
import { daysUntil, formatDuration, formatUptime, intervalLabel } from "@/lib/website-monitor/format";
import type { MonitorDetailResponse, ResponseSeriesResponse, UpdateMonitorBody, UptimeWindow } from "@/lib/website-monitor/types";
import AuditNotifyButton from "./AuditNotifyButton";
import { EditMonitorDialog } from "./MonitorFormDialogs";
import {
  API, BLOCKED_HINT, BackLink, ConfirmDialog, HourStrip, LoadError, LoadingBlock, StatusChip, StorageMissingNotice,
  api, errMsg, fmtDate, fmtDateTime, statusText, useApiData,
} from "./shared";

type RangeKey = "1h" | "24h" | "7d" | "30d" | "custom";
type MtbfKey = "7" | "30" | "365";

const MTBF_OPTIONS: { value: MtbfKey; label: string }[] = [
  { value: "7", label: "7d" }, { value: "30", label: "30d" }, { value: "365", label: "1y" },
];

function expiryTone(days: number | null): "muted" | "bad" | "warn" | "ok" {
  return days === null ? "muted" : days <= 7 ? "bad" : days <= 30 ? "warn" : "ok";
}

export default function MonitorDetailClient({ id }: { id: string }) {
  const router = useRouter();
  const detail = useApiData<MonitorDetailResponse>(`${API}/monitors/${id}`, 60_000);

  const [range, setRange] = useState<RangeKey>("24h");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);

  const seriesUrl = useMemo(() => {
    if (range === "custom" && custom) {
      return `${API}/monitors/${id}/response?from=${encodeURIComponent(custom.from)}&to=${encodeURIComponent(custom.to)}`;
    }
    return `${API}/monitors/${id}/response?range=${range === "custom" ? "24h" : range}`;
  }, [id, range, custom]);
  const series = useApiData<ResponseSeriesResponse>(detail.data ? seriesUrl : null);

  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mtbfDays, setMtbfDays] = useState<MtbfKey>("30");

  if (detail.storageMissing) return <StorageMissingNotice title="Monitor" />;
  if (detail.notFound) {
    return (
      <div>
        <BackLink href="/website-monitor">← Monitors</BackLink>
        <Panel><EmptyState title="ไม่พบ monitor นี้" description="อาจถูกลบไปแล้ว" /></Panel>
      </div>
    );
  }
  if (detail.loading && !detail.data) return <LoadingBlock />;
  if (!detail.data) {
    return (
      <div>
        <BackLink href="/website-monitor">← Monitors</BackLink>
        <LoadError message={detail.error ?? "ไม่พบข้อมูล"} onRetry={detail.reload} />
      </div>
    );
  }

  const { monitor: m, windows, last24h, mtbf, incidents, sslIssuer, lastResponseMs, lastHttpStatus, nextMaintenance, domain } = detail.data;
  const paused = m.status === "PAUSED";

  async function togglePause() {
    setBusy(true);
    try {
      const body: UpdateMonitorBody = { paused: !paused };
      await api(`${API}/monitors/${id}`, { method: "PATCH", json: body });
      await detail.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function testNotification() {
    setBusy(true);
    try {
      const r = await api<{ ok: boolean; error?: string; via?: string; channelName?: string | null }>(`${API}/settings/test`, { method: "POST", json: { monitorId: id } });
      const where = r.via === "webhook" ? "webhook" : r.channelName ? `#${r.channelName}` : "Slack";
      if (r.ok) toast.success(`ส่งข้อความทดสอบ Website Monitor เข้า ${where} แล้ว`);
      else toast.error(r.error ?? "ส่งข้อความทดสอบไม่สำเร็จ");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`${API}/monitors/${id}`, { method: "DELETE" });
      toast.success("ลบแล้ว");
      router.push("/website-monitor");
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  }

  function applyCustom() {
    if (!fromDate || !toDate) { toast.error("เลือกวันที่เริ่มและวันที่สิ้นสุด"); return; }
    const from = new Date(`${fromDate}T00:00:00`);
    const to = new Date(`${toDate}T23:59:59`);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) { toast.error("ช่วงวันที่ไม่ถูกต้อง"); return; }
    setCustom({ from: from.toISOString(), to: to.toISOString() });
    setRange("custom");
  }

  const rangeOptions: { value: RangeKey; label: string }[] = [
    { value: "1h", label: "1h" }, { value: "24h", label: "24h" }, { value: "7d", label: "7d" }, { value: "30d", label: "30d" },
    ...(custom ? [{ value: "custom" as RangeKey, label: "Custom" }] : []),
  ];

  const sData = series.data;
  const chartPoints = (sData?.points ?? []).map((p) => ({ label: fmtDateTime(p.t), value: p.ms }));
  const ssl = m.sslExpiresAt ? daysUntil(m.sslExpiresAt) : null;
  const domainDays = domain?.expiresAt ? daysUntil(domain.expiresAt) : null;
  const mtbfSec = mtbf.find((x) => String(x.days) === mtbfDays)?.sec ?? null;
  const maintenanceRunning = !!nextMaintenance && new Date(nextMaintenance.startsAt).getTime() <= Date.now();

  return (
    <div>
      <BackLink href="/website-monitor">← Monitors</BackLink>
      <PageHeader
        className="sm:flex-col sm:items-start"
        eyebrow="Website Monitor"
        title={m.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <a href={m.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 break-all text-brand-blue hover:underline">
              {m.url}<ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            <StatusChip status={m.status}>{statusText(m.status, m.statusSince, { up: "Up for", down: "Down for" })}</StatusChip>
            {m.inMaintenance ? <Chip tone="warn">Maintenance</Chip> : null}
            {m.status === "UP" && m.lastNote ? <Chip tone="warn" title={BLOCKED_HINT}>Blocked</Chip> : null}
            <span className="text-xs text-gray-500">Last check {fmtDateTime(m.lastCheckedAt)} · every {intervalLabel(m.intervalSec)}</span>
          </span>
        }
        actions={
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={testNotification}><Bell className="mr-1.5 h-4 w-4" />Test Website Monitor</Button>
            <AuditNotifyButton label="Test Site Audit" size="sm" monitorId={id} monitorName={m.name} />
            <Link href={`/website-monitor/${id}/links`} className={buttonVariants({ variant: "outline", size: "sm" })}><Link2 className="mr-1.5 h-4 w-4" />Site Audit</Link>
            <Button variant="outline" size="sm" disabled={busy} onClick={togglePause}>
              {paused ? <Play className="mr-1.5 h-4 w-4" /> : <Pause className="mr-1.5 h-4 w-4" />}{paused ? "Resume" : "Pause"}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing(true)}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button>
            <a href={`${API}/monitors/${id}/logs?days=7`} download className={buttonVariants({ variant: "outline", size: "sm" })}><Download className="mr-1.5 h-4 w-4" />Export logs</a>
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1.5 h-4 w-4" />Delete</Button>
          </>
        }
      />

      <div className="grid gap-3 md:grid-cols-3">
        <KpiTile
          label="Current status"
          value={m.status === "UP" ? "Up" : m.status === "DOWN" ? "Down" : m.status === "PAUSED" ? "Paused" : "Pending"}
          hint={statusText(m.status, m.statusSince, { up: "Up for", down: "Down for" })}
          footer={m.status === "UP" && m.lastNote ? <div className="text-xs text-gray-500">{m.lastNote}. {BLOCKED_HINT}</div> : undefined}
        />
        <KpiTile
          label="Last check"
          value={lastResponseMs === null ? "–" : `${lastResponseMs} ms`}
          hint={`${lastHttpStatus === null ? "No HTTP status" : `HTTP ${lastHttpStatus}`} · ${fmtDateTime(m.lastCheckedAt)}`}
        />
        <KpiTile
          label="Last 24 hours"
          value={formatUptime(m.uptime24h)}
          hint={`${last24h.incidents} incidents · down ${formatDuration(last24h.downSec)}`}
          footer={<HourStrip bars={m.bars} />}
        />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {windows.map((w) => <WindowTile key={w.days} label={`Last ${w.days} days`} w={w} />)}
      </div>

      <Panel title="Custom range" className="mt-4">
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-gray-500">From
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-44" />
          </label>
          <label className="grid gap-1 text-xs text-gray-500">To
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-44" />
          </label>
          <Button variant="outline" onClick={applyCustom}>Apply</Button>
        </div>
        {custom && sData && range === "custom" ? (
          <p className="mt-3 text-sm text-brand-navy">
            {fmtDate(sData.range.from)} – {fmtDate(sData.range.to)}: uptime <strong>{formatUptime(sData.range.uptime)}</strong>, incidents <strong>{sData.range.incidents}</strong>, downtime <strong>{formatDuration(sData.range.downSec)}</strong>
          </p>
        ) : null}
      </Panel>

      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
        <Panel title="Response time" actions={<Segmented<RangeKey> ariaLabel="Range" size="sm" value={range} onChange={setRange} options={rangeOptions} />}>
          <div className="mt-3">
            {series.error && !sData ? (
              <p className="py-8 text-center text-sm text-gray-500">{series.error}</p>
            ) : chartPoints.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-500">{series.loading ? "กำลังโหลด…" : "ยังไม่มีข้อมูลในช่วงนี้"}</p>
            ) : (
              <AreaChart
                ariaLabel="Response time"
                series={[{ name: "Response time", points: chartPoints }]}
                formatValue={(n) => `${Math.round(n)} ms`}
                height={240}
              />
            )}
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Average" value={sData?.avgMs} />
              <Stat label="Minimum" value={sData?.minMs} />
              <Stat label="Maximum" value={sData?.maxMs} />
            </div>
          </div>
        </Panel>

        <Panel
          title="Latest incidents"
          actions={<Link href={`/website-monitor/incidents?monitorId=${id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>ดูทั้งหมด</Link>}
        >
          {incidents.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">ยังไม่มี incident</p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {incidents.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm">
                  <Chip tone={i.resolvedAt ? "ok" : "bad"} dot>{i.resolvedAt ? "Resolved" : "Ongoing"}</Chip>
                  <span className="min-w-0 flex-1 basis-48 break-words text-brand-navy">{i.causeDetail}</span>
                  <span className="text-xs text-gray-500">{fmtDateTime(i.startedAt)}</span>
                  <span className="text-xs font-medium tabular-nums text-brand-navy">{formatDuration(i.durationSec)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        </div>

        <div className="grid content-start gap-4">
          <Panel title="Details">
            <dl className="mt-3 grid gap-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <dt className="flex shrink-0 items-center gap-2 text-gray-500">
                  MTBF
                  <Segmented<MtbfKey> ariaLabel="MTBF range" size="sm" value={mtbfDays} onChange={setMtbfDays} options={MTBF_OPTIONS} />
                </dt>
                <dd className="min-w-0 break-words text-right font-medium text-brand-navy">{mtbfSec === null ? "–" : formatDuration(mtbfSec)}</dd>
              </div>
              <Row label="Keyword" value={m.keyword ? `${m.keyword} (${m.keywordMode === "present" ? "must be present" : "must be absent"})` : "–"} />
              <Row label="Slow threshold" value={m.slowThresholdMs ? `${m.slowThresholdMs} ms` : "–"} />
              <Row label="Alerts" value={m.notify ? "On" : "Off"} />
              <Row label="Timeout" value={`${m.timeoutMs / 1000} s`} />
              <Row label="ผู้ดูแล" value={m.owners.length ? m.owners.map((o) => o.name).join(", ") : "ไม่ได้ตั้ง"} />
            </dl>
          </Panel>
          <Panel title="SSL certificate">
            {m.sslExpiresAt && ssl !== null ? (
              <dl className="mt-3 grid gap-2 text-sm">
                <Row label="Valid until" value={fmtDate(m.sslExpiresAt)} />
                <Row label="Days left" value={<Chip tone={expiryTone(ssl)}>{ssl < 0 ? "Expired" : `${ssl} days`}</Chip>} />
                <Row label="Issuer" value={sslIssuer ?? "–"} />
              </dl>
            ) : (
              <p className="mt-3 text-sm text-gray-500">–</p>
            )}
          </Panel>
          <Panel title="Domain">
            {!domain ? (
              <p className="mt-3 text-sm text-gray-500">ยังไม่ได้ตรวจ ระบบตรวจวันหมดอายุโดเมนวันละครั้ง</p>
            ) : (
              <>
                <dl className="mt-3 grid gap-2 text-sm">
                  <Row label="Domain" value={domain.domain ?? "–"} />
                  {domain.expiresAt && domainDays !== null ? (
                    <>
                      <Row label="Valid until" value={fmtDate(domain.expiresAt)} />
                      <Row label="Days left" value={<Chip tone={expiryTone(domainDays)}>{domainDays < 0 ? "Expired" : `${domainDays} days`}</Chip>} />
                    </>
                  ) : null}
                  <Row label="Registrar" value={domain.registrar ?? "–"} />
                  <Row label="Checked" value={fmtDateTime(domain.checkedAt)} />
                </dl>
                {domain.error ? (
                  <p className="mt-3 text-xs text-gray-500">
                    {domain.expiresAt ? "ตรวจครั้งล่าสุดไม่สำเร็จ ใช้ข้อมูลเดิม: " : "ไม่พบวันหมดอายุ: "}{domain.error}
                  </p>
                ) : null}
              </>
            )}
          </Panel>
          <Panel
            title="Next maintenance"
            actions={<Link href="/website-monitor/settings" className={buttonVariants({ variant: "outline", size: "sm" })}>ตั้งค่า</Link>}
          >
            {nextMaintenance ? (
              <dl className="mt-3 grid gap-2 text-sm">
                <Row label="Title" value={nextMaintenance.title} />
                <Row label="Starts" value={fmtDateTime(nextMaintenance.startsAt)} />
                <Row label="Ends" value={fmtDateTime(nextMaintenance.endsAt)} />
                <Row label="Scope" value={nextMaintenance.monitorId ? "This monitor" : "All monitors"} />
                {maintenanceRunning ? <Row label="Status" value={<Chip tone="warn">In progress</Chip>} /> : null}
              </dl>
            ) : (
              <p className="mt-3 text-sm text-gray-500">ยังไม่มี maintenance ที่ตั้งไว้</p>
            )}
          </Panel>
        </div>
      </div>

      <EditMonitorDialog monitor={editing ? m : null} onOpenChange={(v) => setEditing(v)} onSaved={() => void detail.reload()} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="ลบ monitor"
        description={`ลบ ${m.name} ประวัติการตรวจและ incident จะหายไปด้วย ย้อนกลับไม่ได้`}
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={remove}
      />
    </div>
  );
}

function WindowTile({ label, w }: { label: string; w: UptimeWindow }) {
  return (
    <KpiTile
      label={label}
      value={formatUptime(w.uptime)}
      hint={`${w.incidents} incidents · down ${formatDuration(w.downSec)}`}
    />
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="shrink-0 text-gray-500">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-brand-navy">{value}</dd>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="rounded-2xl bg-brand-mist/50 px-2 py-3">
      <div className="text-lg font-semibold tabular-nums text-brand-navy">{value === null || value === undefined ? "–" : `${Math.round(value)} ms`}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}
