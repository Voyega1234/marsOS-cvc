"use client";

/**
 * Reviews of the places picked in the competitor table.
 * Stored reviews are read for free on load; collecting new ones is paid and starts only from the confirmed button.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, MessageSquare, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, Panel } from "@/components/ds";
import { LS_COST, LS_LIMITS } from "@/lib/local-seo/config";
import type { PlaceReviewsDTO, ReviewsResponse, TopicSentimentDTO } from "@/lib/local-seo/types";
import { ConfirmDialog, LS_API, api, errMsg, fmtDate, fmtDateTime, thb } from "./shared";

const POLL_MS = 10_000;
const POLL_MAX_MS = 20 * 60_000;

function topicTone(t: TopicSentimentDTO): "ok" | "warn" | "bad" {
  return t.avg >= 4 ? "ok" : t.avg >= 2.5 ? "warn" : "bad";
}

function PlaceBlock({ p }: { p: PlaceReviewsDTO }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold text-brand-navy">{p.title}</span>
          {p.isUs ? <Chip tone="info">ร้านเรา</Chip> : null}
        </div>
        {p.status === "PENDING" ? (
          <Chip tone="warn"><Loader2 className="h-3 w-3 animate-spin" aria-hidden />รอ DataForSEO</Chip>
        ) : p.status === "FAILED" ? (
          <Chip tone="bad">ดึงไม่สำเร็จ</Chip>
        ) : p.status === "DONE" ? (
          <Chip tone="ok">ดึงแล้ว {fmtDate(p.fetchedAt)}</Chip>
        ) : (
          <Chip tone="muted">ยังไม่เคยดึง</Chip>
        )}
      </div>

      {p.status === "FAILED" && p.error ? <p className="mt-1 text-xs text-red-700 dark:text-red-300">{p.error}</p> : null}

      {p.stored > 0 ? (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-gray-500">คะแนนเฉลี่ย</dt>
              <dd className="flex items-center gap-1 text-sm font-semibold tabular-nums text-brand-navy">
                <Star className="h-3.5 w-3.5 text-amber-500" aria-hidden />
                {p.avgRating ?? "–"}
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">รีวิวที่เก็บไว้</dt>
              <dd className="text-sm font-semibold tabular-nums text-brand-navy">
                {p.stored.toLocaleString()}
                {p.reviewsTotal ? <span className="font-normal text-gray-500"> / {p.reviewsTotal.toLocaleString()}</span> : null}
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">เจ้าของตอบกลับ</dt>
              <dd className="text-sm font-semibold tabular-nums text-brand-navy">
                {p.ownerReplyRate == null ? "–" : `${Math.round(p.ownerReplyRate * 100)}%`}
              </dd>
            </div>
            <div>
              <dt className="text-gray-500">ใน 90 วันล่าสุด</dt>
              <dd className="text-sm font-semibold tabular-nums text-brand-navy">{p.recent90d.toLocaleString()}</dd>
            </div>
          </dl>

          {p.topics.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {p.topics.map((t) => (
                <Chip key={t.topic} tone={topicTone(t)} title={`คะแนนเฉลี่ย ${t.avg} จาก 5`}>
                  {t.topic} · {t.count}
                </Chip>
              ))}
            </div>
          ) : null}

          {p.samples.length ? (
            <div className="mt-2">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-blue hover:underline"
              >
                {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
                ตัวอย่างรีวิว ({p.samples.length})
              </button>
              {open ? (
                <ul className="mt-2 grid gap-2">
                  {p.samples.map((r) => (
                    <li key={r.reviewId} className="rounded-xl border border-gray-100 bg-white/60 p-3 text-sm dark:bg-white/5">
                      <div className="mb-1 flex items-center gap-2 text-xs text-gray-500">
                        <span className="inline-flex items-center gap-0.5 font-semibold text-brand-navy">
                          <Star className="h-3 w-3 text-amber-500" aria-hidden />
                          {r.rating ?? "–"}
                        </span>
                        <span>{fmtDate(r.reviewedAt)}</span>
                      </div>
                      <p className="whitespace-pre-line break-words text-gray-700 dark:text-gray-200">{r.text ?? "(ไม่มีข้อความ)"}</p>
                      {r.ownerAnswer ? (
                        <p className="mt-1.5 border-l-2 border-gray-200 pl-2 text-xs text-gray-500">เจ้าของตอบ: {r.ownerAnswer}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      ) : p.status === "DONE" ? (
        <p className="mt-1 text-xs text-gray-500">ไม่พบรีวิวของร้านนี้</p>
      ) : null}
    </li>
  );
}

export function ReviewsPanel({
  locationId,
  placeIds,
  onChanged,
  remainingUsd = null,
}: {
  locationId: string;
  placeIds: string[];
  onChanged?: () => void;
  /** Budget left this month in USD; null = not known (the server still checks). */
  remainingUsd?: number | null;
}) {
  const [data, setData] = useState<ReviewsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  // The place count whose pending marker we stopped waiting on after the 20-minute limit.
  const [gaveUp, setGaveUp] = useState(false);
  const [lastCost, setLastCost] = useState<number | null>(null);
  const idsKey = placeIds.join(",");
  const idsRef = useRef(placeIds);
  idsRef.current = placeIds;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const pollStart = useRef<number | null>(null);

  // Stored reviews: free, safe to read on every change of the selection.
  useEffect(() => {
    // A new selection is a new wait: the 20-minute give-up applies to the old one only.
    setGaveUp(false);
    setTimedOut(false);
    if (!placeIds.length) {
      setData(null);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    api<ReviewsResponse>(`${LS_API}/reviews?locationId=${encodeURIComponent(locationId)}&placeIds=${encodeURIComponent(idsKey)}`)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setLoadError(null);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(errMsg(e));
      });
    return () => {
      cancelled = true;
    };
    // placeIds is covered by idsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, idsKey]);

  const pendingNow = (data?.pending ?? 0) > 0;
  // After the polling limit the panel stops treating the tasks as running, so the button works again.
  const hasPending = pendingNow && !gaveUp;

  // Collect finished tasks every 10 seconds while some are pending (free), at most 20 minutes.
  useEffect(() => {
    if (!hasPending) {
      pollStart.current = null;
      return;
    }
    if (pollStart.current === null) pollStart.current = Date.now();
    let stopped = false;
    let inFlight = false;
    const tick = async () => {
      if (stopped || inFlight) return;
      if (pollStart.current !== null && Date.now() - pollStart.current > POLL_MAX_MS) {
        setTimedOut(true);
        setGaveUp(true);
        clearInterval(timer);
        return;
      }
      inFlight = true;
      try {
        const d = await api<ReviewsResponse>(`${LS_API}/reviews/poll`, { method: "POST", json: { locationId, placeIds: idsRef.current } });
        if (stopped) return;
        setData(d);
        if (d.pending === 0) onChangedRef.current?.();
      } catch (e) {
        if (!stopped) setActionError(errMsg(e));
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [hasPending, locationId]);

  const start = useCallback(async () => {
    setBusy(true);
    setActionError(null);
    setTimedOut(false);
    setGaveUp(false);
    pollStart.current = null;
    try {
      const d = await api<ReviewsResponse>(`${LS_API}/reviews`, { method: "POST", json: { locationId, placeIds: idsRef.current } });
      setData(d);
      setLastCost(d.costUsd ?? 0);
      setConfirmOpen(false);
      onChangedRef.current?.();
    } catch (e) {
      setActionError(errMsg(e));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }, [locationId]);

  const n = placeIds.length;
  const costUsd = n * LS_COST.reviews;
  const overBudget = remainingUsd !== null && remainingUsd < costUsd;

  return (
    <Panel
      title="รีวิวของลูกค้า"
      subtitle={`ติ๊กร้านในตารางด้านบน (ไม่เกิน ${LS_LIMITS.reviewPlacesMax} ร้าน) แล้วดึงรีวิวล่าสุดมาอ่าน`}
      actions={
        <Button type="button" disabled={n === 0 || busy || hasPending || overBudget} onClick={() => setConfirmOpen(true)}>
          <MessageSquare className="mr-1.5 h-4 w-4" />
          ดึงรีวิว {n} ร้าน (≈ {thb(costUsd)})
        </Button>
      }
    >
      {actionError ? <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/15 dark:text-red-200">{actionError}</p> : null}
      {lastCost !== null && !hasPending ? (
        <p className="mb-3 text-xs text-gray-500">คำขอล่าสุดคิดค่าใช้จ่ายจริง {thb(lastCost)} (ร้านที่เพิ่งดึงหรือกำลังรออยู่จะถูกข้ามโดยไม่คิดเงิน)</p>
      ) : null}
      {hasPending ? (
        <p className="mb-3 flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          กำลังรอ DataForSEO ส่งรีวิวกลับมา (ตรวจทุก 10 วินาที ใช้เวลาประมาณ 1–3 นาที)
        </p>
      ) : null}
      {timedOut ? <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">การดึงรีวิวใช้เวลานานเกิน 20 นาที ระบบหยุดตรวจอัตโนมัติแล้ว กดดึงรีวิวใหม่ได้ (ร้านที่ยังรออยู่ภายใน 30 นาทีจะถูกข้ามโดยไม่คิดเงิน)</p> : null}
      {overBudget ? <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">งบ Local SEO ของเดือนนี้เหลือไม่พอ (เหลือ {thb(remainingUsd ?? 0)} ต้องใช้ประมาณ {thb(costUsd)})</p> : null}

      {n === 0 ? (
        <EmptyState icon={<MessageSquare className="h-6 w-6" />} title="ยังไม่ได้เลือกร้าน" description="ติ๊กช่องหน้าชื่อร้านในตาราง แล้วรีวิวที่เก็บไว้จะแสดงตรงนี้" />
      ) : loadError ? (
        <p className="text-sm text-red-700 dark:text-red-300">{loadError}</p>
      ) : !data ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />กำลังโหลด…</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {data.places.map((p) => (
            <PlaceBlock key={p.placeId} p={p} />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="ดึงรีวิวจาก Google"
        description={
          <>
            ระบบจะส่งคำขอดึงรีวิวล่าสุด {n} ร้าน ค่าใช้จ่ายประมาณ <strong>{thb(costUsd)}</strong> หักจากงบ Local SEO ของเดือนนี้
            ร้านที่เพิ่งดึงไม่ถึง 7 วัน หรือกำลังรออยู่ จะถูกข้ามโดยไม่คิดเงิน
          </>
        }
        confirmLabel={`ยืนยัน ดึงรีวิว (${thb(costUsd)})`}
        busy={busy}
        onConfirm={() => void start()}
      />
      {data && data.places.some((p) => p.fetchedAt) ? (
        <p className="mt-3 text-xs text-gray-500">
          อัปเดตล่าสุด {fmtDateTime(data.places.map((p) => p.fetchedAt).filter((x): x is string => !!x).sort().slice(-1)[0])}
        </p>
      ) : null}
    </Panel>
  );
}
