"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Hash, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, PageHeader, Panel, SearchPill } from "@/components/ds";
import { formatDuration, formatUptime, intervalLabel } from "@/lib/website-monitor/format";
import type { BulkActionBody, MonitorDto, MonitorsResponse, SettingsDto, UpdateMonitorBody } from "@/lib/website-monitor/types";
import { AddMonitorsDialog, BulkChannelDialog, EditMonitorDialog } from "./MonitorFormDialogs";
import {
  API, BLOCKED_HINT, ConfirmDialog, HourStrip, LoadError, LoadingBlock, StatusDot, StorageMissingNotice,
  api, errMsg, selectCls, statusText, useApiData,
} from "./shared";

type StatusFilter = "all" | "up" | "down" | "paused";
type SortKey = "down" | "name" | "newest";

function matchesFilter(m: MonitorDto, f: StatusFilter): boolean {
  if (f === "all") return true;
  if (f === "up") return m.status === "UP";
  if (f === "down") return m.status === "DOWN";
  return m.status === "PAUSED";
}

function sortMonitors(list: MonitorDto[], key: SortKey): MonitorDto[] {
  const out = [...list];
  if (key === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  else if (key === "newest") out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  else {
    const rank = (m: MonitorDto) => (m.status === "DOWN" ? 0 : m.status === "PENDING" ? 1 : m.status === "UP" ? 2 : 3);
    out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }
  return out;
}

export default function MonitorsClient() {
  const { data, error, storageMissing, loading, reload } = useApiData<MonitorsResponse>(`${API}/monitors`, 60_000);
  const settings = useApiData<{ settings: SettingsDto }>(`${API}/settings`);
  const defaults = useMemo(
    () => (settings.data ? { intervalSec: settings.data.settings.defaultIntervalSec, timeoutMs: settings.data.settings.defaultTimeoutMs } : undefined),
    [settings.data],
  );

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortKey>("down");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<MonitorDto | null>(null);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [channelIds, setChannelIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const monitors = useMemo(() => data?.monitors ?? [], [data]);

  const counts = useMemo(() => ({
    all: monitors.length,
    up: monitors.filter((m) => m.status === "UP").length,
    down: monitors.filter((m) => m.status === "DOWN").length,
    paused: monitors.filter((m) => m.status === "PAUSED").length,
  }), [monitors]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = monitors.filter((m) =>
      matchesFilter(m, filter) && (!needle || m.name.toLowerCase().includes(needle) || m.url.toLowerCase().includes(needle)));
    return sortMonitors(filtered, sort);
  }, [monitors, q, filter, sort]);

  // Only count ticked rows that still exist (a refetch may have removed some).
  const selectedIds = useMemo(() => rows.filter((m) => selected.has(m.id)).map((m) => m.id), [rows, selected]);
  const allTicked = rows.length > 0 && selectedIds.length === rows.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function bulk(ids: string[], action: BulkActionBody["action"]) {
    setBusy(true);
    try {
      const body: BulkActionBody = { ids, action };
      const r = await api<{ ok: true; affected: number }>(`${API}/monitors/bulk`, { method: "POST", json: body });
      toast.success(action === "delete" ? `ลบแล้ว ${r.affected} รายการ` : action === "pause" ? `หยุดชั่วคราว ${r.affected} รายการ` : `เริ่มตรวจต่อ ${r.affected} รายการ`);
      setSelected(new Set());
      setDeleteIds(null);
      await reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function togglePause(m: MonitorDto) {
    setBusy(true);
    try {
      const body: UpdateMonitorBody = { paused: m.status !== "PAUSED" };
      await api(`${API}/monitors/${m.id}`, { method: "PATCH", json: body });
      await reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (storageMissing) return <StorageMissingNotice title="Monitors" />;

  const header = (
    <PageHeader
      eyebrow="Website Monitor"
      title="Monitors"
      subtitle="ตรวจว่าเว็บไซต์ของลูกค้ายังเปิดได้ และแจ้งเตือนทาง Slack เมื่อมีปัญหา"
      actions={<Button onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add monitors</Button>}
    />
  );

  if (loading && !data) return <div>{header}<LoadingBlock /></div>;
  if (!data) return <div>{header}<LoadError message={error ?? "ไม่พบข้อมูล"} onRetry={reload} /></div>;

  const { summary } = data;

  return (
    <div>
      {header}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {monitors.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<Activity className="h-6 w-6" />}
                title="ยังไม่มี monitor"
                description="เพิ่มเว็บไซต์ของลูกค้าเพื่อเริ่มตรวจสถานะ"
                action={<Button onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Add monitors</Button>}
              />
            </Panel>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อหรือ URL" className="w-full sm:w-72" />
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip tone={filter === "all" ? "info" : "muted"} active={filter === "all"} onClick={() => setFilter("all")}>All {counts.all}</Chip>
                  <Chip tone={filter === "up" ? "ok" : "muted"} active={filter === "up"} onClick={() => setFilter("up")}>Up {counts.up}</Chip>
                  <Chip tone={filter === "down" ? "bad" : "muted"} active={filter === "down"} onClick={() => setFilter("down")}>Down {counts.down}</Chip>
                  <Chip tone={filter === "paused" ? "info" : "muted"} active={filter === "paused"} onClick={() => setFilter("paused")}>Paused {counts.paused}</Chip>
                </div>
                <select aria-label="Sort" className={`${selectCls} !w-auto sm:ml-auto`} value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                  <option value="down">Down first</option>
                  <option value="name">Name A–Z</option>
                  <option value="newest">Newest</option>
                </select>
              </div>

              {selectedIds.length > 0 ? (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-brand-mist/70 px-3 py-2 text-sm text-brand-navy">
                  <span className="font-medium">เลือกอยู่ {selectedIds.length} รายการ</span>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => bulk(selectedIds, "pause")}><Pause className="mr-1.5 h-3.5 w-3.5" />Pause</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => bulk(selectedIds, "resume")}><Play className="mr-1.5 h-3.5 w-3.5" />Resume</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setChannelIds(selectedIds)}><Hash className="mr-1.5 h-3.5 w-3.5" />ตั้ง Slack channel</Button>
                  <Button size="sm" variant="destructive" disabled={busy} onClick={() => setDeleteIds(selectedIds)}><Trash2 className="mr-1.5 h-3.5 w-3.5" />Delete</Button>
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>ยกเลิกการเลือก</Button>
                </div>
              ) : null}

              <Panel padded={false} className="overflow-hidden">
                <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-2 text-xs text-gray-500">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    className="h-4 w-4 rounded border-input"
                    checked={allTicked}
                    onChange={() => setSelected(allTicked ? new Set() : new Set(rows.map((m) => m.id)))}
                  />
                  <span>Select all ({rows.length})</span>
                </div>
                {rows.length === 0 ? (
                  <EmptyState title="ไม่พบ monitor ที่ตรงกับตัวกรอง" className="py-8" />
                ) : (
                  <ul className="divide-y divide-gray-100">
                    {rows.map((m) => (
                      <MonitorRow
                        key={m.id}
                        m={m}
                        ticked={selected.has(m.id)}
                        busy={busy}
                        onTick={() => toggle(m.id)}
                        onPause={() => togglePause(m)}
                        onEdit={() => setEditing(m)}
                        onDelete={() => setDeleteIds([m.id])}
                      />
                    ))}
                  </ul>
                )}
              </Panel>
            </>
          )}
        </div>

        <div className="grid content-start gap-4">
          {!data.slackConfigured ? (
            <div className="rounded-2xl bg-brand-mist/70 px-4 py-3 text-sm text-brand-navy">
              ยังไม่ได้ตั้งค่า Slack จึงยังไม่มีการแจ้งเตือน{" "}
              <Link href="/website-monitor/settings" className="font-medium text-brand-blue hover:underline">ไปที่ Settings</Link>
            </div>
          ) : null}
          <Panel title="Current status">
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <StatusCount label="Down" value={summary.down} status="DOWN" />
              <StatusCount label="Up" value={summary.up} status="UP" />
              <StatusCount label="Paused" value={summary.paused} status="PAUSED" />
            </div>
            <p className="mt-3 text-center text-xs text-gray-500">Total {monitors.length} monitors</p>
          </Panel>
          <Panel title="Last 24 hours">
            <dl className="mt-3 grid gap-2 text-sm">
              <SummaryRow label="Overall uptime" value={formatUptime(summary.uptime24h)} />
              <SummaryRow label="Incidents" value={String(summary.incidents24h)} />
              <SummaryRow label="MTBF" value={summary.mtbfSec === null ? "–" : formatDuration(summary.mtbfSec)} />
            </dl>
          </Panel>
        </div>
      </div>

      <AddMonitorsDialog open={addOpen} onOpenChange={setAddOpen} defaults={defaults} onDone={() => void reload()} />
      <EditMonitorDialog monitor={editing} onOpenChange={(v) => { if (!v) setEditing(null); }} onSaved={() => void reload()} />
      <BulkChannelDialog
        ids={channelIds}
        onOpenChange={(v) => { if (!v) setChannelIds(null); }}
        onDone={() => { setSelected(new Set()); void reload(); }}
      />
      <ConfirmDialog
        open={deleteIds !== null}
        onOpenChange={(v) => { if (!v) setDeleteIds(null); }}
        title="ลบ monitor"
        description={`ลบ ${deleteIds?.length ?? 0} รายการ ประวัติการตรวจและ incident ของเว็บเหล่านี้จะหายไปด้วย ย้อนกลับไม่ได้`}
        confirmLabel="ลบ"
        busy={busy}
        onConfirm={() => deleteIds && bulk(deleteIds, "delete")}
      />
    </div>
  );
}

