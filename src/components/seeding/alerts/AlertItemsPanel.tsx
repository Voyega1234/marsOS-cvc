"use client";

import { useEffect, useMemo, useState } from "react";
import { ClipboardCopy, Download, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip, EmptyState, Panel, Segmented } from "@/components/ds";
import { cn } from "@/lib/utils";
import { alertExportRows } from "@/lib/seeding/alerts/export";
import {
  ALERT_KINDS,
  ALERT_KIND_LABEL,
  type AlertItemDTO,
  type AlertKind,
  type AlertPromoteResult,
  type AlertSource,
} from "@/lib/seeding/alerts/types";
import {
  ALERT_SORTS,
  ALERT_SORT_LABEL,
  alertPlatformCounts,
  alertPriority,
  matchesPlatforms,
  sortAlertItems,
  type AlertSort,
} from "@/lib/seeding/alerts/view";
import { STATUS_CELL, rowsToCsv } from "@/lib/seeding/csv";
import { rowsToHtmlTable, rowsToTsv } from "@/lib/seeding/sheet";
import { PLATFORMS, PLATFORM_LABEL, WORK_STATUS_LABEL, canReadComments, type Platform, type PostDTO, type ProjectDTO } from "@/lib/seeding/types";
import AiJobDialog from "../AiJobDialog";
import CommentsViewer from "../CommentsViewer";
import HScroll from "../HScroll";
import PostDetailDialog from "../PostDetailDialog";
import ReadCommentsDialog from "../ReadCommentsDialog";
import { SD_API, api, errMsg, fmtDate } from "../shared";
import type { PaidJobs } from "../usePaidJobs";
import AlertCard from "./AlertCard";
import AlertRow, { ALERT_COLUMNS } from "./AlertRow";

type KindFilter = "all" | AlertKind;
type SourceFilter = "all" | AlertSource;
type SeedingFilter = "all" | "in" | "out";
type Layout = "card" | "table";

const LAYOUT_OPTIONS: { value: Layout; label: string }[] = [
  { value: "card", label: "Card" },
  { value: "table", label: "ตาราง" },
];

const SORT_OPTIONS = ALERT_SORTS.map((s) => ({ value: s, label: ALERT_SORT_LABEL[s] }));

/** Where the browser keeps the chosen layout, so the page opens the same way next time. */
const LAYOUT_KEY = "mars.seeding.alerts.layout";

const SOURCE_OPTIONS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "news", label: "Google News" },
  { value: "web", label: "Google Search" },
  { value: "rss", label: "RSS" },
];

const SEEDING_OPTIONS: { value: SeedingFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "out", label: "ยังไม่ส่งเข้า Seeding" },
  { value: "in", label: "อยู่ใน Seeding แล้ว" },
];

/** Cards or rows drawn at once. The page can hold a few hundred; the rest is one click away. */
const PAGE = 60;

