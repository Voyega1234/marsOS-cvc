"use client";

/** /local-seo/competitors — who holds the map around each shop, what they have that we lack, their reviews, and an AI read-out. */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, MapPin, Store, Users, X } from "lucide-react";
import { Chip, EmptyState, KpiTile, MeterBar, PageHeader, Panel, Segmented } from "@/components/ds";
import { LS_LIMITS } from "@/lib/local-seo/config";
import type { CompetitorDTO, CompetitorsResponse, LocationsResponse } from "@/lib/local-seo/types";
import { AnalysisPanel } from "./AnalysisPanel";
import { CompetitorGapPanel } from "./CompetitorGapPanel";
import { ReviewsPanel } from "./ReviewsPanel";
import { LS_API, LoadError, LoadingBlock, RankDot, StorageMissingNotice, fmtDate, fmtRank, selectCls, useApiData } from "./shared";

type SortKey = "share" | "rank";

function YesNoCell({ yes }: { yes: boolean | null }) {
  if (yes === null) return <span className="text-gray-400">–</span>;
  return yes ? (
    <Chip tone="ok"><Check className="h-3 w-3" aria-label="มี" /></Chip>
  ) : (
    <Chip tone="muted"><X className="h-3 w-3" aria-label="ไม่มี" /></Chip>
  );
}

const pct = (share: number): string => `${Math.round(share * 100)}%`;
const num = (n: number | null): string => (n == null ? "–" : n.toLocaleString());

function sortRows(rows: CompetitorDTO[], key: SortKey): CompetitorDTO[] {
  const us = rows.filter((r) => r.isUs);
  const others = rows.filter((r) => !r.isUs);
  if (key === "share") others.sort((a, b) => b.share - a.share || b.score - a.score);
  else others.sort((a, b) => (a.avgRank ?? 999) - (b.avgRank ?? 999) || b.score - a.score);
  return [...us, ...others];
}

