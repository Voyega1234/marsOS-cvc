"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowLeft, Loader2, Plus, RotateCcw, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, EntityAvatar, PageHeader, Panel, Segmented } from "@/components/ds";
import type { BrandColor, CompanyProfileDto, CustomerDetail, CustomerDto } from "@/lib/website-builder/types";
import { ConfirmDialog, CustomerStatusChip, Field, ProjectStatusChip, api, errMsg, fmtDate } from "./shared";
import ProfileSourcesPanel from "./ProfileSourcesPanel";
import type { ProfileDraft, ProfileDraftPatch } from "./profile-sources-logic";

const toLines = (v: string[]) => v.join("\n");
const fromLines = (v: string) => v.split("\n").map((s) => s.trim()).filter(Boolean);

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

type ProfileMode = "manual" | "import" | "ai";

const MODE_OPTIONS: { value: ProfileMode; label: string }[] = [
  { value: "manual", label: "พิมพ์เอง" },
  { value: "import", label: "นำเข้าไฟล์ · ลิงก์" },
  { value: "ai", label: "AI ช่วยเติม" },
];
const MODE_HELP: Record<ProfileMode, string> = {
  manual: "พิมพ์ข้อมูลทุกช่องเอง แล้วกดบันทึกข้อมูลบริษัท",
  import: "ดึงข้อความจากไฟล์หรือลิงก์มาใส่ช่องที่ตรงหัวข้อ (ไม่ใช้ AI ไม่มีค่าใช้จ่าย)",
  ai: "พิมพ์บางส่วน หรือใส่ไฟล์/ลิงก์ แล้วให้ AI เติมช่องที่ยังว่าง (มีค่าใช้จ่าย AI)",
};

