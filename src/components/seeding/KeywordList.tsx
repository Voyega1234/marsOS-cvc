"use client";

import { useState } from "react";
import { Loader2, Play, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, Panel, type ChipTone } from "@/components/ds";
import { MAX_KEYWORDS_PER_REQUEST, type SearchDTO, type SearchStatus } from "@/lib/seeding/types";
import { maxCostUsd } from "./filters";
import { SD_API, ConfirmDialog, api, errMsg, fmtDateTime, thb } from "./shared";

const STATUS: Record<SearchStatus, { label: string; tone: ChipTone }> = {
  queued: { label: "รอคิว", tone: "muted" },
  running: { label: "กำลังดึง", tone: "info" },
  done: { label: "เสร็จ", tone: "ok" },
  failed: { label: "ไม่สำเร็จ", tone: "bad" },
};

export default function KeywordList({ projectId, searches, busyIds, providerReady, onRun, onCreated, onChanged }: {
  projectId: string;
  searches: SearchDTO[];
  /** Searches this page has already sent to the server, so a second click does nothing. */
  busyIds: ReadonlySet<string>;
  providerReady: boolean;
  onRun: (ids: string[]) => void;
  /** Gets the searches a "ดึงใหม่" click created, so the page starts pulling them. */
  onCreated: (created: SearchDTO[]) => void;
  onChanged: () => void;
}) {
  const [toDelete, setToDelete] = useState<SearchDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toRepull, setToRepull] = useState<SearchDTO[] | null>(null);
  const [repulling, setRepulling] = useState(false);

  const needRepull = searches.filter((s) => s.needsRepull);

  // One request takes one language and depth and at most 10 keywords, so the keywords go in groups, one after another.
  async function repull() {
    if (!toRepull || repulling) return;
    setRepulling(true);
    try {
      const groups = new Map<string, SearchDTO[]>();
      for (const s of toRepull) {
        const key = `${s.language}|${s.depth}`;
        groups.set(key, [...(groups.get(key) ?? []), s]);
      }
      for (const list of Array.from(groups.values())) {
        for (let i = 0; i < list.length; i += MAX_KEYWORDS_PER_REQUEST) {
          const part = list.slice(i, i + MAX_KEYWORDS_PER_REQUEST);
          const r = await api<{ searches: SearchDTO[]; skipped: string[] }>(`${SD_API}/projects/${projectId}/searches`, {
            method: "POST",
            json: { keywords: part.map((s) => s.keyword), language: part[0].language, depth: part[0].depth },
          });
          if (r.skipped.length > 0) toast.info(`ข้าม ${r.skipped.length} คำที่กำลังรอหรือกำลังดึงอยู่แล้ว: ${r.skipped.join(", ")}`);
          onCreated(r.searches);
        }
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setToRepull(null);
      setRepulling(false);
      onChanged();
    }
  }

  async function remove() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const r = await api<{ removedPosts?: number; keptPosts?: number }>(`${SD_API}/searches/${toDelete.id}`, { method: "DELETE" });
      if (toDelete.status === "done") {
        const kept = r.keptPosts ? ` เก็บ ${r.keptPosts} โพสต์ที่มีงานแล้วไว้ในตาราง` : "";
        toast.success(`ลบ "${toDelete.keyword}" แล้ว เอาโพสต์ออก ${r.removedPosts ?? 0} โพสต์${kept}`);
      }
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
    <Panel
      title="Keyword ที่ดึงแล้ว"
      subtitle="การดึงแต่ละคำใช้เวลาประมาณ 1 ถึง 2 นาที"
      actions={
        needRepull.length >= 2 ? (
          <Button type="button" size="sm" variant="outline" disabled={!providerReady || repulling} onClick={() => setToRepull(needRepull)}>
            <RotateCcw className="mr-1.5 h-4 w-4" />
            ดึงใหม่ทั้งหมด ({needRepull.length} คำ ไม่เกิน {thb(maxCostUsd(needRepull.length))})
          </Button>
        ) : undefined
      }
    >
      {searches.length === 0 ? (
        <EmptyState className="py-6" title="ยังไม่มี keyword" description="ใส่ keyword ด้านบนแล้วกดดึงอันดับ" />
      ) : (
        <ul className="grid grid-cols-1 gap-2">
          {searches.map((s) => {
            const st = STATUS[s.status];
            const busy = busyIds.has(s.id);
            const pulling = s.status === "running" || (busy && s.status !== "done");
            return (
              <li
                key={s.id}
                aria-busy={pulling}
                className={`relative flex flex-wrap items-center gap-x-4 gap-y-2 overflow-hidden rounded-2xl border p-3 transition-colors ${
                  pulling ? "border-blue-300 bg-blue-50/70 dark:border-blue-400/40 dark:bg-blue-500/10" : "border-input bg-white/80 dark:bg-white/5"
                }`}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-semibold text-brand-navy">{s.keyword}</span>
                    {pulling ? (
                      <Chip tone="info">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                        {s.status === "running" ? st.label : "กำลังส่งคำสั่ง"}
                      </Chip>
                    ) : (
                      <Chip tone={st.tone} dot>{st.label}</Chip>
                    )}
                    <Chip tone="muted">{s.language === "th" ? "ไทย" : "English"} Top {s.depth}</Chip>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-gray-500">
                    {s.status === "done" && !s.needsRepull ? <span>เจอ {s.organicCount} ผล ตอบได้ {s.answerableCount}</span> : null}
                    {s.costUsd > 0 ? <span>ค่าใช้จ่าย {thb(s.costUsd)}</span> : null}
                    <span>{s.finishedAt ? `เสร็จ ${fmtDateTime(s.finishedAt)}` : `สร้าง ${fmtDateTime(s.createdAt)}`}</span>
                  </div>
                  {s.status === "done" && s.needsRepull ? (
                    <p className="mt-1 text-xs text-amber-700">รอบก่อน Google ส่งลิงก์แบบซ่อนปลายทางมา จึงไม่รู้ว่าเป็นโพสต์ไหน ต้องดึงใหม่</p>
                  ) : null}
                  {s.status === "failed" && s.error && !pulling ? <p className="mt-1 break-words text-xs text-red-600 dark:text-red-300">{s.error}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  {s.status === "queued" ? (
                    <Button type="button" size="sm" disabled={busy || !providerReady} onClick={() => onRun([s.id])}>
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Play className="mr-1.5 h-4 w-4" />}
                      เริ่มดึง
                    </Button>
                  ) : null}
                  {s.status === "done" ? (
                    <span className="flex items-center gap-2">
                      <Button type="button" size="sm" variant={s.needsRepull ? "outline" : "ghost"} disabled={busy || repulling || !providerReady} onClick={() => setToRepull([s])}>
                        <RotateCcw className="mr-1.5 h-4 w-4" />
                        ดึงใหม่
                      </Button>
                      <span className="text-xs text-gray-500">ไม่เกิน {thb(maxCostUsd(1))}</span>
                    </span>
                  ) : null}
                  {s.status === "failed" ? (
                    <Button type="button" size="sm" variant="outline" disabled={busy || !providerReady} onClick={() => onRun([s.id])}>
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1.5 h-4 w-4" />}
                      ลองใหม่
                    </Button>
                  ) : null}
                  {s.status !== "running" ? (
                    <Button type="button" size="sm" variant="ghost" disabled={busy || pulling} onClick={() => setToDelete(s)}>
                      <Trash2 className="mr-1.5 h-4 w-4" />
                      ลบ
                    </Button>
                  ) : null}
                </div>
                {pulling ? (
                  <span className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-blue-100 dark:bg-blue-500/20" aria-hidden>
                    <span className="block h-full w-1/3 animate-sweep-bar rounded-full bg-blue-500" />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(v) => { if (!v) setToDelete(null); }}
        title="ลบ keyword นี้"
        description={
          !toDelete
            ? ""
            : toDelete.status === "done"
              ? `ลบ "${toDelete.keyword}" พร้อมอันดับของคำนี้ โพสต์ที่มีแค่คำนี้เจอและยังไม่มีใครทำอะไร จะออกจากตารางด้วย ส่วนโพสต์ที่ติ๊กแล้ว มีสถานะ คำตอบ โน้ต รูป หรืออ่านคอมเมนต์แล้ว จะยังอยู่ ลบแล้วเอาคืนไม่ได้ ต้องดึงใหม่ (เสียเงินอีกรอบ)`
              : `ลบ "${toDelete.keyword}" ออกจากรายการ (ยังไม่เคยดึงสำเร็จ)`
        }
        confirmLabel="ลบ"
        busy={deleting}
        onConfirm={() => void remove()}
      />
      <ConfirmDialog
        open={toRepull !== null}
        onOpenChange={(v) => { if (!v) setToRepull(null); }}
        title="ดึง keyword ใหม่"
        description={
          toRepull
            ? `ดึง ${toRepull.length === 1 ? `"${toRepull[0].keyword}"` : `${toRepull.length} คำ`} ใหม่ ไม่เกิน ${thb(maxCostUsd(toRepull.length))} อันดับเดิมยังแสดงจนกว่ารอบใหม่จะเสร็จ แล้วรอบใหม่จะแทนที่ งานที่ทำกับโพสต์ไว้ยังอยู่ครบ`
            : ""
        }
        confirmLabel="ดึงใหม่"
        busy={repulling}
        onConfirm={() => void repull()}
      />
    </Panel>
  );
}
