"use client";

import { useState } from "react";
import { Copy, Link2, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip, type ChipTone, Panel } from "@/components/ds";
import { CLIENT_REVIEW_LIMITS, type CreatePreviewOutput, type PreviewDto, type PreviewState } from "@/lib/website-builder/reviews-types";
import { ConfirmDialog, Field, api, errMsg, fmtDate, fmtDateTime } from "../shared";
import { Notice, ToggleRow } from "./review-ui";
import { previewStateLabel } from "./reviews-logic";

const STATE_TONE: Record<PreviewState, ChipTone> = { ACTIVE: "ok", REVOKED: "muted", EXPIRED: "warn" };

export default function PreviewLinksPanel({ projectId, locked, previews, onChanged }: {
  projectId: string;
  locked: boolean;
  previews: PreviewDto[];
  onChanged: () => void;
}) {
  const L = CLIENT_REVIEW_LIMITS;
  const [label, setLabel] = useState("");
  const [days, setDays] = useState(String(L.expiresInDaysDefault));
  const [allowComments, setAllowComments] = useState(true);
  const [replaceEarlier, setReplaceEarlier] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PreviewDto | null>(null);
  const [revoking, setRevoking] = useState(false);

  async function create() {
    const n = Number(days);
    if (!Number.isInteger(n) || n < L.expiresInDaysMin || n > L.expiresInDaysMax) {
      setError(`จำนวนวันต้องเป็นเลขจำนวนเต็ม ${L.expiresInDaysMin}-${L.expiresInDaysMax}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const d = await api<CreatePreviewOutput>(`/api/website-builder/projects/${projectId}/previews`, {
        method: "POST",
        json: { label: label.trim() || undefined, expiresInDays: n, allowComments, replaceEarlier },
      });
      setCreatedUrl(window.location.origin + d.path);
      setLabel("");
      toast.success("สร้างลิงก์แล้ว");
      onChanged();
    } catch (e) {
      const m = errMsg(e);
      setError(m);
      toast.error(m);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!createdUrl) return;
    try {
      await navigator.clipboard.writeText(createdUrl);
      toast.success("คัดลอกลิงก์แล้ว");
    } catch {
      toast.error("คัดลอกอัตโนมัติไม่สำเร็จ กรุณาเลือกข้อความในช่องแล้วคัดลอกเอง");
    }
  }

  async function revoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api(`/api/website-builder/previews/${revokeTarget.id}/revoke`, { method: "POST" });
      toast.success("ยกเลิกลิงก์แล้ว");
      setRevokeTarget(null);
      onChanged();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRevoking(false);
    }
  }

  return (
    <Panel title="ลิงก์ให้ลูกค้าดู" subtitle="ลิงก์พรีวิวที่ส่งให้ลูกค้า ลูกค้าเปิดดูได้อย่างเดียว ไม่ต้องล็อกอิน">
      <div className="mt-3 grid gap-4">
        {locked ? (
          <Notice tone="warn">
            <span className="inline-flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />โปรเจกต์ถูกล็อกแล้ว สร้างลิงก์ใหม่ไม่ได้ ปลดล็อกโปรเจกต์ที่ส่วน “ผลการตรวจ” ก่อน</span>
          </Notice>
        ) : null}

        <div className="grid gap-3 rounded-2xl border border-gray-100 p-3">
          <div className="text-[13px] font-semibold text-brand-navy">สร้างลิงก์ให้ลูกค้าดู</div>
          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <Field label="ชื่อลิงก์ (ไม่บังคับ)" htmlFor="wb-pl-label">
              <Input id="wb-pl-label" value={label} maxLength={L.labelMax} disabled={locked || busy} placeholder="เช่น ฉบับร่างรอบที่ 1" onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <Field label="ใช้ได้กี่วัน" htmlFor="wb-pl-days">
              <Input id="wb-pl-days" type="number" inputMode="numeric" min={L.expiresInDaysMin} max={L.expiresInDaysMax} value={days} disabled={locked || busy} onChange={(e) => setDays(e.target.value)} />
            </Field>
          </div>
          <ToggleRow
            id="wb-pl-comments" checked={allowComments} onChange={setAllowComments} disabled={locked || busy}
            label="เปิดให้แสดงช่องความเห็นบนลิงก์"
            hint="ตอนนี้หน้าลูกค้าเป็นแบบดูอย่างเดียว ลูกค้ายังเขียนความเห็นหรืออนุมัติเองไม่ได้ ทีมงานบันทึกแทนลูกค้าในส่วนด้านล่าง"
          />
          <ToggleRow
            id="wb-pl-replace" checked={replaceEarlier} onChange={setReplaceEarlier} disabled={locked || busy}
            label="ยกเลิกลิงก์ก่อนหน้า"
            hint="เมื่อเปิดไว้ การสร้างลิงก์ใหม่จะยกเลิกลิงก์ที่ใช้งานอยู่ทั้งหมดของโปรเจกต์นี้"
          />
          <Notice tone="info">ลิงก์แสดงเว็บไซต์ตามที่เป็นอยู่ ณ ตอนนี้ ถ้าแก้หน้าหรือดีไซน์ภายหลัง ต้องสร้างลิงก์ใหม่ให้ลูกค้าดูฉบับล่าสุด</Notice>
          {error ? <Notice tone="bad">{error}</Notice> : null}
          <div>
            <Button type="button" disabled={locked || busy} onClick={() => void create()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Link2 className="mr-1.5 h-4 w-4" />}สร้างลิงก์ให้ลูกค้าดู
            </Button>
          </div>
        </div>

        {createdUrl ? (
          <div className="grid gap-2 rounded-2xl border-2 border-brand-blue bg-brand-mist p-3">
            <div className="text-[13px] font-semibold text-brand-navy">ลิงก์สำหรับส่งให้ลูกค้า</div>
            <div className="flex flex-wrap items-center gap-2">
              <Input readOnly value={createdUrl} aria-label="ลิงก์ที่สร้าง" className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" onClick={() => void copy()}><Copy className="mr-1.5 h-4 w-4" />คัดลอก</Button>
            </div>
            <Notice tone="warn">ลิงก์นี้แสดงครั้งเดียว ระบบไม่เก็บลิงก์ไว้ คัดลอกเก็บไว้ก่อนปิดหน้านี้</Notice>
          </div>
        ) : null}

        {previews.length === 0 ? (
          <p className="text-sm text-gray-500">ยังไม่เคยสร้างลิงก์</p>
        ) : (
          <ul className="grid gap-2">
            {previews.map((p) => (
              <li key={p.id} className="grid gap-1 rounded-2xl border border-gray-100 p-3 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-brand-navy">{p.label || "ลิงก์พรีวิว"}</span>
                    <Chip tone={STATE_TONE[p.state]} dot>{previewStateLabel(p.state)}</Chip>
                  </div>
                  {p.state === "ACTIVE" ? (
                    <Button type="button" size="sm" variant="outline" onClick={() => setRevokeTarget(p)}>ยกเลิกลิงก์</Button>
                  ) : null}
                </div>
                <div className="grid gap-x-4 gap-y-0.5 text-gray-500 sm:grid-cols-2">
                  <span>จำนวนหน้า: {p.pageCount}</span>
                  <span>สร้างเมื่อ: {fmtDateTime(p.createdAt)}</span>
                  <span>หมดอายุ: {fmtDate(p.expiresAt)}{p.revokedAt ? ` · ยกเลิกเมื่อ ${fmtDateTime(p.revokedAt)}` : ""}</span>
                  <span>เปิดดู {p.viewCount} ครั้ง · ล่าสุด {fmtDateTime(p.lastViewedAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={revokeTarget !== null}
        onOpenChange={(v) => { if (!v) setRevokeTarget(null); }}
        title="ยกเลิกลิงก์นี้?"
        description="ลูกค้าที่เปิดลิงก์นี้จะเข้าดูไม่ได้อีก และกู้ลิงก์เดิมกลับมาไม่ได้ (สร้างลิงก์ใหม่ได้)"
        confirmLabel="ยกเลิกลิงก์"
        busy={revoking}
        onConfirm={() => void revoke()}
      />
    </Panel>
  );
}
