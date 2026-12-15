"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Pencil, Play, Star, Swords, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AreaChart, Chip, EmptyState, PageHeader, Panel } from "@/components/ds";
import { cn } from "@/lib/utils";
import type { KeywordSummary, LocationDetailResponse, ScanDetailResponse, ScanPointDTO, ScanProgressDTO } from "@/lib/local-seo/types";
import EditLocationDialog from "./EditLocationDialog";
import GridPointCard from "./GridPointCard";
import LocationHistoryPanel, { SCAN_STATUS } from "./LocationHistoryPanel";
import LocationSchedulePanel from "./LocationSchedulePanel";
import ScanDialog from "./ScanDialog";
import ScanProgressPanel from "./ScanProgressPanel";
import ScanSummaryCard, { type KeywordPill, type ScanChip } from "./ScanSummaryCard";
import {
  BackLink, ConfirmDialog, LS_API, LoadError, LoadingBlock, RankLegend, StorageMissingNotice,
  api, errMsg, fmtDate, fmtDateTime, fmtRank, selectCls, useApiData,
} from "./shared";

// Leaflet touches window, so the map is never rendered on the server.
const GridMap = dynamic(() => import("./GridMap"), {
  ssr: false,
  loading: () => <div className="h-[420px] w-full animate-pulse rounded-3xl bg-muted md:h-[500px]" />,
});

/** From this width of the map area on, the summary card floats over the map; below it the card sits above the map. */
const FLOAT_MIN_WIDTH = 900;
/** Left part of the map kept free of grid dots for the floating card (card width + its margins). */
const FLOAT_PAD_LEFT = 400;
const FLOAT_CARD = "rounded-3xl border border-white/80 bg-white/95 shadow-xl backdrop-blur-xl";
const MAP_TALL = "h-[max(560px,calc(100vh_-_20rem))] md:h-[max(560px,calc(100vh_-_20rem))]";

/** Used while the stored summary is not there yet (a scan that is still running). */
/** Day and month only, for the narrow scan chips on the summary card. */
function fmtDayMonth(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
}

function summarizePoints(points: ScanPointDTO[]): KeywordSummary {
  const done = points.filter((p) => p.status === "DONE");
  const ranks = done.map((p) => p.rank).filter((r): r is number => r != null);
  return {
    keywordId: "",
    keyword: "",
    points: done.length,
    found: ranks.length,
    avgRank: ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null,
    bestRank: ranks.length ? Math.min(...ranks) : null,
    top3: ranks.filter((r) => r <= 3).length,
    top10: ranks.filter((r) => r <= 10).length,
    top20: ranks.filter((r) => r <= 20).length,
  };
}

