"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCopy, Download, Loader2, MessagesSquare } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip, EmptyState, Panel, SearchPill, Segmented } from "@/components/ds";
import { cn } from "@/lib/utils";
import { rowsToHtmlTable, rowsToTsv } from "@/lib/seeding/sheet";
import { READY_LABELS, STATUS_CELL } from "@/lib/seeding/csv";
import {
  PLATFORMS,
  PLATFORM_LABEL,
  type Lemon8Setup,
  type Platform,
  type PostDTO,
  type ProjectDTO,
  type SearchDTO,
  type WorkStatus,
} from "@/lib/seeding/types";
import BulkBar from "./BulkBar";
import CommentsViewer from "./CommentsViewer";
import DraftDetailDialog from "./DraftDetailDialog";
import DraftRow from "./DraftRow";
import {
  STAGES,
  STAGE_LABEL,
  boardColumns,
  filterDrafts,
  filterPosts,
  platformCounts,
  scanDayLabel,
  scanDays,
  stageCounts,
  viewCounts,
  type PostView,
  type StageFilter,
} from "./filters";
import HScroll from "./HScroll";
import Lemon8Panel from "./Lemon8Panel";
import PostBoard from "./PostBoard";
import PostDetailDialog from "./PostDetailDialog";
import ProjectDialog from "./ProjectDialog";
import PostRow, { type PostPatch } from "./PostRow";
import { SD_API, api, errMsg, selectCls } from "./shared";
import type { PaidJobs } from "./usePaidJobs";
import type { DraftPatch, Lemon8Jobs } from "./useLemon8";

/** Rows drawn at once. A project can hold several hundred posts; the rest is one click away. */
const PAGE = 100;

/** Columns of the summary table. Fixed widths: with less room the table scrolls sideways and nothing is squeezed. */
const COLUMNS: { label: string; width: string; align?: string }[] = [
  { label: "คะแนน", width: "w-[4.5rem]", align: "text-right" },
  { label: "แนะนำ", width: "w-[14rem]" },
  { label: "อันดับ", width: "w-[4rem]", align: "text-center" },
  { label: "ประเภท", width: "w-[7rem]" },
  { label: "หัวข้อ", width: "w-[19rem]" },
  { label: "Keyword", width: "w-[11rem]" },
  { label: "comment", width: "w-[8rem]", align: "text-center" },
  { label: "คู่แข่ง", width: "w-[12rem]" },
  { label: "คำตอบ/รูป", width: "w-[9.5rem]" },
  { label: "ผู้รับผิดชอบ", width: "w-[9.5rem]" },
  { label: "สถานะ", width: "w-[9rem]" },
  { label: "หมายเหตุ", width: "w-[12rem]" },
];

/** The table a Google Sheet pastes: rows the team chose come in green, like on this page. */
function greenTable(rows: string[][]): string {
  return rowsToHtmlTable(rows, (row, i) => i > 0 && READY_LABELS.includes(row[STATUS_CELL]));
}

/** A status chip of the table names both kinds of work once the project has new Lemon8 posts. */
function stageChipLabel(stage: StageFilter, withDrafts: boolean): string {
  if (stage === "all") return "ทุกสถานะ";
  if (stage === "skip") return "ข้าม";
  if (withDrafts && stage === "ready") return `${STAGE_LABEL.ready} / พร้อมโพสต์`;
  if (withDrafts && stage === "done") return `${STAGE_LABEL.done} / โพสต์แล้ว`;
  return STAGE_LABEL[stage];
}

const EXPORTS = [
  { scope: "selected", label: "ที่ติ๊กแล้ว" },
  { scope: "answerable", label: "ตอบได้ทั้งหมด" },
  { scope: "all", label: "ทั้งหมด" },
] as const;

