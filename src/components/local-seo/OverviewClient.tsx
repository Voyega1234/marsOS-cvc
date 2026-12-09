"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, MapPin, Plus, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, CHART_COLORS, EmptyState, KpiTile, MeterBar, PageHeader, Panel, SearchPill, Sparkline } from "@/components/ds";
import type { LocationListItemDTO, LocationsResponse } from "@/lib/local-seo/types";
import AddLocationDialog from "./AddLocationDialog";
import { LS_API, LoadError, LoadingBlock, RankDot, StorageMissingNotice, fmtDateTime, fmtRank, thb, useApiData } from "./shared";

interface Decision { key: string; level: number; text: string; href: string }

function budgetTone(share: number): "blue" | "warn" | "bad" {
  return share >= 1 ? "bad" : share >= 0.8 ? "warn" : "blue";
}

function buildDecisions(locations: LocationListItemDTO[], usedShare: number): Decision[] {
  const out: Decision[] = [];
  for (const l of locations) {
    const href = `/local-seo/locations/${l.id}`;
    if (l.runningScanId) continue;
    if (!l.lastScan) {
      out.push({ key: `${l.id}-never`, level: 1, text: `${l.name} ยังไม่เคยสแกน กดสแกนเพื่อดูอันดับครั้งแรก`, href });
      continue;
    }
    if (l.lastScan.status === "FAILED" || l.lastScan.error) {
      out.push({ key: `${l.id}-failed`, level: 0, text: `การสแกนล่าสุดของ ${l.name} ไม่สำเร็จ ลองสแกนใหม่หรือดูสาเหตุที่หน้าร้าน`, href });
      continue;
    }
    const cur = l.lastScan.summary?.overall;
    const prev = l.prevScan?.summary?.overall;
    if (cur?.avgRank != null && prev?.avgRank != null && cur.avgRank - prev.avgRank >= 1) {
      out.push({ key: `${l.id}-worse`, level: 2, text: `อันดับเฉลี่ยของ ${l.name} แย่ลงจาก ${fmtRank(prev.avgRank)} เป็น ${fmtRank(cur.avgRank)}`, href });
    }
    if (cur && cur.points > 0 && cur.found * 2 < cur.points) {
      out.push({ key: `${l.id}-low`, level: 3, text: `${l.name} ติดอันดับแค่ ${cur.found} จาก ${cur.points} จุด (ไม่ถึงครึ่ง)`, href });
    }
  }
  if (usedShare >= 0.8) {
    out.push({
      key: "budget",
      level: 4,
      text: usedShare >= 1 ? "ใช้งบเดือนนี้หมดแล้ว สแกนใหม่ไม่ได้จนกว่าจะเพิ่มงบ" : `ใช้งบเดือนนี้ไปแล้ว ${Math.round(usedShare * 100)}%`,
      href: "/local-seo/settings",
    });
  }
  return out.sort((a, b) => a.level - b.level);
}