function StatusCount({ label, value, status }: { label: string; value: number; status: "UP" | "DOWN" | "PAUSED" }) {
  return (
    <div className="rounded-2xl bg-brand-mist/50 px-2 py-3">
      <div className="text-2xl font-semibold tabular-nums text-brand-navy">{value}</div>
      <div className="mt-1 flex items-center justify-center gap-1.5 text-xs text-gray-500">
        <StatusDot status={status} className="h-2 w-2" />
        {label}
      </div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-gray-500">{label}</dt>
      <dd className="font-semibold tabular-nums text-brand-navy">{value}</dd>
    </div>
  );
}

function MonitorRow({ m, ticked, busy, onTick, onPause, onEdit, onDelete }: {
  m: MonitorDto; ticked: boolean; busy: boolean;
  onTick: () => void; onPause: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const paused = m.status === "PAUSED";
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 lg:grid-cols-[auto_minmax(0,1.4fr)_110px_70px_minmax(120px,1fr)_70px_auto]">
      <input type="checkbox" aria-label={`Select ${m.name}`} className="h-4 w-4 rounded border-input" checked={ticked} onChange={onTick} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot status={m.status} />
          <Link href={`/website-monitor/${m.id}`} className="truncate text-sm font-medium text-brand-navy hover:underline">{m.name}</Link>
          {m.inMaintenance ? <Chip tone="warn">Maintenance</Chip> : null}
          {m.status === "UP" && m.lastNote ? <Chip tone="warn" title={BLOCKED_HINT}>Blocked</Chip> : null}
        </div>
        <div className="truncate pl-[18px] text-xs text-gray-500">
          {m.url}
          {m.slackChannels.length ? <span className="ml-2 text-gray-500" title="Slack channel ของ Website Monitor">{m.slackChannels.map((c) => `#${c.name}`).join(" ")}</span> : null}
          {m.auditChannels.length ? <span className="ml-2 text-gray-500" title="Slack channel ของ Site Audit">Site Audit: {m.auditChannels.map((c) => `#${c.name}`).join(" ")}</span> : null}
        </div>
        {m.status === "DOWN" && m.lastNote ? <div className="truncate pl-[18px] text-xs text-red-600">{m.lastNote}</div> : null}
        {m.status === "UP" && m.lastNote ? <div className="truncate pl-[18px] text-xs text-gray-500" title={m.lastNote}>{m.lastNote}</div> : null}
      </div>
      <div className="col-start-3 row-start-1 flex items-center justify-end gap-0.5 lg:col-start-7">
        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} aria-label={paused ? "Resume" : "Pause"} title={paused ? "Resume" : "Pause"} onClick={onPause}>
          {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
        </Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} aria-label="Edit" title="Edit" onClick={onEdit}><Pencil className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} aria-label="Delete" title="Delete" onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>
      </div>
      <div className="col-span-3 col-start-1 flex items-center justify-between gap-3 text-xs text-gray-500 lg:contents">
        <span className="whitespace-nowrap tabular-nums lg:col-start-3">{statusText(m.status, m.statusSince)}</span>
        <span className="whitespace-nowrap lg:col-start-4">{intervalLabel(m.intervalSec)}</span>
        <HourStrip bars={m.bars} className="min-w-[96px] max-w-[220px] flex-1 lg:col-start-5 lg:max-w-none" />
        <span className="whitespace-nowrap text-right text-sm font-medium tabular-nums text-brand-navy lg:col-start-6">{formatUptime(m.uptime24h)}</span>
      </div>
    </li>
  );
}
