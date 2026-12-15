"use client";

import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ExternalLink } from "lucide-react";
import { Chip, type ChipTone } from "@/components/ds";
import { cn } from "@/lib/utils";
import { brokenStatusText } from "@/lib/website-monitor/links/labels";
import { CRAWLER_SORTS, crawlerFilterLabel, type CrawlerTab } from "@/lib/website-monitor/links/crawler-types";
import { HELP_UNDERLINE, HeadHelp } from "../HeadHelp";
import type { CrawlerQuery } from "./crawler-query";

export const nf = new Intl.NumberFormat("en-US");

export function fmtN(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? nf.format(n) : "–";
}

export function Dash() {
  return <span className="text-gray-400">–</span>;
}

/** The numbers of the page, or a dash when the value is not known. */
export function NumCell({ n, title }: { n: number | null | undefined; title?: string }) {
  if (typeof n !== "number") return <td className="num"><Dash /></td>;
  return <td className="num" title={title}>{nf.format(n)}</td>;
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export function splitUrl(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.host, path: `${u.pathname}${u.search}` || "/" };
  } catch {
    return { host: "", path: url };
  }
}

/** A link that opens in a new tab; the full URL is in the tooltip. Text that is not an http(s) URL is shown as plain text. */
export function ExtLink({ url, children, className }: { url: string; children?: ReactNode; className?: string }) {
  if (!isHttpUrl(url)) return <span title={url} className={className}>{children ?? url}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" title={url} className={cn("hover:underline", className)}>
      {children ?? url}
    </a>
  );
}

export function ScopeChip({ internal }: { internal: boolean }) {
  return <Chip tone={internal ? "info" : "muted"}>{internal ? "Internal" : "External"}</Chip>;
}

function statusTone(httpStatus: number | null, error: string | null): ChipTone {
  if (error) return "bad";
  if (httpStatus === null) return "muted";
  if (httpStatus >= 400) return "bad";
  if (httpStatus >= 300) return "warn";
  return "ok";
}

/** Status of a page or an item. A redirect shows where it goes in the tooltip; `emptyLabel` says what no answer means. */
export function StatusBadge({ httpStatus, error, redirectUrl, emptyLabel }: {
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  emptyLabel: string;
}) {
  if (httpStatus === null && !error) return <Chip tone="muted">{emptyLabel}</Chip>;
  const text = brokenStatusText(httpStatus, error);
  const title = redirectUrl ? `Redirect ไปที่ ${redirectUrl}` : error ? text : undefined;
  return <Chip tone={statusTone(httpStatus, error)} title={title}>{redirectUrl ? `${text} →` : text}</Chip>;
}

const MAX_CHIPS = 3;

/** Issue chips of a row: at most three, then "+n" with the rest in the tooltip. */
export function IssueChips({ tab, issues }: { tab: CrawlerTab; issues: string[] }) {
  if (issues.length === 0) return <span className="text-xs text-gray-400">ไม่พบปัญหา</span>;
  const shown = issues.slice(0, MAX_CHIPS);
  const rest = issues.slice(MAX_CHIPS);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((id) => (
        <Chip key={id} tone="warn" className="!py-0.5 text-[11px]">{crawlerFilterLabel(tab, id)}</Chip>
      ))}
      {rest.length > 0 ? (
        <Chip tone="muted" className="!py-0.5 text-[11px]" title={rest.map((id) => crawlerFilterLabel(tab, id)).join(", ")}>
          +{rest.length}
        </Chip>
      ) : null}
    </div>
  );
}

export interface Column {
  label: string;
  /** Id in CRAWLER_SORTS of the tab; no id = not sortable. */
  sort?: string;
  num?: boolean;
  /** Shown when the pointer rests on the heading: what the column is and what its values mean. */
  help?: string;
  className?: string;
}

/** Sticky header row; the columns the server can sort by are buttons with an arrow. */
export function TableHead({ tab, columns, query, onSort }: {
  tab: CrawlerTab;
  columns: Column[];
  query: CrawlerQuery;
  onSort: (column: string) => void;
}) {
  return (
    <thead>
      <tr>
        {columns.map((c, i) => {
          const sortable = c.sort !== undefined && CRAWLER_SORTS[tab].includes(c.sort);
          const active = sortable && query.sort === c.sort;
          const Icon = !active ? ArrowUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
          return (
            <th
              key={`${i}-${c.label}`}
              scope="col"
              aria-sort={active ? (query.dir === "asc" ? "ascending" : "descending") : undefined}
              className={cn("sticky top-0 z-10 bg-card", c.num && "num", c.className)}
            >
              {sortable && c.sort ? (
                <HeadHelp help={c.help} align={c.num ? "end" : "start"} asChild>
                  <button
                    type="button"
                    onClick={() => onSort(c.sort as string)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded hover:text-brand-navy",
                      active ? "font-semibold text-brand-navy" : "",
                    )}
                  >
                    <span className={c.help ? HELP_UNDERLINE : undefined}>{c.label}</span>
                    <Icon className={cn("h-3 w-3", active ? "" : "opacity-40")} aria-hidden />
                  </button>
                </HeadHelp>
              ) : (
                <HeadHelp help={c.help} align={c.num ? "end" : "start"}>{c.label}</HeadHelp>
              )}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

/** Scroll box of a table: header row stays on top while the rows scroll; dims while new rows load (no layout jump). */
export function TableShell({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <div
      aria-busy={busy}
      className={cn(
        "max-h-[calc(100vh-13rem)] min-h-[200px] w-full overflow-auto transition-opacity duration-200",
        busy && "pointer-events-none opacity-50",
      )}
    >
      {children}
    </div>
  );
}

/** URL cell with a "↗" hint: the path in bold, the host small under it. */
export function PathCell({ url, subtitle }: { url: string; subtitle?: string | null }) {
  const { host, path } = splitUrl(url);
  return (
    <div className="min-w-[200px] max-w-[320px]">
      <ExtLink url={url} className="flex items-center gap-1 font-medium text-brand-navy">
        <span className="truncate">{path}</span>
        <ExternalLink className="h-3 w-3 shrink-0 text-gray-400" aria-hidden />
      </ExtLink>
      {subtitle ? <div className="truncate text-xs text-gray-600" title={subtitle}>{subtitle}</div> : null}
      {host ? <div className="truncate text-[11px] text-gray-400">{host}</div> : null}
    </div>
  );
}
