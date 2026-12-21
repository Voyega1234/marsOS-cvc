"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { cn } from "@/lib/utils";
import {
  PLATFORM_LABEL,
  SEEDING_SIGNAL_LABEL,
  WORK_STATUSES,
  WORK_STATUS_LABEL,
  canReadComments,
  type MentionEntry,
  type PostDTO,
  type WorkStatus,
} from "@/lib/seeding/types";
import { bestRank, hasReply, isSafeHttpUrl, reasonFor, verdict } from "./filters";
import ImageDrawing from "./ImageDrawing";
import { SD_API } from "./shared";

export type PostPatch = { selected?: boolean; workStatus?: WorkStatus; assignee?: string; note?: string };

const cellInput =
  "h-8 w-full rounded-lg border border-input bg-white/90 px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring";

/**
 * A text box that keeps its own draft while it has focus, so the 5-second reload never overwrites what the
 * user is typing. The value is saved when the box loses focus.
 */
function DraftInput({ value, label, onCommit, maxLength }: { value: string; label: string; onCommit: (v: string) => void; maxLength: number }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  return (
    <input
      type="text"
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      className={cellInput}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        focused.current = false;
        const next = draft.trim();
        if (next !== value) onCommit(next);
        else setDraft(value);
      }}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
    />
  );
}

function kindLabel(p: PostDTO): string {
  return p.kind === "collection" ? "หน้ารวม" : "เว็บไซต์";
}

function Spinner({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-500">
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      {children}
    </span>
  );
}

function CommentCell({ p, busy, onComments }: { p: PostDTO; busy: boolean; onComments: (id: string) => void }) {
  if (!p.answerable) return <span className="text-gray-400">–</span>;
  if (!canReadComments(p.platform)) {
    return <span title="ยังไม่รองรับการอ่าน comment ของแพลตฟอร์มนี้" className="cursor-help text-xs text-gray-400">อ่านไม่ได้</span>;
  }
  const running = busy || p.commentStatus === "running";
  return (
    <button
      type="button"
      title={p.commentReadAt ? "กดดู comment ทั้งหมด" : "ยังไม่ได้อ่าน comment กดเพื่อดูโพสต์นี้"}
      className="mx-auto grid justify-items-center gap-0.5 rounded-lg px-2 py-1 hover:bg-blue-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-blue-500/10"
      onClick={() => onComments(p.id)}
    >
      {running ? <Spinner>กำลังอ่าน</Spinner> : p.commentStatus === "failed" ? (
        <span title={p.commentError ?? undefined} className="text-xs text-red-600">อ่านไม่สำเร็จ</span>
      ) : p.commentReadAt ? (
        <>
          <span className="text-sm tabular-nums text-gray-700">{p.commenters ?? 0} คน</span>
          <span className="text-[11px] tabular-nums text-gray-500">อ่าน {p.commentReadCount}{p.commentTotal != null ? ` จาก ${p.commentTotal}` : ""}</span>
        </>
      ) : p.commentHint != null ? (
        <span title="ตัวเลขนี้อ่านจากข้อความที่ Google แสดงในผลการค้นหา อาจไม่ตรงกับจำนวนจริง" className="text-xs tabular-nums text-gray-600">~{p.commentHint}</span>
      ) : null}
      <span className="text-xs font-medium text-brand-blue underline-offset-2 hover:underline">{p.commentReadAt ? "ดู comment" : "ยังไม่ได้อ่าน"}</span>
    </button>
  );
}

function Recommendation({ p }: { p: PostDTO }) {
  const v = verdict(p);
  const reason = reasonFor(p);
  return (
    <div className="grid justify-items-start gap-1">
      <Chip tone={v.tone}>{v.label}</Chip>
      {reason ? <span className="text-[11px] leading-snug text-gray-500">{reason}</span> : null}
    </div>
  );
}

function competitorTitle(m: MentionEntry): string {
  return m.signals.length > 0 ? `น่าจะ seeding: ${m.signals.map((x) => SEEDING_SIGNAL_LABEL[x]).join(", ")}` : `${m.count} comment จาก ${m.people} คน`;
}

function MentionCell({ p }: { p: PostDTO }) {
  if (!p.answerable) return <span className="text-gray-400">–</span>;
  const { competitors, own } = p.mentions;
  if (competitors.length === 0 && !own) return <span className="text-gray-400">–</span>;
  const shown = competitors.slice(0, 3);
  return (
    <div className="flex flex-wrap gap-1">
      {own ? <Chip tone="ok" title={`${own.count} comment จาก ${own.people} คน`}>แบรนด์เรา {own.count}</Chip> : null}
      {shown.map((m) => (
        <Chip key={m.name} tone={m.signals.length > 0 ? "warn" : "muted"} title={competitorTitle(m)}>
          {m.name} {m.count}{m.signals.length > 0 ? " น่าจะ seeding" : ""}
        </Chip>
      ))}
      {competitors.length > shown.length ? <Chip tone="muted">+{competitors.length - shown.length}</Chip> : null}
    </div>
  );
}

