"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, EntityAvatar, EntityCard, EntityGrid, PageHeader, Panel, SearchPill, Segmented } from "@/components/ds";
import type { CustomerListItem, CustomerStatus } from "@/lib/website-builder/types";
import { CustomerStatusChip, Field, api, errMsg, fmtDate } from "./shared";

type Filter = "ALL" | CustomerStatus;

export default function CustomersClient({ initial, openNew }: { initial: CustomerListItem[]; openNew: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Filter>("ACTIVE");
  const [dialog, setDialog] = useState(openNew);

  const counts = useMemo(() => ({
    ALL: initial.length,
    ACTIVE: initial.filter((c) => c.status === "ACTIVE").length,
    ARCHIVED: initial.filter((c) => c.status === "ARCHIVED").length,
  }), [initial]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return initial.filter((c) => {
      if (status !== "ALL" && c.status !== status) return false;
      if (!needle) return true;
      return [c.name, c.industry, c.contactName, c.website].some((v) => (v ?? "").toLowerCase().includes(needle));
    });
  }, [initial, q, status]);

  return (
    <div>
      <PageHeader
        eyebrow="Website Builder"
        title="Customers"
        subtitle="ลูกค้าและข้อมูลบริษัทที่ใช้สร้างเว็บไซต์"
        actions={<Button onClick={() => setDialog(true)}><Plus className="mr-1.5 h-4 w-4" />เพิ่มลูกค้า</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อลูกค้า ธุรกิจ ผู้ติดต่อ" className="w-full sm:w-80" />
        <Segmented<Filter>
          ariaLabel="สถานะลูกค้า"
          value={status}
          onChange={setStatus}
          options={[
            { value: "ACTIVE", label: "ใช้งานอยู่", count: counts.ACTIVE },
            { value: "ARCHIVED", label: "เก็บแล้ว", count: counts.ARCHIVED },
            { value: "ALL", label: "ทั้งหมด", count: counts.ALL },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={initial.length === 0 ? "ยังไม่มีลูกค้า" : "ไม่พบลูกค้าที่ตรงกับตัวกรอง"}
            description={initial.length === 0 ? "เพิ่มลูกค้ารายแรกเพื่อเริ่มสร้างเว็บไซต์" : "ลองเปลี่ยนคำค้นหาหรือสถานะ"}
            action={initial.length === 0 ? <Button onClick={() => setDialog(true)}><Plus className="mr-1.5 h-4 w-4" />เพิ่มลูกค้า</Button> : undefined}
          />
        </Panel>
      ) : (
        <EntityGrid>
          {rows.map((c) => (
            <EntityCard
              key={c.id}
              href={`/website-builder/customers/${c.id}`}
              avatar={<EntityAvatar label={c.name} />}
              title={c.name}
              subtitle={c.industry || c.website || "-"}
              badge={<CustomerStatusChip status={c.status} />}
              stats={[{ label: "โปรเจกต์เว็บไซต์", value: c.projectCount }]}
              footerLeft={c.contactName || c.contactEmail || "ยังไม่มีผู้ติดต่อ"}
              footerRight={fmtDate(c.updatedAt)}
            />
          ))}
        </EntityGrid>
      )}

      <NewCustomerDialog
        open={dialog}
        onOpenChange={setDialog}
        onCreated={(id) => router.push(`/website-builder/customers/${id}`)}
      />
    </div>
  );
}

function NewCustomerDialog({ open, onOpenChange, onCreated }: {
  open: boolean; onOpenChange: (v: boolean) => void; onCreated: (id: string) => void;
}) {
  const empty = { name: "", industry: "", website: "", contactName: "", contactEmail: "", contactPhone: "", notes: "" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit() {
    if (!f.name.trim()) { toast.error("กรุณาระบุชื่อลูกค้า"); return; }
    setBusy(true);
    try {
      const d = await api<{ customer: { id: string } }>("/api/website-builder/customers", { method: "POST", json: f });
      toast.success("เพิ่มลูกค้าแล้ว");
      setF(empty);
      onOpenChange(false);
      onCreated(d.customer.id);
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
          <DialogTitle>เพิ่มลูกค้า</DialogTitle>
          <DialogDescription>กรอกข้อมูลพื้นฐาน เพิ่มรายละเอียดบริษัทได้ในหน้าลูกค้า</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="ชื่อลูกค้า *" htmlFor="wb-c-name"><Input id="wb-c-name" value={f.name} maxLength={120} onChange={set("name")} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ประเภทธุรกิจ" htmlFor="wb-c-ind"><Input id="wb-c-ind" value={f.industry} maxLength={120} onChange={set("industry")} /></Field>
            <Field label="เว็บไซต์เดิม" htmlFor="wb-c-web"><Input id="wb-c-web" value={f.website} onChange={set("website")} placeholder="example.com" /></Field>
            <Field label="ผู้ติดต่อ" htmlFor="wb-c-cn"><Input id="wb-c-cn" value={f.contactName} maxLength={120} onChange={set("contactName")} /></Field>
            <Field label="เบอร์โทร" htmlFor="wb-c-ph"><Input id="wb-c-ph" value={f.contactPhone} maxLength={40} onChange={set("contactPhone")} /></Field>
          </div>
          <Field label="อีเมลผู้ติดต่อ" htmlFor="wb-c-em"><Input id="wb-c-em" type="email" value={f.contactEmail} onChange={set("contactEmail")} /></Field>
          <Field label="บันทึก" htmlFor="wb-c-notes"><Textarea id="wb-c-notes" rows={3} value={f.notes} maxLength={5000} onChange={set("notes")} /></Field>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
