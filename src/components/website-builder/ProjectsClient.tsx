"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FolderKanban, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip, EmptyState, PageHeader, Panel, SearchPill, Segmented } from "@/components/ds";
import {
  LANGUAGE_LABEL, PROJECT_LANGUAGES, PROJECT_STATUS_LABEL, SITE_TYPES,
  type ProjectLanguage, type ProjectListItem, type ProjectStatus,
} from "@/lib/website-builder/types";
import { Field, api, errMsg, selectCls } from "./shared";
import ProjectCard from "./ProjectCard";
import { filterProjects, sortProjects, statusCounts, type ProjectSort } from "./projects-list-logic";

export interface CustomerOption { id: string; name: string }

const SORT_OPTIONS: { value: ProjectSort; label: string }[] = [
  { value: "recent", label: "อัปเดตล่าสุด" },
  { value: "pages", label: "หน้าเว็บมากสุด" },
  { value: "name", label: "ก–ฮ / A–Z" },
];

export default function ProjectsClient({ initial, customers, openNew, presetCustomerId, defaultLanguage }: {
  initial: ProjectListItem[];
  customers: CustomerOption[];
  openNew: boolean;
  presetCustomerId: string;
  defaultLanguage: ProjectLanguage;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ProjectStatus | "ALL">("ALL");
  const [customer, setCustomer] = useState("ALL");
  const [sort, setSort] = useState<ProjectSort>("recent");
  const [dialog, setDialog] = useState(openNew);

  const rows = useMemo(
    () => sortProjects(filterProjects(initial, { q, status, customerId: customer }), sort),
    [initial, q, status, customer, sort],
  );
  const counts = useMemo(() => statusCounts(initial), [initial]);

  return (
    <div>
      <PageHeader
        eyebrow={`${initial.length} โปรเจกต์`}
        title="Website Projects"
        subtitle="โปรเจกต์สร้างเว็บไซต์ของลูกค้า"
        actions={<Button onClick={() => setDialog(true)}><Plus className="mr-1.5 h-4 w-4" />สร้างโปรเจกต์เว็บไซต์</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อโปรเจกต์ ลูกค้า" className="w-full sm:w-72" />
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="กรองสถานะ">
          <Chip active={status === "ALL"} onClick={() => setStatus("ALL")}>ทั้งหมด</Chip>
          {counts.map((c) => (
            <Chip key={c.status} active={status === c.status} onClick={() => setStatus(status === c.status ? "ALL" : c.status)}>
              {PROJECT_STATUS_LABEL[c.status]}
              <span className="tabular-nums opacity-70">{c.count}</span>
            </Chip>
          ))}
        </div>
        <select className={`${selectCls} !h-8 !py-0 text-xs sm:w-44`} aria-label="กรองลูกค้า" value={customer} onChange={(e) => setCustomer(e.target.value)}>
          <option value="ALL">ทุกลูกค้า</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <Segmented className="sm:ml-auto" size="sm" ariaLabel="เรียงตาม" options={SORT_OPTIONS} value={sort} onChange={setSort} />
      </div>

      {rows.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<FolderKanban className="h-6 w-6" />}
            title={initial.length === 0 ? "ยังไม่มีโปรเจกต์เว็บไซต์" : "ไม่พบโปรเจกต์ที่ตรงกับตัวกรอง"}
            description={initial.length === 0 ? "สร้างโปรเจกต์แรกเพื่อเริ่มออกแบบเว็บไซต์" : "ลองเปลี่ยนคำค้นหาหรือตัวกรอง"}
            action={initial.length === 0 ? <Button onClick={() => setDialog(true)}><Plus className="mr-1.5 h-4 w-4" />สร้างโปรเจกต์เว็บไซต์</Button> : undefined}
          />
        </Panel>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {rows.map((p) => <ProjectCard key={p.id} p={p} />)}
        </div>
      )}

      <NewProjectDialog
        open={dialog}
        onOpenChange={setDialog}
        customers={customers}
        presetCustomerId={presetCustomerId}
        defaultLanguage={defaultLanguage}
        onCreated={(id) => router.push(`/website-builder/projects/${id}`)}
      />
    </div>
  );
}

function NewProjectDialog({ open, onOpenChange, customers, presetCustomerId, defaultLanguage, onCreated }: {
  open: boolean; onOpenChange: (v: boolean) => void; customers: CustomerOption[];
  presetCustomerId: string; defaultLanguage: ProjectLanguage; onCreated: (id: string) => void;
}) {
  const initialCustomer = customers.some((c) => c.id === presetCustomerId) ? presetCustomerId : "";
  const [f, setF] = useState({ customerId: initialCustomer, name: "", language: defaultLanguage as string, siteType: "company", brief: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit() {
    if (!f.customerId) { toast.error("กรุณาเลือกลูกค้า"); return; }
    if (!f.name.trim()) { toast.error("กรุณาระบุชื่อโปรเจกต์"); return; }
    setBusy(true);
    try {
      const d = await api<{ project: { id: string } }>("/api/website-builder/projects", { method: "POST", json: f });
      toast.success("สร้างโปรเจกต์แล้ว");
      onOpenChange(false);
      onCreated(d.project.id);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>สร้างโปรเจกต์เว็บไซต์</DialogTitle>
          <DialogDescription>เลือกลูกค้าที่ยังใช้งานอยู่ แล้วตั้งชื่อโปรเจกต์</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="ลูกค้า *" htmlFor="wb-np-cust">
            <select id="wb-np-cust" className={selectCls} value={f.customerId} onChange={set("customerId")}>
              <option value="">เลือกลูกค้า</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="ชื่อโปรเจกต์ *" htmlFor="wb-np-name"><Input id="wb-np-name" value={f.name} maxLength={120} onChange={set("name")} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ภาษาของเว็บ" htmlFor="wb-np-lang">
              <select id="wb-np-lang" className={selectCls} value={f.language} onChange={set("language")}>
                {PROJECT_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}
              </select>
            </Field>
            <Field label="ประเภทเว็บไซต์" htmlFor="wb-np-type">
              <select id="wb-np-type" className={selectCls} value={f.siteType} onChange={set("siteType")}>
                {SITE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="บรีฟ" htmlFor="wb-np-brief"><Textarea id="wb-np-brief" rows={4} value={f.brief} maxLength={5000} onChange={set("brief")} /></Field>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}สร้างโปรเจกต์</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
