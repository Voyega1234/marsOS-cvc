"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { cn } from "@/lib/utils";
import { ALERT_KIND_LABEL, ALERT_SOURCE_LABEL, type AlertItemDTO } from "@/lib/seeding/alerts/types";
import { alertPlatform, type AlertPriority } from "@/lib/seeding/alerts/view";
import { PLATFORM_LABEL, WORK_STATUS_LABEL, canReadComments, type PostDTO } from "@/lib/seeding/types";
import { isSafeHttpUrl, replyText } from "../filters";
import { fmtDate } from "../shared";
import { ALERT_KIND_TONE } from "./alertUi";

/** The columns of the table, in the order AlertRow draws its cells. The first cell (the tick box) is not listed. */
export const ALERT_COLUMNS: { label: string; width: string; align?: string }[] = [
  { label: "แนะนำ", width: "w-[11rem]" },
  { label: "แพลตฟอร์ม", width: "w-[8rem]" },
  { label: "หัวข้อ", width: "w-[22rem]" },
  { label: "คำที่ติดตาม", width: "w-[12rem]" },
  { label: "ชื่อที่เจอ", width: "w-[11rem]" },
  { label: "แหล่ง", width: "w-[8rem]" },
  { label: "วันที่เจอ", width: "w-[7rem]" },
  { label: "Seeding", width: "w-[13rem]" },
  { label: "ทำต่อ", width: "w-[17rem]" },
];

function Running({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      {children}
    </span>
  );
}

/**
 * One page Google Alerts found, as a row of the table. Same buttons and same rules as AlertCard: reading comments and
 * asking for a reply work on the Seeding post of the page, and the panel shows the price before anything is paid.
 */
export default function AlertRow({ item, post, priority, ticked, onTick, locked, aiReady, busyComments, busyReply, promoting, onPromote, onReadComments, onViewComments, onReply, onOpenDetail }: {
  item: AlertItemDTO;
  post: PostDTO | undefined;
  priority: AlertPriority;
  ticked: boolean;
  onTick: (on: boolean) => void;
  /** The project is archived: nothing can be sent, read or written. */
  locked: boolean;
  aiReady: boolean;
  busyComments: boolean;
  busyReply: boolean;
  /** This row is being sent to Seeding now. */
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
    <tr className={cn("border-t border-gray-200/70 align-top", post?.workStatus === "ready" && "bg-emerald-50/70 dark:bg-emerald-500/10")}>
      <td className="px-2 py-2.5">
        <input type="checkbox" aria-label="เลือกรายการนี้" className="h-4 w-4" checked={ticked} onChange={(e) => onTick(e.target.checked)} />
      </td>
      <td className="px-2 py-2.5">
        <div className="text-lg font-semibold tabular-nums text-brand-navy">{priority.score}</div>
        <div className="text-xs text-gray-500">{priority.reasons.length > 0 ? priority.reasons.join(" · ") : "ยังไม่มีเหตุให้ดูก่อน"}</div>
      </td>
      <td className="px-2 py-2.5">
        <Chip tone={item.answerable ? "info" : "muted"}>{PLATFORM_LABEL[platform]}</Chip>
      </td>
      <td className="px-2 py-2.5">
        {safe ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-start gap-1 text-sm font-medium text-brand-blue hover:underline">
            <span className="[overflow-wrap:anywhere]">{item.title || item.url}</span>
            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : (
          <span className="[overflow-wrap:anywhere] text-sm font-medium">{item.title || item.url}</span>
        )}
        <div className="truncate text-xs text-gray-500">
          {item.domain}
          {item.publishedAt ? ` · เผยแพร่ ${fmtDate(item.publishedAt)}` : ""}
        </div>
        {item.snippet ? <p className="mt-1 line-clamp-2 break-words text-xs text-gray-600">{item.snippet}</p> : null}
      </td>
      <td className="px-2 py-2.5">
        <Chip tone={ALERT_KIND_TONE[item.kind]}>{ALERT_KIND_LABEL[item.kind]}</Chip>
        <div className="mt-1 text-xs text-gray-600 [overflow-wrap:anywhere]">{item.term}</div>
      </td>
      <td className="px-2 py-2.5">
        {item.brandHit || item.names.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            {item.brandHit ? <Chip tone="ok">เอ่ยถึงแบรนด์</Chip> : null}
            {item.names.map((n) => (
              <Chip key={n} tone="muted">{n}</Chip>
            ))}
          </div>
        ) : (
          <span className="text-xs text-gray-400">–</span>
        )}
      </td>
      <td className="px-2 py-2.5 text-xs text-gray-600">
        <div>{ALERT_SOURCE_LABEL[item.source] ?? item.source}</div>
        {item.sent ? <div className="text-gray-500">ส่ง Slack แล้ว</div> : null}
      </td>
      <td className="px-2 py-2.5 text-xs tabular-nums text-gray-600">{fmtDate(item.firstSeenAt)}</td>
      <td className="px-2 py-2.5">
        <div className="grid grid-cols-1 gap-1">
          {post ? (
            <div className="flex flex-wrap items-center gap-1">
              <Chip tone="info">อยู่ใน Seeding แล้ว</Chip>
              {post.answerable ? <Chip tone={post.workStatus === "ready" ? "ok" : "muted"}>{WORK_STATUS_LABEL[post.workStatus]}</Chip> : null}
            </div>
          ) : (
            <span className="text-xs text-gray-500">ยังไม่ส่งเข้า Seeding</span>
          )}
          {readingComments ? <Running>กำลังอ่าน comment</Running> : null}
          {!readingComments && post?.commentStatus === "failed" ? (
            <p className="line-clamp-2 break-words text-xs text-red-600">อ่าน comment ไม่สำเร็จ {post.commentError ?? ""}</p>
          ) : null}
          {writingReply ? <Running>กำลังเขียนคำตอบ</Running> : null}
          {!writingReply && post?.replyStatus === "failed" ? (
            <p className="line-clamp-2 break-words text-xs text-red-600">เขียนคำตอบไม่สำเร็จ {post.replyError ?? ""}</p>
          ) : null}
          {text ? <p className="line-clamp-2 whitespace-pre-wrap break-words text-xs text-gray-600">{text}</p> : null}
        </div>
      </td>
      <td className="px-2 py-2.5">
        <div className="flex flex-wrap gap-1.5">
          {canRead ? (
            post?.commentReadAt ? (
              <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={onViewComments}>
                ดู comment {post.commenters ?? 0} คน
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" disabled={locked || readingComments || promoting} onClick={onReadComments}>
                อ่าน comment
              </Button>
            )
          ) : null}
          {item.answerable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 px-3 text-xs"
              disabled={locked || !aiReady || writingReply || promoting}
              title={aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY"}
              onClick={onReply}
            >
              {text ? "เขียนคำตอบใหม่" : "แนะนำคำตอบ"}
            </Button>
          ) : null}
          {inSeeding ? (
            <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={onOpenDetail}>ดูรายละเอียด</Button>
          ) : item.canPromote ? (
            <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" disabled={locked || promoting} onClick={onPromote}>
              {promoting ? <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden /> : null}
              ส่งเข้า Seeding
            </Button>
          ) : null}
        </div>
        {!item.answerable ? (
          <p className="mt-1 text-[11px] text-gray-400">
            {item.canPromote ? "หน้าเว็บทั่วไป ไม่มีที่ให้ตอบ comment" : "ลิงก์นี้ยังไม่ใช่ที่อยู่จริงของหน้า ส่งเข้า Seeding ไม่ได้"}
          </p>
        ) : null}
      </td>
    </tr>
  );
}
