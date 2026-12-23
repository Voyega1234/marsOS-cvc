"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Chip } from "@/components/ds";
import { REPLY_EST_USD, type DraftDTO, type PostDTO, type ProjectDTO } from "@/lib/seeding/types";
import AiJobDialog from "./AiJobDialog";
import { STAGES, STAGE_LABEL, boardColumns, draftStage, moveTo, nextBatch, planCommentRead, planReply, stageOf, type Stage } from "./filters";
import HScroll from "./HScroll";
import PostCard from "./PostCard";
import type { PostPatch } from "./PostRow";
import ReadCommentsDialog, { DEFAULT_READ_PER_POST } from "./ReadCommentsDialog";
import { SD_API, thb } from "./shared";
import type { DraftPatch } from "./useLemon8";
import type { PaidJobs } from "./usePaidJobs";

const COLUMNS: { stage: Stage; dot: string; empty: string }[] = [
  { stage: "found", dot: "bg-sky-500", empty: "ไม่มีโพสต์ที่รออ่าน comment" },
  { stage: "reply", dot: "bg-amber-500", empty: "ยังไม่มีโพสต์ที่รอคำตอบแนะนำ" },
  { stage: "choose", dot: "bg-violet-500", empty: "ยังไม่มีคำตอบที่รอทีมเลือก" },
  { stage: "ready", dot: "bg-emerald-500", empty: "ยังไม่มีโพสต์ที่พร้อมตอบ" },
  { stage: "done", dot: "bg-slate-500", empty: "ยังไม่มีโพสต์ที่ตอบแล้ว" },
];

const CARDS_PER_STEP = 6;
const BATCH = 10;

/** Posts that failed last time go last, so the automatic pick does not pay for the same failing post again and again. */
function failedLast(posts: PostDTO[], failed: (p: PostDTO) => boolean): PostDTO[] {
  return [...posts.filter((p) => !failed(p)), ...posts.filter(failed)];
}

/**
 * A new Lemon8 post the team marked พร้อมโพสต์ or โพสต์แล้ว. It sits in the same column as the replies of that status,
 * but it is not dragged: its status is changed with the buttons here, in the Lemon8 panel or in the table.
 */
function DraftBoardCard({ d, stage, onOpen, onPatch }: {
  d: DraftDTO;
  stage: Stage;
  onOpen: (id: string) => void;
  onPatch: (id: string, p: DraftPatch) => void;
}) {
  const cover = d.imageIds[0];
  return (
    <li
      className={cn(
        "overflow-hidden rounded-2xl border border-l-4 border-l-lime-400",
        stage === "ready" ? "border-emerald-400 bg-emerald-50 dark:border-emerald-400/50 dark:bg-emerald-500/10" : "border-input bg-white/80 dark:bg-white/5",
      )}
    >
      <div className="grid grid-cols-1 gap-2 p-3">
        <div className="flex items-start gap-2">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`${SD_API}/images/${cover}`} alt="" loading="lazy" className="h-16 w-12 shrink-0 rounded-md object-cover" />
          ) : null}
          <div className="grid min-w-0 grid-cols-1 gap-1">
            <div><Chip tone="info">โพสต์ใหม่ (Lemon8)</Chip></div>
            <button
              type="button"
              onClick={() => onOpen(d.id)}
              className="line-clamp-2 rounded text-left text-sm font-medium text-brand-blue [overflow-wrap:anywhere] hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {d.title}
            </button>
            <div className="truncate text-xs text-gray-500">{d.keyword}</div>
          </div>
        </div>
        {stage === "ready" ? (
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" className="flex-1" onClick={() => onPatch(d.id, { workStatus: "done" })}>โพสต์แล้ว</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onPatch(d.id, { workStatus: "todo" })}>ยกเลิก</Button>
          </div>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={() => onPatch(d.id, { workStatus: "ready" })}>ย้อนกลับเป็นพร้อมโพสต์</Button>
        )}
      </div>
    </li>
  );
}

/**
 * Posts as cards in five columns, left to right. A card can be dragged to another column, or moved with the list on it. The buttons here only open the existing dialogs; the paid work
 * starts from the confirm button inside them.
 */
