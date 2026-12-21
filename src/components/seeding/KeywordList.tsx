"use client";

import { useState } from "react";
import { Loader2, Play, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, Panel, type ChipTone } from "@/components/ds";
import type { SearchDTO, SearchStatus } from "@/lib/seeding/types";
import { SD_API, ConfirmDialog, api, errMsg, fmtDateTime, thb } from "./shared";

const STATUS: Record<SearchStatus, { label: string; tone: ChipTone }> = {
  queued: { label: "รอคิว", tone: "muted" },
  running: { label: "กำลังดึง", tone: "info" },
  done: { label: "เสร็จ", tone: "ok" },
  failed: { label: "ไม่สำเร็จ", tone: "bad" },
};

export default function KeywordList({ searches, busyIds, providerReady, onRun, onChanged }: {
  searches: SearchDTO[];
  /** Searches this page has already sent to the server, so a second click does nothing. */
  busyIds: ReadonlySet<string>;
  providerReady: boolean;
  onRun: (ids: string[]) => void;
  onChanged: () => void;
}) {
  const [toDelete, setToDelete] = useState<SearchDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`${SD_API}/searches/${toDelete.id}`, { method: "DELETE" });
      setToDelete(null);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
      setToDelete(null);
      onChanged();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Panel title="Keyword ที่ดึงแล้ว" subtitle="การดึงแต่ละคำใช้เวลาประมาณ 1 ถึง 2 นาที">
      {searches.length === 0 ? (
        <EmptyState className="py-6" title="ยังไม่มี keyword" description="ใส่ keyword ด้านบนแล้วกดดึงอันดับ" />
      ) : (
        <ul className="grid gap-2">
          {searches.map((s) => {
            const st = STATUS[s.status];
            const busy = busyIds.has(s.id);
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-input bg-white/80 p-3 dark:bg-white/5">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-semibold text-brand-navy">{s.keyword}</span>
                    <Chip tone={st.tone} dot>{busy && s.status === "queued" ? "กำลังส่งคำสั่ง" : st.label}</Chip>
                    <Chip tone="muted">{s.language === "th" ? "ไทย" : "English"} Top {s.depth}</Chip>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-gray-500">
                    {s.status === "done" ? <span>เจอ {s.organicCount} ผล ตอบได้ {s.answerableCount}</span> : null}
                    {s.costUsd > 0 ? <span>ค่าใช้จ่าย {thb(s.costUsd)}</span> : null}
                    <span>{s.finishedAt ? `เสร็จ ${fmtDateTime(s.finishedAt)}` : `สร้าง ${fmtDateTime(s.createdAt)}`}</span>
                  </div>
                  {s.status === "failed" && s.error ? <p className="mt-1 break-words text-xs text-red-600 dark:text-red-300">{s.error}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  {s.status === "queued" ? (
                    <Button type="button" size="sm" disabled={busy || !providerReady} onClick={() => onRun([s.id])}>
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}
                      เริ่มดึง
                    </Button>
                  ) : null}
                  {s.status === "failed" ? (
                    <Button type="button" size="sm" variant="outline" disabled={busy || !providerReady} onClick={() => onRun([s.id])}>
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1.5 h-4 w-4" />}
                      ลองใหม่
                    </Button>
                  ) : null}
                  {s.status === "queued" || s.status === "failed" ? (
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setToDelete(s)}>
                      <Trash2 className="mr-1.5 h-4 w-4" />
                      ลบ
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(v) => { if (!v) setToDelete(null); }}
        title="ลบ keyword นี้"
        description={toDelete ? `ลบ "${toDelete.keyword}" ออกจากรายการ (ยังไม่เคยดึงสำเร็จ)` : ""}
        confirmLabel="ลบ"
        busy={deleting}
        onConfirm={() => void remove()}
      />
    </Panel>
  );
}
