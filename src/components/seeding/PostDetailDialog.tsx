"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ds";
import { fileToDownscaledDataUrl } from "@/lib/imageDownscale";
import { cn } from "@/lib/utils";
import {
  DEFAULT_IMAGE_STYLE,
  IMAGE_EST_USD,
  MAX_FINAL_REPLY,
  MAX_IMAGE_IDEA,
  PLATFORM_LABEL,
  REPLY_EST_USD,
  REPLY_TONE_LABEL,
  type CommentDTO,
  type ImageStyle,
  type PostDetail,
  type PostDTO,
  type ReplyAdvice,
} from "@/lib/seeding/types";
import { copyReplyAndOpen } from "./copyReply";
import { bestRank, isSafeHttpUrl, replyText } from "./filters";
import { ConfirmDialog, Field, LoadError, LoadingBlock, SD_API, api, errMsg, thb, useApiData } from "./shared";
import ImageDrawing from "./ImageDrawing";
import ImageStylePicker from "./ImageStylePicker";
import MentionBlock from "./MentionBlock";
import ReadCommentsBox from "./ReadCommentsBox";
import type { PaidJobs } from "./usePaidJobs";

const MAX_COMMENTS_SHOWN = 100;
const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"];

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("คัดลอกแล้ว");
  } catch {
    toast.error("คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง");
  }
}

