"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Loader2, RotateCcw, Undo2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { isDeployFinal, type DeployTargets, type DeploymentDto } from "@/lib/website-builder/deploy-types";
import { CONNECTION_ROLE_LABEL } from "@/lib/website-builder/types";
import { ConfirmDialog, errMsg, fmtDateTime } from "../shared";
import { pushApi } from "./push-api";
import { failureDelayMs, nextDelayMs, pickCurrent, shouldGiveUp, shouldPoll } from "./push-logic";
import { ConfirmBox, DeployStatusChip, ErrorBox, HistoryList, KIND_LABEL, LogBox, PhaseList, ReportView } from "./DeploymentView";
import { QaPanel } from "./QaPanel";
import TargetCard from "./TargetCards";
import TypedConfirmDialog from "./TypedConfirmDialog";

type Dialog = "production" | "force" | "cancel" | "rollback" | "abandon" | null;

export default function PushClient({ projectId, projectName, isAdmin }: { projectId: string; projectName: string; isAdmin: boolean }) {
  const [list, setList] = useState<DeploymentDto[]>([]);
  const [targets, setTargets] = useState<DeployTargets | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const [resumeKey, setResumeKey] = useState(0);
  const [creating, setCreating] = useState<"PREVIEW" | "FINAL" | null>(null);
  const [choosing, setChoosing] = useState<"PREVIEW" | "FINAL" | null>(null);
  const [acting, setActing] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [rollbackForce, setRollbackForce] = useState(false);

  const inFlight = useRef(false);
  const failures = useRef(0);

  const load = useCallback(async () => {
    try {
      const r = await pushApi.list(projectId);
      setList(r.deployments);
      setTargets(r.targets);
      setError(null);
    } catch (e) {
      setError(errMsg(e, "โหลดข้อมูลไม่สำเร็จ"));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  const replaceOne = useCallback((d: DeploymentDto) => {
    setList((prev) => {
      const i = prev.findIndex((x) => x.id === d.id);
      if (i === -1) return [d].concat(prev);
      const next = prev.slice();
      next[i] = d;
      return next;
    });
  }, []);

  const active = useMemo(() => {
    const c = pickCurrent(list);
    return c && !isDeployFinal(c.status) ? c : null;
  }, [list]);
  const viewed = useMemo(() => {
    if (selectedId) {
      const s = list.find((x) => x.id === selectedId);
      if (s) return s;
    }
    return pickCurrent(list);
  }, [list, selectedId]);

  /** Id to call advance on, or null when nothing needs driving right now. */
  const pollId = active && shouldPoll(active.status) ? active.id : null;

  useEffect(() => {
    if (!pollId || stalled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const step = async () => {
      if (cancelled) return;
      if (inFlight.current) {
        timer = setTimeout(step, 300);
        return;
      }
      inFlight.current = true;
      let delay: number | null = null;
      let finished = false;
      try {
        const out = await pushApi.advance(pollId);
        failures.current = 0;
        replaceOne(out.deployment);
        if (shouldPoll(out.deployment.status)) delay = nextDelayMs(out);
        else finished = isDeployFinal(out.deployment.status);
      } catch {
        failures.current += 1;
        if (shouldGiveUp(failures.current)) setStalled(true);
        else delay = failureDelayMs(failures.current);
      } finally {
        inFlight.current = false;
      }
      if (finished) void load();
      if (delay !== null && !cancelled) timer = setTimeout(step, delay);
    };
    void step();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [pollId, stalled, resumeKey, replaceOne, load]);

  const resume = () => {
    failures.current = 0;
    setStalled(false);
    setResumeKey((k) => k + 1);
  };

  const startPush = async (kind: "PREVIEW" | "FINAL") => {
    const target = kind === "FINAL" ? targets?.final : targets?.preview;
    if (!target) return;
    setCreating(kind);
    try {
      const r = await pushApi.create(projectId, { kind, connectionId: target.connectionId });
      replaceOne(r.deployment);
      setSelectedId(null);
      failures.current = 0;
      setStalled(false);
      setDialog(null);
      toast.success(kind === "FINAL" ? "เริ่ม push ขึ้นเว็บจริงแล้ว" : "เริ่ม push ไปเว็บ preview แล้ว");
    } catch (e) {
      toast.error(errMsg(e, "เริ่ม push ไม่สำเร็จ"));
      setDialog(null);
      void load();
    } finally {
      setCreating(null);
    }
  };

  const chooseTarget = async (kind: "PREVIEW" | "FINAL", connectionId: string | null) => {
    setChoosing(kind);
    try {
      const r = await pushApi.setTarget(projectId, { kind, connectionId });
      setTargets(r.targets);
      toast.success(connectionId ? "เลือกเว็บปลายทางแล้ว" : "ยกเลิกการเลือกเว็บแล้ว");
    } catch (e) {
      toast.error(errMsg(e, "เลือกเว็บไม่สำเร็จ"));
      void load();
    } finally {
      setChoosing(null);
    }
  };

  const run = async (fn: () => Promise<{ deployment: DeploymentDto }>, ok: string, selectResult = false) => {
    setActing(true);
    try {
      const r = await fn();
      replaceOne(r.deployment);
      if (selectResult) setSelectedId(null);
      setDialog(null);
      toast.success(ok);
      void load();
    } catch (e) {
      toast.error(errMsg(e, "ทำรายการไม่สำเร็จ"));
    } finally {
      setActing(false);
    }
  };

  const d = viewed;
  const isActiveView = !!d && !!active && d.id === active.id;
  const pushBusy = creating !== null || choosing !== null || active !== null;

  return (
    <div>
      <PageHeader
        eyebrow={<Link href={`/website-builder/projects/${projectId}`} className="inline-flex items-center gap-1 hover:text-brand-blue"><ArrowLeft className="h-3.5 w-3.5" />กลับไปที่โปรเจกต์</Link>}
        title="ขึ้น WordPress"
        subtitle={<span>{projectName}</span>}
      />

      {loading ? (
        <Panel><div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...</div></Panel>
      ) : error && !targets ? (
        <Panel>
          <EmptyState
            icon={<AlertTriangle className="h-6 w-6" />}
            title="โหลดข้อมูลไม่สำเร็จ"
            description={error}
            action={<Button onClick={() => { setLoading(true); void load(); }}>ลองอีกครั้ง</Button>}
          />
        </Panel>
      ) : (
        <div className="grid gap-4">
          {targets ? (
            <div className="grid gap-4 md:grid-cols-2">
              <TargetCard
                title="เว็บ preview (staging)"
                target={targets.preview}
                options={targets.previewOptions}
                kindLabel={CONNECTION_ROLE_LABEL.PREVIEW}
                buttonLabel="Push ไปเว็บ preview"
                busy={creating === "PREVIEW"}
                disabled={pushBusy}
                choosing={choosing === "PREVIEW"}
                onChoose={(id) => void chooseTarget("PREVIEW", id)}
                onPush={() => void startPush("PREVIEW")}
              />
              <TargetCard
                title="เว็บจริง (production)"
                target={targets.final}
                options={targets.finalOptions}
                kindLabel={CONNECTION_ROLE_LABEL.DESTINATION}
                buttonLabel="Push ขึ้นเว็บจริง"
                busy={creating === "FINAL"}
                disabled={pushBusy}
                choosing={choosing === "FINAL"}
                onChoose={(id) => void chooseTarget("FINAL", id)}
                onPush={() => setDialog("production")}
              />
            </div>
          ) : null}

          {d ? (
            <Panel
              title={`${KIND_LABEL[d.kind] ?? d.kind} · ${d.siteUrl}`}
              subtitle={`สร้างเมื่อ ${fmtDateTime(d.createdAt)}${d.finishedAt ? ` · จบเมื่อ ${fmtDateTime(d.finishedAt)}` : ""}`}
              actions={<DeployStatusChip status={d.status} />}
            >
              <div className="grid gap-4">
                {d.error ? <ErrorBox error={d.error} /> : null}
                {d.status === "NEEDS_CONFIRMATION" ? (
                  <ConfirmBox d={d} busy={acting} onForce={() => setDialog("force")} onCancel={() => setDialog("cancel")} />
                ) : null}
                <PhaseList d={d} />
                {stalled && isActiveView ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                    <span>ติดต่อเซิร์ฟเวอร์ไม่ได้หลายครั้งติดกัน จึงหยุดตรวจสถานะชั่วคราว</span>
                    <Button type="button" size="sm" onClick={resume}><RotateCcw className="mr-1.5 h-4 w-4" />ลองต่อ</Button>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {d.can.cancel && d.status !== "NEEDS_CONFIRMATION" ? (
                    <Button type="button" size="sm" variant="outline" disabled={acting} onClick={() => setDialog("cancel")}><XCircle className="mr-1.5 h-4 w-4" />ยกเลิก push</Button>
                  ) : null}
                  {d.can.rollback ? (
                    <Button type="button" size="sm" variant="outline" disabled={acting} onClick={() => { setRollbackForce(false); setDialog("rollback"); }}><Undo2 className="mr-1.5 h-4 w-4" />ย้อนกลับ</Button>
                  ) : null}
                  {isAdmin && d.can.abandon ? (
                    <Button type="button" size="sm" variant="outline" disabled={acting} onClick={() => setDialog("abandon")}>ทิ้งงานที่ค้าง</Button>
                  ) : null}
                </div>
                <LogBox lines={d.log} />
                {d.status === "DONE" && d.report ? <ReportView report={d.report} kind={d.kind} projectId={projectId} /> : null}
                {d.status === "DONE" && (d.kind === "PREVIEW" || d.kind === "FINAL") ? <QaPanel deploymentId={d.id} onChanged={() => void load()} /> : null}
              </div>
            </Panel>
          ) : (
            <Panel><p className="text-[13px] text-gray-500">ยังไม่เคย push โปรเจกต์นี้ เลือกปลายทางด้านบนเพื่อเริ่ม</p></Panel>
          )}

          <HistoryList items={list} selectedId={d ? d.id : null} onSelect={setSelectedId} />
        </div>
      )}

      <ConfirmDialog
        open={dialog === "production"}
        onOpenChange={(v) => { if (!v) setDialog(null); }}
        title="Push ขึ้นเว็บจริง?"
        description="การ push นี้จะเขียนทับหน้าบนเว็บจริงที่เปิดให้ผู้เข้าชมเห็นอยู่ ถ้าหน้าชื่อเดียวกันมีอยู่แล้ว เนื้อหาเดิมจะถูกแทนที่ด้วยเวอร์ชันจาก MarsOS"
        confirmLabel="Push ขึ้นเว็บจริง"
        busy={creating === "FINAL"}
        onConfirm={() => void startPush("FINAL")}
      />
      <TypedConfirmDialog
        open={dialog === "force"}
        onOpenChange={(v) => { if (!v) setDialog(null); }}
        title="เขียนทับสิ่งที่แก้ใน WordPress?"
        description="การแก้ไขที่ทำใน WordPress หลัง push ครั้งก่อนจะหายไป"
        word="FORCE"
        confirmLabel="เขียนทับ"
        busy={acting}
        onConfirm={() => { if (d) void run(() => pushApi.confirm(d.id, { action: "force-drift", confirm: "FORCE" }), "เขียนทับแล้ว กำลัง push ต่อ"); }}
      />
      <TypedConfirmDialog
        open={dialog === "cancel"}
        onOpenChange={(v) => { if (!v) setDialog(null); }}
        title="ยกเลิก push นี้?"
        description="การ push ที่ยังไม่เสร็จจะถูกหยุด"
        word="CANCEL"
        confirmLabel="ยกเลิก push"
        busy={acting}
        onConfirm={() => { if (d) void run(() => pushApi.cancel(d.id, { confirm: "CANCEL" }), "ยกเลิก push แล้ว"); }}
      />
      <TypedConfirmDialog
        open={dialog === "rollback"}
        onOpenChange={(v) => { if (!v) setDialog(null); }}
        title="ย้อนกลับไปก่อน push นี้?"
        description="เว็บจะกลับไปเป็นสภาพก่อนการ push ครั้งนี้"
        word="ROLLBACK"
        confirmLabel="ย้อนกลับ"
        busy={acting}
        onConfirm={() => { if (d) void run(() => pushApi.rollback(d.id, { confirm: "ROLLBACK", force: rollbackForce }), "เริ่มย้อนกลับแล้ว", true); }}
      >
        <label className="flex items-start gap-2 text-[13px] text-gray-700">
          <input type="checkbox" className="mt-0.5" checked={rollbackForce} disabled={acting} onChange={(e) => setRollbackForce(e.target.checked)} />
          <span>เขียนทับแม้เว็บถูกแก้หลัง push</span>
        </label>
      </TypedConfirmDialog>
      <TypedConfirmDialog
        open={dialog === "abandon"}
        onOpenChange={(v) => { if (!v) setDialog(null); }}
        title="ทิ้งงาน push ที่ค้าง?"
        description="ระบบจะทำเครื่องหมายว่าไม่สำเร็จ โดยไม่ติดต่อ WordPress งานที่ค้างอยู่ในเว็บอาจต้องเช็กเอง"
        word={projectName}
        confirmLabel="ทิ้งงานนี้"
        busy={acting}
        onConfirm={() => { if (d) void run(() => pushApi.abandon(d.id, { confirm: projectName }), "ทิ้งงานที่ค้างแล้ว"); }}
      />
    </div>
  );
}
