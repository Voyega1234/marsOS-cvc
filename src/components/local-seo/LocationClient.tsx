"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Pencil, Play, Star, Swords, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AreaChart, EmptyState, KpiTile, PageHeader, Panel, UnderlineTabs } from "@/components/ds";
import { cn } from "@/lib/utils";
import type { KeywordSummary, LocationDetailResponse, ScanDetailResponse, ScanPointDTO, ScanProgressDTO } from "@/lib/local-seo/types";
import EditLocationDialog from "./EditLocationDialog";
import GridPointCard from "./GridPointCard";
import LocationHistoryPanel from "./LocationHistoryPanel";
import LocationSchedulePanel from "./LocationSchedulePanel";
import ScanDialog from "./ScanDialog";
import ScanProgressPanel from "./ScanProgressPanel";
import {
  BackLink, ConfirmDialog, LS_API, LoadError, LoadingBlock, RANK_BANDS, RANK_LABEL, RANK_SOFT, RankLegend, StorageMissingNotice,
  api, errMsg, fmtDate, fmtRank, useApiData,
} from "./shared";

// Leaflet touches window, so the map is never rendered on the server.
const GridMap = dynamic(() => import("./GridMap"), {
  ssr: false,
  loading: () => <div className="h-[420px] w-full animate-pulse rounded-2xl bg-muted md:h-[500px]" />,
});

/** Used while the stored summary is not there yet (a scan that is still running). */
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

function pct(n: number, d: number): string {
  return d > 0 ? `${Math.round((n / d) * 100)}%` : "–";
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
      {scanId ? (
        <>
          <Button asChild variant="outline">
            <a href={`${LS_API}/export?scanId=${scanId}&format=csv`}><Download className="mr-1.5 h-4 w-4" />CSV</a>
          </Button>
          <Button asChild variant="outline">
            <a href={`${LS_API}/export?scanId=${scanId}&format=xlsx`}><Download className="mr-1.5 h-4 w-4" />Excel</a>
          </Button>
        </>
      ) : null}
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
            <UnderlineTabs
              tabs={scan.keywords.map((k) => ({ id: k.id, label: k.keyword }))}
              value={activeKeywordId ?? ""}
              onChange={(v) => { setKeywordId(v); setPointId(null); }}
            />

            {summary ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiTile tone="blue" label="อันดับเฉลี่ย" value={fmtRank(summary.avgRank)} hint="เฉพาะจุดที่ร้านติดอันดับ" />
                <KpiTile tone="sky" label="อันดับดีที่สุด" value={fmtRank(summary.bestRank)} />
                <KpiTile tone="mist" label="จุดที่ร้านติด" value={pct(summary.found, summary.points)} hint={`ติด ${summary.found} จาก ${summary.points} จุด`} />
                <KpiTile tone="warm" label="จุดที่ติด 3 อันดับแรก" value={pct(summary.top3, summary.points)} hint={`${summary.top3} จุด`} />
              </div>
            ) : null}

            <div className="grid gap-4 xl:grid-cols-3">
              <Panel
                title="แผนที่อันดับ"
                subtitle={`สแกนเมื่อ ${fmtDate(scan.scan.finishedAt ?? scan.scan.createdAt)} · ตาราง ${scan.scan.gridSize} x ${scan.scan.gridSize} รัศมี ${scan.scan.radiusKm} กม.`}
                className="xl:col-span-2"
              >
                <GridMap
                  points={points}
                  centerLat={scan.scan.centerLat}
                  centerLng={scan.scan.centerLng}
                  radiusKm={scan.scan.radiusKm}
                  selectedId={pointId}
                  onSelect={setPointId}
                />
                <RankLegend className="mt-3" />
                <p className="mt-1 text-xs text-gray-500">วงกลมกรอบเข้มกลางแผนที่คือตำแหน่งร้าน จุดเส้นประสีเทาคือจุดที่ยังไม่ได้ผล</p>
              </Panel>

              <div className="grid content-start gap-4">
                <Panel title="จุดที่เลือก">
                  <GridPointCard point={selectedPoint} ourPlaceId={scan.scan.placeId} placeTitles={scan.placeTitles} />
                </Panel>
                {summary ? (
                  <Panel title="สรุปตามช่วงอันดับ">
                    <div className="grid grid-cols-2 gap-2">
                      {RANK_BANDS.map((b) => {
                        const n = b === "top3" ? summary.top3
                          : b === "top10" ? summary.top10 - summary.top3
                          : b === "top20" ? summary.top20 - summary.top10
                          : Math.max(0, summary.points - summary.top20);
                        return (
                          <div key={b} className={cn("rounded-2xl p-3", RANK_SOFT[b])}>
                            <div className="text-xl font-semibold tabular-nums">{n}</div>
                            <div className="text-xs">{RANK_LABEL[b]}</div>
                          </div>
                        );
                      })}
                    </div>
                  </Panel>
                ) : null}
              </div>
            </div>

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