function CommentList({ comments }: { comments: CommentDTO[] }) {
  const [onlyBrand, setOnlyBrand] = useState(false);
  const list = (onlyBrand ? comments.filter((c) => c.mentions.length > 0) : comments).slice(0, MAX_COMMENTS_SHOWN);
  return (
    <section>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-brand-navy">comment ({comments.length})</h3>
        <label className="flex items-center gap-1.5 text-xs text-gray-600">
          <input type="checkbox" className="h-4 w-4" checked={onlyBrand} onChange={(e) => setOnlyBrand(e.target.checked)} />
          เฉพาะที่พูดถึงแบรนด์
        </label>
      </div>
      {list.length === 0 ? (
        <p className="text-xs text-gray-500">{comments.length === 0 ? "ยังไม่มี comment" : "ไม่มี comment ที่พูดถึงแบรนด์"}</p>
      ) : (
        <ul className="grid grid-cols-1 max-h-96 gap-1.5 overflow-y-auto pr-1">
          {list.map((c) => (
            <li
              key={c.id}
              className={cn(
                "rounded-lg border border-gray-200 bg-white/70 p-2 text-sm",
                c.isReply && "ml-5",
                c.mentions.length > 0 && "border-l-4 border-l-amber-400",
              )}
            >
              <p className="whitespace-pre-wrap break-words">{c.text}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-500">
                {c.isReply ? <span>ตอบกลับ</span> : null}
                {c.likes != null ? <span className="tabular-nums">ถูกใจ {c.likes}</span> : null}
                {c.mentions.map((m) => <Chip key={m} tone="info">{m}</Chip>)}
                {c.promo ? <Chip tone="warn">มีลิงก์หรือช่องทางขาย</Chip> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReplyAdviceView({ reply, onUse, busy }: { reply: ReplyAdvice; onUse: (text: string) => void; busy: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-3">
      {!reply.usedComments ? (
        <p className="rounded-lg bg-gray-100 p-2 text-xs text-gray-600">คำแนะนำนี้เขียนจากหัวข้อโพสต์อย่างเดียว ยังไม่ได้อ่าน comment อ่าน comment แล้วกด เขียนใหม่ จะได้คำแนะนำที่ตรงกว่า</p>
      ) : null}
      <div className="text-sm">
        <p className="whitespace-pre-wrap break-words">{reply.summary}</p>
        {reply.competitorNote ? <p className="mt-1 whitespace-pre-wrap break-words text-gray-600">{reply.competitorNote}</p> : null}
        {reply.approach ? <p className="mt-1 whitespace-pre-wrap break-words"><span className="font-medium">แนวทาง </span>{reply.approach}</p> : null}
      </div>
      {reply.cautions.length > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900">
          <div className="mb-0.5 font-medium">ข้อควรระวัง</div>
          <ul className="list-disc pl-4">{reply.cautions.map((c, i) => <li key={i} className="break-words">{c}</li>)}</ul>
        </div>
      ) : null}
      <ul className="grid grid-cols-1 gap-2">
        {reply.variants.map((v, i) => (
          <li key={i} className="rounded-xl border border-gray-200 bg-white/80 p-3">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-brand-navy">{REPLY_TONE_LABEL[v.tone]}</span>
              {i === reply.recommended ? <Chip tone="ok">แนะนำ</Chip> : null}
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{v.text}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button type="button" size="sm" disabled={busy} onClick={() => onUse(v.text)}>ใช้ข้อความนี้</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void copyText(v.text)}>
                <Copy className="mr-1.5 h-3.5 w-3.5" />คัดลอก
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The detail of one post: its comments, who is named, the recommended reply, the text to post and the picture.
 * Mount it with key={postId}. It only loads data when opened; paid work starts only from the buttons inside.
 */
export default function PostDetailDialog({ projectId, postId, post, aiReady, apifyReady, hasLinks, jobs, onClose, onChanged }: {
  projectId: string;
  postId: string;
  /** The row from the list (kept fresh by polling). */
  post: PostDTO | undefined;
  aiReady: boolean;
  apifyReady: boolean;
  /** True when the project has pages of our website a reply may link to. */
  hasLinks: boolean;
  jobs: PaidJobs;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { data, error, loading, reload } = useApiData<PostDetail>(`${SD_API}/posts/${postId}`);
  const p = post ?? data?.post;

  // Load again when a job finished (the list row changed).
  const trigger = p ? `${p.commentReadAt}|${p.replyStatus}|${p.imageStatus}|${p.imageId}` : "";
  const lastTrigger = useRef(trigger);
  useEffect(() => {
    if (lastTrigger.current === trigger) return;
    lastTrigger.current = trigger;
    void reload();
  }, [trigger, reload]);

  // null = not editing, show what the server has. A reload never overwrites a draft.
  const [draft, setDraft] = useState<string | null>(null);
  const [idea, setIdea] = useState<string | null>(null);
  const [imageStyle, setImageStyle] = useState<ImageStyle>(DEFAULT_IMAGE_STYLE);
  const [imageText, setImageText] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const pictureInput = useRef<HTMLInputElement>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmNoImage, setConfirmNoImage] = useState(false);

  const saved = data?.post.finalReply ?? p?.finalReply ?? "";
  const finalText = draft ?? saved;
  const dirty = draft !== null && draft !== saved;
  const reply = data?.reply ?? null;
  const ideaText = idea ?? reply?.imageIdea ?? "";

  async function send(patch: { finalReply?: string; workStatus?: "todo" | "ready" }, done: string) {
    if (saving) return;
    setSaving(true);
    try {
      await api(`${SD_API}/projects/${projectId}/posts`, { method: "PATCH", json: { ids: [postId], ...patch } });
      await reload();
      // Anything typed while the save was running stays as a draft.
      const text = patch.finalReply;
      if (text !== undefined) setDraft((cur) => (cur === null || cur === text ? null : cur));
      onChanged();
      toast.success(done);
    } catch (e) {
      toast.error(`บันทึกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const save = (text: string) => send({ finalReply: text }, text.trim() ? "บันทึกข้อความที่จะใช้ตอบแล้ว" : "ล้างข้อความแล้ว");

  async function uploadPicture(file: File | undefined) {
    if (!file || uploading || saving) return;
    if (!PICTURE_TYPES.includes(file.type)) {
      toast.error("รูปต้องเป็นไฟล์ PNG, JPG หรือ WebP");
      return;
    }
    setUploading(true);
    try {
      const image = await fileToDownscaledDataUrl(file, 1600);
      await api(`${SD_API}/posts/${postId}/image`, { method: "PUT", json: { image } });
      await reload();
      onChanged();
      toast.success("ใส่รูปแล้ว");
    } catch (e) {
      toast.error(`อัปโหลดรูปไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setUploading(false);
    }
  }

  async function dropImage() {
    if (saving) return;
    setSaving(true);
    try {
      await api(`${SD_API}/posts/${postId}/image`, { method: "DELETE" });
      await reload();
      onChanged();
      toast.success("เอารูปออกแล้ว");
    } catch (e) {
      toast.error(`เอารูปออกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setSaving(false);
      setConfirmNoImage(false);
    }
  }

  function requestClose() {
    if (dirty) setConfirmClose(true);
    else onClose();
  }

  const link = p ? isSafeHttpUrl(p.url) : false;
  const best = p ? bestRank(p) : null;
  const busyR = !!p && (jobs.busyReplies.has(p.id) || p.replyStatus === "running");
  const busyI = !!p && (jobs.busyImages.has(p.id) || p.imageStatus === "running");
  const aiTitle = aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY";
  const imageNoSource = !reply && !ideaText.trim();
  const isReady = p?.workStatus === "ready";
  const isDone = p?.workStatus === "done";
  const chosenText = finalText.trim() ? finalText : p ? replyText(p) : "";

  return (
    <>
      <Dialog open onOpenChange={(v) => { if (!v) requestClose(); }}>
        <DialogContent className="grid-cols-1 max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="break-words pr-6">{p?.title ?? "โพสต์"}</DialogTitle>
            <DialogDescription className="sr-only">รายละเอียดโพสต์ comment คำแนะนำคำตอบ และรูป</DialogDescription>
          </DialogHeader>

          {!p && loading ? <LoadingBlock /> : null}
          {error && !data ? <LoadError message={error} onRetry={() => void reload()} /> : null}
          {error && data ? (
            <p className="text-xs text-red-600">
              โหลดข้อมูลล่าสุดไม่สำเร็จ ({error}) <button type="button" className="underline" onClick={() => void reload()}>ลองอีกครั้ง</button>
            </p>
          ) : null}

          {p ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Left: the post, who is named, the comments */}
              <div className="grid grid-cols-1 content-start gap-4">
                <section className="grid grid-cols-1 gap-1.5 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip tone="info">{PLATFORM_LABEL[p.platform]}</Chip>
                    {isReady ? <Chip tone="ok" dot>พร้อมตอบ</Chip> : null}
                    {isDone ? <Chip tone="muted" dot>ตอบแล้ว</Chip> : null}
                    <span className="text-xs text-gray-600">คะแนน {p.scoreProvisional ? "~" : ""}{p.score}{p.scoreProvisional ? " (เบื้องต้น ยังไม่ได้อ่าน comment)" : ""}</span>
                    {best != null ? <span className="text-xs text-gray-600">อันดับดีสุด {best}</span> : null}
                  </div>
                  {link ? (
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1 break-all text-brand-blue hover:underline">
                      {p.url}
                      <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
                    </a>
                  ) : <span className="break-all text-gray-600">{p.url}</span>}
                  {p.ranks.length > 0 ? (
                    <ul className="text-xs text-gray-600">
                      {p.ranks.map((r) => <li key={r.searchId}>{r.keyword} <span className="tabular-nums text-gray-500">#{r.rank}</span></li>)}
                    </ul>
                  ) : null}
                </section>

                <ReadCommentsBox post={p} apifyReady={apifyReady} jobs={jobs} />

                <MentionBlock mentions={data?.post.mentions ?? p.mentions} read={!!p.commentReadAt} />
                {data ? <CommentList comments={data.comments} /> : loading ? <LoadingBlock /> : null}
              </div>

              {/* Right: reply, text to post, picture */}
              <div className="grid grid-cols-1 content-start gap-4">
                <section className="grid grid-cols-1 gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-brand-navy">แนะนำคำตอบ</h3>
                    <Button type="button" size="sm" disabled={!aiReady || busyR} title={aiTitle} onClick={() => jobs.writeReplies([p.id])}>
                      {busyR ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                      {reply ? "เขียนใหม่" : "แนะนำคำตอบ"}
                    </Button>
                    <span className="text-xs text-gray-500">ราคาประมาณ {thb(REPLY_EST_USD)}</span>
                  </div>
                  {p.replyStatus === "failed" ? <p className="text-xs text-red-600">เขียนคำตอบไม่สำเร็จ {p.replyError ?? ""}</p> : null}
                  <p className="text-xs text-gray-500">ตอบอย่างเปิดเผยว่าเป็นทีมของแบรนด์เมื่อพูดถึงแบรนด์ และตรวจกฎของกลุ่มก่อนโพสต์</p>
                  {reply ? <ReplyAdviceView reply={reply} busy={saving} onUse={(t) => { setDraft(t); void save(t); }} /> : (
                    <p className="text-xs text-gray-500">{busyR ? "กำลังเขียนคำตอบ" : "ยังไม่มีคำแนะนำ"}</p>
                  )}
                </section>

                <section className="grid grid-cols-1 gap-1.5">
                  <Field
                    label="ข้อความที่จะใช้ตอบ"
                    htmlFor="sd-final-reply"
                    hint={finalText.trim() ? `${finalText.length}/${MAX_FINAL_REPLY}` : "ถ้าเว้นว่าง ตอนกดเลือกใช้จะเอาข้อความที่แนะนำ"}
                  >
                    <Textarea
                      id="sd-final-reply"
                      rows={6}
                      value={finalText}
                      maxLength={MAX_FINAL_REPLY}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void save(finalText)}>
                      {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}บันทึก
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={!finalText.trim()} onClick={() => void copyText(finalText)}>
                      <Copy className="mr-1.5 h-3.5 w-3.5" />คัดลอก
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!(finalText.trim() || replyText(p).trim())}
                      onClick={() => void copyReplyAndOpen(finalText.trim() ? finalText : replyText(p), p.url)}
                    >
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" />คัดลอก + เปิดโพสต์
                    </Button>
                  </div>
                  {p.replyLink ? (
                    <p className="truncate text-xs text-gray-600" title={p.replyLink}>ลิงก์ในคำตอบ: {p.replyLink.replace(/^https?:\/\//i, "")}</p>
                  ) : hasLinks && (finalText.trim() || replyText(p).trim()) ? (
                    <p className="text-xs text-amber-700">คำตอบนี้ยังไม่มีลิงก์เว็บเรา</p>
                  ) : null}
                </section>

                <section className="grid grid-cols-1 gap-2">
                  <h3 className="text-sm font-semibold text-brand-navy">รูปประกอบ</h3>
                  <ImageStylePicker idPrefix="sd-image" style={imageStyle} onStyle={setImageStyle} text={imageText} onText={setImageText} />
                  <Field label="ในรูปมีอะไร" htmlFor="sd-image-idea" hint={`${ideaText.length}/${MAX_IMAGE_IDEA}`}>
                    <Textarea id="sd-image-idea" rows={3} value={ideaText} maxLength={MAX_IMAGE_IDEA} onChange={(e) => setIdea(e.target.value)} />
                  </Field>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!aiReady || busyI || uploading || imageNoSource}
                      title={!aiReady ? aiTitle : imageNoSource ? "แนะนำคำตอบก่อน หรือพิมพ์ว่าในรูปมีอะไร" : undefined}
                      onClick={() => jobs.drawImages([p.id], { idea: ideaText.trim() || undefined, style: imageStyle, text: imageText.trim() || undefined })}
                    >
                      {busyI ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                      {p.imageId ? "สร้างใหม่" : "สร้างรูป"}
                    </Button>
                    <span className="text-xs text-gray-500">ราคาประมาณ {thb(IMAGE_EST_USD)}</span>
                    <Button type="button" size="sm" variant="outline" disabled={busyI || uploading || saving} title="ใช้รูปของเราเอง ไม่มีค่าใช้จ่าย" onClick={() => pictureInput.current?.click()}>
                      {uploading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
                      {p.imageId ? "อัปโหลดรูปแทน" : "อัปโหลดรูปเอง"}
                    </Button>
                    <input
                      ref={pictureInput}
                      type="file"
                      accept={PICTURE_TYPES.join(",")}
                      aria-label="ไฟล์รูปประกอบ"
                      className="hidden"
                      onChange={(e) => { void uploadPicture(e.target.files?.[0]); e.target.value = ""; }}
                    />
                  </div>
                  {p.imageStatus === "failed" ? <p className="text-xs text-red-600">สร้างรูปไม่สำเร็จ {p.imageError ?? ""}</p> : null}
                  {busyI && !p.imageId ? <ImageDrawing className="aspect-square w-full max-w-72 rounded-xl" /> : null}
                  {p.imageId ? (
                    <div className="grid justify-items-start gap-1.5">
                      <div className="relative overflow-hidden rounded-xl border border-gray-200">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img key={p.imageId} src={`${SD_API}/images/${p.imageId}`} alt="รูปประกอบคำตอบ" className="max-h-72 object-contain duration-700 animate-in fade-in-0 zoom-in-95" />
                        {busyI ? <ImageDrawing over className="absolute inset-0" /> : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <a href={`${SD_API}/images/${p.imageId}?download=1`} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>ดาวน์โหลดรูป</a>
                        <Button type="button" size="sm" variant="outline" disabled={saving || busyI || uploading} onClick={() => setConfirmNoImage(true)}>ไม่ใช้รูปนี้</Button>
                      </div>
                    </div>
                  ) : null}
                  <p className="text-xs text-gray-500">รูปที่ AI สร้างใช้ประกอบคำอธิบายเท่านั้น อย่าเขียนว่าเป็นรูปจากการใช้จริง ถ้าอัปโหลดรูปเอง ใช้รูปที่เรามีสิทธิ์ใช้</p>
                </section>
              </div>
            </div>
          ) : null}

          {p?.answerable ? (
            <div
              className={cn(
                "sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-6 py-3 text-sm",
                isReady ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-gray-200 bg-white text-gray-700",
              )}
            >
              <div className="min-w-0 flex-1 basis-64">
                <p className="flex items-center gap-1.5 font-medium">
                  {isReady ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden /> : null}
                  {isReady ? "พร้อมตอบ ส่งให้ทีมได้เลย" : isDone ? "ตอบแล้ว" : "ยังไม่ได้เลือก"}
                </p>
                <p className="text-xs">
                  {isReady || isDone
                    ? `ข้อความ${p.imageId ? "และรูปนี้" : " (ไม่มีรูป) "}ขึ้นในไฟล์ส่งออกแล้ว`
                    : chosenText.trim()
                      ? `จะใช้ข้อความในช่อง${finalText.trim() ? "ข้อความที่จะใช้ตอบ" : "ที่แนะนำ"} ${p.imageId ? "พร้อมรูปนี้" : "โดยไม่มีรูป"} ไฟล์ส่งออกจะว่างไว้จนกว่าจะกดเลือก`
                      : "ยังไม่มีข้อความตอบ กดแนะนำคำตอบ หรือพิมพ์เองก่อน"}
                </p>
              </div>
              {isReady ? (
                <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void send({ workStatus: "todo" }, "ยกเลิกการเลือกแล้ว")}>ยกเลิกการเลือก</Button>
              ) : isDone ? (
                <Button type="button" size="sm" variant="outline" disabled={saving || !chosenText.trim()} onClick={() => void send({ workStatus: "ready" }, "ย้ายกลับมาพร้อมตอบแล้ว")}>ย้ายกลับมาพร้อมตอบ</Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="bg-emerald-700 text-white hover:bg-emerald-800"
                  disabled={saving || busyI || uploading || !chosenText.trim()}
                  title={busyI ? "รอรูปสร้างเสร็จก่อน" : uploading ? "รออัปโหลดรูปเสร็จก่อน" : undefined}
                  onClick={() => void send({ finalReply: chosenText, workStatus: "ready" }, "เลือกแล้ว โพสต์นี้พร้อมส่งให้ทีมไปตอบ")}
                >
                  {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}
                  เลือกใช้ พร้อมตอบ
                </Button>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title="ปิดโดยไม่บันทึก"
        description="ข้อความที่จะใช้ตอบยังไม่ได้บันทึก ถ้าปิดตอนนี้ข้อความที่แก้จะหายไป"
        confirmLabel="ปิดโดยไม่บันทึก"
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />
      <ConfirmDialog
        open={confirmNoImage}
        onOpenChange={setConfirmNoImage}
        title="ไม่ใช้รูปนี้"
        description="รูปจะถูกลบออกจากโพสต์นี้ ถ้าอยากได้รูปอีกต้องอัปโหลดใหม่ หรือกดสร้างใหม่ ซึ่งมีค่าใช้จ่าย"
        confirmLabel="ลบรูป"
        onConfirm={() => void dropImage()}
      />
    </>
  );
}
