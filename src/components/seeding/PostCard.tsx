"use client";

import { memo, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { cn } from "@/lib/utils";
import { PLATFORM_LABEL, SEEDING_SIGNAL_LABEL, canReadComments, type PostDTO } from "@/lib/seeding/types";
import { copyReplyAndOpen } from "./copyReply";
import { STAGES, STAGE_LABEL, bestRank, initials, isSafeHttpUrl, replyText, youtubeThumb, type Stage } from "./filters";
import ImageDrawing from "./ImageDrawing";
import { PLATFORM_BG } from "./platformStyle";
import type { PostPatch } from "./PostRow";
import { SD_API } from "./shared";

function Running({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      {children}
    </span>
  );
}

function CardImage({ p, drawing }: { p: PostDTO; drawing: boolean }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const thumb = p.imageId ? null : youtubeThumb(p.url);
  const src = p.imageId ? `${SD_API}/images/${p.imageId}` : thumb && !thumbFailed ? thumb : null;
  return (
    <div className="relative h-28 w-full overflow-hidden rounded-t-2xl">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          loading="lazy"
          referrerPolicy={p.imageId ? undefined : "no-referrer"}
          onError={p.imageId ? undefined : () => setThumbFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className={cn("flex h-full w-full items-center p-3", PLATFORM_BG[p.platform])}>
          <p className="line-clamp-4 break-words text-xs leading-snug text-white">{Array.from((p.description || p.title).trim()).slice(0, 90).join("")}</p>
        </div>
      )}
      {drawing ? <ImageDrawing over={!!src} className="absolute inset-0" /> : null}
      <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">{PLATFORM_LABEL[p.platform]}</span>
    </div>
  );
}

