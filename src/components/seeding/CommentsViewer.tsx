"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, ThumbsUp } from "lucide-react";
import { BRAND_HIT_CLS } from "@/components/brand-radar/BrandHighlight";
import { Chip, Segmented } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { brandTermsOf, splitByTerms } from "@/lib/brand-radar/highlight";
import { cn } from "@/lib/utils";
import { PLATFORM_LABEL, type CommentDTO, type PostDTO, type PostDetail, type ProjectDTO } from "@/lib/seeding/types";
import { bestRank, isSafeHttpUrl } from "./filters";
import MentionBlock from "./MentionBlock";
import ReadCommentsBox from "./ReadCommentsBox";
import { SD_API, LoadError, LoadingBlock, fmtDate, useApiData } from "./shared";
import type { PaidJobs } from "./usePaidJobs";

const RIVAL_CLS = "rounded px-0.5 font-medium bg-orange-100 text-orange-900 ring-1 ring-orange-200";

type Show = "all" | "named" | "promo";

/** Comment text comes from strangers: it is only ever drawn as React text. */
function Marked({ text, own, rivals }: { text: string; own: string[]; rivals: string[] }) {
  return (
    <>
      {splitByTerms(text, own).map((s, i) =>
        s.hit ? (
          <mark key={i} className={BRAND_HIT_CLS}>{s.text}</mark>
        ) : (
          splitByTerms(s.text, rivals).map((r, j) => (r.hit ? <mark key={`${i}-${j}`} className={RIVAL_CLS}>{r.text}</mark> : <span key={`${i}-${j}`}>{r.text}</span>))
        ),
      )}
    </>
  );
}

function CommentItem({ c, own, rivals }: { c: CommentDTO; own: string[]; rivals: string[] }) {
  return (
    <li className={cn("rounded-2xl border border-gray-200 bg-white/70 p-3", c.isReply && "ml-6")}>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]"><Marked text={c.text} own={own} rivals={rivals} /></p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
        {c.isReply ? <span>ตอบ comment ด้านบน</span> : null}
        {c.postedAt ? <span>{fmtDate(c.postedAt)}</span> : null}
        {c.likes ? <span className="inline-flex items-center gap-1 tabular-nums"><ThumbsUp className="h-3 w-3" aria-label="ถูกใจ" />{c.likes}</span> : null}
        {c.promo ? <Chip tone="warn">คล้ายขายของ</Chip> : null}
      </div>
    </li>
  );
}

