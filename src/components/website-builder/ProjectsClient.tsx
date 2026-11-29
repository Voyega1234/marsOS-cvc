"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FolderKanban, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, EntityAvatar, EntityCard, EntityGrid, PageHeader, Panel, SearchPill } from "@/components/ds";
import {
  LANGUAGE_LABEL, PROJECT_LANGUAGES, PROJECT_STATUSES, PROJECT_STATUS_LABEL, SITE_TYPES,
  type ProjectLanguage, type ProjectListItem, type ProjectStatus,
} from "@/lib/website-builder/types";
import { Field, ProjectStatusChip, api, errMsg, fmtDate, selectCls } from "./shared";

export interface CustomerOption { id: string; name: string }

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
  const [dialog, setDialog] = useState(openNew);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return initial.filter((p) => {
      if (status !== "ALL" && p.status !== status) return false;
      if (customer !== "ALL" && p.customerId !== customer) return false;
      if (!needle) return true;
      return [p.name, p.customerName, p.brief].some((v) => (v ?? "").toLowerCase().includes(needle));
    });
  }, [initial, q, status, customer]);

  return (
    <div>
      <PageHeader
        eyebrow="Website Builder"
        title="Website Projects"
        subtitle="โปรเจกต์สร้างเว็บไซต์ของลูกค้า"
        actions={<Button onClick={() => setDialog(true)}><Plus className="mr-1.5 h-4 w-4" />สร้างโปรเจกต์เว็บไซต์</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อโปรเจกต์ ลูกค้า" className="w-full sm:w-72" />
        <select className={`${selectCls} sm:w-44`} aria-label="กรองสถานะ" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus | "ALL")}>
          <option value="ALL">ทุกสถานะ</option>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
        </select>
        <select className={`${selectCls} sm:w-52`} aria-label="กรองลูกค้า" value={customer} onChange={(e) => setCustomer(e.target.value)}>
          <option value="ALL">ทุกลูกค้า</option>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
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
        <EntityGrid>
          {rows.map((p) => (
            <EntityCard
              key={p.id}
              href={`/website-builder/projects/${p.id}`}
              avatar={<EntityAvatar label={p.name} />}
              title={p.name}
              subtitle={p.customerName || "-"}
              badge={<ProjectStatusChip status={p.status} />}
              stats={[{ label: "หน้าเว็บ", value: p.pageCount }]}
              footerLeft={LANGUAGE_LABEL[p.language]}
              footerRight={fmtDate(p.updatedAt)}
            />
          ))}
        </EntityGrid>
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
