"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, Loader2, MinusCircle, PackageCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip, PageHeader, Panel, type ChipTone } from "@/components/ds";
import type { HandoverDto, HandoverStatus, HandoverStepView } from "@/lib/website-builder/deploy-types";
import { Field, errMsg, fmtDateTime } from "../shared";
import { advanceHandoverRequest, createHandoverRequest } from "./handover-api";
import { HANDOVER_STATUS_LABEL_TH } from "./handover-labels";

const TONE: Record<HandoverStatus, ChipTone> = { OPEN: "muted", RUNNING: "info", NEEDS_CONFIRMATION: "warn", INCOMPLETE: "bad", DONE: "ok" };

const WARNING: Record<"DISCONNECT" | "REVOKE", { title: string; text: string }> = {
  DISCONNECT: {
    title: "ก่อนพิมพ์ DISCONNECT",
    text: "หลังขั้นนี้ MarsOS จะ push ไปที่เว็บนี้ไม่ได้อีก จนกว่าจะติดตั้งปลั๊กอิน Bridge และเชื่อมต่อใหม่ หน้าเว็บที่ push ไปแล้วจะอยู่ตามเดิม",
  },
  REVOKE: {
    title: "ก่อนพิมพ์ REVOKE",
    text: "ระบบจะลบ Application Password ใน WordPress และเมื่อตรวจว่าใช้ไม่ได้แล้ว รหัสที่เก็บไว้ใน MarsOS จะถูกลบทิ้ง ย้อนกลับไม่ได้",
  },
};

function StepIcon({ state }: { state: HandoverStepView["state"] }) {
  if (state === "done") return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (state === "failed") return <XCircle className="h-4 w-4 shrink-0 text-red-600" />;
  if (state === "skipped") return <MinusCircle className="h-4 w-4 shrink-0 text-amber-600" />;
  return <Circle className="h-4 w-4 shrink-0 text-gray-300" />;
}

