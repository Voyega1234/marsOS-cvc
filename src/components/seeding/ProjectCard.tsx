import Link from "next/link";
import { Chip, type ChipTone } from "@/components/ds";
import { PLATFORM_LABEL, type ProjectListItem } from "@/lib/seeding/types";
import { cn } from "@/lib/utils";
import { PLATFORM_BG } from "./platformStyle";
import ProjectLogo from "./ProjectLogo";
import { fmtDate } from "./shared";

export type ProjectState = "ready" | "todo" | "new" | "done" | "none";

/** Where a project stands. A chosen reply that waits to be posted comes first. */
export function projectState(p: ProjectListItem): { state: ProjectState; label: string; tone: ChipTone } {
  if (p.readyCount > 0) return { state: "ready", label: `พร้อมตอบ ${p.readyCount}`, tone: "ok" };
  if (p.searchCount === 0) return { state: "new", label: "ยังไม่ได้ดึง keyword", tone: "muted" };
  if (p.answerableCount === 0) return { state: "none", label: "ยังไม่เจอโพสต์", tone: "muted" };
  if (p.todoCount === 0) return { state: "done", label: "ตอบครบแล้ว", tone: "info" };
  return { state: "todo", label: `รอทำ ${p.todoCount}`, tone: "warn" };
}

const MAX_PLATFORMS = 4;

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-gray-500">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums text-gray-900">{value.toLocaleString("th-TH")}</dd>
    </div>
  );
}

export default function ProjectCard({ project: p }: { project: ProjectListItem }) {
  const status = projectState(p);
  const more = p.platforms.length - MAX_PLATFORMS;
  return (
    <li className="relative flex min-w-0 flex-col gap-3 rounded-3xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur-xl transition hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      <div className="flex min-w-0 items-center gap-3">
        <ProjectLogo name={p.name} logoId={p.logoId} className="h-11 w-11" />
        <div className="min-w-0 flex-1">
          <Link
            href={`/seeding/${p.id}`}
            title={p.name}
            className="block truncate text-sm font-semibold text-gray-900 after:absolute after:inset-0 after:rounded-3xl focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-blue/40"
          >
            {p.name}
          </Link>
          <p className="truncate text-xs text-gray-500">{p.brandName ? `แบรนด์ ${p.brandName}` : "ยังไม่ระบุแบรนด์"}</p>
        </div>
      </div>

      <ul aria-label="โพสต์ที่ตอบได้ แยกตามแพลตฟอร์ม" className="flex min-h-[1.5rem] flex-wrap gap-1.5">
        {p.platforms.slice(0, MAX_PLATFORMS).map((x) => (
          <li key={x.platform} className={cn("rounded-lg px-2 py-0.5 text-[11px] font-medium leading-5 text-white", PLATFORM_BG[x.platform])}>
            {PLATFORM_LABEL[x.platform]} {x.count}
          </li>
        ))}
        {more > 0 ? <li className="rounded-lg bg-gray-100 px-2 py-0.5 text-[11px] leading-5 text-gray-600">+{more}</li> : null}
        {p.platforms.length === 0 ? <li className="text-xs leading-6 text-gray-400">ยังไม่มีโพสต์ที่ตอบได้</li> : null}
      </ul>

      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-gray-200/70 pt-3">
        <Stat label="Keyword" value={p.searchCount} />
        <Stat label="ตอบได้" value={p.answerableCount} />
        <Stat label="ตอบแล้ว" value={p.doneCount} />
      </dl>

      <div className="flex min-w-0 items-center justify-between gap-2 border-t border-gray-200/70 pt-3">
        <span className="truncate text-[11px] text-gray-500">อัปเดต {fmtDate(p.updatedAt)}</span>
        <Chip tone={status.tone} dot className="shrink-0">{status.label}</Chip>
      </div>
    </li>
  );
}
