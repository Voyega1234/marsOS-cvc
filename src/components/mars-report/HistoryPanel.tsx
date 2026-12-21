"use client";

import { Trash2 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ThreadMeta } from "@/lib/mars-report/thread";
import { cn } from "@/lib/utils";

export function HistoryPanel({ open, onOpenChange, threads, currentId, onOpen, onDelete }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  threads: ThreadMeta[];
  currentId: string;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-[min(24rem,100vw)] flex-col gap-0 p-0">
        <SheetHeader className="border-b p-5 text-left">
          <SheetTitle>ประวัติรายงาน</SheetTitle>
          <SheetDescription>เก็บไว้ในเบราว์เซอร์เครื่องนี้ 50 รายการล่าสุด</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-2">
          {threads.length === 0 && <p className="px-4 py-10 text-center text-sm text-gray-500">ยังไม่มีรายงาน</p>}
          {threads.map((t) => (
            <div key={t.id} className={cn("flex items-center rounded-xl hover:bg-accent", t.id === currentId && "bg-accent")}>
              <button type="button" onClick={() => onOpen(t.id)} className="min-w-0 flex-1 px-3 py-2.5 text-left">
                <span className="block truncate text-sm font-medium text-brand-navy">{t.title}</span>
                <span className="block text-xs text-gray-500">{new Date(t.updatedAt).toLocaleString("th-TH-u-ca-gregory", { dateStyle: "medium", timeStyle: "short" })}</span>
              </button>
              <button type="button" onClick={() => onDelete(t.id)} aria-label={`ลบ ${t.title}`} className="mr-1.5 grid size-9 shrink-0 place-items-center rounded-lg text-gray-500 hover:text-red-600"><Trash2 aria-hidden className="size-4" /></button>
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