function PostCardImpl({ post: p, stage, hasLinks, busyC, busyR, busyI, onPatch, onOpen, onComments, onMove, onDrag }: {
  post: PostDTO;
  stage: Stage;
  /** True when the project has pages of our website a reply may link to. */
  hasLinks: boolean;
  busyC: boolean;
  busyR: boolean;
  busyI: boolean;
  onPatch: (ids: string[], patch: PostPatch) => void;
  onOpen: (id: string) => void;
  onComments: (id: string) => void;
  /** Puts the post in another column, or says why it cannot go there. */
  onMove: (id: string, to: Stage | "skip") => void;
  /** The post now being dragged, null when the drag ends. */
  onDrag: (id: string | null) => void;
}) {
  const best = bestRank(p);
  const safe = isSafeHttpUrl(p.url);
  const { competitors, own } = p.mentions;
  const readingComments = busyC || p.commentStatus === "running";
  const writingReply = busyR || p.replyStatus === "running";
  const comments = p.commentReadAt ? `${p.commenters ?? 0} คน` : p.commentHint != null ? `~${p.commentHint}` : "–";
  const text = replyText(p);
  const drawing = busyI || p.imageStatus === "running";
  const [lifted, setLifted] = useState(false);

  return (
    <li
      draggable
      title="ลากไปคอลัมน์อื่นได้"
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", p.title);
        setLifted(true);
        onDrag(p.id);
      }}
      onDragEnd={() => { setLifted(false); onDrag(null); }}
      className={cn(
        "relative cursor-grab overflow-hidden rounded-2xl border active:cursor-grabbing",
        stage === "ready" ? "border-emerald-400 bg-emerald-50 dark:border-emerald-400/50 dark:bg-emerald-500/10" : "border-input bg-white/80 dark:bg-white/5",
        lifted && "opacity-50",
      )}
    >
      <CardImage p={p} drawing={drawing} />
      <label className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md bg-white/90">
        <input
          type="checkbox"
          aria-label="เลือกโพสต์นี้"
          className="h-4 w-4"
          checked={p.selected}
          onChange={(e) => onPatch([p.id], { selected: e.target.checked })}
        />
      </label>
      <div className="grid grid-cols-1 gap-2 p-3">
        <div className="min-w-0">
          {safe ? (
            <a href={p.url} draggable={false} target="_blank" rel="noopener noreferrer" className="line-clamp-2 break-words text-sm font-medium text-brand-blue hover:underline">
              {p.title}
            </a>
          ) : (
            <span className="line-clamp-2 break-words text-sm font-medium">{p.title}</span>
          )}
          <div className="truncate text-xs text-gray-500">{p.domain}</div>
        </div>

        <div className="flex items-end justify-between gap-2">
          <div>
            <div className="text-2xl font-semibold leading-none tabular-nums text-brand-navy">
              {p.scoreProvisional ? <span title="คะแนนเบื้องต้น ยังไม่ได้อ่าน comment">~{p.score}</span> : p.score}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-500">คะแนน</div>
          </div>
          <div className="grid justify-items-end gap-0.5 text-xs tabular-nums text-gray-600">
            <span>อันดับ {best ?? "–"}</span>
            {canReadComments(p.platform) ? (
              <button
                type="button"
                title={p.commentReadAt ? "กดดู comment ทั้งหมด" : "ตัวเลขนี้อ่านจากข้อความที่ Google แสดงในผลการค้นหา อาจไม่ตรงกับจำนวนจริง"}
                className="rounded font-medium text-brand-blue underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onComments(p.id)}
              >
                {p.commentReadAt ? "ดู comment" : "comment"} {comments}
              </button>
            ) : <span>comment {comments}</span>}
          </div>
        </div>

        {competitors.length > 0 || own ? (
          <div className="flex flex-wrap gap-1">
            {own ? <Chip tone="ok" title={`${own.count} comment จาก ${own.people} คน`}>แบรนด์เรา {own.count}</Chip> : null}
            {competitors.slice(0, 2).map((m) => (
              <Chip
                key={m.name}
                tone={m.signals.length > 0 ? "warn" : "muted"}
                title={m.signals.length > 0 ? `น่าจะ seeding: ${m.signals.map((x) => SEEDING_SIGNAL_LABEL[x]).join(", ")}` : `${m.count} comment จาก ${m.people} คน`}
              >
                {m.name} {m.count}
              </Chip>
            ))}
            {competitors.length > 2 ? <Chip tone="muted">+{competitors.length - 2}</Chip> : null}
          </div>
        ) : null}

        {readingComments ? <Running>กำลังอ่าน comment</Running> : null}
        {writingReply ? <Running>กำลังเขียนคำตอบ</Running> : null}
        {p.commentStatus === "failed" && !readingComments ? (
          <p title={p.commentError ?? undefined} className="line-clamp-2 break-words text-xs text-red-600">อ่าน comment ไม่สำเร็จ {p.commentError ?? ""}</p>
        ) : null}
        {p.replyStatus === "failed" && !writingReply ? (
          <p title={p.replyError ?? undefined} className="line-clamp-2 break-words text-xs text-red-600">เขียนคำตอบไม่สำเร็จ {p.replyError ?? ""}</p>
        ) : null}
        {p.imageStatus === "failed" && !drawing ? (
          <p title={p.imageError ?? undefined} className="line-clamp-2 break-words text-xs text-red-600">สร้างรูปไม่สำเร็จ {p.imageError ?? ""}</p>
        ) : null}
        {stage === "found" && !canReadComments(p.platform) ? <p className="text-xs text-gray-500">ยังอ่าน comment ของแพลตฟอร์มนี้ไม่ได้</p> : null}

        {stage === "ready" ? (
          <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            พร้อมตอบ ส่งให้ทีมได้
          </p>
        ) : null}
        {stage === "choose" || stage === "ready" ? (
          <div className="grid grid-cols-1 gap-1.5">
            {text ? <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-lg bg-gray-100/70 p-2 text-xs text-gray-700 dark:bg-white/5">{text}</p> : null}
            {p.replyLink ? (
              <p className="truncate text-xs text-gray-600" title={p.replyLink}>ลิงก์ในคำตอบ: {p.replyLink.replace(/^https?:\/\//i, "")}</p>
            ) : hasLinks ? (
              <p className="text-xs text-amber-700">คำตอบนี้ยังไม่มีลิงก์เว็บเรา</p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {stage === "choose" ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    className="bg-emerald-700 text-white hover:bg-emerald-800"
                    disabled={!text.trim() || drawing}
                    title={drawing ? "รอรูปสร้างเสร็จก่อน" : undefined}
                    onClick={() => onPatch([p.id], { workStatus: "ready" })}
                  >
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                    เลือกใช้ พร้อมตอบ
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => onOpen(p.id)}>แก้ข้อความหรือรูป</Button>
                </>
              ) : (
                <>
                  <Button type="button" size="sm" disabled={!text.trim()} onClick={() => void copyReplyAndOpen(text, p.url)}>คัดลอกคำตอบ + เปิดโพสต์</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => onPatch([p.id], { workStatus: "done" })}>ตอบแล้ว</Button>
                </>
              )}
            </div>
          </div>
        ) : null}
        <label className="flex items-center gap-2 text-xs text-gray-500">
          <span className="shrink-0">ย้ายไป</span>
          <select
            value={stage}
            className="h-7 min-w-0 flex-1 rounded-lg border border-input bg-white/90 px-1.5 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-ring"
            onChange={(e) => onMove(p.id, e.target.value as Stage | "skip")}
          >
            {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
            <option value="skip">ข้ามโพสต์นี้</option>
          </select>
        </label>

        <div className="flex items-center justify-between gap-2 border-t border-gray-200/70 pt-2">
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-mist text-[11px] font-semibold text-brand-navy">
              {p.assignee ? initials(p.assignee) : "–"}
            </span>
            <span className="truncate text-xs text-gray-600">{p.assignee || "ยังไม่มีผู้รับผิดชอบ"}</span>
          </div>
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={() => onOpen(p.id)}>ดูรายละเอียด</Button>
        </div>
      </div>
    </li>
  );
}

const PostCard = memo(PostCardImpl);
export default PostCard;