export default function CompetitorsClient() {
  const params = useSearchParams();
  const urlLocation = params.get("locationId") ?? "";

  const locations = useApiData<LocationsResponse>(`${LS_API}/locations`);
  const [locationId, setLocationId] = useState(urlLocation);
  const [scanId, setScanId] = useState("");
  const [keywordId, setKeywordId] = useState("");
  const [sort, setSort] = useState<SortKey>("share");
  const [selected, setSelected] = useState<string[]>([]);

  const list = useMemo(() => locations.data?.locations ?? [], [locations.data]);
  // Budget left this month, from the locations list already loaded (free). null = not known yet.
  const remainingUsd = locations.data?.budget ? locations.data.budget.remainingUsd : null;
  // Preselect the shop from the URL, otherwise the first one.
  useEffect(() => {
    if (!list.length) return;
    if (!locationId || !list.some((l) => l.id === locationId)) setLocationId(list[0].id);
  }, [list, locationId]);

  const url = useMemo(() => {
    if (!locationId || !list.some((l) => l.id === locationId)) return null;
    const p = new URLSearchParams({ locationId });
    if (scanId) p.set("scanId", scanId);
    if (keywordId) p.set("keywordId", keywordId);
    return `${LS_API}/competitors?${p.toString()}`;
  }, [locationId, scanId, keywordId, list]);

  const { data, error, storageMissing, loading, reload } = useApiData<CompetitorsResponse>(url);

  function pickLocation(id: string) {
    setLocationId(id);
    setScanId("");
    setKeywordId("");
    setSelected([]);
  }

  function toggle(placeId: string) {
    setSelected((cur) => {
      if (cur.includes(placeId)) return cur.filter((x) => x !== placeId);
      if (cur.length >= LS_LIMITS.reviewPlacesMax) return cur;
      return [...cur, placeId];
    });
  }

  const rows = useMemo(() => sortRows(data?.competitors ?? [], sort), [data, sort]);
  const us = rows.find((r) => r.isUs) ?? null;
  // The leader is the strongest rival by score, whatever the table is sorted by.
  const leader = (data?.competitors ?? []).find((r) => !r.isUs) ?? null;
  const reloadQuiet = useCallback(() => void reload(), [reload]);

  if (storageMissing || locations.storageMissing) return <StorageMissingNotice title="คู่แข่ง" />;

  const header = <PageHeader eyebrow="Local SEO" title="คู่แข่ง" subtitle="ใครครองพื้นที่รอบร้านบนแผนที่ Google และเราควรไล่ตามตรงไหน" />;

  if (locations.loading && !locations.data) return <div>{header}<LoadingBlock /></div>;
  if (!locations.data) return <div>{header}<LoadError message={locations.error ?? "ไม่พบข้อมูล"} onRetry={locations.reload} /></div>;
  if (!list.length) {
    return (
      <div>
        {header}
        <Panel>
          <EmptyState
            icon={<Store className="h-6 w-6" />}
            title="ยังไม่มีร้านที่ติดตาม"
            description="เพิ่มร้านและสแกนแผนที่ก่อน แล้วข้อมูลคู่แข่งจะแสดงที่นี่"
            action={<Link href="/local-seo" className="text-sm font-medium text-brand-blue hover:underline">ไปหน้าร้านทั้งหมด</Link>}
          />
        </Panel>
      </div>
    );
  }

  const pickers = (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-xs text-gray-500">
        ร้าน
        <select className={`${selectCls} !w-auto min-w-[14rem]`} value={locationId} onChange={(e) => pickLocation(e.target.value)}>
          {list.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
      </label>
      {data && data.scans.length ? (
        <>
          <label className="grid gap-1 text-xs text-gray-500">
            ผลสแกน
            <select className={`${selectCls} !w-auto min-w-[12rem]`} value={data.scanId ?? ""} onChange={(e) => setScanId(e.target.value)}>
              {data.scans.map((s) => (
                <option key={s.id} value={s.id}>{fmtDate(s.createdAt)} · {s.pointsDone} จุด</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-gray-500">
            คำค้น
            <select className={`${selectCls} !w-auto min-w-[12rem]`} value={keywordId} onChange={(e) => setKeywordId(e.target.value)}>
              <option value="">ทุกคำค้น</option>
              {data.location.keywords.map((k) => (
                <option key={k.id} value={k.id}>{k.keyword}</option>
              ))}
            </select>
          </label>
        </>
      ) : null}
    </div>
  );

  if (loading && !data) return <div>{header}{pickers}<LoadingBlock /></div>;
  if (!data) return <div>{header}{pickers}<LoadError message={error ?? "ไม่พบข้อมูล"} onRetry={reload} /></div>;

  if (!data.scanId || !rows.length) {
    return (
      <div>
        {header}
        {pickers}
        <Panel>
          <EmptyState
            icon={<MapPin className="h-6 w-6" />}
            title="ร้านนี้ยังไม่มีผลสแกน"
            description="สแกนแผนที่ให้เสร็จก่อน แล้วระบบจะรวบรวมคู่แข่งจากผลที่ได้"
            action={<Link href={`/local-seo/${data.location.id}`} className="text-sm font-medium text-brand-blue hover:underline">ไปหน้าร้านเพื่อสแกน</Link>}
          />
        </Panel>
      </div>
    );
  }

  const others = rows.filter((r) => !r.isUs).length;

  return (
    <div>
      {header}
      {pickers}

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiTile
          tone="blue"
          icon={<Users className="h-4 w-4" />}
          label="คู่แข่งที่พบ"
          value={others.toLocaleString()}
          hint={`ร้านที่ติด 20 อันดับแรกใน ${data.points.toLocaleString()} จุดสแกน`}
        />
        <KpiTile
          tone="sky"
          label="สัดส่วนจุดที่เราติด"
          value={us ? pct(us.share) : "–"}
          hint={leader ? `ผู้นำ ${pct(leader.share)} · ${leader.title}` : undefined}
        />
        <KpiTile
          tone="mist"
          label="อันดับเฉลี่ยของเรา"
          value={us ? fmtRank(us.avgRank) : "–"}
          hint={leader ? `ผู้นำ ${fmtRank(leader.avgRank)}` : undefined}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel
          title="ใครครองพื้นที่"
          subtitle={`ติ๊กร้านที่อยากดูรีวิว (ไม่เกิน ${LS_LIMITS.reviewPlacesMax} ร้าน) · เลือกแล้ว ${selected.length}`}
          padded={false}
          actions={
            <Segmented<SortKey>
              size="sm"
              ariaLabel="เรียงตาม"
              value={sort}
              onChange={setSort}
              options={[{ value: "share", label: "สัดส่วนจุด" }, { value: "rank", label: "อันดับเฉลี่ย" }]}
            />
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-y border-gray-100 text-left text-xs font-medium text-gray-500">
                  <th className="w-10 px-3 py-2" aria-label="เลือก" />
                  <th className="px-2 py-2">ร้าน</th>
                  <th className="w-40 px-2 py-2">สัดส่วนจุด</th>
                  <th className="px-2 py-2 text-center">อันดับเฉลี่ย</th>
                  <th className="px-2 py-2 text-right">Top 3</th>
                  <th className="px-2 py-2 text-right">คะแนน</th>
                  <th className="px-2 py-2 text-right">รีวิว</th>
                  <th className="px-2 py-2 text-right">รูป</th>
                  <th className="px-2 py-2 text-center">ยืนยัน</th>
                  <th className="px-2 py-2 text-center">เว็บ</th>
                  <th className="px-2 py-2 text-center">เวลาเปิด</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r) => {
                  const checked = selected.includes(r.placeId);
                  const full = !checked && selected.length >= LS_LIMITS.reviewPlacesMax;
                  return (
                    <tr key={r.placeId} className={r.isUs ? "bg-brand-blue/10 dark:bg-brand-blue/20" : undefined}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-brand-blue"
                          aria-label={`เลือก ${r.title}`}
                          checked={checked}
                          disabled={full}
                          onChange={() => toggle(r.placeId)}
                        />
                      </td>
                      <td className="max-w-[16rem] px-2 py-2">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-brand-navy" title={r.title}>{r.title}</span>
                          {r.isUs ? <Chip tone="info">ร้านเรา</Chip> : null}
                        </div>
                        <div className="truncate text-xs text-gray-500">{r.category ?? "–"}</div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <MeterBar value={r.share * 100} max={100} tone={r.isUs ? "blue" : "navy"} className="min-w-0 flex-1" ariaLabel={`สัดส่วนจุดของ ${r.title}`} />
                          <span className="w-9 shrink-0 text-right text-xs tabular-nums text-brand-navy">{pct(r.share)}</span>
                        </div>
                      </td>
                      <td className="px-2 py-2 text-center"><RankDot rank={r.avgRank == null ? null : Math.round(r.avgRank)} size="sm" /></td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.top3}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.rating == null ? "–" : r.rating.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{num(r.votesCount)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{num(r.totalPhotos)}</td>
                      <td className="px-2 py-2 text-center"><YesNoCell yes={r.isClaimed} /></td>
                      <td className="px-2 py-2 text-center"><YesNoCell yes={Boolean(r.domain)} /></td>
                      <td className="px-2 py-2 text-center"><YesNoCell yes={r.hasHours} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t border-gray-100 px-4 py-2 text-xs text-gray-500">
            ข้อมูลโปรไฟล์ร้านมาจากผลสแกนล่าสุดที่เจอร้านนั้น ช่องที่เป็น – คือยังไม่มีข้อมูล
          </p>
        </Panel>

        <CompetitorGapPanel competitors={data.competitors} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <ReviewsPanel locationId={data.location.id} placeIds={selected} onChanged={reloadQuiet} remainingUsd={remainingUsd} />
        <AnalysisPanel locationId={data.location.id} scanId={data.scanId} keywordId={data.keywordId} remainingUsd={remainingUsd} />
      </div>
    </div>
  );
}
