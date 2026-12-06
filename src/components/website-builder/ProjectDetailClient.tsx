"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, Check, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, Panel } from "@/components/ds";
import {
  LANGUAGE_LABEL, PROJECT_LANGUAGES, SITE_TYPES,
  type ProjectDto, type ProjectLanguage,
} from "@/lib/website-builder/types";
import { stageHref, type FlowStageView } from "@/lib/website-builder/flow-logic";
import { cn } from "@/lib/utils";
import { ConfirmDialog, Field, ProjectStatusChip, api, errMsg, fmtDate, selectCls } from "./shared";

export default function ProjectDetailClient({ project, stages }: { project: ProjectDto; stages: FlowStageView[] }) {
  const router = useRouter();
  const [revision, setRevision] = useState(project.revision);
  const [status, setStatus] = useState(project.status);
  const [f, setF] = useState({
    name: project.name,
    language: project.language as string,
    siteType: project.siteType ?? "",
    brief: project.brief ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const canToggle = status === "DRAFT" || status === "DESIGNING" || status === "IN_REVIEW" || status === "ARCHIVED";
  const siteTypeKnown = SITE_TYPES.some((t) => t.value === f.siteType);

  async function patch(body: Record<string, unknown>, okMsg: string) {
    setBusy(true);
    try {
      const d = await api<{ project: ProjectDto }>(`/api/website-builder/projects/${project.id}`, {
        method: "PATCH",
        json: { ...body, expectedRevision: revision },
      });
      setRevision(d.project.revision);
      setStatus(d.project.status);
      setConflict(false);
      toast.success(okMsg);
      router.refresh();
    } catch (e) {
      if ((e as { status?: number }).status === 409) setConflict(true);
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
      setArchiveOpen(false);
    }
  }

  function save() {
    if (!f.name.trim()) { toast.error("กรุณาระบุชื่อโปรเจกต์"); return; }
    void patch(f, "บันทึกโปรเจกต์แล้ว");
  }

  return (
    <div className="grid gap-5">
      <PageHeader
        eyebrow={<Link href="/website-builder/projects" className="inline-flex items-center gap-1 hover:text-brand-blue"><ArrowLeft className="h-3.5 w-3.5" />Website Projects</Link>}
        title={project.name}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-2">
            <ProjectStatusChip status={status} />
            <Link href={`/website-builder/customers/${project.customerId}`} className="hover:text-brand-blue">{project.customerName}</Link>
            · อัปเดตล่าสุด {fmtDate(project.updatedAt)}
          </span>
        }
        actions={
          status === "ARCHIVED" ? (
            <Button variant="outline" disabled={busy} onClick={() => patch({ status: "DRAFT" }, "นำโปรเจกต์กลับมาเป็นฉบับร่างแล้ว")}>
              <RotateCcw className="mr-1.5 h-4 w-4" />นำกลับมาใช้
            </Button>
          ) : canToggle ? (
            <Button variant="outline" onClick={() => setArchiveOpen(true)}><Archive className="mr-1.5 h-4 w-4" />เก็บโปรเจกต์</Button>
          ) : undefined
        }
      />

      {conflict ? (
        <Panel>
          <p className="text-sm text-brand-navy">
            มีคนแก้ไขโปรเจกต์นี้ไปก่อนแล้ว{" "}
            <button type="button" className="font-medium text-brand-blue underline" onClick={() => router.refresh()}>โหลดข้อมูลล่าสุด</button>
            {" "}แล้วค่อยแก้ไขอีกครั้ง
          </p>
        </Panel>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="รายละเอียดโปรเจกต์">
          <div className="grid gap-3">
            <Field label="ชื่อโปรเจกต์ *" htmlFor="wb-pd-name"><Input id="wb-pd-name" value={f.name} maxLength={120} disabled={project.locked} onChange={set("name")} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="ภาษาของเว็บ" htmlFor="wb-pd-lang">
                <select id="wb-pd-lang" className={selectCls} value={f.language} disabled={project.locked} onChange={set("language")}>
                  {PROJECT_LANGUAGES.map((l: ProjectLanguage) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}
                </select>
              </Field>
              <Field label="ประเภทเว็บไซต์" htmlFor="wb-pd-type">
                <select id="wb-pd-type" className={selectCls} value={f.siteType} disabled={project.locked} onChange={set("siteType")}>
                  <option value="">ไม่ระบุ</option>
                  {!siteTypeKnown && f.siteType ? <option value={f.siteType}>{f.siteType}</option> : null}
                  {SITE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </Field>
            </div>
            <Field label="บรีฟ" htmlFor="wb-pd-brief"><Textarea id="wb-pd-brief" rows={6} value={f.brief} maxLength={5000} disabled={project.locked} onChange={set("brief")} /></Field>
            {project.locked ? <p className="text-xs text-gray-500">โปรเจกต์นี้ถูกล็อก แก้ไขไม่ได้</p> : null}
            <div className="flex justify-end">
              <Button disabled={busy || project.locked || status === "ARCHIVED"} onClick={save}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก
              </Button>
            </div>
            {!canToggle ? <p className="text-xs text-gray-500">สถานะอื่นเปลี่ยนตามขั้นตอนการทำงาน เปลี่ยนเองไม่ได้</p> : null}
          </div>
        </Panel>
        <Panel title="ขั้นตอนการทำงาน" subtitle="7 ขั้นตอน เปิดขั้นไหนก็ได้">
          <ol className="grid gap-1">
            {stages.map((st) => (
              <li key={st.key}>
                <Link href={stageHref(project.id, st.key)} className="flex items-center gap-3 rounded-2xl px-3 py-2 hover:bg-brand-mist/60">
                  <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold", st.done ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500")}>
                    {st.done ? <Check className="h-3.5 w-3.5" aria-hidden /> : st.number}
                  </span>
                  <span className="min-w-0 flex-1 text-sm font-medium text-brand-navy">{st.label}</span>
                  <span className={cn("shrink-0 text-xs", st.done ? "text-emerald-700" : "text-gray-500")}>{st.done ? "เสร็จแล้ว" : "ยังไม่เสร็จ"}</span>
                </Link>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="เก็บโปรเจกต์นี้?"
        description="โปรเจกต์จะถูกย้ายไปสถานะ เก็บแล้ว ข้อมูลยังอยู่ และนำกลับมาใช้ได้"
        confirmLabel="เก็บโปรเจกต์"
        busy={busy}
        onConfirm={() => patch({ status: "ARCHIVED" }, "เก็บโปรเจกต์แล้ว")}
      />
    </div>
  );
}