export default function LocationClient({ id }: { id: string }) {
  const router = useRouter();
  const detail = useApiData<LocationDetailResponse>(`${LS_API}/locations/${id}`);
  const [pickedScanId, setPickedScanId] = useState<string | null>(null);
  const [keywordId, setKeywordId] = useState<string | null>(null);
  const [pointId, setPointId] = useState<number | null>(null);

  const [scanOpen, setScanOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [runningId, setRunningId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ScanProgressDTO | null>(null);
  const [loopError, setLoopError] = useState<string | null>(null);
  const [loopKey, setLoopKey] = useState(0);

  const data = detail.data;
  const defaultScanId = useMemo(() => data?.scans.find((s) => s.pointsDone > 0)?.id ?? null, [data]);
  const scanId = pickedScanId && data?.scans.some((s) => s.id === pickedScanId) ? pickedScanId : defaultScanId;
  const scanState = useApiData<ScanDetailResponse>(scanId ? `${LS_API}/scans/${scanId}` : null);
  const scan = scanState.data && scanState.data.scan.id === scanId ? scanState.data : null;

  // Refs so the step loop always calls the newest reload functions without restarting.
  const detailReload = useRef(detail.reload);
  detailReload.current = detail.reload;
  const scanReload = useRef(scanState.reload);
  scanReload.current = scanState.reload;
  const viewedScanId = useRef(scanId);
  viewedScanId.current = scanId;

  // A page opened while a scan is running resumes stepping it (stepping never starts a new scan).
  const serverRunning = data?.runningScanId ?? null;
  useEffect(() => {
    if (serverRunning) setRunningId((cur) => cur ?? serverRunning);
  }, [serverRunning]);

  const finishScan = useCallback(async (p: ScanProgressDTO) => {
    setRunningId(null);
    setProgress(null);
    await detailReload.current();
    if (p.pointsDone > 0) { setPickedScanId(p.scanId); setKeywordId(null); setPointId(null); }
    if (p.status === "DONE") toast.success("สแกนเสร็จแล้ว");
    else if (p.status === "FAILED") toast.error(p.error ?? "การสแกนไม่สำเร็จ");
    else if (p.status === "CANCELLED") toast.message("ยกเลิกการสแกนแล้ว");
    if (p.scanId === viewedScanId.current) void scanReload.current();
  }, []);
  const finishRef = useRef(finishScan);
  finishRef.current = finishScan;

  useEffect(() => {
    if (!runningId) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let errors = 0;
    let lastDone = -1;
    setLoopError(null);
    const tick = async () => {
      if (stop) return;
      try {
        const p = await api<ScanProgressDTO>(`${LS_API}/scans/${runningId}/step`, { method: "POST" });
        if (stop) return;
        errors = 0;
        setProgress(p);
        if (p.finished) { await finishRef.current(p); return; }
        if (p.pointsDone !== lastDone) {
          lastDone = p.pointsDone;
          if (viewedScanId.current === runningId) void scanReload.current();
        }
        timer = setTimeout(() => void tick(), Math.max(300, p.waitMs));
      } catch (e) {
        if (stop) return;
        errors += 1;
        if (errors >= 5) { setLoopError(errMsg(e)); return; }
        timer = setTimeout(() => void tick(), 5000);
      }
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [runningId, loopKey]);

  async function cancelScan() {
    if (!runningId) return;
    setBusy(true);
    try {
      const p = await api<ScanProgressDTO>(`${LS_API}/scans/${runningId}/cancel`, { method: "POST" });
      setCancelOpen(false);
      await finishScan(p);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteLocation() {
    setBusy(true);
    try {
      await api(`${LS_API}/locations/${id}`, { method: "DELETE" });
      toast.success("ลบร้านแล้ว");
      router.push("/local-seo");
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  }

  const activeKeywordId = scan ? (scan.keywords.some((k) => k.id === keywordId) ? keywordId : scan.keywords[0]?.id ?? null) : null;
  const points = useMemo(() => (scan && activeKeywordId ? scan.points.filter((p) => p.keywordId === activeKeywordId) : []), [scan, activeKeywordId]);
  const selectedPoint = points.find((p) => p.id === pointId) ?? null;
  const summary = useMemo<KeywordSummary | null>(() => {
    if (!scan || !activeKeywordId) return null;
    return scan.scan.summary?.keywords.find((k) => k.keywordId === activeKeywordId) ?? summarizePoints(points);
  }, [scan, activeKeywordId, points]);

  const trend = useMemo(() => {
    if (!data || !activeKeywordId) return [];
    return data.scans
      .filter((s) => s.status === "DONE" && s.summary)
      .slice()
      .reverse()
      .map((s) => ({
        label: fmtDate(s.finishedAt ?? s.createdAt),
        value: s.summary?.keywords.find((k) => k.keywordId === activeKeywordId)?.avgRank ?? null,
      }));
  }, [data, activeKeywordId]);

  const keywordPills = useMemo<KeywordPill[]>(() => {
    if (!scan) return [];
    return scan.keywords.map((k) => ({
      id: k.id,
      keyword: k.keyword,
      avgRank: (scan.scan.summary?.keywords.find((s) => s.keywordId === k.id) ?? summarizePoints(scan.points.filter((p) => p.keywordId === k.id))).avgRank,
    }));
  }, [scan]);

  // Finished scans around the viewed one (up to four, oldest first) and the average of the finished scan before it.
  const { scanChips, prevAvgRank } = useMemo<{ scanChips: ScanChip[]; prevAvgRank: number | null }>(() => {
    if (!data || !activeKeywordId) return { scanChips: [], prevAvgRank: null };
    const avgOf = (s: (typeof data.scans)[number]) => s.summary?.keywords.find((k) => k.keywordId === activeKeywordId)?.avgRank ?? null;
    const done = data.scans.filter((s) => s.status === "DONE" && s.summary).slice().reverse();
    const idx = done.findIndex((s) => s.id === scanId);
    const start = Math.max(0, idx === -1 || idx >= done.length - 4 ? done.length - 4 : idx - 1);
    return {
      scanChips: done.slice(start, start + 4).map((s) => ({ id: s.id, label: fmtDayMonth(s.finishedAt ?? s.createdAt), title: fmtDateTime(s.finishedAt ?? s.createdAt), avgRank: avgOf(s) })),
      prevAvgRank: idx > 0 ? avgOf(done[idx - 1]) : null,
    };
  }, [data, activeKeywordId, scanId]);

  // The card floats over the map only when the map area itself is wide enough (the sidebar makes the viewport a poor guide).
  const [mapWrap, setMapWrap] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!mapWrap) return;
    const measure = () => setWide(mapWrap.getBoundingClientRect().width >= FLOAT_MIN_WIDTH);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(mapWrap);
    return () => ro.disconnect();
  }, [mapWrap]);

  if (detail.storageMissing) return <StorageMissingNotice title="ร้าน" />;
  if (detail.loading && !data) return <LoadingBlock />;
  if (detail.notFound) {
    return (
      <div>
        <BackLink href="/local-seo">← กลับไปภาพรวม</BackLink>
        <Panel><EmptyState title="ไม่พบร้านนี้" description="ร้านอาจถูกลบไปแล้ว" /></Panel>
      </div>
    );
  }
  if (!data) return <LoadError message={detail.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={() => void detail.reload()} />;

  const loc = data.location;
  const running = runningId !== null;

  // Keyword ids are the same in every scan of a shop, so moving between scans keeps the keyword being read.
  const pickScan = (sid: string) => { setPickedScanId(sid); setPointId(null); };
  // data.scans is newest first.
  const scanIdx = data.scans.findIndex((s) => s.id === scanId);
  const olderScanId = scanIdx >= 0 ? data.scans[scanIdx + 1]?.id ?? null : null;
  const newerScanId = scanIdx > 0 ? data.scans[scanIdx - 1].id : null;

  const actions = (
    <>
      <Button onClick={() => setScanOpen(true)} disabled={running}>
        <Play className="mr-1.5 h-4 w-4" />
        สแกนตอนนี้
      </Button>
      <Button asChild variant="outline">
        <Link href={`/local-seo/competitors?locationId=${loc.id}`}><Swords className="mr-1.5 h-4 w-4" />คู่แข่ง</Link>
      </Button>
      <Button variant="outline" onClick={() => setEditOpen(true)}>
        <Pencil className="mr-1.5 h-4 w-4" />
        แก้ไข
      </Button>
      <Button variant="outline" onClick={() => setDeleteOpen(true)}>
        <Trash2 className="mr-1.5 h-4 w-4" />
        ลบร้าน
      </Button>
    </>
  );

  return (
    <div>
      <BackLink href="/local-seo">← กลับไปภาพรวม</BackLink>
      <PageHeader
        eyebrow="Local SEO"
        title={loc.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {loc.address ? <span>{loc.address}</span> : null}
            {loc.category ? <span>{loc.category}</span> : null}
            {loc.rating != null ? (
              <span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5 text-amber-500" />{loc.rating}{loc.votesCount != null ? ` (${loc.votesCount})` : ""}</span>
            ) : null}
          </span>
        }
        actions={actions}
      />

      <div className="grid gap-4">
        {running ? (
          <ScanProgressPanel
            progress={progress}
            loopError={loopError}
            onRetry={() => setLoopKey((k) => k + 1)}
            onCancel={() => setCancelOpen(true)}
          />
        ) : null}

        {!scanId ? (
          <Panel>
            <EmptyState
              title="ยังไม่มีผลสแกน"
              description={`กด สแกนตอนนี้ เพื่อดูอันดับของร้านในแต่ละจุดรอบร้าน (ตาราง ${loc.gridSize} x ${loc.gridSize} รัศมี ${loc.radiusKm} กม.)`}
              action={<Button onClick={() => setScanOpen(true)} disabled={running}><Play className="mr-1.5 h-4 w-4" />สแกนตอนนี้</Button>}
            />
          </Panel>
        ) : !scan ? (
          scanState.error ? <LoadError message={scanState.error} onRetry={() => void scanState.reload()} /> : <LoadingBlock />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/80 bg-white/80 px-3 py-2 backdrop-blur-xl">
              <Button
                variant="outline"
                size="icon"
                aria-label="สแกนครั้งก่อนหน้า"
                title="สแกนครั้งก่อนหน้า"
                disabled={!olderScanId}
                onClick={() => olderScanId && pickScan(olderScanId)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <select
                aria-label="เลือกผลสแกน"
                className={cn(selectCls, "w-auto max-w-full")}
                value={scanId}
                onChange={(e) => pickScan(e.target.value)}
              >
                {data.scans.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fmtDateTime(s.createdAt)}{s.status === "DONE" ? "" : ` · ${SCAN_STATUS[s.status].label}`}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                size="icon"
                aria-label="สแกนครั้งถัดไป"
                title="สแกนครั้งถัดไป"
                disabled={!newerScanId}
                onClick={() => newerScanId && pickScan(newerScanId)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Chip tone={SCAN_STATUS[scan.scan.status].tone}>{SCAN_STATUS[scan.scan.status].label}</Chip>
              <span className="ml-auto text-sm text-gray-500">
                ตาราง {scan.scan.gridSize} x {scan.scan.gridSize} · รัศมี {scan.scan.radiusKm} กม.
              </span>
            </div>

            <div ref={setMapWrap} className="relative grid gap-4">
              <ScanSummaryCard
                name={loc.name}
                rating={loc.rating}
                votesCount={loc.votesCount}
                keywords={keywordPills}
                activeKeywordId={activeKeywordId}
                onKeyword={(kid) => { setKeywordId(kid); setPointId(null); }}
                scans={scanChips}
                activeScanId={scanId}
                onScan={pickScan}
                summary={summary}
                prevAvgRank={prevAvgRank}
                exportScanId={scanId}
                compact={wide}
                className={wide ? "absolute left-4 top-4 z-10 max-h-[calc(100%-2rem)] w-[360px] overflow-y-auto" : undefined}
              />
              <GridMap
                points={points}
                centerLat={scan.scan.centerLat}
                centerLng={scan.scan.centerLng}
                radiusKm={scan.scan.radiusKm}
                selectedId={pointId}
                onSelect={setPointId}
                padLeft={wide ? FLOAT_PAD_LEFT : 0}
                className={wide ? MAP_TALL : undefined}
              />
              {wide && selectedPoint ? (
                <div
                  className={cn(
                    FLOAT_CARD,
                    "absolute right-4 z-10 w-[300px] overflow-y-auto overflow-x-hidden p-4",
                    // Opposite half of the map from the dot, so the card never covers the dot it describes.
                    selectedPoint.lat >= scan.scan.centerLat ? "bottom-24 max-h-[calc(100%-7rem)]" : "top-4 max-h-[calc(100%-2rem)]",
                  )}
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-brand-navy">จุดที่เลือก</h3>
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="ปิด" title="ปิด" onClick={() => setPointId(null)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                  <GridPointCard point={selectedPoint} ourPlaceId={scan.scan.placeId} placeTitles={scan.placeTitles} centerLat={scan.scan.centerLat} centerLng={scan.scan.centerLng} />
                </div>
              ) : null}
            </div>

            <div>
              <RankLegend />
              <p className="mt-1 text-xs text-gray-500">
                หมุดสีเข้มกลางแผนที่คือตำแหน่งร้าน จุดเส้นประสีเทาคือจุดที่ยังไม่ได้ผล{wide ? " คลิกจุดบนแผนที่เพื่อดูอันดับและคู่แข่งที่จุดนั้น" : ""}
              </p>
            </div>

            {wide ? null : (
              <Panel title="จุดที่เลือก">
                <GridPointCard point={selectedPoint} ourPlaceId={scan.scan.placeId} placeTitles={scan.placeTitles} centerLat={scan.scan.centerLat} centerLng={scan.scan.centerLng} />
              </Panel>
            )}

            <Panel title="แนวโน้มอันดับเฉลี่ย" subtitle="เส้นที่สูงขึ้นคืออันดับดีขึ้น (เลขอันดับน้อยลง)">
              <AreaChart
                series={[{ name: "อันดับเฉลี่ย", points: trend }]}
                invertY
                height={220}
                formatValue={(n) => fmtRank(n)}
                ariaLabel="แนวโน้มอันดับเฉลี่ยของแต่ละสแกน"
              />
            </Panel>
          </>
        )}

        <div className="grid gap-4 xl:grid-cols-3">
          <div className="xl:col-span-2">
            <LocationHistoryPanel
              scans={data.scans}
              selectedId={scanId}
              onSelect={(sid) => { setPickedScanId(sid); setKeywordId(null); setPointId(null); }}
            />
          </div>
          <LocationSchedulePanel key={`${loc.schedule}-${loc.scheduleDay}-${loc.gridSize}-${loc.keywords.length}`} location={loc} onChanged={() => void detail.reload()} />
        </div>
      </div>

      <ScanDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        location={loc}
        budget={data.budget}
        providerReady={data.providerReady}
        onStarted={(sid) => {
          setProgress(null);
          setRunningId(sid);
          void detail.reload();
        }}
      />
      <EditLocationDialog open={editOpen} onOpenChange={setEditOpen} location={loc} onSaved={() => void detail.reload()} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="ลบร้านนี้"
        description="ร้านจะหายจากรายการ และไม่ถูกสแกนอีก (ข้อมูลที่เคยสแกนยังถูกเก็บไว้)"
        confirmLabel="ลบร้าน"
        busy={busy}
        onConfirm={() => void deleteLocation()}
      />
      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="ยกเลิกการสแกน"
        description="จุดที่สแกนไปแล้วจะยังเก็บไว้และค่าใช้จ่ายที่เกิดแล้วไม่คืน จุดที่เหลือจะไม่ถูกสแกน"
        confirmLabel="ยกเลิกการสแกน"
        busy={busy}
        onConfirm={() => void cancelScan()}
      />
    </div>
  );
}
