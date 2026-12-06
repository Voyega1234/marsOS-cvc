"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, Loader2, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import type { CustomerDetail, CustomerDto } from "@/lib/website-builder/types";
import { ConfirmDialog, CustomerStatusChip, Field, ProjectStatusChip, api, errMsg, fmtDate } from "./shared";
import ProfileForm from "./ProfileForm";

export default function CustomerDetailClient({ detail }: { detail: CustomerDetail }) {
  const router = useRouter();
  const { customer, projects } = detail;
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const archived = customer.status === "ARCHIVED";

  async function setArchived(next: boolean) {
    setBusy(true);
    try {
      if (next) await api(`/api/website-builder/customers/${customer.id}`, { method: "DELETE" });
      else await api(`/api/website-builder/customers/${customer.id}`, { method: "PATCH", json: { status: "ACTIVE" } });
      toast.success(next ? "เก็บลูกค้าแล้ว" : "เปิดใช้งานลูกค้าอีกครั้งแล้ว");
      setArchiveOpen(false);
      router.refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      <PageHeader
        eyebrow={<Link href="/website-builder/customers" className="inline-flex items-center gap-1 hover:text-brand-blue"><ArrowLeft className="h-3.5 w-3.5" />Customers</Link>}
        title={customer.name}
        subtitle={<span className="inline-flex flex-wrap items-center gap-2"><CustomerStatusChip status={customer.status} />อัปเดตล่าสุด {fmtDate(customer.updatedAt)}</span>}
        actions={
          archived ? (
            <Button variant="outline" disabled={busy} onClick={() => setArchived(false)}><RotateCcw className="mr-1.5 h-4 w-4" />เปิดใช้งานอีกครั้ง</Button>
          ) : (
            <Button variant="outline" onClick={() => setArchiveOpen(true)}><Archive className="mr-1.5 h-4 w-4" />เก็บลูกค้า</Button>
          )
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="grid content-start gap-5">
          <CustomerForm customer={customer} />
          <Panel
            title="โปรเจกต์เว็บไซต์"
            subtitle={`${projects.length} โปรเจกต์`}
            actions={!archived ? (
              <Link href={`/website-builder/projects?new=1&customerId=${customer.id}`} className={buttonVariants({ size: "sm" })}>
                <Plus className="mr-1 h-4 w-4" />สร้างโปรเจกต์
              </Link>
            ) : undefined}
          >
            {projects.length === 0 ? (
              <EmptyState title="ยังไม่มีโปรเจกต์เว็บไซต์" description="สร้างโปรเจกต์แรกของลูกค้ารายนี้" className="py-6" />
            ) : (
              <ul className="grid gap-2">
                {projects.map((p) => (
                  <li key={p.id}>
                    <Link href={`/website-builder/projects/${p.id}`} className="flex items-center justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 hover:bg-brand-mist">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-brand-navy">{p.name}</span>
                        <span className="block text-xs text-gray-500">{p.pageCount} หน้า · {fmtDate(p.updatedAt)}</span>
                      </span>
                      <ProjectStatusChip status={p.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <ProfileForm customerId={customer.id} website={customer.website} initial={detail.profile} />
      </div>

      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="เก็บลูกค้ารายนี้?"
        description="ลูกค้าจะถูกย้ายไปสถานะ เก็บแล้ว ข้อมูลและโปรเจกต์ทั้งหมดยังอยู่ และเปิดใช้งานอีกครั้งได้"
        confirmLabel="เก็บลูกค้า"
        busy={busy}
        onConfirm={() => setArchived(true)}
      />
    </div>
  );
}

function CustomerForm({ customer }: { customer: CustomerDto }) {
  const router = useRouter();
  const [f, setF] = useState({
    name: customer.name,
    industry: customer.industry ?? "",
    website: customer.website ?? "",
    contactName: customer.contactName ?? "",
    contactEmail: customer.contactEmail ?? "",
    contactPhone: customer.contactPhone ?? "",
    notes: customer.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function save() {
    if (!f.name.trim()) { toast.error("กรุณาระบุชื่อลูกค้า"); return; }
    setBusy(true);
    try {
      await api(`/api/website-builder/customers/${customer.id}`, { method: "PATCH", json: f });
      toast.success("บันทึกข้อมูลลูกค้าแล้ว");
      router.refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="ข้อมูลลูกค้า">
      <div className="grid gap-3">
        <Field label="ชื่อลูกค้า *" htmlFor="wb-cd-name"><Input id="wb-cd-name" value={f.name} maxLength={120} onChange={set("name")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ประเภทธุรกิจ" htmlFor="wb-cd-ind"><Input id="wb-cd-ind" value={f.industry} maxLength={120} onChange={set("industry")} /></Field>
          <Field label="เว็บไซต์เดิม" htmlFor="wb-cd-web"><Input id="wb-cd-web" value={f.website} onChange={set("website")} /></Field>
          <Field label="ผู้ติดต่อ" htmlFor="wb-cd-cn"><Input id="wb-cd-cn" value={f.contactName} maxLength={120} onChange={set("contactName")} /></Field>
          <Field label="เบอร์โทร" htmlFor="wb-cd-ph"><Input id="wb-cd-ph" value={f.contactPhone} maxLength={40} onChange={set("contactPhone")} /></Field>
        </div>
        <Field label="อีเมลผู้ติดต่อ" htmlFor="wb-cd-em"><Input id="wb-cd-em" type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
        <Field label="บันทึก" htmlFor="wb-cd-notes"><Textarea id="wb-cd-notes" rows={3} value={f.notes} maxLength={5000} onChange={set("notes")} /></Field>
        <div className="flex justify-end">
          <Button disabled={busy} onClick={save}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึกข้อมูลลูกค้า</Button>
        </div>
      </div>
    </Panel>
  );
}