/** Every comment of one post, in a drawer from the right. Opening it is free; reading comments is a separate button with its price. */
export default function CommentsViewer({ post, project, apifyReady, jobs, onPrev, onNext, onOpenDetail, onClose }: {
  post: PostDTO;
  project: ProjectDTO;
  apifyReady: boolean;
  jobs: PaidJobs;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenDetail: (id: string) => void;
  onClose: () => void;
}) {
  const { data, error, loading, reload } = useApiData<PostDetail>(`${SD_API}/posts/${post.id}`);
  const [show, setShow] = useState<Show>("all");

  // New comments arrive through the project page's own reload; fetch them here when that happens.
  const readAt = useRef(post.commentReadAt);
  useEffect(() => {
    if (readAt.current === post.commentReadAt) return;
    readAt.current = post.commentReadAt;
    void reload();
  }, [post.commentReadAt, reload]);

  // While the next post loads, the previous post's comments must not show under its title.
  const detail = data?.post.id === post.id ? data : null;
  const own = useMemo(() => brandTermsOf(project.brandName, project.brandAliases), [project.brandName, project.brandAliases]);
  const rivals = useMemo(() => project.competitors.flatMap((c) => [c.name, ...c.aliases]), [project.competitors]);
  const all = useMemo(() => detail?.comments ?? [], [detail]);
  const named = useMemo(() => all.filter((c) => c.mentions.length > 0), [all]);
  const promo = useMemo(() => all.filter((c) => c.promo), [all]);
  const list = show === "named" ? named : show === "promo" ? promo : all;
  const best = bestRank(post);

  return (
    <Sheet open onOpenChange={(v) => { if (!v) onClose(); }}>
      <SheetContent side="right" className="flex w-full max-w-full flex-col gap-0 overflow-x-hidden p-0 sm:max-w-[min(1200px,96vw)]">
        <header className="border-b border-gray-200 py-3 pl-4 pr-14 sm:pl-6">
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="info">{PLATFORM_LABEL[post.platform]}</Chip>
            <SheetDescription className="text-xs text-gray-500">
              {best != null ? `อันดับ ${best} · ` : ""}คะแนน {post.scoreProvisional ? "~" : ""}{post.score}
            </SheetDescription>
            <span className="ml-auto flex items-center gap-1">
              <Button type="button" size="sm" variant="outline" className="h-8 w-8 p-0" aria-label="โพสต์ก่อนหน้า" disabled={!onPrev} onClick={onPrev}><ChevronLeft className="h-4 w-4" /></Button>
              <Button type="button" size="sm" variant="outline" className="h-8 w-8 p-0" aria-label="โพสต์ถัดไป" disabled={!onNext} onClick={onNext}><ChevronRight className="h-4 w-4" /></Button>
            </span>
          </div>
          <SheetTitle className="mt-1.5 line-clamp-2 text-base font-semibold text-brand-navy [overflow-wrap:anywhere]">{post.title}</SheetTitle>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => onOpenDetail(post.id)}>เขียนคำตอบโพสต์นี้</Button>
            {isSafeHttpUrl(post.url) ? (
              <Button asChild size="sm" variant="outline">
                <a href={post.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-3.5 w-3.5" />เปิดโพสต์</a>
              </Button>
            ) : null}
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-5 overflow-y-auto p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0">
            {detail?.body ? (
              <section className="mb-4 rounded-2xl bg-gray-100/70 p-3 dark:bg-white/5">
                <h3 className="mb-1 text-xs font-semibold text-gray-600">เนื้อหาโพสต์</h3>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-gray-800 [overflow-wrap:anywhere]"><Marked text={detail.body} own={own} rivals={rivals} /></p>
              </section>
            ) : null}
            {!detail && loading ? <LoadingBlock /> : null}
            {!detail && error ? <LoadError message={error} onRetry={() => void reload()} /> : null}
            {detail && all.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-500">
                {post.commentReadAt ? "อ่านแล้ว ไม่พบ comment ในโพสต์นี้" : "ยังไม่ได้อ่าน comment ของโพสต์นี้ กดปุ่มอ่าน comment เพื่อดึงมาแสดง"}
              </p>
            ) : null}
            {detail && all.length > 0 ? (
              <>
                <div className="mb-3 max-w-full overflow-x-auto">
                  <Segmented<Show>
                    ariaLabel="กรอง comment"
                    size="sm"
                    value={show}
                    onChange={setShow}
                    options={[
                      { value: "all", label: "ทั้งหมด", count: all.length },
                      { value: "named", label: "พูดถึงแบรนด์", count: named.length },
                      { value: "promo", label: "คล้ายขายของ", count: promo.length },
                    ]}
                  />
                </div>
                {list.length === 0 ? (
                  <p className="py-10 text-center text-sm text-gray-500">{show === "named" ? "ไม่มี comment ที่พูดถึงแบรนด์เราหรือคู่แข่ง" : "ไม่มี comment ที่คล้ายขายของ"}</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-2">
                    {list.map((c) => <CommentItem key={c.id} c={c} own={own} rivals={rivals} />)}
                  </ul>
                )}
              </>
            ) : null}
          </div>
          <aside className="grid min-w-0 grid-cols-1 content-start gap-4">
            <ReadCommentsBox post={post} apifyReady={apifyReady} jobs={jobs} />
            <MentionBlock mentions={post.mentions} read={!!post.commentReadAt} />
            {own.length > 0 || rivals.length > 0 ? (
              <p className="flex flex-wrap gap-2 text-xs text-gray-600">
                {own.length > 0 ? <mark className={BRAND_HIT_CLS}>แบรนด์เรา</mark> : null}
                {rivals.length > 0 ? <mark className={RIVAL_CLS}>คู่แข่ง</mark> : null}
              </p>
            ) : null}
          </aside>
        </div>
      </SheetContent>
    </Sheet>
  );
}