function isToday(iso: string): boolean {
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

/** The table a Google Sheet pastes: rows the team chose come in green, like the Seeding export. */
function greenTable(rows: string[][]): string {
  return rowsToHtmlTable(rows, (row, i) => i > 0 && row[STATUS_CELL] === WORK_STATUS_LABEL.ready);
}

export default function AlertItemsPanel({ projectId, items, itemTotal, posts, project, archived, apifyReady, aiReady, jobs, onChanged }: {
  projectId: string;
  items: AlertItemDTO[];
  itemTotal: number;
  /** The Seeding posts of the pages that were sent to Seeding. */
  posts: PostDTO[];
  project: ProjectDTO;
  archived: boolean;
  apifyReady: boolean;
  aiReady: boolean;
  jobs: PaidJobs;
  onChanged: () => void;
}) {
  const [kind, setKind] = useState<KindFilter>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [seeding, setSeeding] = useState<SeedingFilter>("all");
  const [onlyBrand, setOnlyBrand] = useState(false);
  const [onlyToday, setOnlyToday] = useState(false);
  const [q, setQ] = useState("");
  // Platforms to show. Empty = every platform.
  const [platforms, setPlatforms] = useState<ReadonlySet<Platform>>(new Set());
  const [sort, setSort] = useState<AlertSort>("newest");
  const [layout, setLayout] = useState<Layout>("card");
  const [limit, setLimit] = useState(PAGE);

  // Read after the first draw: the server does not know what this browser chose.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(LAYOUT_KEY) === "table") setLayout("table");
    } catch {
      // Storage is blocked: the page just opens as cards.
    }
  }, []);

  function chooseLayout(next: Layout) {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Storage is blocked: the choice lasts until the page is closed.
    }
  }

  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // Item ids being sent to Seeding now.
  const [promoting, setPromoting] = useState<ReadonlySet<string>>(new Set());
  // What a "send to Seeding" answered, kept until the page reload brings the same links.
  const [sent, setSent] = useState<{ links: ReadonlyMap<string, string>; posts: ReadonlyMap<string, PostDTO> }>({ links: new Map(), posts: new Map() });
  const [dialog, setDialog] = useState<{ kind: "comments" | "reply"; posts: PostDTO[] } | null>(null);
  const [commentsId, setCommentsId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  // The page's own posts win: they are newer than what a send answered.
  const postsById = useMemo(() => {
    const m = new Map<string, PostDTO>(sent.posts);
    for (const p of posts) m.set(p.id, p);
    return m;
  }, [posts, sent.posts]);

  // Each item with the Seeding post of its page, when there is one.
  const linked = useMemo(
    () => items.map((i) => {
      const postId = i.postId ?? sent.links.get(i.id) ?? null;
      return postId === i.postId ? i : { ...i, postId };
    }),
    [items, sent.links],
  );
  const postOf = (i: AlertItemDTO): PostDTO | undefined => (i.postId ? postsById.get(i.postId) : undefined);

  // Filtered, put in the chosen order, then (by date only) cut into one group per day of first sight.
  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const post = (i: AlertItemDTO) => (i.postId ? postsById.get(i.postId) : undefined);
    // Everything but the platform choice, so each platform chip can say how many it holds.
    const beforePlatform = linked
      .filter((i) => (kind === "all" || i.kind === kind) && (source === "all" || i.source === source))
      .filter((i) => seeding === "all" || (seeding === "in") === !!post(i))
      .filter((i) => !onlyBrand || i.brandHit)
      .filter((i) => !onlyToday || isToday(i.firstSeenAt))
      .filter((i) => !needle || `${i.title} ${i.domain} ${i.term}`.toLowerCase().includes(needle));
    const counts = alertPlatformCounts(beforePlatform);
    const shown = sortAlertItems(beforePlatform.filter((i) => matchesPlatforms(i, platforms)), sort, post);
    const drawn = shown.slice(0, limit);
    const groups: { day: string | null; items: AlertItemDTO[] }[] = [];
    if (sort === "recommended") {
      if (drawn.length > 0) groups.push({ day: null, items: drawn });
    } else {
      for (const i of drawn) {
        const day = fmtDate(i.firstSeenAt);
        const last = groups[groups.length - 1];
        if (last && last.day === day) last.items.push(i);
        else groups.push({ day, items: [i] });
      }
    }
    return { shown, drawn, groups, counts, total: beforePlatform.length };
  }, [linked, postsById, kind, source, seeding, onlyBrand, onlyToday, q, platforms, sort, limit]);

  // Platforms that hold something now, and the ones chosen even when the other filters left them empty.
  const platformChips = PLATFORMS.filter((pl) => (view.counts.get(pl) ?? 0) > 0 || platforms.has(pl));
  const socialOnly = PLATFORMS.filter((pl) => pl !== "web" && (view.counts.get(pl) ?? 0) > 0);
  const hasWeb = (view.counts.get("web") ?? 0) > 0;
  const socialActive = socialOnly.length > 0 && platforms.size === socialOnly.length && socialOnly.every((pl) => platforms.has(pl));

  function togglePlatform(pl: Platform) {
    setPlatforms((cur) => {
      const next = new Set(cur);
      if (next.has(pl)) next.delete(pl);
      else next.add(pl);
      return next;
    });
  }

  const tickedItems = useMemo(() => linked.filter((i) => ticked.has(i.id)), [linked, ticked]);
  const allTicked = view.drawn.length > 0 && view.drawn.every((i) => ticked.has(i.id));

  function tick(id: string, on: boolean) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function tickAllDrawn() {
    setTicked((cur) => {
      const next = new Set(cur);
      for (const i of view.drawn) {
        if (allTicked) next.delete(i.id);
        else next.add(i.id);
      }
      return next;
    });
  }

  /**
   * Sends the pages that are not in Seeding yet (free: it only saves a row), and answers the Seeding post of every
   * page of the list that has one. null = the send failed and the person was told.
   */
  async function ensurePosts(list: AlertItemDTO[]): Promise<{ posts: PostDTO[]; result: AlertPromoteResult | null } | null> {
    const have = new Map<string, PostDTO>();
    for (const i of list) {
      const p = postOf(i);
      if (p) have.set(p.id, p);
    }
    const missing = list.filter((i) => !postOf(i) && i.canPromote);
    if (missing.length === 0) return { posts: Array.from(have.values()), result: null };
    const ids = missing.map((i) => i.id);
    setPromoting((cur) => new Set([...Array.from(cur), ...ids]));
    try {
      const r = await api<AlertPromoteResult>(`${SD_API}/projects/${projectId}/alerts/promote`, { method: "POST", json: { itemIds: ids } });
      setSent((cur) => {
        const links = new Map(cur.links);
        const kept = new Map(cur.posts);
        for (const l of r.links) links.set(l.itemId, l.postId);
        for (const p of r.posts) kept.set(p.id, p);
        return { links, posts: kept };
      });
      for (const p of r.posts) have.set(p.id, p);
      onChanged();
      return { posts: Array.from(have.values()), result: r };
    } catch (e) {
      toast.error(`ส่งเข้า Seeding ไม่สำเร็จ ${errMsg(e)}`);
      return null;
    } finally {
      setPromoting((cur) => {
        const next = new Set(cur);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  }

  async function sendToSeeding(list: AlertItemDTO[]) {
    const out = await ensurePosts(list);
    if (!out) return;
    const r = out.result;
    if (!r) {
      toast.message(list.some((i) => postOf(i)) ? "รายการที่เลือกอยู่ใน Seeding แล้ว" : "รายการที่เลือกส่งเข้า Seeding ไม่ได้");
      return;
    }
    let msg = `ส่งเข้า Seeding แล้ว ${r.created} รายการ`;
    if (r.existing > 0) msg += ` อีก ${r.existing} รายการมีอยู่แล้ว`;
    if (r.skipped > 0) msg += ` ข้าม ${r.skipped} รายการที่ลิงก์ใช้ไม่ได้`;
    toast.success(`${msg} ไม่มีค่าใช้จ่าย`);
  }

  // Opens the dialog that shows the price. The paid call starts only when the person confirms there.
  async function openJob(job: "comments" | "reply", list: AlertItemDTO[]) {
    const out = await ensurePosts(list);
    if (!out) return;
    const usable = out.posts.filter((p) => p.answerable && (job === "reply" || canReadComments(p.platform)));
    if (usable.length === 0) {
      toast.error(job === "comments" ? "รายการที่เลือกไม่มีโพสต์ที่อ่าน comment ได้" : "รายการที่เลือกไม่มีโพสต์ที่ตอบ comment ได้");
      return;
    }
    setDialog({ kind: job, posts: usable });
  }

  // Ticked rows, or every row the filters show when nothing is ticked.
  const exportList = tickedItems.length > 0 ? tickedItems : view.shown;

  function downloadCsv() {
    const rows = alertExportRows(exportList, postsById, window.location.origin);
    const url = URL.createObjectURL(new Blob([rowsToCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `google-alerts-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`ดาวน์โหลดแล้ว ${Math.max(0, rows.length - 1)} รายการ`);
  }

  async function copyForSheet() {
    if (copying) return;
    setCopying(true);
    try {
      const rows = alertExportRows(exportList, postsById, window.location.origin);
      try {
        if (typeof ClipboardItem === "undefined") throw new Error("no ClipboardItem");
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([greenTable(rows)], { type: "text/html" }),
            "text/plain": new Blob([rowsToTsv(rows)], { type: "text/plain" }),
          }),
        ]);
      } catch {
        await navigator.clipboard.writeText(rowsToTsv(rows));
      }
      toast.success(`คัดลอกแล้ว ${Math.max(0, rows.length - 1)} รายการ${tickedItems.length > 0 ? " (ที่ติ๊กไว้)" : " (ทั้งหมดที่แสดง เพราะยังไม่ได้ติ๊ก)"} เปิด Google Sheet แล้วกดวาง`);
    } catch (e) {
      toast.error(`คัดลอกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setCopying(false);
    }
  }

  const sendingBulk = tickedItems.some((i) => promoting.has(i.id));
  const commentsPost = commentsId ? postsById.get(commentsId) : undefined;

  return (
    <Panel
      title="Content ที่เจอ"
      subtitle={`แสดง ${items.length} จาก ${itemTotal} รายการ · ส่งเข้า Seeding และ Export ไม่มีค่าใช้จ่าย · อ่าน comment กับแนะนำคำตอบมีค่าใช้จ่าย ระบบบอกราคาก่อนทุกครั้ง และบันทึกลง AI Cost`}
    >
      {items.length === 0 ? (
        <EmptyState title="ยังไม่มีรายการ" description="เพิ่มคำที่ติดตามพร้อมลิงก์ RSS ของ Google Alerts แล้วเปิดรอบวันทำงาน หรือกด Scan ใหม่" />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-1 gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented<KindFilter>
                ariaLabel="กรองตามประเภทของคำ"
                size="sm"
                value={kind}
                onChange={setKind}
                options={[{ value: "all", label: "ทั้งหมด" }, ...ALERT_KINDS.map((k) => ({ value: k, label: ALERT_KIND_LABEL[k] }))]}
              />
              <Segmented<SourceFilter> ariaLabel="กรองตามแหล่ง" size="sm" value={source} onChange={setSource} options={SOURCE_OPTIONS} />
              <Segmented<SeedingFilter> ariaLabel="กรองตามการส่งเข้า Seeding" size="sm" value={seeding} onChange={setSeeding} options={SEEDING_OPTIONS} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="กรองตามแพลตฟอร์ม">
              <Chip active={platforms.size === 0} tone={platforms.size === 0 ? "info" : "muted"} onClick={() => setPlatforms(new Set())}>
                ทุกแพลตฟอร์ม {view.total}
              </Chip>
              {hasWeb && socialOnly.length > 0 ? (
                <Chip active={socialActive} tone={socialActive ? "info" : "muted"} onClick={() => setPlatforms(socialActive ? new Set() : new Set(socialOnly))}>
                  ไม่เอาเว็บไซต์ทั่วไป
                </Chip>
              ) : null}
              {platformChips.map((pl) => (
                <Chip key={pl} active={platforms.has(pl)} tone={platforms.has(pl) ? "info" : "muted"} onClick={() => togglePlatform(pl)}>
                  {PLATFORM_LABEL[pl]} {view.counts.get(pl) ?? 0}
                </Chip>
              ))}
              <span className="text-xs text-gray-500">เลือกได้หลายแพลตฟอร์ม</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" className="h-4 w-4" checked={onlyBrand} onChange={(e) => setOnlyBrand(e.target.checked)} />
                เฉพาะที่เอ่ยถึงแบรนด์
              </label>
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" className="h-4 w-4" checked={onlyToday} onChange={(e) => setOnlyToday(e.target.checked)} />
                เฉพาะวันนี้
              </label>
            </div>
            <Input value={q} placeholder="ค้นหาจากหัวข้อ โดเมน หรือคำที่ติดตาม" aria-label="ค้นหารายการ" onChange={(e) => setQ(e.target.value)} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-gray-600">แสดงแบบ</span>
                <Segmented<Layout> ariaLabel="รูปแบบการแสดง" size="sm" value={layout} onChange={chooseLayout} options={LAYOUT_OPTIONS} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-gray-600">เรียง</span>
                <Segmented<AlertSort> ariaLabel="เรียงลำดับ" size="sm" value={sort} onChange={setSort} options={SORT_OPTIONS} />
              </div>
              {sort === "recommended" ? (
                <p className="basis-full text-xs text-gray-500">
                  คะแนนแนะนำ 0–100 คิดจากข้อมูลที่มีอยู่แล้ว ไม่มีค่าใช้จ่าย: ตอบ comment ได้ 40 · เอ่ยถึงแบรนด์ 25 · มีชื่อคู่แข่ง 15 · คะแนน Seeding ของโพสต์ สูงสุด 20 คะแนนเท่ากันเรียงใหม่ไปเก่า
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" className="h-4 w-4" checked={allTicked} disabled={view.drawn.length === 0} onChange={tickAllDrawn} />
                เลือกทั้งหมดที่แสดง ({view.drawn.length})
              </label>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" disabled={exportList.length === 0} onClick={downloadCsv}>
                  <Download className="mr-1.5 h-4 w-4" aria-hidden />
                  Export CSV
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={exportList.length === 0 || copying} onClick={() => void copyForSheet()}>
                  {copying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <ClipboardCopy className="mr-1.5 h-4 w-4" aria-hidden />}
                  คัดลอกลง Google Sheet
                </Button>
              </div>
            </div>
          </div>

          {tickedItems.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand-blue/30 bg-brand-mist/60 p-3 text-sm">
              <span className="font-medium text-brand-navy">ติ๊กแล้ว {tickedItems.length} รายการ</span>
              <Button type="button" size="sm" variant="outline" disabled={archived || sendingBulk} onClick={() => void sendToSeeding(tickedItems)}>
                {sendingBulk ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : null}
                ส่งเข้า Seeding
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={archived || sendingBulk} onClick={() => void openJob("comments", tickedItems)}>อ่าน comment</Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={archived || sendingBulk || !aiReady}
                title={aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY"}
                onClick={() => void openJob("reply", tickedItems)}
              >
                แนะนำคำตอบ
              </Button>
              <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setTicked(new Set())}>
                <X className="mr-1 h-4 w-4" aria-hidden />
                เอาติ๊กออก
              </Button>
              <p className="basis-full text-xs text-gray-600">
                อ่าน comment กับแนะนำคำตอบทำกับโพสต์ใน Seeding รายการที่ยังไม่อยู่ใน Seeding ระบบจะส่งเข้าให้ก่อน (ฟรี) แล้วแสดงราคาให้กดยืนยัน
              </p>
            </div>
          ) : null}

          {view.shown.length === 0 ? (
            <EmptyState title="ไม่มีรายการที่ตรงกับตัวกรอง" description="ลองเปลี่ยนหรือล้างตัวกรอง" />
          ) : (
            <>
              {layout === "table" ? (
                <HScroll label="ตาราง Content ที่เจอ" className="max-h-[75vh] rounded-xl border border-gray-200">
                  <table className="w-full min-w-[112rem] table-fixed text-left">
                    <thead className="sticky top-0 z-10 bg-white">
                      <tr className="text-xs text-gray-500">
                        <th className="w-10 px-2 py-2">
                          <input type="checkbox" aria-label="ติ๊กทั้งหมดที่เห็น" className="h-4 w-4" checked={allTicked} onChange={tickAllDrawn} />
                        </th>
                        {ALERT_COLUMNS.map((c) => <th key={c.label} className={cn("px-2 py-2 font-medium", c.width, c.align)}>{c.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {view.drawn.map((i) => {
                        const post = postOf(i);
                        return (
                          <AlertRow
                            key={i.id}
                            item={i}
                            post={post}
                            priority={alertPriority(i, post)}
                            ticked={ticked.has(i.id)}
                            onTick={(on) => tick(i.id, on)}
                            locked={archived}
                            aiReady={aiReady}
                            busyComments={post ? jobs.busyComments.has(post.id) : false}
                            busyReply={post ? jobs.busyReplies.has(post.id) : false}
                            promoting={promoting.has(i.id)}
                            onPromote={() => void sendToSeeding([i])}
                            onReadComments={() => void openJob("comments", [i])}
                            onViewComments={() => { if (post) setCommentsId(post.id); }}
                            onReply={() => void openJob("reply", [i])}
                            onOpenDetail={() => { if (post) setDetailId(post.id); }}
                          />
                        );
                      })}
                    </tbody>
                  </table>
                </HScroll>
              ) : (
                view.groups.map((g) => (
                  <section key={g.day ?? "all"} className="grid grid-cols-1 gap-2">
                    {g.day ? <h3 className="text-xs font-semibold text-gray-500">{g.day} ({g.items.length})</h3> : null}
                    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                      {g.items.map((i) => {
                        const post = postOf(i);
                        return (
                          <AlertCard
                            key={i.id}
                            item={i}
                            post={post}
                            priority={alertPriority(i, post)}
                            ticked={ticked.has(i.id)}
                            onTick={(on) => tick(i.id, on)}
                            locked={archived}
                            aiReady={aiReady}
                            busyComments={post ? jobs.busyComments.has(post.id) : false}
                            busyReply={post ? jobs.busyReplies.has(post.id) : false}
                            promoting={promoting.has(i.id)}
                            onPromote={() => void sendToSeeding([i])}
                            onReadComments={() => void openJob("comments", [i])}
                            onViewComments={() => { if (post) setCommentsId(post.id); }}
                            onReply={() => void openJob("reply", [i])}
                            onOpenDetail={() => { if (post) setDetailId(post.id); }}
                          />
                        );
                      })}
                    </ul>
                  </section>
                ))
              )}
              {view.drawn.length < view.shown.length ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                  <span>แสดง {view.drawn.length} จาก {view.shown.length} รายการ</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => setLimit((n) => n + PAGE)}>แสดงเพิ่ม</Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      )}

      {dialog?.kind === "comments" ? (
        <ReadCommentsDialog posts={dialog.posts} apifyReady={apifyReady} onClose={() => setDialog(null)} onConfirm={jobs.readComments} />
      ) : null}
      {dialog?.kind === "reply" ? (
        <AiJobDialog kind="reply" posts={dialog.posts} onClose={() => setDialog(null)} onConfirm={(ids) => jobs.writeReplies(ids)} />
      ) : null}
      {commentsPost ? (
        <CommentsViewer
          key={commentsPost.id}
          post={commentsPost}
          project={project}
          apifyReady={apifyReady}
          jobs={jobs}
          onOpenDetail={(id) => { setCommentsId(null); setDetailId(id); }}
          onClose={() => setCommentsId(null)}
        />
      ) : null}
      {detailId ? (
        <PostDetailDialog
          key={detailId}
          projectId={projectId}
          postId={detailId}
          post={postsById.get(detailId)}
          aiReady={aiReady}
          apifyReady={apifyReady}
          hasLinks={project.links.length > 0}
          jobs={jobs}
          onClose={() => setDetailId(null)}
          onChanged={onChanged}
        />
      ) : null}
    </Panel>
  );
}
