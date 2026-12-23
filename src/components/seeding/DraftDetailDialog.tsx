"use client";

/**
 * Seeding: one Lemon8 post. Left: its pictures (preview, cover, download, delete, draw, upload). Right: the text
 * and the work fields. Mount it with key={draft.id}. The draft prop is the live copy from useLemon8; the text boxes
 * keep their own state, set once when the dialog opens. Paid work (drawing) starts only from the draw buttons.
 */
import { useRef, useState } from "react";
import { Copy, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fileToDownscaledDataUrl } from "@/lib/imageDownscale";
import { cn } from "@/lib/utils";
import {
  DRAFT_STATUS_LABEL,
  IMAGE_EST_USD,
  LEMON8_MAX_IMAGES,
  MAX_IMAGE_IDEA,
  MAX_IMAGE_TEXT,
  WORK_STATUSES,
  draftText,
  type DraftDTO,
  type WorkStatus,
} from "@/lib/seeding/types";
import { ConfirmDialog, Field, SD_API, fmtDateTime, selectCls, thb } from "./shared";
import type { DraftPatch, Lemon8Jobs } from "./useLemon8";

const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_TITLE = 80;

/** Same cleaning the server does: split on space or comma, add the #. Used to tell whether the box changed. */
function tagList(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const tag = t.startsWith("#") ? t : `#${t}`;
    if (tag.length > 1 && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export default function DraftDetailDialog({ draft, lemon8, aiReady, onClose }: {
  draft: DraftDTO;
  lemon8: Lemon8Jobs;
  aiReady: boolean;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(draft.title);
  const [body, setBody] = useState(draft.body);
  const [tags, setTags] = useState(draft.hashtags.join(" "));
  const [assignee, setAssignee] = useState(draft.assignee ?? "");
  const [note, setNote] = useState(draft.note ?? "");
  const [saving, setSaving] = useState(false);

  const [picked, setPicked] = useState<string | null>(draft.imageIds[0] ?? null);
  const [idea, setIdea] = useState("");
  const [withText, setWithText] = useState(true);
  const [text, setText] = useState("");
  const [asCover, setAsCover] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmImage, setConfirmImage] = useState(false);
  const [confirmPost, setConfirmPost] = useState(false);
  const [removing, setRemoving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const imageIds = draft.imageIds;
  const shownId = picked && imageIds.includes(picked) ? picked : imageIds[0] ?? null;
  const busyPic = lemon8.busyImages.has(draft.id) || draft.imageStatus === "running";
  const full = imageIds.length >= LEMON8_MAX_IMAGES;
  const aiTitle = aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY";
  const drawDisabled = !aiReady || busyPic || uploading || full;
  const drawTitle = !aiReady ? aiTitle : full ? `โพสต์นี้มีรูปครบ ${LEMON8_MAX_IMAGES} รูปแล้ว` : undefined;

  const baseTags = draft.hashtags.join(" ");
  const titleChanged = title !== draft.title;
  const bodyChanged = body !== draft.body;
  const tagsChanged = tagList(tags).join(" ") !== baseTags;
  const dirty = titleChanged || bodyChanged || tagsChanged;

  async function saveText() {
    if (!dirty || saving) return;
    const p: DraftPatch = {};
    if (titleChanged) p.title = title.trim();
    if (bodyChanged) p.body = body;
    if (tagsChanged) p.hashtags = tags;
    setSaving(true);
    try {
      if (await lemon8.patch(draft.id, p)) toast.success("บันทึกแล้ว");
    } finally {
      setSaving(false);
    }
  }

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(draftText({ title, body, hashtags: tagList(tags) }));
      toast.success("คัดลอกทั้งโพสต์แล้ว");
    } catch {
      toast.error("คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง");
    }
  }

  async function uploadPicture(file: File | undefined) {
    if (!file || uploading || busyPic) return;
    if (!PICTURE_TYPES.includes(file.type)) {
      toast.error("รูปต้องเป็นไฟล์ PNG, JPG หรือ WebP");
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await fileToDownscaledDataUrl(file, 1600);
      if (await lemon8.upload(draft.id, dataUrl, asCover)) toast.success("ใส่รูปแล้ว");
    } catch (e) {
      toast.error(`อัปโหลดรูปไม่สำเร็จ ${e instanceof Error ? e.message : ""}`.trim());
    } finally {
      setUploading(false);
    }
  }

  async function dropImage() {
    if (!shownId) return;
    setRemoving(true);
    try {
      await lemon8.removeImage(draft.id, shownId);
    } finally {
      setRemoving(false);
      setConfirmImage(false);
    }
  }

  async function dropPost() {
    setRemoving(true);
    try {
      if (await lemon8.remove(draft.id)) onClose();
    } finally {
      setRemoving(false);
      setConfirmPost(false);
    }
  }

  const pictureBtnOff = busyPic || uploading || removing;

  return (
    <>
      <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
        <DialogContent className="grid-cols-1 max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">{draft.title}</DialogTitle>
            <DialogDescription className="sr-only">แก้ข้อความ จัดการรูป และสถานะของโพสต์ Lemon8</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            {/* Left: pictures */}
            <div className="grid grid-cols-1 content-start gap-3">
              <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl border border-gray-200">
                {shownId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={shownId} src={`${SD_API}/images/${shownId}`} alt="รูปของโพสต์" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-amber-100 to-lime-100 p-4">
                    <span className="line-clamp-6 text-center text-xl font-bold text-gray-800 [overflow-wrap:anywhere]">{title || draft.title}</span>
                  </div>
                )}
                {busyPic ? (
                  <div className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/40 text-sm font-medium text-white">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    กำลังสร้างรูป
                  </div>
                ) : null}
              </div>

              {imageIds.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {imageIds.map((id, i) => (
                    <li key={id}>
                      <button
                        type="button"
                        aria-label={i === 0 ? "รูปปก" : `รูปที่ ${i + 1}`}
                        onClick={() => setPicked(id)}
                        className={cn(
                          "relative block h-16 w-12 overflow-hidden rounded-lg border-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          id === shownId ? "border-emerald-400" : "border-gray-200",
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`${SD_API}/images/${id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
                        {i === 0 ? <span className="absolute inset-x-0 bottom-0 bg-black/60 text-center text-[10px] text-white">ปก</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              {shownId ? (
                <div className="flex flex-wrap gap-1.5">
                  {shownId !== imageIds[0] ? (
                    <Button type="button" size="sm" variant="outline" disabled={pictureBtnOff} onClick={() => void lemon8.setCover(draft.id, shownId)}>ตั้งเป็นปก</Button>
                  ) : null}
                  <a href={`${SD_API}/images/${shownId}?download=1`} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>ดาวน์โหลด</a>
                  <Button type="button" size="sm" variant="outline" disabled={pictureBtnOff} onClick={() => setConfirmImage(true)}>ลบรูป</Button>
                </div>
              ) : null}

              <section className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 p-3">
                <h3 className="text-sm font-semibold text-brand-navy">สร้างรูปใหม่</h3>
                {draft.imagePlan.length > 0 ? (
                  <div className="grid grid-cols-1 gap-1.5">
                    <p className="text-xs font-medium text-gray-700">แผนรูปจาก AI</p>
                    <ul className="grid grid-cols-1 gap-1.5">
                      {draft.imagePlan.map((p, i) => (
                        <li key={i} className="flex items-start justify-between gap-2 rounded-lg bg-gray-50 p-2 text-xs">
                          <span className="min-w-0 text-gray-700 [overflow-wrap:anywhere]">
                            {i + 1}. {p.idea}{p.text ? ` (ข้อความ ${p.text})` : ""}
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 px-2 text-xs"
                            disabled={drawDisabled}
                            title={drawTitle}
                            onClick={() => lemon8.draw(draft.id, [{ index: i, withText }])}
                          >
                            วาดรูปนี้
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <Field label="รูปที่อยากได้" htmlFor="l8d-idea" hint={`${idea.length}/${MAX_IMAGE_IDEA}`}>
                  <Input
                    id="l8d-idea"
                    value={idea}
                    maxLength={MAX_IMAGE_IDEA}
                    placeholder="อยากได้รูปอะไร เว้นว่าง = ใช้แผนรูปของ AI"
                    onChange={(e) => setIdea(e.target.value)}
                  />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={withText} onChange={(e) => setWithText(e.target.checked)} />
                  มีข้อความบนรูป
                </label>
                {withText ? (
                  <Input
                    aria-label="ข้อความบนรูป"
                    value={text}
                    maxLength={MAX_IMAGE_TEXT}
                    placeholder="ข้อความบนรูป เว้นว่าง = AI คิดให้"
                    onChange={(e) => setText(e.target.value)}
                  />
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={drawDisabled}
                    title={drawTitle}
                    onClick={() => lemon8.draw(draft.id, [{ idea: idea.trim() || undefined, text: withText ? text.trim() || undefined : undefined, withText }])}
                  >
                    {busyPic ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                    สร้างรูป
                  </Button>
                  <span className="text-xs text-gray-500">ประมาณ {thb(IMAGE_EST_USD)} ต่อรูป · ขนาด 3:4 (1080×1440)</span>
                </div>
                {draft.imageStatus === "failed" && draft.imageError ? (
                  <p className="text-xs text-red-600 [overflow-wrap:anywhere]">สร้างรูปไม่สำเร็จ {draft.imageError}</p>
                ) : null}
              </section>

              <section className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busyPic || uploading || full} title={full ? `โพสต์นี้มีรูปครบ ${LEMON8_MAX_IMAGES} รูปแล้ว` : "ใช้รูปของเราเอง ไม่มีค่าใช้จ่าย"} onClick={() => fileInput.current?.click()}>
                    {uploading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
                    อัปโหลดรูปเอง
                  </Button>
                  <span className="text-xs text-gray-500">ไม่มีค่าใช้จ่าย</span>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={asCover} onChange={(e) => setAsCover(e.target.checked)} />
                  ใช้เป็นปก
                </label>
                <input
                  ref={fileInput}
                  type="file"
                  accept={PICTURE_TYPES.join(",")}
                  aria-label="ไฟล์รูปของโพสต์"
                  className="hidden"
                  onChange={(e) => { void uploadPicture(e.target.files?.[0]); e.target.value = ""; }}
                />
              </section>
            </div>

            {/* Right: text and work fields */}
            <div className="grid grid-cols-1 content-start gap-4">
              <Field label="หัวข้อ" htmlFor="l8d-title" hint={`${title.length}/${MAX_TITLE}`}>
                <Input id="l8d-title" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              {draft.titleOptions.length > 1 ? (
                <div className="grid grid-cols-1 gap-1">
                  <p className="text-xs font-medium text-gray-700">หัวข้อที่แนะนำ</p>
                  <div className="flex flex-wrap gap-1.5">
                    {draft.titleOptions.map((t, i) => (
                      <button
                        key={`${i}-${t}`}
                        type="button"
                        onClick={() => setTitle(t)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-left text-xs [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          t === title ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-gray-200 bg-white/80 text-gray-700 hover:bg-gray-50",
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <Field label="เนื้อหา" htmlFor="l8d-body" hint={`${body.length} ตัวอักษร`}>
                <Textarea id="l8d-body" rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
              </Field>

              <Field label="แฮชแท็ก" htmlFor="l8d-tags" hint="เว้นวรรคคั่น ระบบเติม # ให้">
                <Input id="l8d-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
              </Field>

              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void saveText()}>
                  {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                  บันทึกข้อความ
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void copyAll()}>
                  <Copy className="mr-1.5 h-3.5 w-3.5" />คัดลอกทั้งโพสต์
                </Button>
              </div>

              <section className="grid grid-cols-1 gap-3 rounded-xl border border-gray-200 p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="สถานะ" htmlFor="l8d-status">
                    <select
                      id="l8d-status"
                      value={draft.workStatus}
                      className={cn(selectCls, "h-9")}
                      onChange={(e) => void lemon8.patch(draft.id, { workStatus: e.target.value as WorkStatus })}
                    >
                      {WORK_STATUSES.map((w) => <option key={w} value={w}>{DRAFT_STATUS_LABEL[w]}</option>)}
                    </select>
                  </Field>
                  <Field label="ผู้รับผิดชอบ" htmlFor="l8d-assignee">
                    <Input
                      id="l8d-assignee"
                      value={assignee}
                      maxLength={80}
                      onChange={(e) => setAssignee(e.target.value)}
                      onBlur={() => {
                        const v = assignee.trim();
                        if (v !== (draft.assignee ?? "")) void lemon8.patch(draft.id, { assignee: v });
                      }}
                    />
                  </Field>
                </div>
                <Field label="หมายเหตุ" htmlFor="l8d-note">
                  <Textarea
                    id="l8d-note"
                    rows={2}
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                    onBlur={() => {
                      const v = note.trim();
                      if (v !== (draft.note ?? "")) void lemon8.patch(draft.id, { note: v });
                    }}
                  />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={draft.selected} onChange={(e) => void lemon8.patch(draft.id, { selected: e.target.checked })} />
                  ติ๊กเพื่อส่งออก
                </label>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3 text-xs text-gray-500">
                <div className="grid grid-cols-1 gap-0.5">
                  <span className="[overflow-wrap:anywhere]">Keyword {draft.keyword}</span>
                  <span>สร้างเมื่อ {fmtDateTime(draft.createdAt)} · ค่าใช้จ่าย {thb(draft.costUsd)}</span>
                </div>
                <Button type="button" size="sm" variant="outline" className="text-red-600 hover:text-red-700" disabled={removing} onClick={() => setConfirmPost(true)}>ลบโพสต์นี้</Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmImage}
        onOpenChange={setConfirmImage}
        title="ลบรูปนี้"
        description="รูปนี้จะถูกลบออกจากโพสต์ ย้อนกลับไม่ได้"
        confirmLabel="ลบรูป"
        busy={removing}
        onConfirm={() => void dropImage()}
      />
      <ConfirmDialog
        open={confirmPost}
        onOpenChange={setConfirmPost}
        title="ลบโพสต์นี้"
        description="โพสต์นี้และรูปทั้งหมดของโพสต์จะถูกลบ ย้อนกลับไม่ได้"
        confirmLabel="ลบโพสต์"
        busy={removing}
        onConfirm={() => void dropPost()}
      />
    </>
  );
}
