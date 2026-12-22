"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { cn } from "@/lib/utils";
import { ALERT_KIND_LABEL, ALERT_SOURCE_LABEL, type AlertItemDTO } from "@/lib/seeding/alerts/types";
import { alertPlatform, type AlertPriority } from "@/lib/seeding/alerts/view";
import { PLATFORM_LABEL, canReadComments, type Platform, type PostDTO } from "@/lib/seeding/types";
import { isSafeHttpUrl, replyText, youtubeThumb } from "../filters";
import { PLATFORM_BG } from "../platformStyle";
import { SD_API, fmtDate } from "../shared";
import { ALERT_KIND_TONE } from "./alertUi";

function Running({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      {children}
    </span>
  );
}

/** The top of the card: the picture drawn for the Seeding post, else the picture of a YouTube link, else the start of the text. */
function CardImage({ item, post, platform }: { item: AlertItemDTO; post: PostDTO | undefined; platform: Platform }) {
  const [broken, setBroken] = useState(false);
  const src = post?.imageId ? `${SD_API}/images/${post.imageId}` : youtubeThumb(item.url);
  const text = Array.from((item.snippet || item.title || item.url).trim()).slice(0, 90).join("");
  return (
    <div className="relative h-28 w-full overflow-hidden rounded-t-2xl">
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <div className={cn("flex h-full w-full items-center p-3", PLATFORM_BG[platform])}>
          <p className="line-clamp-4 break-words text-xs leading-snug text-white">{text}</p>
        </div>
      )}
      <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">{PLATFORM_LABEL[platform]}</span>
    </div>
  );
}

/**
 * One page Google Alerts found, drawn like a card of the Seeding board.
 * `post` is the Seeding post of the same page when the page was sent to Seeding; reading comments and asking for a
 * reply work on that post, so a page that is not in Seeding yet is sent there first (free) by the panel.
 */
export default function AlertCard({ item, post, priority, ticked, onTick, locked, aiReady, busyComments, busyReply, promoting, onPromote, onReadComments, onViewComments, onReply, onOpenDetail }: {
  item: AlertItemDTO;
  post: PostDTO | undefined;
  /** How much the page deserves a look first, and why. */
  priority: AlertPriority;
  ticked: boolean;
  onTick: (on: boolean) => void;
  /** The project is archived: nothing can be sent, read or written. */
  locked: boolean;
  aiReady: boolean;
  busyComments: boolean;
  busyReply: boolean;
  /** This card is being sent to Seeding now. */
  promoting: boolean;
  onPromote: () => void;
  onReadComments: () => void;
  onViewComments: () => void;
  onReply: () => void;
  onOpenDetail: () => void;
}) {
  const platform = alertPlatform(item.platform);
  const safe = isSafeHttpUrl(item.url);
  const canRead = item.answerable && canReadComments(platform);
  const readingComments = busyComments || post?.commentStatus === "running";
  const writingReply = busyReply || post?.replyStatus === "running";
  const text = post ? replyText(post) : "";
  const inSeeding = !!post;

  return (
    <li
      className={cn(
        "relative flex flex-col overflow-hidden rounded-2xl border",
        post?.workStatus === "ready" ? "border-emerald-400 bg-emerald-50 dark:border-emerald-400/50 dark:bg-emerald-500/10" : "border-input bg-white/80 dark:bg-white/5",
      )}
    >
      <CardImage item={item} post={post} platform={platform} />
      <label className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-md bg-white/90">
        <input type="checkbox" aria-label="เลือกรายการนี้" className="h-4 w-4" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
      </label>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <div className="min-w-0">
          {safe ? (
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="line-clamp-2 break-words text-sm font-medium text-brand-blue hover:underline">
              {item.title || item.url}
            </a>
          ) : (
            <span className="line-clamp-2 break-words text-sm font-medium">{item.title || item.url}</span>
          )}
          <div className="truncate text-xs text-gray-500">
            {item.domain}
            {item.publishedAt ? ` · เผยแพร่ ${fmtDate(item.publishedAt)}` : ""}
          </div>
        </div>

        {item.snippet ? <p className="line-clamp-3 break-words text-xs text-gray-600">{item.snippet}</p> : null}

        <div className="flex flex-wrap items-center gap-1">
          <Chip tone="muted" title={priority.reasons.length > 0 ? priority.reasons.join(" · ") : "ยังไม่มีเหตุให้ดูก่อน"}>แนะนำ {priority.score}</Chip>
          <Chip tone={ALERT_KIND_TONE[item.kind]}>{ALERT_KIND_LABEL[item.kind]}</Chip>
          {item.brandHit ? <Chip tone="ok">เอ่ยถึงแบรนด์</Chip> : null}
          {inSeeding ? <Chip tone="info">อยู่ใน Seeding แล้ว</Chip> : null}
          {item.names.map((n) => (
            <Chip key={n} tone="muted">{n}</Chip>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-0.5 text-xs text-gray-500">
          <span className="break-words">คำ: {item.term}</span>
          <span>
            {ALERT_SOURCE_LABEL[item.source] ?? item.source}
            {item.sent ? " · ส่ง Slack แล้ว" : ""}
          </span>
        </div>

        {readingComments ? <Running>กำลังอ่าน comment</Running> : null}
        {!readingComments && post?.commentStatus === "failed" ? (
          <p className="line-clamp-2 break-words text-xs text-red-600">อ่าน comment ไม่สำเร็จ {post.commentError ?? ""}</p>
        ) : null}
        {writingReply ? <Running>กำลังเขียนคำตอบ</Running> : null}
        {!writingReply && post?.replyStatus === "failed" ? (
          <p className="line-clamp-2 break-words text-xs text-red-600">เขียนคำตอบไม่สำเร็จ {post.replyError ?? ""}</p>
        ) : null}
        {text ? (
          <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-lg bg-gray-100/70 p-2 text-xs text-gray-700 dark:bg-white/5">{text}</p>
        ) : null}

        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
          {canRead ? (
            post?.commentReadAt ? (
              <Button type="button" size="sm" variant="outline" onClick={onViewComments}>
                ดู comment {post.commenters ?? 0} คน
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={locked || readingComments || promoting} onClick={onReadComments}>
                อ่าน comment
              </Button>
            )
          ) : null}
          {item.answerable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked || !aiReady || writingReply || promoting}
              title={aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY"}
              onClick={onReply}
            >
              {text ? "เขียนคำตอบใหม่" : "แนะนำคำตอบ"}
            </Button>
          ) : null}
          {inSeeding ? (
            <Button type="button" size="sm" variant="outline" onClick={onOpenDetail}>ดูรายละเอียด</Button>
          ) : item.canPromote ? (
            <Button type="button" size="sm" variant="outline" disabled={locked || promoting} onClick={onPromote}>
              {promoting ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden /> : null}
              ส่งเข้า Seeding
            </Button>
          ) : null}
        </div>
        {!item.answerable ? (
          <p className="text-[11px] text-gray-400">
            {item.canPromote ? "หน้าเว็บทั่วไป ไม่มีที่ให้ตอบ comment" : "ลิงก์นี้ยังไม่ใช่ที่อยู่จริงของหน้า ส่งเข้า Seeding ไม่ได้"}
          </p>
        ) : null}
      </div>
    </li>
  );
}