export default function PostBoard({ posts, drafts, project, apifyReady, aiReady, jobs, onPatch, onOpen, onComments, onOpenDraft, onPatchDraft }: {
  /** Already filtered. Posts that are not on the board (not answerable, skipped) are ignored. */
  posts: PostDTO[];
  /** New Lemon8 posts, already filtered. Only the ones marked พร้อมโพสต์ or โพสต์แล้ว are drawn. */
  drafts: DraftDTO[];
  project: ProjectDTO;
  apifyReady: boolean;
  aiReady: boolean;
  jobs: PaidJobs;
  onPatch: (ids: string[], patch: PostPatch) => void;
  onOpen: (id: string) => void;
  onComments: (id: string) => void;
  onOpenDraft: (id: string) => void;
  onPatchDraft: (id: string, p: DraftPatch) => void;
}) {
  const [dialog, setDialog] = useState<"comments" | "reply" | null>(null);
  const [shown, setShown] = useState(() => Object.fromEntries(STAGES.map((s) => [s, CARDS_PER_STEP])) as Record<Stage, number>);
  const cols = useMemo(() => boardColumns(posts), [posts]);
  const draftCols = useMemo(() => ({
    ready: drafts.filter((d) => draftStage(d) === "ready" && d.workStatus === "ready"),
    done: drafts.filter((d) => draftStage(d) === "done"),
  }), [drafts]);
  const hasLinks = project.links.length > 0;

  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const onDrag = useCallback((id: string | null) => {
    setDragId(id);
    if (!id) setOver(null);
  }, []);
  const onMove = useCallback((id: string, to: Stage | "skip") => {
    const p = postsRef.current.find((x) => x.id === id);
    if (!p) return;
    if (to === "skip") {
      onPatch([id], { workStatus: "skip" });
      toast.info("ข้ามโพสต์นี้แล้ว เปลี่ยนกลับได้ที่คอลัมน์สถานะในตารางด้านล่าง");
      return;
    }
    if (stageOf(p) === to) return;
    const r = moveTo(p, to);
    if ("error" in r) {
      toast.error(r.error);
      return;
    }
    onPatch([id], { workStatus: r.workStatus });
    const landed = stageOf({ ...p, workStatus: r.workStatus });
    if (landed && landed !== to) toast.info(`ย้ายกลับไปที่ "${STAGE_LABEL[landed]}" เพราะโพสต์นี้ทำถึงขั้นนั้นแล้ว`);
  }, [onPatch]);

  // A post that is already queued or running must not be sent a second time.
  const foundBatch = useMemo(() => nextBatch(failedLast(cols.found.filter((p) => !jobs.busyComments.has(p.id)), (p) => p.commentStatus === "failed"), BATCH), [cols.found, jobs.busyComments]);
  const replyBatch = useMemo(() => nextBatch(failedLast(cols.reply.filter((p) => !jobs.busyReplies.has(p.id)), (p) => p.replyStatus === "failed"), BATCH), [cols.reply, jobs.busyReplies]);
  const readPlan = useMemo(
    () => planCommentRead(foundBatch, { perPost: DEFAULT_READ_PER_POST, reread: false, apifyReady }),
    [foundBatch, apifyReady],
  );
  const replyPlan = useMemo(() => planReply(replyBatch, false), [replyBatch]);
  const aiTitle = aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY";

  function batchNote(stage: Stage, col: PostDTO[]) {
    const ticked = col.filter((p) => p.selected).length;
    if (ticked > 0) return <p className="text-center text-[11px] text-gray-500">ใช้ {ticked} โพสต์ที่ติ๊กไว้</p>;
    if (col.length > BATCH && (stage === "found" || stage === "reply")) {
      return <p className="text-center text-[11px] text-gray-500">เลือก {BATCH} โพสต์ที่คะแนนสูงสุดให้ ติ๊กที่ card ถ้าอยากเลือกเอง</p>;
    }
    return null;
  }

  return (
    <>
      <HScroll label="บอร์ดงาน" className="pb-2">
        <div className="flex min-w-[84rem] gap-3">
        {COLUMNS.map(({ stage, dot, empty }) => {
          const title = STAGE_LABEL[stage];
          const col = cols[stage];
          const colDrafts = stage === "ready" ? draftCols.ready : stage === "done" ? draftCols.done : [];
          const total = col.length + colDrafts.length;
          const top = col.reduce((m, p) => Math.max(m, p.score), 0);
          const visible = col.slice(0, shown[stage]);
          const reading = stage === "found" ? col.filter((p) => jobs.busyComments.has(p.id)).length : 0;
          const writing = stage === "reply" ? col.filter((p) => jobs.busyReplies.has(p.id)).length : 0;
          return (
            <section
              key={stage}
              aria-label={title}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== stage) setOver(stage);
              }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((s) => (s === stage ? null : s)); }}
              onDrop={(e) => {
                if (!dragId) return;
                e.preventDefault();
                onMove(dragId, stage);
                onDrag(null);
              }}
              className={cn(
                "grid min-w-[16rem] flex-1 basis-0 grid-cols-1 content-start gap-2 rounded-2xl p-2.5 transition-colors",
                stage === "ready" ? "bg-emerald-50/70 dark:bg-emerald-500/10" : "bg-gray-100/60 dark:bg-white/5",
                dragId && "outline-dashed outline-1 outline-gray-300",
                over === stage && "outline-2 outline-brand-blue",
              )}
            >
              <header>
                <div className="flex items-center gap-2">
                  <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", dot)} />
                  <h3 className="min-w-0 flex-1 text-sm font-semibold text-brand-navy">{title}</h3>
                  <span className="text-sm tabular-nums text-gray-600">{total}</span>
                </div>
                <p className="mt-0.5 text-xs text-gray-500">
                  {col.length > 0 ? `คะแนนสูงสุด ${top}` : colDrafts.length > 0 ? "" : "ยังไม่มีโพสต์"}
                  {colDrafts.length > 0 ? `${col.length > 0 ? " · " : ""}โพสต์ใหม่ Lemon8 ${colDrafts.length}` : ""}
                </p>
              </header>

              {stage === "found" && col.length > 0 ? (
                <div className="grid grid-cols-1 gap-1">
                  <Button type="button" size="sm" className="w-full" disabled={readPlan.readCount === 0} onClick={() => setDialog("comments")}>
                    {readPlan.readCount === 0 && reading > 0 ? `กำลังอ่าน ${reading} โพสต์` : `อ่าน comment ${readPlan.readCount} โพสต์`}
                  </Button>
                  <p className="text-center text-[11px] text-gray-500">
                    {readPlan.readCount === 0 && readPlan.noApify > 0
                      ? "ยังไม่ได้ตั้งค่า APIFY_TOKEN"
                      : readPlan.readCount === 0 && reading > 0
                      ? "เสร็จแล้ว card จะย้ายไปคอลัมน์ถัดไปเอง"
                      : `ไม่เกิน ${thb(readPlan.totalUsd)}`}
                  </p>
                  {batchNote(stage, col)}
                </div>
              ) : null}
              {stage === "reply" && col.length > 0 ? (
                <div className="grid grid-cols-1 gap-1">
                  <Button
                    type="button"
                    size="sm"
                    className="w-full"
                    disabled={!aiReady || replyPlan.ids.length === 0}
                    title={aiTitle}
                    onClick={() => setDialog("reply")}
                  >
                    {replyPlan.ids.length === 0 && writing > 0 ? `กำลังเขียน ${writing} โพสต์` : `แนะนำคำตอบ ${replyPlan.ids.length} โพสต์`}
                  </Button>
                  <p className="text-center text-[11px] text-gray-500">{replyPlan.ids.length === 0 && writing > 0 ? "เสร็จแล้ว card จะย้ายไปคอลัมน์ถัดไปเอง" : `ประมาณ ${thb(replyPlan.ids.length * REPLY_EST_USD)}`}</p>
                  {batchNote(stage, col)}
                </div>
              ) : null}
              {stage === "choose" && col.length > 0 ? (
                <p className="text-xs text-gray-500">อ่านข้อความแล้วกดเลือกใช้ ก่อนเลือก ข้อความและรูปจะยังไม่ขึ้นในไฟล์ที่ส่งให้ทีม</p>
              ) : null}
              {stage === "ready" && col.length > 0 ? (
                <p className="text-xs text-gray-500">กดคัดลอกแล้ววางคำตอบในโพสต์เอง ระบบไม่โพสต์แทน</p>
              ) : null}

              {total === 0 ? (
                <p className="py-4 text-center text-xs text-gray-500">{empty}</p>
              ) : (
                // Each column scrolls on its own, so the summary table below the board stays within reach.
                <ul className="max-h-[44rem] space-y-2 overflow-y-auto">
                  {colDrafts.map((d) => <DraftBoardCard key={d.id} d={d} stage={stage} onOpen={onOpenDraft} onPatch={onPatchDraft} />)}
                  {visible.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      stage={stage}
                      hasLinks={hasLinks}
                      busyC={jobs.busyComments.has(p.id)}
                      busyR={jobs.busyReplies.has(p.id)}
                      busyI={jobs.busyImages.has(p.id)}
                      onPatch={onPatch}
                      onOpen={onOpen}
                      onComments={onComments}
                      onMove={onMove}
                      onDrag={onDrag}
                    />
                  ))}
                </ul>
              )}
              {visible.length < col.length ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setShown((s) => ({ ...s, [stage]: s[stage] + CARDS_PER_STEP }))}>
                  แสดงเพิ่ม
                </Button>
              ) : null}
            </section>
          );
        })}
        </div>
      </HScroll>
      {dialog === "comments" ? (
        <ReadCommentsDialog posts={foundBatch} apifyReady={apifyReady} onClose={() => setDialog(null)} onConfirm={jobs.readComments} />
      ) : null}
      {dialog === "reply" ? <AiJobDialog kind="reply" posts={replyBatch} onClose={() => setDialog(null)} onConfirm={jobs.writeReplies} /> : null}
    </>
  );
}
