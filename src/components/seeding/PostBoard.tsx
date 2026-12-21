"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { REPLY_EST_USD, type PostDTO, type ProjectDTO } from "@/lib/seeding/types";
import AiJobDialog from "./AiJobDialog";
import { boardColumns, nextBatch, planCommentRead, planReply, type Stage } from "./filters";
import PostCard from "./PostCard";
import type { PostPatch } from "./PostRow";
import ReadCommentsDialog, { DEFAULT_READ_PER_POST } from "./ReadCommentsDialog";
import { thb } from "./shared";
import type { PaidJobs } from "./usePaidJobs";

const COLUMNS: { stage: Stage; title: string; dot: string; empty: string }[] = [
  { stage: "found", title: "เจอแล้ว รออ่าน comment", dot: "bg-sky-500", empty: "ไม่มีโพสต์ที่รออ่าน comment" },
  { stage: "reply", title: "รอคำตอบแนะนำ", dot: "bg-amber-500", empty: "ยังไม่มีโพสต์ที่รอคำตอบแนะนำ" },
  { stage: "ready", title: "พร้อมไปตอบ", dot: "bg-emerald-500", empty: "ยังไม่มีโพสต์ที่พร้อมตอบ" },
  { stage: "done", title: "ตอบแล้ว", dot: "bg-slate-500", empty: "ยังไม่มีโพสต์ที่ตอบแล้ว" },
];

const CARDS_PER_STEP = 6;
const BATCH = 10;

/** Posts that failed last time go last, so the automatic pick does not pay for the same failing post again and again. */
function failedLast(posts: PostDTO[], failed: (p: PostDTO) => boolean): PostDTO[] {
  return [...posts.filter((p) => !failed(p)), ...posts.filter(failed)];
}

/**
 * Posts as cards in four columns, left to right. The buttons here only open the existing dialogs; the paid work
 * starts from the confirm button inside them.
 */
export default function PostBoard({ posts, project, apifyReady, aiReady, jobs, onPatch, onOpen }: {
  /** Already filtered. Posts that are not on the board (not answerable, skipped) are ignored. */
  posts: PostDTO[];
  project: ProjectDTO;
  apifyReady: boolean;
  aiReady: boolean;
  jobs: PaidJobs;
  onPatch: (ids: string[], patch: PostPatch) => void;
  onOpen: (id: string) => void;
}) {
  const [dialog, setDialog] = useState<"comments" | "reply" | null>(null);
  const [shown, setShown] = useState<Record<Stage, number>>({ found: CARDS_PER_STEP, reply: CARDS_PER_STEP, ready: CARDS_PER_STEP, done: CARDS_PER_STEP });
  const cols = useMemo(() => boardColumns(posts), [posts]);
  const hasLinks = project.links.length > 0;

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
      <div className="flex gap-3 overflow-x-auto pb-2">
        {COLUMNS.map(({ stage, title, dot, empty }) => {
          const col = cols[stage];
          const top = col.reduce((m, p) => Math.max(m, p.score), 0);
          const visible = col.slice(0, shown[stage]);
          const reading = stage === "found" ? col.filter((p) => jobs.busyComments.has(p.id)).length : 0;
          const writing = stage === "reply" ? col.filter((p) => jobs.busyReplies.has(p.id)).length : 0;
          return (
            <section key={stage} aria-label={title} className="grid grid-cols-1 min-w-[16rem] flex-1 basis-0 content-start gap-2 rounded-2xl bg-gray-100/60 p-2.5 dark:bg-white/5">
              <header>
                <div className="flex items-center gap-2">
                  <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", dot)} />
                  <h3 className="min-w-0 flex-1 text-sm font-semibold text-brand-navy">{title}</h3>
                  <span className="text-sm tabular-nums text-gray-600">{col.length}</span>
                </div>
                <p className="mt-0.5 text-xs text-gray-500">{col.length > 0 ? `คะแนนสูงสุด ${top}` : "ยังไม่มีโพสต์"}</p>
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
              {stage === "ready" && col.length > 0 ? (
                <p className="text-xs text-gray-500">กดคัดลอกแล้ววางคำตอบในโพสต์เอง ระบบไม่โพสต์แทน</p>
              ) : null}

              {col.length === 0 ? (
                <p className="py-4 text-center text-xs text-gray-500">{empty}</p>
              ) : (
                // Each column scrolls on its own, so the summary table below the board stays within reach.
                <ul className="max-h-[44rem] space-y-2 overflow-y-auto">
                  {visible.map((p) => (
                    <PostCard
                      key={p.id}
                      post={p}
                      stage={stage}
                      hasLinks={hasLinks}
                      busyC={jobs.busyComments.has(p.id)}
                      busyR={jobs.busyReplies.has(p.id)}
                      onPatch={onPatch}
                      onOpen={onOpen}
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
      {dialog === "comments" ? (
        <ReadCommentsDialog posts={foundBatch} apifyReady={apifyReady} onClose={() => setDialog(null)} onConfirm={jobs.readComments} />
      ) : null}
      {dialog === "reply" ? <AiJobDialog kind="reply" posts={replyBatch} onClose={() => setDialog(null)} onConfirm={jobs.writeReplies} /> : null}
    </>
  );
}
