"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Eye, EyeOff, FilePlus2, Home, LayoutTemplate, Loader2, Pencil, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Chip, EmptyState, Panel, type ChipTone } from "@/components/ds";
import { orderPages } from "@/lib/website-builder/site-nav";
import type { PageDto, PageStatus } from "@/lib/website-builder/pages-types";
import { ConfirmDialog, Field, api, errMsg, fmtDate } from "../shared";
import GenerateSiteDialog from "./GenerateSiteDialog";
import { notifyProgress } from "../ProjectFlowFrame";

const STATUS_LABEL: Record<PageStatus, string> = { DRAFT: "ฉบับร่าง", READY: "พร้อมใช้", PUBLISHED: "เผยแพร่แล้ว" };
const STATUS_TONE: Record<PageStatus, ChipTone> = { DRAFT: "muted", READY: "info", PUBLISHED: "ok" };

export default function ProjectPagesPanel({ projectId, locked, initialPages }: {
  projectId: string;
  locked: boolean;
  initialPages: PageDto[];
}) {
  const router = useRouter();
  const [pages, setPages] = useState<PageDto[]>(initialPages);
  const [busy, setBusy] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ title: "", slug: "" });
  const [editTarget, setEditTarget] = useState<PageDto | null>(null);
  const [editForm, setEditForm] = useState({ title: "", slug: "" });
  const [deleteTarget, setDeleteTarget] = useState<PageDto | null>(null);

  useEffect(() => {
    setPages(initialPages);
  }, [initialPages]);

  const ordered = orderPages(pages);
  const base = `/api/website-builder/projects/${projectId}/pages`;

  async function reload() {
    try {
      const d = await api<{ pages: PageDto[] }>(base);
      setPages(d.pages);
    } catch (e) {
      toast.error(errMsg(e, "โหลดรายการหน้าไม่สำเร็จ"));
    }
    router.refresh();
  }

  /** Runs one change, then reloads the list. Shows the Thai error and reloads anyway when it fails. */
  async function run(action: () => Promise<unknown>, okMsg?: string): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      if (okMsg) toast.success(okMsg);
      await reload();
      notifyProgress();
      return true;
    } catch (e) {
      toast.error(errMsg(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const patchPage = (id: string, json: Record<string, unknown>) =>
    api(`/api/website-builder/pages/${id}`, { method: "PATCH", json });

  function move(index: number, delta: -1 | 1) {
    const next = ordered.slice();
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const moved = next[index];
    next[index] = next[target];
    next[target] = moved;
    // Every page gets the position it now has, so equal or gappy sortOrders never block a move.
    const changes = next.map((p, i) => ({ p, i })).filter((x) => x.p.sortOrder !== x.i);
    void run(() => Promise.all(changes.map((x) => patchPage(x.p.id, { sortOrder: x.i }))));
  }

  function toggleMenu(p: PageDto) {
    const settings = { ...p.settings, hideFromMenu: p.settings.hideFromMenu === true ? false : true };
    void run(() => patchPage(p.id, { settings }), p.settings.hideFromMenu === true ? "แสดงหน้านี้ในเมนูแล้ว" : "ซ่อนหน้านี้จากเมนูแล้ว");
  }

  async function submitAdd() {
    if (!addForm.title.trim() || !addForm.slug.trim()) { toast.error("กรุณาระบุชื่อหน้าและ slug"); return; }
    const ok = await run(() => api(base, { method: "POST", json: { title: addForm.title, slug: addForm.slug } }), "เพิ่มหน้าเปล่าแล้ว");
    if (ok) { setAddOpen(false); setAddForm({ title: "", slug: "" }); }
  }

  async function submitEdit() {
    if (!editTarget) return;
    if (!editForm.title.trim() || !editForm.slug.trim()) { toast.error("กรุณาระบุชื่อหน้าและ slug"); return; }
    const ok = await run(() => patchPage(editTarget.id, { title: editForm.title, slug: editForm.slug }), "บันทึกชื่อหน้าแล้ว");
    if (ok) setEditTarget(null);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    const ok = await run(() => api(`/api/website-builder/pages/${id}`, { method: "DELETE" }), "ลบหน้าแล้ว");
    if (ok) setDeleteTarget(null);
  }

  return (
    <Panel
      title="หน้าของเว็บไซต์"
      subtitle={ordered.length ? `${ordered.length} หน้า เรียงตามลำดับเมนู` : "ยังไม่มีหน้า"}
      actions={
        <>
          <Button variant="outline" size="sm" disabled={locked || busy} onClick={() => setAddOpen(true)}>
            <FilePlus2 className="mr-1.5 h-4 w-4" />เพิ่มหน้าเปล่า
          </Button>
          <Button variant="outline" size="sm" disabled={locked || busy} onClick={() => setGenOpen(true)}>
            <LayoutTemplate className="mr-1.5 h-4 w-4" />สร้างจากโครงสำเร็จรูป (ไม่ใช้ AI)
          </Button>
          {locked ? (
            <Button size="sm" disabled><Sparkles className="mr-1.5 h-4 w-4" />ให้ AI สร้างเว็บ</Button>
          ) : (
            <Button asChild size="sm">
              <Link href={`/website-builder/projects/${projectId}/build`}><Sparkles className="mr-1.5 h-4 w-4" />ให้ AI สร้างเว็บ</Link>
            </Button>
          )}
        </>
      }
    >
      {locked ? <p className="mb-3 text-xs text-gray-500">โปรเจกต์นี้ถูกล็อก แก้ไขหน้าไม่ได้</p> : null}
      {ordered.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-6 w-6" />}
          title="ยังไม่มีหน้าในโปรเจกต์นี้"
          description={
            <>
              เลือกทิศทางดีไซน์ก่อน แล้วกด ให้ AI สร้างเว็บ เพื่อให้ระบบสร้างทุกหน้าให้ หรือเพิ่มหน้าเปล่าเอง
            </>
          }
        />
      ) : (
        <ul className="grid gap-2">
          {ordered.map((p, i) => {
            const hidden = p.settings.hideFromMenu === true;
            const prevIsHome = i > 0 && ordered[i - 1].isHome;
            const canUp = !p.isHome && i > 0 && !prevIsHome;
            const canDown = !p.isHome && i < ordered.length - 1;
            return (
              <li key={p.id} className="rounded-2xl border border-gray-200 bg-white/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {p.isHome ? <Chip tone="info"><Home className="mr-1 inline h-3 w-3" />หน้าแรก</Chip> : null}
                    <span className="truncate text-sm font-medium text-brand-navy">{p.title}</span>
                    <span className="font-mono text-xs text-gray-500">/{p.slug}</span>
                    <Chip tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Chip>
                    {hidden ? <Chip tone="muted">ซ่อนจากเมนู</Chip> : null}
                    <span className="text-xs text-gray-500">อัปเดต {fmtDate(p.updatedAt)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button asChild size="sm"><Link href={`/website-builder/projects/${projectId}/pages/${p.id}`}>แก้ไข</Link></Button>
                    <Button asChild size="sm" variant="outline"><Link href={`/website-builder/projects/${projectId}/pages/${p.id}/handoff`}>Figma / Stitch</Link></Button>
                    <Button asChild size="sm" variant="outline">
                      <a href={`/api/website-builder/pages/${p.id}/canvas?mode=view`} target="_blank" rel="noopener noreferrer">ดูตัวอย่าง</a>
                    </Button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Button variant="ghost" size="sm" disabled={locked || busy} onClick={() => { setEditTarget(p); setEditForm({ title: p.title, slug: p.slug }); }}>
                    <Pencil className="mr-1 h-3.5 w-3.5" />ชื่อ / slug
                  </Button>
                  <Button variant="ghost" size="sm" disabled={locked || busy || p.isHome} onClick={() => void run(() => patchPage(p.id, { isHome: true }), "ตั้งเป็นหน้าแรกแล้ว")}>
                    <Home className="mr-1 h-3.5 w-3.5" />ตั้งเป็นหน้าแรก
                  </Button>
                  <Button variant="ghost" size="sm" disabled={locked || busy || !canUp} aria-label="เลื่อนขึ้น" onClick={() => move(i, -1)}>
                    <ArrowUp className="mr-1 h-3.5 w-3.5" />ขึ้น
                  </Button>
                  <Button variant="ghost" size="sm" disabled={locked || busy || !canDown} aria-label="เลื่อนลง" onClick={() => move(i, 1)}>
                    <ArrowDown className="mr-1 h-3.5 w-3.5" />ลง
                  </Button>
                  <Button variant="ghost" size="sm" disabled={locked || busy} onClick={() => toggleMenu(p)}>
                    {hidden ? <Eye className="mr-1 h-3.5 w-3.5" /> : <EyeOff className="mr-1 h-3.5 w-3.5" />}
                    {hidden ? "แสดงในเมนู" : "ซ่อนจากเมนู"}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={locked || busy} onClick={() => setDeleteTarget(p)}>
                    <Trash2 className="mr-1 h-3.5 w-3.5" />ลบ
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <GenerateSiteDialog projectId={projectId} open={genOpen} onOpenChange={setGenOpen} onDone={() => void reload()} />

      <Dialog open={addOpen} onOpenChange={(v) => { if (!busy) setAddOpen(v); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>เพิ่มหน้าเปล่า</DialogTitle>
            <DialogDescription>สร้างหน้าที่ยังไม่มีเนื้อหา แล้วไปแก้ไขในตัวแก้ไขหน้า</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="ชื่อหน้า *" htmlFor="wb-pg-add-title"><Input id="wb-pg-add-title" value={addForm.title} maxLength={120} onChange={(e) => setAddForm((f) => ({ ...f, title: e.target.value }))} /></Field>
            <Field label="slug *" htmlFor="wb-pg-add-slug" hint="ตัวอักษร ตัวเลข และ - เท่านั้น เช่น about-us"><Input id="wb-pg-add-slug" value={addForm.slug} maxLength={120} onChange={(e) => setAddForm((f) => ({ ...f, slug: e.target.value }))} /></Field>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAddOpen(false)}>ยกเลิก</Button>
            <Button type="button" disabled={busy} onClick={submitAdd}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}เพิ่มหน้า
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editTarget !== null} onOpenChange={(v) => { if (!busy && !v) setEditTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>แก้ชื่อและ slug ของหน้า</DialogTitle>
            <DialogDescription>เปลี่ยน slug แล้วลิงก์เดิมที่อ้างด้วย slug จะไม่ทำงาน</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <Field label="ชื่อหน้า *" htmlFor="wb-pg-edit-title"><Input id="wb-pg-edit-title" value={editForm.title} maxLength={120} onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))} /></Field>
            <Field label="slug *" htmlFor="wb-pg-edit-slug"><Input id="wb-pg-edit-slug" value={editForm.slug} maxLength={120} onChange={(e) => setEditForm((f) => ({ ...f, slug: e.target.value }))} /></Field>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setEditTarget(null)}>ยกเลิก</Button>
            <Button type="button" disabled={busy} onClick={submitEdit}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}บันทึก
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(v) => { if (!v) setDeleteTarget(null); }}
        title="ลบหน้านี้?"
        description={deleteTarget ? `หน้า "${deleteTarget.title}" และประวัติเวอร์ชันของหน้าจะถูกลบถาวร กู้คืนไม่ได้` : ""}
        confirmLabel="ลบหน้า"
        busy={busy}
        onConfirm={() => void confirmDelete()}
      />
    </Panel>
  );
}