export default function PostsPanel({ projectId, project, posts, searches, apifyReady, aiReady, jobs, lemon8, lemon8Setup, onLemon8Setup, onPatch, onChanged }: {
  projectId: string;
  project: ProjectDTO;
  posts: PostDTO[];
  searches: SearchDTO[];
  apifyReady: boolean;
  aiReady: boolean;
  jobs: PaidJobs;
  lemon8: Lemon8Jobs;
  lemon8Setup: Lemon8Setup;
  onLemon8Setup: (s: Lemon8Setup) => void;
  onPatch: (ids: string[], patch: PostPatch) => void;
  onChanged: () => void;
}) {
  const [view, setView] = useState<PostView>("answerable");
  const [keyword, setKeyword] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [query, setQuery] = useState("");
  /** The work status the summary table shows. The board always shows every status, one per column. */
  const [stage, setStage] = useState<StageFilter>("all");
  /** The scan day (YYYY-MM-DD, Thai time) the whole page shows. Empty = every day. */
  const [scanDay, setScanDay] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [comments, setComments] = useState<{ id: string; from: "board" | "table" } | null>(null);
  const openDetail = useCallback((id: string) => { setComments(null); setDetailId(id); }, []);
  const boardComments = useCallback((id: string) => setComments({ id, from: "board" }), []);
  const tableComments = useCallback((id: string) => setComments({ id, from: "table" }), []);
  const lemon8Patch = lemon8.patch;
  const patchDraft = useCallback((id: string, p: DraftPatch) => { void lemon8Patch(id, p); }, [lemon8Patch]);

  // A keyword that was deleted must not leave the list empty with no way to see why.
  const keywords = useMemo(() => Array.from(new Set(searches.filter((s) => s.status === "done").map((s) => s.keyword))), [searches]);
  useEffect(() => {
    if (keyword && !keywords.includes(keyword)) setKeyword("");
  }, [keyword, keywords]);
  useEffect(() => setLimit(PAGE), [view, keyword, platform, query, stage, scanDay]);

  const drafts = lemon8.drafts;
  // Scan days come from the pulls that posts and new Lemon8 posts still point at, newest first.
  const days = useMemo(() => scanDays(searches, posts, drafts), [searches, posts, drafts]);
  const scan = useMemo(() => days.find((d) => d.day === scanDay) ?? null, [days, scanDay]);
  // A day whose keywords were deleted or pulled again must not leave the page empty with no way to see why.
  useEffect(() => {
    if (scanDay && !days.some((d) => d.day === scanDay)) setScanDay("");
  }, [scanDay, days]);

  const baseFilter = useMemo(() => ({ view, keyword, platform, query, scan }), [view, keyword, platform, query, scan]);
  const filter = useMemo(() => ({ ...baseFilter, stage }), [baseFilter, stage]);
  const filtered = useMemo(() => filterPosts(posts, filter), [posts, filter]);
  // The chips sit above the board, so they count answerable posts; the "all" table view also needs the "website" ones.
  const chipFilter = useMemo(() => ({ view: view === "all" ? ("all" as const) : ("answerable" as const), keyword, platform, query, scan }), [view, keyword, platform, query, scan]);
  const counts = useMemo(() => platformCounts(posts, chipFilter), [posts, chipFilter]);
  const boardPosts = useMemo(() => filterPosts(posts, { view: "answerable", keyword, platform, query, scan }), [posts, keyword, platform, query, scan]);
  const skipped = useMemo(() => boardPosts.filter((p) => p.workStatus === "skip").length, [boardPosts]);
  const totals = useMemo(() => viewCounts(posts), [posts]);
  const shown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);

  const cardDrafts = useMemo(() => filterDrafts(drafts, { view: "all", keyword, platform, query, scan }), [drafts, keyword, platform, query, scan]);
  const tableDrafts = useMemo(() => filterDrafts(drafts, filter), [drafts, filter]);
  const stageTotals = useMemo(() => stageCounts(posts, drafts, baseFilter), [posts, drafts, baseFilter]);
  const stageChips: StageFilter[] = ["all", ...STAGES, ...(stageTotals.skip > 0 || stage === "skip" ? (["skip"] as const) : [])];
  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected).length, [drafts]);
  const doneSearches = useMemo(() => {
    // The newest finished pull of each keyword, which is the one posts are written from.
    const seen = new Set<string>();
    return searches
      .filter((s) => s.status === "done" && !seen.has(s.keyword) && seen.add(s.keyword))
      .map((s) => ({ id: s.id, keyword: s.keyword, answerableCount: s.answerableCount }));
  }, [searches]);
  const draftOpen = draftId ? drafts.find((d) => d.id === draftId) : undefined;

  // Previous / next in the comment viewer follow the list it was opened from.
  const commentsPost = comments ? posts.find((p) => p.id === comments.id) : undefined;
  const commentsList = useMemo(() => {
    if (!comments) return [];
    if (comments.from === "table") return filtered.filter((p) => p.answerable).map((p) => p.id);
    return Object.values(boardColumns(boardPosts)).flat().map((p) => p.id);
  }, [comments, filtered, boardPosts]);
  const commentsAt = comments ? commentsList.indexOf(comments.id) : -1;
  const goComments = (at: number) => setComments((c) => (c && commentsList[at] ? { ...c, id: commentsList[at] } : c));

  const selectedPosts = useMemo(() => posts.filter((p) => p.selected), [posts]);
  const selectedIds = useMemo(() => selectedPosts.map((p) => p.id), [selectedPosts]);
  const visibleAnswerable = useMemo(() => shown.filter((p) => p.answerable), [shown]);
  const allTicked = visibleAnswerable.length > 0 && visibleAnswerable.every((p) => p.selected);

  function tickAllVisible() {
    const ids = visibleAnswerable.filter((p) => p.selected === allTicked).map((p) => p.id);
    if (ids.length > 0) onPatch(ids, { selected: !allTicked });
  }

  // Copies the rows the CSV would hold, as a table Google Sheet pastes cell by cell.
  async function copyForSheet() {
    if (copying) return;
    const scope = selectedIds.length > 0 || selectedDrafts > 0 ? "selected" : "answerable";
    setCopying(true);
    try {
      const rowsP = api<{ rows: string[][] }>(`${SD_API}/projects/${projectId}/export?scope=${scope}&format=json`);
      let rows: string[][];
      try {
        if (typeof ClipboardItem === "undefined") throw new Error("no ClipboardItem");
        // Promises go into the item so Safari still sees the click that started the copy.
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": rowsP.then((r) => new Blob([greenTable(r.rows)], { type: "text/html" })),
            "text/plain": rowsP.then((r) => new Blob([rowsToTsv(r.rows)], { type: "text/plain" })),
          }),
        ]);
        rows = (await rowsP).rows;
      } catch {
        rows = (await rowsP).rows;
        await navigator.clipboard.writeText(rowsToTsv(rows));
      }
      const n = Math.max(0, rows.length - 1);
      toast.success(`คัดลอกแล้ว ${n} โพสต์${scope === "selected" ? " (ที่ติ๊กไว้)" : " (ตอบได้ทั้งหมด เพราะยังไม่ได้ติ๊ก)"} เปิด Google Sheet แล้วกดวาง`);
    } catch (e) {
      toast.error(`คัดลอกไม่สำเร็จ ${errMsg(e)}`);
    } finally {
      setCopying(false);
    }
  }

  const activePlatforms = PLATFORMS.filter((pl) => (counts.get(pl) ?? 0) > 0 || pl === platform);

  return (
    <div className="grid grid-cols-1 gap-4">
      <Panel title="บอร์ดงาน Seeding" subtitle="อ่าน comment ขอคำตอบ แล้วเลือกข้อความที่จะใช้ โพสต์ที่เลือกแล้วจะเป็นสีเขียว ลาก card ไปคอลัมน์อื่นได้ถ้ากดผิด">
        {posts.length === 0 ? (
          <EmptyState className="py-8" icon={<MessagesSquare className="h-6 w-6" />} title="ยังไม่มีโพสต์" description="ดึงอันดับของ keyword ก่อน โพสต์ที่เจอจะขึ้นที่นี่" />
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <select aria-label="Keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} className={cn(selectCls, "w-auto min-w-[10rem] max-w-full")}>
                <option value="">ทุก keyword</option>
                {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              {days.length > 0 ? (
                <select aria-label="วันที่ scan" value={scanDay} onChange={(e) => setScanDay(e.target.value)} className={cn(selectCls, "w-auto min-w-[10rem] max-w-full")}>
                  <option value="">ทุกวันที่ scan</option>
                  {days.map((d) => <option key={d.day} value={d.day}>scan {scanDayLabel(d.day)} ({d.count})</option>)}
                </select>
              ) : null}
              <SearchPill value={query} onChange={setQuery} placeholder="ค้นหาหัวข้อ เว็บ หมายเหตุ" className="w-full sm:w-64" />
            </div>
            <p className="mb-2 text-xs text-gray-500">
              ตัวกรองด้านบนใช้กับทั้งบอร์ด โพสต์ใหม่ Lemon8 และตารางสรุปด้านล่าง เลือกวันที่ scan เพื่อดูเฉพาะงานของรอบนั้น
              {scan ? ` (กำลังดูรอบ ${scanDayLabel(scan.day)})` : ""}
            </p>

            <div className="mb-3 flex flex-wrap gap-1.5">
              <Chip active={platform === "all"} tone={platform === "all" ? "info" : "muted"} onClick={() => setPlatform("all")}>ทุกแพลตฟอร์ม</Chip>
              {activePlatforms.map((pl) => (
                <Chip key={pl} active={platform === pl} tone={platform === pl ? "info" : "muted"} onClick={() => setPlatform(platform === pl ? "all" : pl)}>
                  {PLATFORM_LABEL[pl]} {counts.get(pl) ?? 0}
                </Chip>
              ))}
            </div>

            {!project.brandName && project.competitors.length === 0 ? (
              <p className="mb-3 text-xs text-gray-500">ใส่ชื่อแบรนด์และคู่แข่งในโปรเจกต์ก่อน ระบบถึงจะบอกได้ว่าใครถูกพูดถึง</p>
            ) : null}
            {project.links.length === 0 ? (
              <p className="mb-3 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span>ยังไม่ได้ใส่ลิงก์เว็บเรา คำตอบที่แนะนำจะไม่มีลิงก์กลับมาที่เว็บ</span>
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setLinksOpen(true)}>ใส่ลิงก์</Button>
              </p>
            ) : null}

            {totals.answerable === 0 ? (
              <p className="py-8 text-center text-sm text-gray-500">keyword นี้ไม่เจอโพสต์ที่ตอบ comment ได้ ลองคำที่คนใช้ถามกัน เช่น เติมคำว่า รีวิว หรือ pantip</p>
            ) : (
              <PostBoard
                posts={boardPosts}
                drafts={cardDrafts}
                project={project}
                apifyReady={apifyReady}
                aiReady={aiReady}
                jobs={jobs}
                onPatch={onPatch}
                onOpen={openDetail}
                onComments={boardComments}
                onOpenDraft={setDraftId}
                onPatchDraft={patchDraft}
              />
            )}
            {skipped > 0 ? <p className="mt-2 text-xs text-gray-500">ข้ามไว้ {skipped} โพสต์ ดูได้ในตารางด้านล่าง</p> : null}
          </>
        )}
      </Panel>

      {doneSearches.length > 0 || drafts.length > 0 || lemon8.storageMissing ? (
        <Lemon8Panel
          lemon8={lemon8}
          drafts={cardDrafts}
          doneSearches={doneSearches}
          setup={lemon8Setup}
          onSetupChange={onLemon8Setup}
          aiReady={aiReady}
          onOpen={setDraftId}
          onPatch={patchDraft}
        />
      ) : null}

      {posts.length > 0 || drafts.length > 0 ? (
        <Panel
          title="สรุปโพสต์ที่แนะนำให้ไปตอบ"
          subtitle="เรียงจากควรไปก่อน ข้อความตอบและลิงก์รูปจะขึ้นในไฟล์ส่งออกเฉพาะโพสต์ที่เลือกเป็นพร้อมตอบแล้ว ส่วนโพสต์ใหม่ Lemon8 ข้อความและรูปขึ้นทุกสถานะ ยกเว้นข้าม"
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-gray-500">ส่งออก</span>
              {EXPORTS.map((x) => (
                <a
                  key={x.scope}
                  href={`${SD_API}/projects/${projectId}/export?scope=${x.scope}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}
                >
                  <Download className="h-3.5 w-3.5" />
                  {x.label}
                </a>
              ))}
              <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={copying} onClick={() => void copyForSheet()}>
                {copying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
                คัดลอกไปวางใน Google Sheet
              </Button>
            </div>
          }
        >
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Segmented<PostView>
              ariaLabel="มุมมอง"
              value={view}
              onChange={setView}
              options={[
                { value: "answerable", label: "ตอบได้", count: totals.answerable + drafts.length },
                { value: "selected", label: "ที่ติ๊กแล้ว", count: totals.selected + selectedDrafts },
                { value: "all", label: "ทั้งหมด", count: totals.all + drafts.length },
              ]}
            />
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="สถานะการทำงาน">
            <span className="text-xs text-gray-500">สถานะ</span>
            {stageChips.map((s) => (
              <Chip key={s} active={stage === s} tone={stage === s ? "info" : "muted"} onClick={() => setStage(stage === s ? "all" : s)}>
                {stageChipLabel(s, drafts.length > 0)} {stageTotals[s]}
              </Chip>
            ))}
          </div>

          <BulkBar
            posts={selectedPosts}
            apifyReady={apifyReady}
            aiReady={aiReady}
            onReadComments={jobs.readComments}
            onReplies={jobs.writeReplies}
            onImages={jobs.drawImages}
            onAssignee={(name) => onPatch(selectedIds, { assignee: name })}
            onStatus={(s: WorkStatus) => onPatch(selectedIds, { workStatus: s })}
            onClear={() => onPatch(selectedIds, { selected: false })}
          />

          {filtered.length === 0 && tableDrafts.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-500">
              {view === "selected" ? "ยังไม่ได้ติ๊กโพสต์ไหน" : "ไม่พบโพสต์ที่ตรงกับตัวกรอง"}
            </p>
          ) : (
            <>
              <HScroll label="ตารางสรุป" className="max-h-[75vh] rounded-xl border border-gray-200">
                <table className="w-full min-w-[124rem] table-fixed text-left">
                  <thead className="sticky top-0 z-10 bg-white">
                    <tr className="text-xs text-gray-500">
                      <th className="w-10 px-2 py-2">
                        <input
                          type="checkbox"
                          aria-label="ติ๊กทั้งหมดที่เห็น"
                          className="h-4 w-4"
                          checked={allTicked}
                          disabled={visibleAnswerable.length === 0}
                          onChange={tickAllVisible}
                        />
                      </th>
                      {COLUMNS.map((c) => <th key={c.label} className={cn("px-2 py-2 font-medium", c.width, c.align)}>{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {tableDrafts.map((d) => <DraftRow key={d.id} draft={d} onPatch={patchDraft} onOpen={setDraftId} />)}
                    {shown.map((p) => (
                      <PostRow
                        key={p.id}
                        post={p}
                        onPatch={onPatch}
                        onOpen={openDetail}
                        onComments={tableComments}
                        busyC={jobs.busyComments.has(p.id)}
                        busyR={jobs.busyReplies.has(p.id)}
                        busyI={jobs.busyImages.has(p.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </HScroll>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                <span>
                  แสดง {shown.length} จาก {filtered.length} โพสต์ที่ไปตอบ
                  {tableDrafts.length > 0 ? ` และโพสต์ใหม่ Lemon8 ${tableDrafts.length} โพสต์ (แถวขอบเขียวด้านบน)` : ""}
                </span>
                {shown.length < filtered.length ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setLimit((n) => n + PAGE)}>แสดงเพิ่ม</Button>
                ) : null}
              </div>
            </>
          )}
        </Panel>
      ) : null}
      {detailId ? (
        <PostDetailDialog
          key={detailId}
          projectId={projectId}
          postId={detailId}
          post={posts.find((p) => p.id === detailId)}
          aiReady={aiReady}
          apifyReady={apifyReady}
          hasLinks={project.links.length > 0}
          jobs={jobs}
          onClose={() => setDetailId(null)}
          onChanged={onChanged}
        />
      ) : null}
      {draftOpen ? (
        <DraftDetailDialog key={draftOpen.id} draft={draftOpen} lemon8={lemon8} aiReady={aiReady} onClose={() => setDraftId(null)} />
      ) : null}
      {commentsPost ? (
        <CommentsViewer
          key={commentsPost.id}
          post={commentsPost}
          project={project}
          apifyReady={apifyReady}
          jobs={jobs}
          onPrev={commentsAt > 0 ? () => goComments(commentsAt - 1) : undefined}
          onNext={commentsAt >= 0 && commentsAt < commentsList.length - 1 ? () => goComments(commentsAt + 1) : undefined}
          onOpenDetail={openDetail}
          onClose={() => setComments(null)}
        />
      ) : null}
      {linksOpen ? <ProjectDialog open onOpenChange={setLinksOpen} project={project} onSaved={() => onChanged()} /> : null}
    </div>
  );
}