function StepList({ steps }: { steps: HandoverStepView[] }) {
  return (
    <ol className="grid gap-2">
      {steps.map((s, i) => (
        <li key={s.key} className="flex gap-3 rounded-xl border border-gray-100 bg-white/70 px-3 py-2.5">
          <div className="pt-0.5"><StepIcon state={s.state} /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] font-medium text-brand-navy">{i + 1}. {s.label}</span>
              {s.at ? <span className="text-xs text-gray-500">{fmtDateTime(s.at)}</span> : null}
            </div>
            {s.message ? (
              <p className={`mt-1 text-[13px] ${s.state === "failed" ? "text-red-700" : s.state === "skipped" ? "text-amber-900" : "text-gray-600"}`}>
                {s.state === "skipped" ? "ต้องทำด้วยมือ: " : ""}{s.message}
              </p>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function HandoverClient({ projectId, projectName, initial, finalDeployment }: {
  projectId: string;
  projectName: string;
  initial: HandoverDto | null;
  finalDeployment: { id: string; siteUrl: string; qaApproved: boolean } | null;
}) {
  const [handover, setHandover] = useState<HandoverDto | null>(initial);
  const [notes, setNotes] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const header = (
    <PageHeader
      eyebrow={<Link href={`/website-builder/projects/${projectId}`} className="inline-flex items-center gap-1 hover:text-brand-blue"><ArrowLeft className="h-3.5 w-3.5" />กลับไปที่โปรเจกต์</Link>}
      title="ส่งมอบและตัดการเชื่อมต่อ"
      subtitle={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{projectName}</span>
          {handover ? <Chip tone={TONE[handover.status]} dot>{HANDOVER_STATUS_LABEL_TH[handover.status]}</Chip> : null}
        </span>
      }
    />
  );

  const start = async () => {
    if (!finalDeployment) return;
    setBusy(true);
    setError(null);
    try {
      setHandover(await createHandoverRequest(projectId, { deploymentId: finalDeployment.id, notes: notes.trim() || null }));
      toast.success("สร้างรายการส่งมอบแล้ว");
    } catch (e) {
      setError(errMsg(e, "สร้างรายการส่งมอบไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  };

  const advance = async () => {
    if (!handover) return;
    setBusy(true);
    setError(null);
    try {
      let confirm: "DISCONNECT" | "REVOKE" | undefined = handover.needsConfirm && word.trim() === handover.needsConfirm ? handover.needsConfirm : undefined;
      let cur = handover;
      // A run that stopped only because of its time budget carries on by itself (a few rounds at most).
      for (let round = 0; round < 6; round++) {
        cur = await advanceHandoverRequest(cur.id, confirm ? { confirm } : {});
        setHandover(cur);
        confirm = undefined;
        if (cur.status !== "RUNNING") break;
      }
      setWord("");
      if (cur.status === "DONE") toast.success("ส่งมอบเสร็จเรียบร้อย");
    } catch (e) {
      setError(errMsg(e, "ทำขั้นถัดไปไม่สำเร็จ"));
    } finally {
      setBusy(false);
    }
  };

  /* ---- no handover yet ---- */
  if (!handover) {
    const ready = finalDeployment !== null && finalDeployment.qaApproved;
    return (
      <div>
        {header}
        <Panel title="เริ่มส่งมอบ" subtitle="ทำหลัง push จริงเสร็จและผ่าน QA แล้ว MarsOS จะถอนสิทธิ์เข้าเว็บของลูกค้าตามลำดับที่ตรวจได้">
          {ready && finalDeployment ? (
            <div className="grid max-w-xl gap-4">
              <p className="text-[13px] text-gray-600">เว็บไซต์: <span className="font-medium text-brand-navy">{finalDeployment.siteUrl || "-"}</span></p>
              <Field label="บันทึกเพิ่มเติม (ถ้ามี)" htmlFor="ho-notes">
                <Textarea id="ho-notes" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="เช่น ส่งมอบให้คุณสมชาย ฝ่ายไอที" />
              </Field>
              {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
              <div>
                <Button onClick={() => void start()} disabled={busy}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackageCheck className="mr-2 h-4 w-4" />}เริ่มส่งมอบ
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                {finalDeployment
                  ? "การ push จริงล่าสุดยังไม่ได้อนุมัติ QA ต้องอนุมัติ QA ก่อนจึงจะส่งมอบได้"
                  : "ยังไม่มีการ push จริงที่สำเร็จ ต้องให้ push จริงเสร็จ (DONE) และอนุมัติ QA ก่อนจึงจะส่งมอบได้"}{" "}
                <Link href={`/website-builder/projects/${projectId}/push`} className="font-medium underline">ไปที่หน้า Push</Link>
              </div>
            </div>
          )}
        </Panel>
      </div>
    );
  }

  /* ---- a handover exists ---- */
  const done = handover.status === "DONE";
  const need = handover.needsConfirm;
  const typedOk = need !== null && word.trim() === need;
  return (
    <div>
      {header}
      <div className="grid max-w-3xl gap-4">
        {done ? (
          <Panel title="ส่งมอบเสร็จแล้ว" subtitle={handover.siteUrl ?? undefined}>
            <div className="flex gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div>MarsOS ถอนสิทธิ์เข้าเว็บนี้ครบแล้ว รหัสที่เก็บไว้ถูกลบ และรหัสเดิมใช้ไม่ได้อีก</div>
            </div>
            <dl className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3">
              <div><dt className="text-xs text-gray-500">Bridge ถูกถอดเมื่อ</dt><dd className="font-medium text-brand-navy">{fmtDateTime(handover.bridgeRemovedAt)}</dd></div>
              <div><dt className="text-xs text-gray-500">ลบรหัสออกจาก MarsOS เมื่อ</dt><dd className="font-medium text-brand-navy">{fmtDateTime(handover.credentialsRevokedAt)}</dd></div>
              <div><dt className="text-xs text-gray-500">ยืนยันรหัสเดิมใช้ไม่ได้เมื่อ</dt><dd className="font-medium text-brand-navy">{fmtDateTime(handover.verifiedAt)}</dd></div>
            </dl>
            {handover.notes ? <p className="mt-3 text-[13px] text-gray-600">บันทึก: {handover.notes}</p> : null}
          </Panel>
        ) : null}

        <Panel title="ขั้นตอน" subtitle={done ? undefined : "ทำต่อจากขั้นที่ค้างได้เสมอ ขั้นที่ผ่านแล้วจะไม่ถูกทำซ้ำ"}>
          <StepList steps={handover.steps} />
          {!done ? (
            <div className="mt-4 grid gap-3">
              {need ? (
                <div className="grid gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
                  <div className="flex gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-medium">{WARNING[need].title}</div>
                      <p className="mt-0.5">{WARNING[need].text}</p>
                    </div>
                  </div>
                  <Field label={<>พิมพ์ <span className="font-mono font-semibold">{need}</span> เพื่อยืนยัน</>} htmlFor="ho-word">
                    <Input id="ho-word" value={word} autoComplete="off" onChange={(e) => setWord(e.target.value)} placeholder={need} className="max-w-xs font-mono" />
                  </Field>
                </div>
              ) : null}
              {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
              <div>
                <Button onClick={() => void advance()} disabled={busy || (need !== null && !typedOk)}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}ทำขั้นถัดไป
                </Button>
              </div>
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
