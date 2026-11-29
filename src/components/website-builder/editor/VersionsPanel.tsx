"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { History, Loader2, Lock, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PageVersionDto } from "@/lib/website-builder/pages-types";
import { errMsg } from "../shared";
import { listVersions } from "./editor-api";
import { versionDateTime, versionReasonLabel, versionTitle } from "./versions-logic";

export interface VersionsPanelProps {
  pageId: string;
  /** Project locked after client approval, or archived. */
  locked: boolean;
  /** Restores a version and puts the result into the editor. Throws on failure. */
  restoreTo: (versionId: string) => Promise<void>;
  onClose: () => void;
}

export default function VersionsPanel({ pageId, locked, restoreTo, onClose }: VersionsPanelProps) {
  const [versions, setVersions] = useState<PageVersionDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [target, setTarget] = useState<PageVersionDto | null>(null);
  const [restoring, setRestoring] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listVersions(pageId);
      if (!aliveRef.current) return;
      setVersions(list);
    } catch (e) {
      if (!aliveRef.current) return;
      setLoadError(errMsg(e, "โหลดประวัติเวอร์ชันไม่สำเร็จ"));
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [pageId]);

  // Fetched only when the panel is opened (the panel is mounted on demand).
  useEffect(() => {
    void load();
  }, [load]);

  async function confirmRestore() {
    if (!target) return;
    setRestoring(true);
    try {
      await restoreTo(target.id);
      toast.success(`กู้คืนเวอร์ชัน ${target.versionNo} แล้ว`);
      if (!aliveRef.current) return;
      setTarget(null);
      void load();
    } catch (e) {
      toast.error(errMsg(e, "กู้คืนเวอร์ชันไม่สำเร็จ"));
      if (aliveRef.current) setTarget(null);
    } finally {
      if (aliveRef.current) setRestoring(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-input px-3 py-2">
        <h2 className="inline-flex items-center text-sm font-semibold text-brand-navy"><History className="mr-1.5 h-4 w-4" />ประวัติเวอร์ชัน</h2>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label="ปิดประวัติเวอร์ชัน" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      {locked ? (
        <div role="status" className="flex items-center gap-2 border-b border-input bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <Lock className="h-3.5 w-3.5 shrink-0" />โปรเจกต์ถูกล็อกหรือเก็บถาวร กู้คืนเวอร์ชันไม่ได้
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {loading && !versions ? (
          <p className="inline-flex items-center text-sm text-gray-500"><Loader2 className="mr-2 h-4 w-4 animate-spin" />กำลังโหลดประวัติเวอร์ชัน…</p>
        ) : loadError ? (
          <div className="space-y-2">
            <p className="text-sm text-red-600">{loadError}</p>
            <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load()}>ลองใหม่</Button>
          </div>
        ) : versions && versions.length === 0 ? (
          <p className="text-sm text-gray-500">ยังไม่มีเวอร์ชันที่บันทึกไว้</p>
        ) : versions ? (
          <ul className="space-y-2">
            {versions.map((v) => (
              <li key={v.id} className="flex items-start justify-between gap-2 rounded-xl border border-input bg-white/80 p-3 dark:bg-slate-900/60">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-brand-navy" title={versionTitle(v)}>{versionTitle(v)}</p>
                  <p className="mt-0.5 text-xs text-gray-600">{versionReasonLabel(v.reason)}</p>
                  <p className="text-xs text-gray-500">{versionDateTime(v.createdAt)}</p>
                </div>
                <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={locked || restoring} onClick={() => setTarget(v)}>
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />กู้คืน
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <Dialog open={target !== null} onOpenChange={(v) => { if (!v && !restoring) setTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>กู้คืนเวอร์ชันนี้?</DialogTitle>
            <DialogDescription>
              {target ? `${versionTitle(target)} — ` : ""}สถานะปัจจุบันจะถูกบันทึกเป็นเวอร์ชันก่อน
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={restoring} onClick={() => setTarget(null)}>ยกเลิก</Button>
            <Button type="button" disabled={restoring || locked} onClick={() => void confirmRestore()}>
              {restoring ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}กู้คืน
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
