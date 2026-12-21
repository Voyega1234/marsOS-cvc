"use client";

import { memo, useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Chip } from "@/components/ds";
import { PLATFORM_LABEL, WORK_STATUSES, WORK_STATUS_LABEL, type PostDTO, type WorkStatus } from "@/lib/seeding/types";
import { bestRank, isSafeHttpUrl } from "./filters";

export type PostPatch = { selected?: boolean; workStatus?: WorkStatus; assignee?: string; note?: string };

const cellInput =
  "h-8 w-full min-w-[7rem] rounded-lg border border-input bg-white/90 px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring";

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

function PostRowImpl({ post: p, onPatch }: { post: PostDTO; onPatch: (ids: string[], patch: PostPatch) => void }) {
  const best = bestRank(p);
  const link = isSafeHttpUrl(p.url);
  return (
    <tr className="border-t border-gray-200/70 align-top">
      <td className="w-10 px-2 py-2.5">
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
      <td className="w-14 px-2 py-2.5 text-center text-sm font-semibold tabular-nums text-brand-navy">{best ?? "–"}</td>
      <td className="px-2 py-2.5">
        {p.answerable ? <Chip tone="info">{PLATFORM_LABEL[p.platform]}</Chip> : <Chip tone="muted">{kindLabel(p)}</Chip>}
      </td>
      <td className="min-w-[16rem] max-w-md px-2 py-2.5">
        {link ? (
          <a href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-start gap-1 text-sm font-medium text-brand-blue hover:underline">
            <span className="break-words">{p.title}</span>
            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : (
          <span className="break-words text-sm">{p.title}</span>
        )}
        <div className="truncate text-xs text-gray-500">{p.domain}</div>
      </td>
      <td className="min-w-[10rem] px-2 py-2.5 text-xs text-gray-600">
        {p.ranks.length === 0 ? "–" : p.ranks.map((r) => <div key={r.searchId} className="break-words">{r.keyword} <span className="tabular-nums text-gray-500">#{r.rank}</span></div>)}
      </td>
      <td className="w-16 px-2 py-2.5 text-center text-xs tabular-nums text-gray-600">
        {p.commentHint == null ? "–" : <span title="ตัวเลขนี้อ่านจากข้อความที่ Google แสดงในผลการค้นหา อาจไม่ตรงกับจำนวนจริง" className="cursor-help">~{p.commentHint}</span>}
      </td>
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
      <td className="min-w-[10rem] px-2 py-2.5">
        {p.answerable ? <DraftInput value={p.note ?? ""} label="หมายเหตุ" maxLength={500} onCommit={(v) => onPatch([p.id], { note: v })} /> : null}
      </td>
    </tr>
  );
}

const PostRow = memo(PostRowImpl);
export default PostRow;