export default function OverviewClient() {
  const { data, error, storageMissing, loading, reload } = useApiData<LocationsResponse>(`${LS_API}/locations`, 30_000);
  const [query, setQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);

  const locations = useMemo(() => data?.locations ?? [], [data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? locations.filter((l) => l.name.toLowerCase().includes(q)) : locations;
  }, [locations, query]);

  const stats = useMemo(() => {
    const ranks = locations.map((l) => l.lastScan?.summary?.overall.avgRank).filter((r): r is number => r != null);
    let top3 = 0;
    let points = 0;
    for (const l of locations) {
      const o = l.lastScan?.summary?.overall;
      if (o) { top3 += o.top3; points += o.points; }
    }
    return {
      avgRank: ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null,
      top3Share: points > 0 ? top3 / points : null,
    };
  }, [locations]);

  const decisions = useMemo(() => buildDecisions(locations, data?.budget.usedShare ?? 0), [locations, data]);

  const recent = useMemo(() => {
    const rows: Array<{ key: string; name: string; id: string; at: string; avgRank: number | null; costUsd: number }> = [];
    for (const l of locations) {
      for (const s of [l.lastScan, l.prevScan]) {
        if (!s) continue;
        rows.push({ key: s.id, name: l.name, id: l.id, at: s.finishedAt ?? s.createdAt, avgRank: s.summary?.overall.avgRank ?? null, costUsd: s.costUsd });
      }
    }
    return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  }, [locations]);

  if (storageMissing) return <StorageMissingNotice title="ภาพรวม" />;

  const addButton = (
    <Button onClick={() => setAddOpen(true)}>
      <Plus className="mr-1.5 h-4 w-4" />
      เพิ่มร้าน
    </Button>
  );

  return (
    <div>
      <PageHeader eyebrow="Local SEO" title="ภาพรวม" subtitle="ดูอันดับร้านบน Google Maps ในแต่ละจุดรอบร้าน" actions={addButton} />

      {loading && !data ? <LoadingBlock /> : null}
      {error && !data ? <LoadError message={error} onRetry={() => void reload()} /> : null}

      {data ? (
        <div className="grid gap-4">
          {!data.providerReady ? (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD) จึงสแกนและค้นหาร้านไม่ได้ ดูข้อมูลเดิมได้ตามปกติ</span>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile tone="blue" label="จำนวนร้าน" value={locations.length} />
            <KpiTile tone="sky" label="อันดับเฉลี่ยทุกร้าน" value={fmtRank(stats.avgRank)} hint="ยิ่งต่ำยิ่งดี (ดูจากสแกนล่าสุด)" />
            <KpiTile tone="mist" label="จุดที่ติด 3 อันดับแรก" value={stats.top3Share == null ? "–" : `${Math.round(stats.top3Share * 100)}%`} hint="จากจุดทั้งหมดในสแกนล่าสุด" />
            <KpiTile tone="warm" label="ใช้งบเดือนนี้" value={thb(data.budget.usedUsd)} hint={`จากงบ ${thb(data.budget.budgetUsd)}`} />
          </div>

          <Panel
            title="งบประมาณเดือนนี้"
            actions={<Link href="/local-seo/settings" className="inline-flex items-center gap-1 text-sm text-brand-blue hover:underline"><Settings className="h-3.5 w-3.5" />ตั้งค่างบ</Link>}
          >
            <MeterBar
              value={Math.min(data.budget.usedShare, 1) * 100}
              tone={budgetTone(data.budget.usedShare)}
              ariaLabel="งบที่ใช้ไป"
            />
            <p className="mt-2 text-xs text-gray-500">
              ใช้ไป {thb(data.budget.usedUsd)} เหลือ {thb(data.budget.remainingUsd)} ({Math.round(data.budget.usedShare * 100)}%)
            </p>
          </Panel>

          <div className="grid gap-4 xl:grid-cols-3">
            <Panel
              title="ร้านทั้งหมด"
              className="xl:col-span-2"
              actions={<SearchPill value={query} onChange={setQuery} placeholder="ค้นหาชื่อร้าน" className="w-56" />}
            >
              {locations.length === 0 ? (
                <EmptyState
                  icon={<MapPin className="h-6 w-6" />}
                  title="ยังไม่มีร้าน"
                  description="เพิ่มร้านแรกเพื่อเริ่มดูอันดับบน Google Maps"
                  action={addButton}
                />
              ) : filtered.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">ไม่พบร้านที่ชื่อตรงกับคำค้น</p>
              ) : (
                <ul className="grid gap-2">
                  {filtered.map((l) => <LocationRow key={l.id} l={l} />)}
                </ul>
              )}
            </Panel>

            <div className="grid content-start gap-4">
              <Panel title="ต้องตัดสินใจ" subtitle="เรียงจากเร่งด่วนที่สุด">
                {decisions.length === 0 ? (
                  <EmptyState
                    className="py-6"
                    icon={<CheckCircle2 className="h-6 w-6" />}
                    title="ไม่มีเรื่องที่ต้องจัดการ"
                    description="ทุกร้านอยู่ในเกณฑ์ปกติ"
                  />
                ) : (
                  <ul className="grid gap-2">
                    {decisions.map((d) => (
                      <li key={d.key}>
                        <Link href={d.href} className="block rounded-2xl border border-input bg-white/80 p-3 text-sm text-brand-navy transition hover:border-brand-blue dark:bg-white/5">
                          {d.text}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="สแกนล่าสุด">
                {recent.length === 0 ? (
                  <p className="py-4 text-center text-sm text-gray-500">ยังไม่มีผลสแกน</p>
                ) : (
                  <ul className="grid gap-2">
                    {recent.map((r) => (
                      <li key={r.key}>
                        <Link href={`/local-seo/locations/${r.id}`} className="flex items-center gap-3 rounded-2xl p-2 hover:bg-brand-mist/60">
                          <RankDot rank={r.avgRank == null ? null : Math.round(r.avgRank)} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-brand-navy">{r.name}</span>
                            <span className="block text-xs text-gray-500">{fmtDateTime(r.at)}</span>
                          </span>
                          <span className="text-right text-xs tabular-nums text-gray-500">
                            <span className="block">เฉลี่ย {fmtRank(r.avgRank)}</span>
                            <span className="block">{thb(r.costUsd)}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </div>
      ) : null}

      <AddLocationDialog open={addOpen} onOpenChange={setAddOpen} providerReady={data?.providerReady ?? false} />
    </div>
  );
}

function LocationRow({ l }: { l: LocationListItemDTO }) {
  const o = l.lastScan?.summary?.overall ?? null;
  // Sparkline draws a larger value higher; a lower rank is better, so the values are negated.
  const trend = l.trend.filter((v): v is number => v != null).map((v) => -v);
  return (
    <li>
      <Link
        href={`/local-seo/locations/${l.id}`}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-input bg-white/80 p-3 transition hover:border-brand-blue dark:bg-white/5"
      >
        <RankDot rank={o?.avgRank == null ? null : Math.round(o.avgRank)} size="lg" />
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-brand-navy">{l.name}</span>
            {l.runningScanId ? <Chip tone="info" dot>กำลังสแกน</Chip> : null}
            {l.schedule === "weekly" ? <Chip tone="muted">รายสัปดาห์</Chip> : null}
          </div>
          {l.address ? <div className="truncate text-xs text-gray-500">{l.address}</div> : null}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-gray-500">
            <span>{o ? `ติด ${o.found} จาก ${o.points} จุด` : "ยังไม่มีผลสแกน"}</span>
            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{l.lastScanAt ? fmtDateTime(l.lastScanAt) : "ยังไม่เคยสแกน"}</span>
          </div>
        </div>
        <Sparkline values={trend} color={CHART_COLORS[0]} ariaLabel="แนวโน้มอันดับเฉลี่ย" />
      </Link>
    </li>
  );
}