function ReplyCell({ p, busyR, busyI, onOpen }: { p: PostDTO; busyR: boolean; busyI: boolean; onOpen: (id: string) => void }) {
  if (!p.answerable) return null;
  const replyRunning = busyR || p.replyStatus === "running";
  const imageRunning = busyI || p.imageStatus === "running";
  return (
    <div className="grid justify-items-start gap-1">
      {p.workStatus === "ready" ? <Chip tone="ok" dot>พร้อมตอบ</Chip> : null}
      {replyRunning ? <Spinner>กำลังเขียนคำตอบ</Spinner> : p.replyStatus === "failed" ? (
        <span title={p.replyError ?? undefined} className="cursor-help text-xs text-red-600">ล้มเหลว</span>
      ) : p.workStatus !== "ready" && (hasReply(p) || p.finalReply) ? <span className="text-xs text-gray-700">{p.workStatus === "done" ? "มีคำตอบ" : "มีคำตอบ รอเลือก"}</span> : null}
      {p.replyLink ? <span title={p.replyLink} className="cursor-help text-[11px] text-gray-500">มีลิงก์เว็บเรา</span> : null}
      {imageRunning ? (
        <div className="flex items-center gap-1.5 text-xs text-gray-500">
          <ImageDrawing compact className="h-12 w-12 rounded-lg" />
          กำลังสร้างรูป
        </div>
      ) : p.imageStatus === "failed" ? (
        <span title={p.imageError ?? undefined} className="cursor-help text-xs text-red-600">สร้างรูปไม่สำเร็จ</span>
      ) : null}
      {p.imageId && !imageRunning ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${SD_API}/images/${p.imageId}`} alt="รูปประกอบคำตอบ" loading="lazy" className="h-12 w-12 rounded-lg object-cover" />
      ) : null}
      <Button type="button" size="sm" variant="outline" className="h-8 px-3 text-xs" onClick={() => onOpen(p.id)}>เปิด</Button>
    </div>
  );
}

function PostRowImpl({ post: p, onPatch, onOpen, onComments, busyC, busyR, busyI }: {
  post: PostDTO;
  onPatch: (ids: string[], patch: PostPatch) => void;
  onOpen: (id: string) => void;
  onComments: (id: string) => void;
  busyC: boolean;
  busyR: boolean;
  busyI: boolean;
}) {
  const best = bestRank(p);
  const link = isSafeHttpUrl(p.url);
  return (
    <tr className={cn("border-t border-gray-200/70 align-top", p.workStatus === "ready" && "bg-emerald-50/70 dark:bg-emerald-500/10")}>
      <td className="px-2 py-2.5">
        {p.answerable ? (
          <input
            type="checkbox"
            aria-label="เลือกโพสต์นี้"
            checked={p.selected}
            className="h-4 w-4"
            onChange={(e) => onPatch([p.id], { selected: e.target.checked })}
          />
        ) : null}
      </td>
      <td className="px-2 py-2.5 text-right text-lg font-semibold tabular-nums text-brand-navy">
        {p.answerable ? (
          p.scoreProvisional ? <span title="คะแนนเบื้องต้น ยังไม่ได้อ่าน comment">~{p.score}</span> : p.score
        ) : <span className="text-gray-400">–</span>}
      </td>
      <td className="px-2 py-2.5">
        <Recommendation p={p} />
      </td>
      <td className="px-2 py-2.5 text-center text-sm font-semibold tabular-nums text-brand-navy">{best ?? "–"}</td>
      <td className="px-2 py-2.5">
        {p.answerable ? <Chip tone="info">{PLATFORM_LABEL[p.platform]}</Chip> : <Chip tone="muted">{kindLabel(p)}</Chip>}
      </td>
      <td className="px-2 py-2.5">
        {link ? (
          <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-start gap-1 text-sm font-medium text-brand-blue hover:underline">
            <span className="[overflow-wrap:anywhere]">{p.title}</span>
            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : (
          <span className="[overflow-wrap:anywhere] text-sm">{p.title}</span>
        )}
        <div className="truncate text-xs text-gray-500">{p.domain}</div>
      </td>
      <td className="px-2 py-2.5 text-xs text-gray-600">
        {p.ranks.length === 0 ? "–" : p.ranks.map((r) => <div key={r.searchId} className="[overflow-wrap:anywhere]">{r.keyword} <span className="tabular-nums text-gray-500">#{r.rank}</span></div>)}
      </td>
      <td className="px-2 py-2.5 text-center"><CommentCell p={p} busy={busyC} onComments={onComments} /></td>
      <td className="px-2 py-2.5"><MentionCell p={p} /></td>
      <td className="px-2 py-2.5"><ReplyCell p={p} busyR={busyR} busyI={busyI} onOpen={onOpen} /></td>
      <td className="px-2 py-2.5">
        {p.answerable ? <DraftInput value={p.assignee ?? ""} label="ผู้รับผิดชอบ" maxLength={80} onCommit={(v) => onPatch([p.id], { assignee: v })} /> : null}
      </td>
      <td className="px-2 py-2.5">
        {p.answerable ? (
          <select
            aria-label="สถานะ"
            value={p.workStatus}
            className={cellInput}
            onChange={(e) => onPatch([p.id], { workStatus: e.target.value as WorkStatus })}
          >
            {WORK_STATUSES.map((w) => <option key={w} value={w}>{WORK_STATUS_LABEL[w]}</option>)}
          </select>
        ) : null}
      </td>
      <td className="px-2 py-2.5">
        {p.answerable ? <DraftInput value={p.note ?? ""} label="หมายเหตุ" maxLength={500} onCommit={(v) => onPatch([p.id], { note: v })} /> : null}
      </td>
    </tr>
  );
}

const PostRow = memo(PostRowImpl);
export default PostRow;
