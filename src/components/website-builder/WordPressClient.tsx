"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, KeyRound, Loader2, Plug, Plus, ShieldOff } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { CONNECTION_ROLES, CONNECTION_ROLE_LABEL, type ConnectionDto, type ConnectionRole } from "@/lib/website-builder/types";
import type { CustomerOption } from "./ProjectsClient";
import { ConfirmDialog, ConnectionStatusChip, Field, YesNoChip, api, errMsg, fmtDateTime, selectCls } from "./shared";

export default function WordPressClient({ initial, customers }: { initial: ConnectionDto[]; customers: CustomerOption[] }) {
  const router = useRouter();
  const [addOpen, setAddOpen] = useState(false);
  const [pwTarget, setPwTarget] = useState<ConnectionDto | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ConnectionDto | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function test(c: ConnectionDto) {
    setBusyId(c.id);
    try {
      const d = await api<{ connection: ConnectionDto }>(`/api/website-builder/wordpress/${c.id}/test`, { method: "POST" });
      if (d.connection.status === "CONNECTED") toast.success("เชื่อมต่อได้");
      else toast.error(d.connection.lastError || "เชื่อมต่อไม่ได้");
      router.refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  async function revoke() {
    if (!revokeTarget) return;
    setBusyId(revokeTarget.id);
    try {
      await api(`/api/website-builder/wordpress/${revokeTarget.id}`, { method: "DELETE" });
      toast.success("ยกเลิกการเชื่อมต่อแล้ว");
      setRevokeTarget(null);
      router.refresh();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Website Builder"
        title="WordPress Connections"
        subtitle="เชื่อมต่อเว็บ WordPress สำหรับพรีวิวและขึ้นเว็บจริง ใช้ Application Password เท่านั้น และต้องเป็น HTTPS"
        actions={<Button onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" />เพิ่มการเชื่อมต่อ</Button>}
      />
      <Panel className="mb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600">ติดตั้งและเปิดใช้ปลั๊กอินนี้ในเว็บ WordPress ก่อนกดทดสอบการเชื่อมต่อ</p>
          <Button asChild size="sm" variant="outline">
            <a href="/api/website-builder/downloads/bridge-plugin" download>
              <Download className="mr-1.5 h-4 w-4" />ดาวน์โหลดปลั๊กอิน MarsOS Website Bridge (.zip)
            </a>
          </Button>
        </div>
      </Panel>
      {initial.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Plug className="h-6 w-6" />}
            title="ยังไม่มีการเชื่อมต่อ WordPress"
            description="เพิ่มเว็บ WordPress พร้อม Application Password เพื่อใช้พรีวิวและขึ้นเว็บ"
            action={<Button onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" />เพิ่มการเชื่อมต่อ</Button>}
          />
        </Panel>
      ) : (
        <div className="grid gap-3">
          {initial.map((c) => {
            const revoked = c.status === "REVOKED";
            const cap = c.capabilities;
            return (
              <Panel key={c.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-brand-navy">{c.name}</h3>
                      <ConnectionStatusChip status={c.status} />
                    </div>
                    <p className="mt-1 break-all text-xs text-gray-500">{c.siteUrl}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {CONNECTION_ROLE_LABEL[c.role]} · ผู้ใช้ {c.usernameMasked} · ลูกค้า {c.customerName || "ไม่ผูกลูกค้า"}
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      ตรวจล่าสุด {fmtDateTime(c.lastCheckedAt)}{cap?.siteName ? ` · เว็บ ${cap.siteName}` : ""}
                    </p>
                    {c.lastError && c.status === "ERROR" ? <p className="mt-1 text-xs text-gray-600">{c.lastError}</p> : null}
                    {cap ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <YesNoChip label="Elementor" yes={cap.elementor} />
                        <YesNoChip label="Elementor Pro" yes={cap.elementorPro} />
                        <YesNoChip label="Yoast" yes={cap.yoast} />
                        <YesNoChip label="MarsOS Website Bridge" yes={cap.bridge} />
                      </div>
                    ) : null}
                  </div>
                  {!revoked ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={busyId === c.id} onClick={() => test(c)}>
                        {busyId === c.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plug className="mr-1.5 h-4 w-4" />}ทดสอบการเชื่อมต่อ
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setPwTarget(c)}><KeyRound className="mr-1.5 h-4 w-4" />เปลี่ยนรหัส</Button>
                      <Button size="sm" variant="outline" onClick={() => setRevokeTarget(c)}><ShieldOff className="mr-1.5 h-4 w-4" />ยกเลิกการเชื่อมต่อ</Button>
                    </div>
                  ) : null}
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <AddDialog open={addOpen} onOpenChange={setAddOpen} customers={customers} onDone={() => router.refresh()} />
      <PasswordDialog target={pwTarget} onClose={() => setPwTarget(null)} onDone={() => router.refresh()} />
      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(v) => { if (!v) setRevokeTarget(null); }}
        title="ยกเลิกการเชื่อมต่อนี้?"
        description="ระบบจะลบรหัสที่เก็บไว้ทั้งหมด ต้องเพิ่มการเชื่อมต่อใหม่หากจะใช้อีกครั้ง"
        confirmLabel="ยกเลิกการเชื่อมต่อ"
        busy={busyId !== null}
        onConfirm={revoke}
      />
    </div>
  );
}

function AddDialog({ open, onOpenChange, customers, onDone }: {
  open: boolean; onOpenChange: (v: boolean) => void; customers: CustomerOption[]; onDone: () => void;
}) {
  const empty = { name: "", role: "DESTINATION" as string, customerId: "", siteUrl: "", username: "", appPassword: "" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function submit() {
    if (!f.name.trim() || !f.siteUrl.trim() || !f.username.trim() || !f.appPassword.trim()) {
      toast.error("กรุณากรอกข้อมูลให้ครบ");
      return;
    }
    setBusy(true);
    try {
      await api("/api/website-builder/wordpress", { method: "POST", json: { ...f, customerId: f.customerId || null } });
      toast.success("เพิ่มการเชื่อมต่อแล้ว กดทดสอบการเชื่อมต่อเพื่อตรวจสอบ");
      setF(empty);
      onOpenChange(false);
      onDone();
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
          <DialogTitle>เพิ่มการเชื่อมต่อ WordPress</DialogTitle>
          <DialogDescription>ใช้ WordPress Application Password เท่านั้น (สร้างได้ที่หน้าโปรไฟล์ผู้ใช้ใน WordPress) และต้องเป็น HTTPS</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="ชื่อการเชื่อมต่อ *" htmlFor="wb-wp-name"><Input id="wb-wp-name" value={f.name} maxLength={120} onChange={set("name")} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ประเภท" htmlFor="wb-wp-role">
              <select id="wb-wp-role" className={selectCls} value={f.role} onChange={set("role")}>
                {CONNECTION_ROLES.map((r: ConnectionRole) => <option key={r} value={r}>{CONNECTION_ROLE_LABEL[r]}</option>)}
              </select>
            </Field>
            <Field label="ลูกค้า" htmlFor="wb-wp-cust">
              <select id="wb-wp-cust" className={selectCls} value={f.customerId} onChange={set("customerId")}>
                <option value="">ไม่ผูกลูกค้า</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          </div>
          <Field label="URL เว็บ *" htmlFor="wb-wp-url"><Input id="wb-wp-url" value={f.siteUrl} placeholder="https://example.com" onChange={set("siteUrl")} /></Field>
          <Field label="ชื่อผู้ใช้ WordPress *" htmlFor="wb-wp-user"><Input id="wb-wp-user" value={f.username} autoComplete="off" onChange={set("username")} /></Field>
          <Field label="Application Password *" hint="เก็บแบบเข้ารหัส และไม่แสดงกลับอีก" htmlFor="wb-wp-pw">
            <Input id="wb-wp-pw" type="password" value={f.appPassword} autoComplete="new-password" onChange={set("appPassword")} />
          </Field>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}เพิ่ม</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PasswordDialog({ target, onClose, onDone }: { target: ConnectionDto | null; onClose: () => void; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!target) return;
    if (!pw.trim()) { toast.error("กรุณาระบุ Application Password"); return; }
    setBusy(true);
    try {
      await api(`/api/website-builder/wordpress/${target.id}`, { method: "PATCH", json: { appPassword: pw } });
      toast.success("เปลี่ยนรหัสแล้ว กดทดสอบการเชื่อมต่อเพื่อตรวจสอบ");
      setPw("");
      onClose();
      onDone();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!target} onOpenChange={(v) => { if (!v && !busy) { setPw(""); onClose(); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>เปลี่ยนรหัส</DialogTitle>
          <DialogDescription>{target?.name} · รหัสใหม่จะถูกเก็บแบบเข้ารหัส</DialogDescription>
        </DialogHeader>
        <Field label="Application Password ใหม่" htmlFor="wb-wp-newpw">
          <Input id="wb-wp-newpw" type="password" value={pw} autoComplete="new-password" onChange={(e) => setPw(e.target.value)} />
        </Field>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setPw(""); onClose(); }}>ยกเลิก</Button>
          <Button type="button" disabled={busy} onClick={submit}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
