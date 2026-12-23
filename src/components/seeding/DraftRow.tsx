"use client";

/** Seeding: one Lemon8 post as a row of the summary table. Same cells, in the same order, as PostRow. */
import { memo, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Chip } from "@/components/ds";
import { cn } from "@/lib/utils";
import { DRAFT_STATUS_LABEL, WORK_STATUSES, type DraftDTO, type WorkStatus } from "@/lib/seeding/types";
import { SD_API } from "./shared";
import type { DraftPatch } from "./useLemon8";

const cellInput =
  "h-8 w-full rounded-lg border border-input bg-white/90 px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring";

/** Keeps its own text while focused so a reload never overwrites typing; saves on blur. Same pattern as PostRow. */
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

function DraftRowImpl({ draft: d, onPatch, onOpen }: {
  draft: DraftDTO;
  onPatch: (id: string, p: DraftPatch) => void;
  onOpen: (id: string) => void;
}) {
  const cover = d.imageIds[0];
  const chosen = d.workStatus === "ready" || d.workStatus === "done";
  return (
    <tr className={cn("border-t border-l-4 border-gray-200/70 border-l-lime-400 align-top", chosen && "bg-emerald-50/70 dark:bg-emerald-500/10")}>
      <td className="px-2 py-2.5">
        <input
          type="checkbox"
          aria-label="เลือกโพสต์นี้"
          checked={d.selected}
          className="h-4 w-4"
          onChange={(e) => onPatch(d.id, { selected: e.target.checked })}
        />
      </td>
      <td className="px-2 py-2.5 text-right text-lg font-semibold tabular-nums text-brand-navy"><span className="text-gray-400">–</span></td>
      <td className="px-2 py-2.5"><Chip tone="info">โพสต์ใหม่ (Lemon8)</Chip></td>
      <td className="px-2 py-2.5 text-center text-sm font-semibold tabular-nums text-brand-navy"><span className="text-gray-400">–</span></td>
      <td className="px-2 py-2.5"><Chip tone="info">Lemon8</Chip></td>
      <td className="px-2 py-2.5">
        <button
          type="button"
          onClick={() => onOpen(d.id)}
          className="line-clamp-2 rounded text-left text-sm font-medium text-brand-blue [overflow-wrap:anywhere] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {d.title}
        </button>
      </td>
      <td className="px-2 py-2.5 text-xs text-gray-600 [overflow-wrap:anywhere]">{d.keyword}</td>
      <td className="px-2 py-2.5 text-center"><span className="text-gray-400">–</span></td>
      <td className="px-2 py-2.5"><span className="text-gray-400">–</span></td>
      <td className="px-2 py-2.5">
        <div className="flex items-center gap-2">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`${SD_API}/images/${cover}`} alt="รูปปกโพสต์" loading="lazy" className="h-12 w-9 rounded-md object-cover" />
          ) : null}
          {d.imageStatus === "running" ? (
            <span className="inline-flex items-center gap-1 text-xs text-gray-500">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              กำลังสร้างรูป
            </span>
          ) : (
            <span className="text-xs text-gray-600">{d.imageIds.length > 0 ? `${d.imageIds.length} รูป` : "ยังไม่มีรูป"}</span>
          )}
        </div>
      </td>
      <td className="px-2 py-2.5">
        <DraftInput value={d.assignee ?? ""} label="ผู้รับผิดชอบ" maxLength={80} onCommit={(v) => onPatch(d.id, { assignee: v })} />
      </td>
      <td className="px-2 py-2.5">
        <select
          aria-label="สถานะ"
          value={d.workStatus}
          className={cellInput}
          onChange={(e) => onPatch(d.id, { workStatus: e.target.value as WorkStatus })}
        >
          {WORK_STATUSES.map((w) => <option key={w} value={w}>{DRAFT_STATUS_LABEL[w]}</option>)}
        </select>
      </td>
      <td className="px-2 py-2.5">
        <DraftInput value={d.note ?? ""} label="หมายเหตุ" maxLength={500} onCommit={(v) => onPatch(d.id, { note: v })} />
      </td>
    </tr>
  );
}

const DraftRow = memo(DraftRowImpl);
export default DraftRow;
