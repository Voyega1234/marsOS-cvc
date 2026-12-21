"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Chip, Segmented } from "@/components/ds";
import { cn } from "@/lib/utils";
import {
  COMMENTS_PER_POST,
  DEFAULT_COMMENTS_PER_POST,
  IMAGE_EST_USD,
  MAX_FINAL_REPLY,
  MAX_IMAGE_IDEA,
  PLATFORM_LABEL,
  REPLY_EST_USD,
  REPLY_TONE_LABEL,
  SEEDING_SIGNAL_LABEL,
  canReadComments,
  commentQuoteUsd,
  type CommentDTO,
  type MentionEntry,
  type MentionSummary,
  type PostDetail,
  type PostDTO,
  type ReplyAdvice,
} from "@/lib/seeding/types";
import { copyReplyAndOpen } from "./copyReply";
import { bestRank, isSafeHttpUrl, replyText } from "./filters";
import { ConfirmDialog, Field, LoadError, LoadingBlock, SD_API, api, errMsg, fmtDateTime, thb, useApiData } from "./shared";
import type { PaidJobs } from "./usePaidJobs";

const MAX_COMMENTS_SHOWN = 100;

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("คัดลอกแล้ว");
  } catch {
    toast.error("คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง");
  }
}

function MentionRow({ m, own }: { m: MentionEntry; own?: boolean }) {
  return (
    <li className="rounded-xl border border-gray-200 bg-white/70 p-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-brand-navy">{m.name}</span>
        {own ? <Chip tone="ok">แบรนด์เรา</Chip> : null}
        {m.inPost ? <Chip tone="muted">อยู่ในโพสต์</Chip> : null}
        <span className="text-xs tabular-nums text-gray-600">{m.count} comment จาก {m.people} คน</span>
        {m.signals.map((s) => <Chip key={s} tone="warn">{SEEDING_SIGNAL_LABEL[s]}</Chip>)}
      </div>
      {m.sample ? <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600">&ldquo;{m.sample}&rdquo;</p> : null}
    </li>
  );
}

function MentionBlock({ mentions, read }: { mentions: MentionSummary; read: boolean }) {
  const empty = mentions.competitors.length === 0 && !mentions.own;
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold text-brand-navy">ใครถูกพูดถึง</h3>
      {empty ? (
        <p className="text-xs text-gray-500">{read ? "ไม่พบชื่อแบรนด์หรือคู่แข่งใน comment" : "ยังไม่ได้อ่าน comment ตรวจจากหัวข้อและคำอธิบายแล้วไม่พบชื่อ"}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-1.5">
          {mentions.own ? <MentionRow m={mentions.own} own /> : null}
          {mentions.competitors.map((m) => <MentionRow key={m.name} m={m} />)}
        </ul>
      )}
    </section>
  );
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

  const [perPost, setPerPost] = useState<number>(DEFAULT_COMMENTS_PER_POST);
  // null = not editing, show what the server has. A reload never overwrites a draft.
  const [draft, setDraft] = useState<string | null>(null);
  const [idea, setIdea] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const saved = data?.post.finalReply ?? p?.finalReply ?? "";
  const finalText = draft ?? saved;
  const dirty = draft !== null && draft !== saved;
  const reply = data?.reply ?? null;
  const ideaText = idea ?? reply?.imageIdea ?? "";

  async function save(text: string) {
    if (saving) return;
    setSaving(true);
    try {
      await api(`${SD_API}/projects/${projectId}/posts`, { method: "PATCH", json: { ids: [postId], finalReply: text } });
      await reload();
      // Anything typed while the save was running stays as a draft.
      setDraft((cur) => (cur === null || cur === text ? null : cur));
      onChanged();
      toast.success(text.trim() ? "บันทึกข้อความที่จะใช้ตอบแล้ว" : "ล้างข้อความแล้ว");
    } catch (e) {
      toast.error(`บันทึกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setSaving(false);
    }
  }

  function requestClose() {
    if (dirty) setConfirmClose(true);
    else onClose();
  }

  const link = p ? isSafeHttpUrl(p.url) : false;
  const best = p ? bestRank(p) : null;
  const readable = p ? canReadComments(p.platform) : false;
  const needsApify = !!p && p.platform !== "pantip" && !apifyReady;
  const busyC = !!p && (jobs.busyComments.has(p.id) || p.commentStatus === "running");
  const busyR = !!p && (jobs.busyReplies.has(p.id) || p.replyStatus === "running");
  const busyI = !!p && (jobs.busyImages.has(p.id) || p.imageStatus === "running");
  const quote = p && p.platform !== "pantip" && canReadComments(p.platform) ? commentQuoteUsd(p.platform, 1, perPost) : 0;
  const aiTitle = aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY";
  const imageNoSource = !reply && !ideaText.trim();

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

                <section className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 bg-white/70 p-3">
                  {readable ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Segmented<string>
                          ariaLabel="จำนวน comment ที่จะอ่าน"
                          size="sm"
                          value={String(perPost)}
                          onChange={(v) => setPerPost(Number(v))}
                          options={COMMENTS_PER_POST.map((n) => ({ value: String(n), label: String(n) }))}
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={busyC || needsApify}
                          title={needsApify ? "ยังไม่ได้ตั้งค่า APIFY_TOKEN" : undefined}
                          onClick={() => jobs.readComments([{ platform: p.platform, ids: [p.id] }], perPost, !!p.commentReadAt)}
                        >
                          {busyC ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                          {p.commentReadAt ? "อ่านใหม่" : "อ่าน comment"}
                        </Button>
                      </div>
                      <p className="text-xs text-gray-500">
                        ราคา {quote <= 0 ? "ฟรี" : `ไม่เกิน ${thb(quote)}`} (ราคาสูงสุด คิดเงินตามจำนวน comment ที่ได้จริง)
                        {p.commentReadAt ? ` · อ่านล่าสุด ${fmtDateTime(p.commentReadAt)} ได้ ${p.commentReadCount} comment${p.commentTotal != null ? ` จาก ${p.commentTotal}` : ""}` : ""}
                      </p>
                      {p.commentStatus === "failed" ? <p className="text-xs text-red-600">อ่านไม่ได้ {p.commentError ?? ""}</p> : null}
                    </>
                  ) : (
                    <p className="text-xs text-gray-500">ยังอ่าน comment ของแพลตฟอร์มนี้ไม่ได้</p>
                  )}
                </section>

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
                    hint={finalText.trim() ? `${finalText.length}/${MAX_FINAL_REPLY}` : "ถ้าเว้นว่าง ไฟล์ส่งออกจะใช้ข้อความที่แนะนำ"}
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
                  <Field label="อยากได้รูปแบบไหน" htmlFor="sd-image-idea" hint={`${ideaText.length}/${MAX_IMAGE_IDEA}`}>
                    <Textarea id="sd-image-idea" rows={3} value={ideaText} maxLength={MAX_IMAGE_IDEA} onChange={(e) => setIdea(e.target.value)} />
                  </Field>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!aiReady || busyI || imageNoSource}
                      title={!aiReady ? aiTitle : imageNoSource ? "แนะนำคำตอบก่อน หรือพิมพ์รูปแบบที่ต้องการ" : undefined}
                      onClick={() => jobs.drawImages([p.id], ideaText.trim() || undefined)}
                    >
                      {busyI ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                      {p.imageId ? "สร้างใหม่" : "สร้างรูป"}
                    </Button>
                    <span className="text-xs text-gray-500">ราคาประมาณ {thb(IMAGE_EST_USD)}</span>
                  </div>
                  {p.imageStatus === "failed" ? <p className="text-xs text-red-600">สร้างรูปไม่สำเร็จ {p.imageError ?? ""}</p> : null}
                  {p.imageId ? (
                    <div className="grid justify-items-start gap-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`${SD_API}/images/${p.imageId}`} alt="รูปประกอบคำตอบ" className="max-h-72 rounded-xl border border-gray-200 object-contain" />
                      <a href={`${SD_API}/images/${p.imageId}?download=1`} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>ดาวน์โหลดรูป</a>
                    </div>
                  ) : null}
                  <p className="text-xs text-gray-500">รูปนี้ AI สร้างขึ้นเพื่อประกอบคำอธิบาย ไม่ใช่รูปรีวิวจากผู้ใช้จริง อย่าเขียนว่าเป็นรูปจากการใช้จริง</p>
                </section>
              </div>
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
    </>
  );
}
