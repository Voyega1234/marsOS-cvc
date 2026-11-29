"use client";

import { useMemo, useState } from "react";
import { Loader2, Lock, LockOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip, type ChipTone, Panel } from "@/components/ds";
import {
  CLIENT_REVIEW_LIMITS, type ApprovalDecision, type ApprovalDecisionInput, type ApprovalDto, type PreviewDto,
} from "@/lib/website-builder/reviews-types";
import { ConfirmDialog, Field, api, errMsg, fmtDateTime, selectCls } from "../shared";
import { Notice } from "./review-ui";
import { decisionLabel } from "./reviews-logic";

const DECISION_TONE: Record<ApprovalDecision, ChipTone> = { APPROVED: "ok", CHANGES_REQUESTED: "warn", UNLOCKED: "muted" };

export default function ApprovalPanel({ projectId, projectName, locked, activePreview, approvals, onChanged }: {
  projectId: string;
  projectName: string;
  locked: boolean;
  activePreview: PreviewDto | null;
  approvals: ApprovalDto[];
  /** Called after anything that may change the lock state (the parent refreshes the page and reloads). */
  onChanged: () => void;
}) {
  const L = CLIENT_REVIEW_LIMITS;
  const [decision, setDecision] = useState<ApprovalDecisionInput>("APPROVED");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [unlockOpen, setUnlockOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const sorted = useMemo(() => approvals.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)), [approvals]);
  const last = sorted.length > 0 ? sorted[0] : null;
  const canRecord = !locked && activePreview !== null;

  function validate(): string | null {
    if (!activePreview) return "ต้องมีลิงก์ที่ใช้งานอยู่ก่อน";
    if (!name.trim()) return "กรุณาระบุชื่อลูกค้า";
    return null;
  }

  function onSubmit() {
    const v = validate();
    if (v) { setError(v); return; }
    setError(null);
    if (decision === "APPROVED") setConfirmOpen(true);
    else void submit();
  }

  async function submit() {
    if (!activePreview) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/website-builder/projects/${projectId}/approvals`, {
        method: "POST",
        json: {
          previewId: activePreview.id,
          decision,
          approverName: name.trim(),
          approverEmail: email.trim() || undefined,
          note: note.trim() || undefined,
          snapshotHash: activePreview.snapshotHash,
        },
      });
      toast.success(decision === "APPROVED" ? "บันทึกการอนุมัติแล้ว โปรเจกต์ถูกล็อก" : "บันทึกคำขอแก้ไขแล้ว");
      setConfirmOpen(false);
      setNote("");
      onChanged();
    } catch (e) {
      const m = errMsg(e);
      setError(m);
      setConfirmOpen(false);
      toast.error(m);
    } finally {
      setBusy(false);
    }
  }

  async function unlock() {
    setUnlocking(true);
    setUnlockError(null);
    try {
      await api(`/api/website-builder/projects/${projectId}/unlock`, { method: "POST", json: { confirm: confirmName, reason: reason.trim() } });
      toast.success("ปลดล็อกโปรเจกต์แล้ว");
      setUnlockOpen(false);
      setReason("");
      setConfirmName("");
      onChanged();
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      setUnlockError(status === 403 ? "เฉพาะผู้ดูแลระบบหรือผู้สร้างโปรเจกต์เท่านั้นที่ปลดล็อกได้" : errMsg(e));
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <Panel
      title="ผลการตรวจของลูกค้า"
      subtitle="ทีมงานเป็นผู้บันทึกผลตรวจแทนลูกค้า (หน้าลูกค้ายังอนุมัติเองไม่ได้)"
      actions={locked ? <Button type="button" size="sm" variant="outline" onClick={() => { setUnlockError(null); setUnlockOpen(true); }}><LockOpen className="mr-1.5 h-4 w-4" />ปลดล็อกโปรเจกต์</Button> : undefined}
    >
      <div className="mt-3 grid gap-4">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          {locked ? <Chip tone="warn"><Lock className="h-3 w-3" />ล็อกแล้ว</Chip> : <Chip tone="muted">ยังไม่ล็อก</Chip>}
          {last ? (
            <span className="text-gray-600">
              ผลล่าสุด: <Chip tone={DECISION_TONE[last.decision]}>{decisionLabel(last.decision)}</Chip> โดย {last.approverName} · {fmtDateTime(last.createdAt)}
            </span>
          ) : (
            <span className="text-gray-500">ยังไม่มีผลการตรวจ</span>
          )}
        </div>

        {locked ? (
          <Notice tone="warn">โปรเจกต์ถูกล็อกแล้ว แก้ไขหน้าและดีไซน์ไม่ได้ ถ้าลูกค้าต้องการแก้ ให้ปลดล็อกก่อน (ลิงก์ของลูกค้าทั้งหมดจะถูกยกเลิก และลูกค้าต้องอนุมัติใหม่)</Notice>
        ) : null}

        <div className="grid gap-3 rounded-2xl border border-gray-100 p-3">
          <div className="text-[13px] font-semibold text-brand-navy">บันทึกผลการตรวจของลูกค้า</div>
          {!locked && !activePreview ? (
            <Notice tone="info">บันทึกผลตรวจได้เมื่อมีลิงก์ที่ใช้งานอยู่ สร้างลิงก์ให้ลูกค้าดูก่อน (ผลตรวจจะผูกกับเนื้อหาของลิงก์นั้น)</Notice>
          ) : null}
          {activePreview ? <p className="text-xs text-gray-500">ผูกกับลิงก์: {activePreview.label || "ลิงก์พรีวิว"} ({activePreview.pageCount} หน้า)</p> : null}
          <Field label="ผลการตรวจ" htmlFor="wb-ap-decision">
            <select id="wb-ap-decision" className={selectCls} value={decision} disabled={!canRecord || busy} onChange={(e) => setDecision(e.target.value as ApprovalDecisionInput)}>
              <option value="APPROVED">อนุมัติ</option>
              <option value="CHANGES_REQUESTED">ขอแก้ไข</option>
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ชื่อลูกค้า *" htmlFor="wb-ap-name">
              <Input id="wb-ap-name" value={name} maxLength={L.nameMax} disabled={!canRecord || busy} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="อีเมลลูกค้า (ไม่บังคับ)" htmlFor="wb-ap-email">
              <Input id="wb-ap-email" type="email" value={email} maxLength={L.emailMax} disabled={!canRecord || busy} onChange={(e) => setEmail(e.target.value)} />
            </Field>
          </div>
          <Field label="หมายเหตุ (ไม่บังคับ)" htmlFor="wb-ap-note">
            <Textarea id="wb-ap-note" rows={3} value={note} maxLength={L.noteMax} disabled={!canRecord || busy} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {decision === "APPROVED" ? (
            <Notice tone="warn">เมื่ออนุมัติแล้วโปรเจกต์จะถูกล็อก แก้ไขหน้าและดีไซน์ไม่ได้จนกว่าจะปลดล็อก</Notice>
          ) : null}
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <div>
            <Button type="button" disabled={!canRecord || busy} onClick={onSubmit}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึกผลการตรวจ
            </Button>
          </div>
        </div>

        <div className="grid gap-2">
          <div className="text-[13px] font-semibold text-brand-navy">ประวัติการตรวจ</div>
          {sorted.length === 0 ? (
            <p className="text-sm text-gray-500">ยังไม่มีประวัติ</p>
          ) : (
            <ul className="grid gap-2">
              {sorted.map((a) => (
                <li key={a.id} className="grid gap-1 rounded-2xl border border-gray-100 p-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip tone={DECISION_TONE[a.decision]}>{decisionLabel(a.decision)}</Chip>
                    <span className="font-semibold text-brand-navy">{a.approverName}</span>
                    {a.approverEmail ? <span className="text-gray-500">{a.approverEmail}</span> : null}
                    <span className="text-xs text-gray-500">{fmtDateTime(a.createdAt)}</span>
                  </div>
                  {a.note ? <p className="whitespace-pre-wrap break-words text-gray-700">{a.note}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="อนุมัติและล็อกโปรเจกต์?"
        description="เมื่ออนุมัติแล้วโปรเจกต์จะถูกล็อก แก้ไขหน้าและดีไซน์ไม่ได้จนกว่าจะปลดล็อก ยืนยันว่าลูกค้าอนุมัติเว็บไซต์ตามลิงก์ที่ผูกไว้จริง"
        confirmLabel="อนุมัติและล็อก"
        busy={busy}
        onConfirm={() => void submit()}
      />

      <Dialog open={unlockOpen} onOpenChange={(v) => { if (!unlocking) setUnlockOpen(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>ปลดล็อกโปรเจกต์</DialogTitle>
            <DialogDescription>
              การปลดล็อกจะยกเลิกลิงก์ของลูกค้าทั้งหมด ลูกค้าต้องอนุมัติใหม่อีกครั้งหลังแก้ไข เฉพาะผู้ดูแลระบบหรือผู้สร้างโปรเจกต์เท่านั้นที่ปลดล็อกได้
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="เหตุผล *" htmlFor="wb-ul-reason">
              <Textarea id="wb-ul-reason" rows={3} value={reason} maxLength={L.reasonMax} disabled={unlocking} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Field label="พิมพ์ชื่อโปรเจกต์เพื่อยืนยัน *" htmlFor="wb-ul-name" hint={`ชื่อโปรเจกต์: ${projectName}`}>
              <Input id="wb-ul-name" value={confirmName} disabled={unlocking} autoComplete="off" onChange={(e) => setConfirmName(e.target.value)} />
            </Field>
            {unlockError ? <Notice tone="bad">{unlockError}</Notice> : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={unlocking} onClick={() => setUnlockOpen(false)}>ยกเลิก</Button>
            <Button type="button" variant="destructive" disabled={unlocking || !reason.trim() || confirmName !== projectName} onClick={() => void unlock()}>
              {unlocking ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}ปลดล็อก
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