function ProfileForm({ customerId, website, initial }: { customerId: string; website: string | null; initial: CompanyProfileDto }) {
  const [mode, setMode] = useState<ProfileMode>("manual");
  const [summary, setSummary] = useState(initial.businessSummary);
  const [services, setServices] = useState(toLines(initial.services));
  const [audience, setAudience] = useState(initial.targetAudience);
  const [tone, setTone] = useState(initial.toneOfVoice);
  const [points, setPoints] = useState(toLines(initial.sellingPoints));
  const [colors, setColors] = useState<BrandColor[]>(initial.brandColors);
  const [fonts, setFonts] = useState(toLines(initial.brandFonts));
  const [notes, setNotes] = useState(initial.sourceNotes);
  const [urls, setUrls] = useState(toLines(initial.sourceUrls));
  const [logoId, setLogoId] = useState<string | null>(initial.logoAssetId);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(initial.updatedAt);
  const fileRef = useRef<HTMLInputElement>(null);

  /** The profile as the form shows it now: the body of the PUT. */
  function currentDraft(): ProfileDraft {
    return {
      businessSummary: summary, services: fromLines(services), targetAudience: audience, toneOfVoice: tone,
      sellingPoints: fromLines(points), brandColors: colors, brandFonts: fromLines(fonts),
      logoAssetId: logoId, sourceNotes: notes, sourceUrls: fromLines(urls),
    };
  }

  /** Puts values into the form only; nothing is saved until the user presses save. */
  function applyDraft(patch: ProfileDraftPatch) {
    if (patch.businessSummary !== undefined) setSummary(patch.businessSummary);
    if (patch.services !== undefined) setServices(toLines(patch.services));
    if (patch.targetAudience !== undefined) setAudience(patch.targetAudience);
    if (patch.toneOfVoice !== undefined) setTone(patch.toneOfVoice);
    if (patch.sellingPoints !== undefined) setPoints(toLines(patch.sellingPoints));
    if (patch.brandColors !== undefined) setColors(patch.brandColors);
    if (patch.brandFonts !== undefined) setFonts(toLines(patch.brandFonts));
    if (patch.sourceUrls !== undefined) setUrls(toLines(patch.sourceUrls));
    if (patch.sourceNotes !== undefined) setNotes(patch.sourceNotes);
  }

  async function save() {
    setBusy(true);
    try {
      const d = await api<{ profile: CompanyProfileDto }>(`/api/website-builder/customers/${customerId}/profile`, {
        method: "PUT",
        json: currentDraft(),
      });
      setSavedAt(d.profile.updatedAt);
      toast.success("บันทึกข้อมูลบริษัทแล้ว");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("kind", "LOGO");
      form.set("customerId", customerId);
      const d = await api<{ asset: { id: string } }>("/api/website-builder/assets", { method: "POST", body: form });
      setLogoId(d.asset.id);
      toast.success("อัปโหลดโลโก้แล้ว กดบันทึกข้อมูลบริษัทเพื่อใช้งาน");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const setColor = (i: number, patch: Partial<BrandColor>) => setColors((cur) => cur.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <Panel
      title="Company Profile"
      subtitle={savedAt ? `บันทึกล่าสุด ${fmtDate(savedAt)}` : "ยังไม่เคยบันทึก"}
      actions={<Button disabled={busy} onClick={save}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึกข้อมูลบริษัท</Button>}
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Segmented<ProfileMode> ariaLabel="วิธีเพิ่มข้อมูลบริษัท" options={MODE_OPTIONS} value={mode} onChange={setMode} />
          <p className="text-xs text-gray-500">{MODE_HELP[mode]}</p>
        </div>
        <div hidden={mode === "manual"}>
          <ProfileSourcesPanel
            customerId={customerId}
            website={website}
            mode={mode === "ai" ? "ai" : "import"}
            getCurrent={currentDraft}
            onApply={applyDraft}
          />
        </div>
        <Field label="สรุปธุรกิจ" htmlFor="wb-p-summary">
          <Textarea id="wb-p-summary" rows={5} value={summary} maxLength={8000} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="บริการ" hint="หนึ่งบรรทัดต่อหนึ่งรายการ (สูงสุด 30)" htmlFor="wb-p-services">
            <Textarea id="wb-p-services" rows={4} value={services} onChange={(e) => setServices(e.target.value)} />
          </Field>
          <Field label="จุดขาย" hint="หนึ่งบรรทัดต่อหนึ่งรายการ (สูงสุด 30)" htmlFor="wb-p-points">
            <Textarea id="wb-p-points" rows={4} value={points} onChange={(e) => setPoints(e.target.value)} />
          </Field>
          <Field label="กลุ่มเป้าหมาย" htmlFor="wb-p-aud">
            <Textarea id="wb-p-aud" rows={3} value={audience} maxLength={5000} onChange={(e) => setAudience(e.target.value)} />
          </Field>
          <Field label="น้ำเสียงแบรนด์" htmlFor="wb-p-tone">
            <Textarea id="wb-p-tone" rows={3} value={tone} maxLength={5000} onChange={(e) => setTone(e.target.value)} />
          </Field>
        </div>

        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-brand-navy">สีแบรนด์</span>
            <Button type="button" variant="outline" size="sm" disabled={colors.length >= 30} onClick={() => setColors((c) => [...c, { name: "", value: "" }])}>
              <Plus className="mr-1 h-4 w-4" />เพิ่มสี
            </Button>
          </div>
          {colors.length === 0 ? <p className="text-xs text-gray-500">ยังไม่มีสีแบรนด์</p> : null}
          {colors.map((c, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <Input aria-label="ชื่อสี" placeholder="ชื่อสี เช่น สีหลัก" value={c.name} maxLength={60} onChange={(e) => setColor(i, { name: e.target.value })} />
              <Input aria-label="รหัสสี" placeholder="รหัสสี (HEX)" value={c.value} maxLength={40} onChange={(e) => setColor(i, { value: e.target.value })} />
              <Button type="button" variant="ghost" size="icon" aria-label="ลบสีนี้" onClick={() => setColors((cur) => cur.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ฟอนต์แบรนด์" hint="หนึ่งบรรทัดต่อหนึ่งฟอนต์" htmlFor="wb-p-fonts">
            <Textarea id="wb-p-fonts" rows={3} value={fonts} onChange={(e) => setFonts(e.target.value)} />
          </Field>
          <Field label="โลโก้" hint="PNG, JPEG, WebP หรือ GIF ไม่เกิน 4 MB">
            <div className="flex items-center gap-3">
              {logoId ? (
                <img src={`/api/website-builder/assets/${logoId}`} alt="โลโก้ลูกค้า" className="h-16 w-16 rounded-2xl border border-gray-200 bg-white object-contain" />
              ) : (
                <EntityAvatar label="โลโก้" size={64} />
              )}
              <div className="grid gap-2">
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
                <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
                  {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}อัปโหลดโลโก้
                </Button>
                {logoId ? <Button type="button" variant="ghost" size="sm" onClick={() => setLogoId(null)}>เอาโลโก้ออก</Button> : null}
              </div>
            </div>
          </Field>
        </div>

        <Field label="URL แหล่งข้อมูล" hint="หนึ่งบรรทัดต่อหนึ่ง URL เช่น เว็บเดิม เพจโซเชียล" htmlFor="wb-p-urls">
          <Textarea id="wb-p-urls" rows={3} value={urls} onChange={(e) => setUrls(e.target.value)} />
        </Field>
        <Field label="บันทึกแหล่งข้อมูล" hint="วางข้อมูลที่ได้จากลูกค้า เช่น โบรชัวร์ โปรไฟล์บริษัท" htmlFor="wb-p-notes">
          <Textarea id="wb-p-notes" rows={8} value={notes} maxLength={60000} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Panel>
  );
}
