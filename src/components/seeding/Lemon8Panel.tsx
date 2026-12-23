"use client";

/**
 * Seeding: the Lemon8 posts of a project as preview cards, plus the dialog that asks the AI to write new ones.
 * The paid work starts only from the confirm button in the dialog; opening the panel never starts it.
 */
import { useState } from "react";
import { CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { Chip, EmptyState, Panel } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { DRAFT_STATUS_LABEL, type DraftDTO, type Lemon8Setup } from "@/lib/seeding/types";
import Lemon8SetupFields, { lemon8MaxUsd, lemon8SetupValid } from "./Lemon8SetupFields";
import { SD_API, thb } from "./shared";
import type { DraftPatch, Lemon8Jobs } from "./useLemon8";

type DoneSearch = { id: string; keyword: string; answerableCount: number };

function statusTone(s: DraftDTO["workStatus"]): "ok" | "warn" | "muted" {
  return s === "ready" || s === "done" ? "ok" : s === "doing" ? "warn" : "muted";
}

function bodyPreview(body: string): string {
  return body.replace(/\s*\n\s*/g, " ").trim();
}

/** The status of a card in one click. พร้อมโพสต์ puts the post in the same status group as พร้อมตอบ of the replies. */
function StatusButtons({ d, onPatch }: { d: DraftDTO; onPatch: (id: string, p: DraftPatch) => void }) {
  const set = (workStatus: DraftDTO["workStatus"]) => onPatch(d.id, { workStatus });
  if (d.workStatus === "ready") {
    return (
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" className="flex-1" onClick={() => set("done")}>โพสต์แล้ว</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => set("todo")}>ยกเลิก</Button>
      </div>
    );
  }
  if (d.workStatus === "done") {
    return <Button type="button" size="sm" variant="outline" className="w-full" onClick={() => set("ready")}>ย้อนกลับเป็นพร้อมโพสต์</Button>;
  }
  return (
    <Button type="button" size="sm" variant={d.workStatus === "skip" ? "outline" : "default"} className="w-full" onClick={() => set("ready")}>
      <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
      พร้อมโพสต์
    </Button>
  );
}

function DraftCard({ d, busyImage, onOpen, onPatch }: {
  d: DraftDTO;
  busyImage: boolean;
  onOpen: (id: string) => void;
  onPatch: (id: string, p: DraftPatch) => void;
}) {
  const cover = d.imageIds[0];
  const running = busyImage || d.imageStatus === "running";
  const chosen = d.selected || d.workStatus === "ready" || d.workStatus === "done";
  return (
    <div
      className={cn(
        "grid grid-cols-1 content-start gap-2 rounded-2xl border border-gray-200 bg-white/80 p-2 transition hover:shadow-md",
        chosen && "ring-2 ring-emerald-400",
      )}
    >
    <button
      type="button"
      onClick={() => onOpen(d.id)}
      className="grid grid-cols-1 content-start gap-2 rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${SD_API}/images/${cover}`} alt={d.title} loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-amber-100 to-lime-100 p-3">
            <span className="line-clamp-4 text-center text-lg font-bold text-gray-800 [overflow-wrap:anywhere]">{d.title}</span>
          </div>
        )}
        {d.imageIds.length > 1 ? (
          <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">{d.imageIds.length} รูป</span>
        ) : null}
        {running ? (
          <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/40 text-xs font-medium text-white">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            กำลังสร้างรูป
          </div>
        ) : d.imageStatus === "failed" ? (
          <span className="absolute bottom-2 left-2 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white">สร้างรูปไม่สำเร็จ</span>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-1 px-1">
        <div className="line-clamp-2 text-sm font-semibold text-brand-navy [overflow-wrap:anywhere]">{d.title}</div>
        <p className="line-clamp-2 text-xs text-gray-600 [overflow-wrap:anywhere]">{bodyPreview(d.body)}</p>
        <div className="flex flex-wrap items-center gap-1">
          <Chip tone="muted">{d.keyword}</Chip>
          <Chip tone={statusTone(d.workStatus)}>{DRAFT_STATUS_LABEL[d.workStatus]}</Chip>
        </div>
      </div>
    </button>
    <StatusButtons d={d} onPatch={onPatch} />
    </div>
  );
}

function WriteDialog({ doneSearches, setup, onSetupChange, onClose, onConfirm }: {
  doneSearches: DoneSearch[];
  setup: Lemon8Setup;
  onSetupChange: (s: Lemon8Setup) => void;
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const allOn = doneSearches.length > 0 && doneSearches.every((s) => ticked.has(s.id));
  const toggle = (id: string, on: boolean) =>
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const ids = doneSearches.filter((s) => ticked.has(s.id)).map((s) => s.id);
  const canGo = ids.length > 0 && lemon8SetupValid(setup);

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="grid-cols-1 max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>เขียนโพสต์ Lemon8</DialogTitle>
          <DialogDescription>เลือก keyword ที่ดึงอันดับเสร็จแล้ว AI จะเขียนโพสต์ใหม่จากโพสต์ที่ดึงมา</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2">
          <label className="flex items-center gap-2 text-sm font-medium text-brand-navy">
            <input type="checkbox" className="h-4 w-4" checked={allOn} onChange={(e) => setTicked(e.target.checked ? new Set(doneSearches.map((s) => s.id)) : new Set())} />
            เลือกทั้งหมด
          </label>
          <ul className="grid grid-cols-1 max-h-48 gap-1 overflow-y-auto rounded-xl border border-gray-200 p-2">
            {doneSearches.map((s) => (
              <li key={s.id}>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={ticked.has(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} />
                  <span className="[overflow-wrap:anywhere]">{s.keyword} <span className="text-xs text-gray-500">({s.answerableCount} โพสต์)</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        <Lemon8SetupFields setup={setup} onChange={onSetupChange} showToggle={false} idPrefix="l8dlg" />

        <div className="grid grid-cols-1 gap-0.5 text-xs text-gray-600">
          <p className="text-sm font-medium text-brand-navy">ไม่เกิน {thb(lemon8MaxUsd(setup, ids.length))}</p>
          <p>โพสต์ใหม่จะไม่ซ้ำกับหัวข้อที่มีอยู่แล้วในโปรเจกต์นี้</p>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>ยกเลิก</Button>
          <Button type="button" disabled={!canGo} onClick={() => onConfirm(ids)}>เขียนโพสต์</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Lemon8Panel({ lemon8, drafts, doneSearches, setup, onSetupChange, aiReady, onOpen, onPatch }: {
  lemon8: Lemon8Jobs;
  /** Drafts already filtered by the board's keyword/query filter. */
  drafts: DraftDTO[];
  /** Keywords whose pull finished. */
  doneSearches: DoneSearch[];
  setup: Lemon8Setup;
  onSetupChange: (s: Lemon8Setup) => void;
  aiReady: boolean;
  onOpen: (draftId: string) => void;
  onPatch: (draftId: string, p: DraftPatch) => void;
}) {
  const [writing, setWriting] = useState(false);
  const noKeyword = doneSearches.length === 0;
  const disabledWhy = !aiReady ? "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY" : noKeyword ? "ต้องดึงอันดับ keyword ให้เสร็จก่อน" : undefined;

  const action = lemon8.storageMissing ? null : (
    <Button type="button" size="sm" disabled={!aiReady || noKeyword} title={disabledWhy} onClick={() => setWriting(true)}>
      <Sparkles className="mr-1.5 h-3.5 w-3.5" aria-hidden />
      เขียนโพสต์ Lemon8
    </Button>
  );

  return (
    <Panel
      title="โพสต์ใหม่ลง Lemon8"
      subtitle="ตัวอย่างโพสต์ที่ AI เขียนจาก keyword ที่ดึงมา ไม่ซ้ำกัน กดการ์ดเพื่อแก้ข้อความ สร้างรูปใหม่ หรืออัปโหลดรูป ตรวจแล้วกด พร้อมโพสต์"
      actions={action}
    >
      {lemon8.storageMissing ? (
        <EmptyState
          title="ยังไม่ได้สร้างตารางของโพสต์ Lemon8"
          description="เจ้าของระบบต้องรันไฟล์ scripts/sql/add-seeding-lemon8-tables.sql ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่ (ส่วนอื่นของ Seeding ใช้ได้ตามปกติ)"
        />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {lemon8.loadError && drafts.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-red-600">
              <span className="[overflow-wrap:anywhere]">โหลดโพสต์ Lemon8 ไม่สำเร็จ {lemon8.loadError}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => lemon8.reload()}>ลองใหม่</Button>
            </div>
          ) : null}
          {lemon8.busyKeywords.size > 0 ? (
            <p className="flex items-center gap-1.5 text-sm text-gray-700">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              กำลังเขียนโพสต์ {lemon8.busyKeywords.size} keyword ใช้เวลาประมาณ 1 นาที
            </p>
          ) : null}
          {drafts.length === 0 ? (
            <EmptyState
              title="ยังไม่มีโพสต์ Lemon8"
              description="ติ๊ก สร้างโพสต์ใหม่ลง Lemon8 ตอนดึงอันดับ หรือกด เขียนโพสต์ Lemon8 ด้านบน"
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {drafts.map((d) => <DraftCard key={d.id} d={d} busyImage={lemon8.busyImages.has(d.id)} onOpen={onOpen} onPatch={onPatch} />)}
              </div>
              <p className="text-xs text-gray-500">การ์ดเหล่านี้ขึ้นในตารางสรุปด้านล่างด้วย เป็นแถว โพสต์ใหม่ (Lemon8) แยกจากการตอบ comment โพสต์ที่กด พร้อมโพสต์ แล้วจะขึ้นในคอลัมน์ พร้อมตอบ ของบอร์ดด้วย</p>
            </>
          )}
        </div>
      )}

      {writing ? (
        <WriteDialog
          doneSearches={doneSearches}
          setup={setup}
          onSetupChange={onSetupChange}
          onClose={() => setWriting(false)}
          onConfirm={(ids) => {
            lemon8.generate(ids, { ...setup, enabled: true });
            setWriting(false);
          }}
        />
      ) : null}
    </Panel>
  );
}
