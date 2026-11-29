"use client";

import Link from "next/link";
import { Home, Lock } from "lucide-react";
import { EntityAvatar } from "@/components/ds";
import { LANGUAGE_LABEL, SITE_TYPES, type ProjectListItem } from "@/lib/website-builder/types";
import { ProjectStatusChip, fmtDate } from "./shared";
import { pageTiles } from "./projects-list-logic";

/** Day + short month only: the full date does not fit a third of the card. The full date is the tooltip. */
function fmtDayMonth(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" }).format(d);
}

const TILE ="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200/70 bg-brand-mist/60 text-xs font-semibold text-gray-600";

export default function ProjectCard({ p }: { p: ProjectListItem }) {
  const tiles = pageTiles(p.pagePreviews, p.pageCount, 5);
  const siteType = p.siteType ? (SITE_TYPES.find((t) => t.value === p.siteType)?.label ?? p.siteType) : "";
  const stats = [
    { label: "หน้าเว็บ", value: p.pageCount, title: undefined },
    { label: "เวอร์ชัน", value: p.pageVersionCount, title: undefined },
    { label: "อัปเดต", value: fmtDayMonth(p.updatedAt), title: fmtDate(p.updatedAt) },
  ];
  return (
    <Link
      href={`/website-builder/projects/${p.id}`}
      className="relative flex min-w-0 flex-col gap-3 rounded-3xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur-xl transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue/40"
    >
      <div className="flex items-start gap-3">
        <EntityAvatar label={p.name} />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-brand-navy">{p.name}</span>
          <div className="truncate text-xs text-gray-500">{p.customerName || "-"}</div>
        </div>
        {p.locked ? (
          <span title="ล็อกแล้ว (อนุมัติแล้ว)" className="shrink-0 text-gray-400">
            <Lock className="h-4 w-4" aria-label="ล็อกแล้ว (อนุมัติแล้ว)" />
          </span>
        ) : null}
      </div>

      <div className="flex h-9 items-center gap-1.5">
        {tiles.length === 0 ? (
          <span className="text-xs text-gray-400">ยังไม่มีหน้าเว็บ</span>
        ) : tiles.map((t) =>
          t.kind === "more" ? (
            <span key="more" className={`${TILE} tabular-nums`}>+{t.count}</span>
          ) : (
            <span key={t.id} title={t.title} className={TILE}>
              {t.isHome ? <Home className="h-4 w-4" aria-hidden /> : t.text}
            </span>
          ),
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-2xl bg-brand-mist/60 px-3 py-2.5">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0" title={s.title}>
            <div className="truncate text-[11px] text-gray-500">{s.label}</div>
            <div className="truncate text-[15px] font-semibold tabular-nums text-brand-navy">{s.value}</div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-gray-200/70 pt-3 text-xs text-gray-500">
        <div className="min-w-0 truncate">{siteType ? `${siteType} · ` : ""}{LANGUAGE_LABEL[p.language]}</div>
        <div className="shrink-0"><ProjectStatusChip status={p.status} /></div>
      </div>
    </Link>
  );
}
