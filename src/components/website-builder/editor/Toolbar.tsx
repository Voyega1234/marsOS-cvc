"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Eye, History, Loader2, Redo2, Save, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ds";
import { canvasUrl } from "./editor-api";
import { DEVICE_LABEL, DEVICE_WIDTH, type Device } from "./editor-types";
import StageChip from "./StageChip";

const DEVICES: Device[] = ["desktop", "tablet", "mobile"];

export interface ToolbarProps {
  projectId: string;
  pageId: string;
  title: string;
  device: Device;
  onDevice: (d: Device) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  saving: boolean;
  error: string | null;
  dirtyCount: number;
  onRetry: () => void;
  /** Saves a version of the page as it is on the server (waits for pending edits first). Throws on failure. */
  onSaveVersion: (label: string) => Promise<void>;
  disabled: boolean;
  /** Opens or closes the version history panel. */
  onToggleVersions?: () => void;
  versionsOpen?: boolean;
}

export default function Toolbar(p: ToolbarProps) {
  const [dlg, setDlg] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const status = p.saving
    ? "กำลังบันทึก…"
    : p.error
      ? "บันทึกไม่สำเร็จ"
      : p.dirtyCount > 0
        ? `ยังไม่ได้บันทึก ${p.dirtyCount} รายการ`
        : "บันทึกแล้ว";

  async function saveVersion() {
    setBusy(true);
    try {
      await p.onSaveVersion(label);
      setDlg(false);
      setLabel("");
    } catch {
      // the caller already showed the error; the dialog stays open
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-input px-3 py-2">
      <Link
        href={`/website-builder/projects/${p.projectId}/pages`}
        className="inline-flex shrink-0 items-center gap-1 text-sm text-gray-600 hover:text-brand-blue"
      >
        <ArrowLeft className="h-4 w-4" />หน้าทั้งหมด
      </Link>
      <StageChip projectId={p.projectId} />
      <h1 className="min-w-0 max-w-[16rem] truncate text-[15px] font-semibold text-brand-navy" title={p.title}>{p.title}</h1>

      <Segmented<Device>
        size="sm"
        ariaLabel="ขนาดหน้าจอ"
        value={p.device}
        onChange={p.onDevice}
        options={DEVICES.map((d) => ({
          value: d,
          label: (
            <span title={`${DEVICE_LABEL[d]} ${DEVICE_WIDTH[d]} px`}>
              {DEVICE_LABEL[d]} <span className="text-[11px] opacity-70">{DEVICE_WIDTH[d]}</span>
            </span>
          ),
        }))}
      />

      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="ย้อนกลับ" title="ย้อนกลับ (Ctrl/Cmd+Z)" disabled={p.disabled || !p.canUndo} onClick={p.onUndo}>
          <Undo2 className="h-4 w-4" />
        </Button>
        <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="ทำซ้ำ" title="ทำซ้ำ (Shift+Ctrl/Cmd+Z)" disabled={p.disabled || !p.canRedo} onClick={p.onRedo}>
          <Redo2 className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex items-center gap-2 text-xs text-gray-600" role="status" aria-live="polite">
        {p.saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        <span className={p.error ? "text-red-600" : undefined}>{status}</span>
        {p.error ? (
          <button type="button" className="font-medium text-brand-blue underline" onClick={p.onRetry}>ลองบันทึกใหม่</button>
        ) : null}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={p.disabled} onClick={() => setDlg(true)}>
          <Save className="mr-1.5 h-4 w-4" />บันทึกเวอร์ชัน
        </Button>
        {p.onToggleVersions ? (
          <Button type="button" variant={p.versionsOpen ? "secondary" : "outline"} size="sm" aria-pressed={p.versionsOpen === true} onClick={p.onToggleVersions}>
            <History className="mr-1.5 h-4 w-4" />ประวัติเวอร์ชัน
          </Button>
        ) : null}
        <a
          href={canvasUrl(p.pageId, "view")}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-white/80 px-3.5 text-sm font-medium hover:bg-white"
        >
          <Eye className="h-4 w-4" />ดูตัวอย่าง
        </a>
        <Link
          href={`/website-builder/projects/${p.projectId}/pages/${p.pageId}/handoff`}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-white/80 px-3.5 text-sm font-medium hover:bg-white"
        >
          <ExternalLink className="h-4 w-4" />Figma / Stitch
        </Link>
      </div>

      <Dialog open={dlg} onOpenChange={(v) => { if (!busy) setDlg(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>บันทึกเวอร์ชัน</DialogTitle>
            <DialogDescription>เก็บสำเนาของหน้านี้ไว้ในประวัติ เพื่อกลับมาใช้ภายหลัง ตั้งชื่อหรือไม่ตั้งก็ได้</DialogDescription>
          </DialogHeader>
          <Input
            value={label}
            maxLength={120}
            placeholder="ชื่อเวอร์ชัน (ไม่บังคับ)"
            aria-label="ชื่อเวอร์ชัน"
            disabled={busy}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) {
                e.preventDefault();
                void saveVersion();
              }
            }}
          />
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDlg(false)}>ยกเลิก</Button>
            <Button type="button" disabled={busy} onClick={() => void saveVersion()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
