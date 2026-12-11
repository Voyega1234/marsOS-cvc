"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { phaseLabel } from "@/lib/website-monitor/links/labels";
import type { LinkScanDto, LinkScanPhase } from "@/lib/website-monitor/links/types";

/**
 * Live view of a running broken-link / Site Audit scan. The total number of pages is unknown while the scan
 * runs, so there is never a percentage: only the step, the figures so far, and an indeterminate bar.
 */

// The data does not say whether this scan will run the audit step (it depends on the audit tables on the server),
// so all five steps are always shown.
const PHASES: LinkScanPhase[] = ["seed", "crawl", "verify", "audit", "finish"];

const PHASE_SENTENCE: Record<LinkScanPhase, string> = {
  seed: "กำลังอ่าน sitemap เพื่อรวบรวมรายการหน้าทั้งหมดของเว็บ",
  crawl: "กำลังเปิดทีละหน้า เก็บลิงก์ รูป และไฟล์ที่แต่ละหน้าเรียกใช้",
  verify: "กำลังตรวจซ้ำ URL ที่ตอบผิดพลาด เพื่อไม่ให้รายงานผิดจากเว็บที่ช้าชั่วคราว",
  audit: "กำลังวิเคราะห์ปัญหาของแต่ละหน้า",
  finish: "กำลังสรุปผลและส่งแจ้งเตือนเข้า Slack",
};

const KEYFRAMES = `
@keyframes wm-scan-slide { 0% { transform: translateX(-120%); } 100% { transform: translateX(320%); } }
.wm-scan-bar { animation: wm-scan-slide 1.6s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .wm-scan-bar { animation: none; transform: translateX(100%); } }
`;

function phaseIndex(phase: LinkScanPhase | string): number {
  return PHASES.indexOf(phase as LinkScanPhase);
}

/** mm:ss, or h:mm:ss from one hour on. */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => (n < 10 ? `0${n}` : String(n));
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}

function useElapsed(startedAt: string, enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);
  const start = new Date(startedAt).getTime();
  return Number.isNaN(start) ? 0 : Math.max(0, (now - start) / 1000);
}

export default function ScanProgress({ scan, variant }: { scan: LinkScanDto; variant: "full" | "compact" }) {
  const full = variant === "full";
  const elapsed = useElapsed(scan.startedAt, full);
  const current = phaseIndex(scan.phase);
  const sentence = (PHASE_SENTENCE as Record<string, string>)[scan.phase] ?? phaseLabel(scan.phase);

  if (!full) {
    return (
      <span role="status" aria-live="polite" className="inline-flex items-center gap-2 text-xs text-brand-blue">
        <span className="relative flex h-2.5 w-2.5" aria-hidden>
          <span className="absolute inline-flex h-full w-full rounded-full bg-brand-blue opacity-60 animate-ping motion-reduce:animate-none" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand-blue" />
        </span>
        <span className="font-medium">{phaseLabel(scan.phase)}</span>
        <span className="tabular-nums text-gray-500">{scan.pagesCrawled.toLocaleString()} หน้า</span>
      </span>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="grid gap-4 rounded-2xl border border-brand-blue/30 bg-brand-blue/5 p-4 dark:border-brand-blue/40 dark:bg-brand-blue/10"
    >
      <style>{KEYFRAMES}</style>

      <ol className="flex flex-wrap items-center gap-x-2 gap-y-2" aria-label="ขั้นตอนการสแกน">
        {PHASES.map((p, i) => {
          const done = current >= 0 && i < current;
          const active = i === current;
          return (
            <li key={p} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
              {active ? (
                <span className="relative flex h-6 w-6 items-center justify-center" aria-hidden>
                  <span className="absolute inline-flex h-full w-full rounded-full bg-brand-blue opacity-30 animate-pulse motion-reduce:animate-none" />
                  <span className="absolute inline-flex h-full w-full rounded-full bg-brand-blue opacity-20 animate-ping motion-reduce:animate-none" />
                  <span className="relative flex h-6 w-6 items-center justify-center rounded-full bg-brand-blue text-white">
                    <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
                  </span>
                </span>
              ) : done ? (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white" aria-hidden>
                  <Check className="h-3.5 w-3.5" />
                </span>
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-gray-300 text-[11px] text-gray-400" aria-hidden>
                  {i + 1}
                </span>
              )}
              <span className={active ? "text-sm font-semibold text-brand-blue" : done ? "text-sm text-gray-700" : "text-sm text-gray-400"}>
                {phaseLabel(p)}
              </span>
              {i < PHASES.length - 1 ? <span className="h-px w-4 bg-gray-300 sm:w-6" aria-hidden /> : null}
            </li>
          );
        })}
      </ol>

      <p className="text-sm font-medium text-brand-navy">{sentence}</p>

      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <div className="flex items-baseline gap-1.5">
          <dt className="text-gray-500">อ่านแล้ว</dt>
          <dd className="font-semibold tabular-nums text-brand-navy">{scan.pagesCrawled.toLocaleString()} หน้า</dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-gray-500">ตรวจแล้ว</dt>
          <dd className="font-semibold tabular-nums text-brand-navy">{scan.urlsChecked.toLocaleString()} URL</dd>
        </div>
        <div className="flex items-baseline gap-1.5">
          <dt className="text-gray-500">ใช้เวลา</dt>
          <dd className="font-semibold tabular-nums text-brand-navy">{formatElapsed(elapsed)}</dd>
        </div>
      </dl>

      <div className="relative h-2 w-full overflow-hidden rounded-full bg-gray-200" aria-hidden>
        <div className="wm-scan-bar absolute inset-y-0 left-0 w-1/3 rounded-full bg-brand-blue" />
      </div>

      <p className="text-xs text-gray-500">ปิดหน้านี้ได้ ระบบสแกนต่อบนเซิร์ฟเวอร์เอง เสร็จแล้วแจ้งใน Slack</p>
    </div>
  );
}
