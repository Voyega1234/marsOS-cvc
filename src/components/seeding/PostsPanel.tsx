"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, MessagesSquare } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Chip, EmptyState, Panel, SearchPill, Segmented } from "@/components/ds";
import { cn } from "@/lib/utils";
import { PLATFORMS, PLATFORM_LABEL, type Platform, type PostDTO, type SearchDTO, type WorkStatus } from "@/lib/seeding/types";
import BulkBar from "./BulkBar";
import { filterPosts, platformCounts, viewCounts, type PostView } from "./filters";
import PostRow, { type PostPatch } from "./PostRow";
import { SD_API, selectCls } from "./shared";

/** Rows drawn at once. A project can hold several hundred posts; the rest is one click away. */
const PAGE = 100;

const EXPORTS = [
  { scope: "selected", label: "ที่ติ๊กแล้ว" },
  { scope: "answerable", label: "ตอบได้ทั้งหมด" },
  { scope: "all", label: "ทั้งหมด" },
] as const;

export default function PostsPanel({ projectId, posts, searches, onPatch }: {
  projectId: string;
  posts: PostDTO[];
  searches: SearchDTO[];
  onPatch: (ids: string[], patch: PostPatch) => void;
}) {
  const [view, setView] = useState<PostView>("answerable");
  const [keyword, setKeyword] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);

  // A keyword that was deleted must not leave the list empty with no way to see why.
  const keywords = useMemo(() => Array.from(new Set(searches.filter((s) => s.status === "done").map((s) => s.keyword))), [searches]);
  useEffect(() => {
    if (keyword && !keywords.includes(keyword)) setKeyword("");
  }, [keyword, keywords]);
  useEffect(() => setLimit(PAGE), [view, keyword, platform, query]);

  const filter = useMemo(() => ({ view, keyword, platform, query }), [view, keyword, platform, query]);
  const filtered = useMemo(() => filterPosts(posts, filter), [posts, filter]);
  const counts = useMemo(() => platformCounts(posts, filter), [posts, filter]);
  const totals = useMemo(() => viewCounts(posts), [posts]);
  const shown = useMemo(() => filtered.slice(0, limit), [filtered, limit]);

  const selectedIds = useMemo(() => posts.filter((p) => p.selected).map((p) => p.id), [posts]);
  const visibleAnswerable = useMemo(() => shown.filter((p) => p.answerable), [shown]);
  const allTicked = visibleAnswerable.length > 0 && visibleAnswerable.every((p) => p.selected);

  function tickAllVisible() {
    const ids = visibleAnswerable.filter((p) => p.selected === allTicked).map((p) => p.id);
    if (ids.length > 0) onPatch(ids, { selected: !allTicked });
  }

  const activePlatforms = PLATFORMS.filter((pl) => (counts.get(pl) ?? 0) > 0 || pl === platform);

  return (
    <Panel
      title="โพสต์ที่เจอ"
      subtitle="โพสต์และกระทู้ที่ตอบได้อยู่ด้านบน เรียงตามอันดับที่ดีที่สุด"
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-gray-500">ดาวน์โหลด CSV</span>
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
        </div>
      }
    >
      {posts.length === 0 ? (
        <EmptyState className="py-8" icon={<MessagesSquare className="h-6 w-6" />} title="ยังไม่มีโพสต์" description="ดึงอันดับของ keyword ก่อน โพสต์ที่เจอจะขึ้นที่นี่" />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Segmented<PostView>
              ariaLabel="มุมมอง"
              value={view}
              onChange={setView}
              options={[
                { value: "answerable", label: "ตอบได้", count: totals.answerable },
                { value: "selected", label: "ที่ติ๊กแล้ว", count: totals.selected },
                { value: "all", label: "ทั้งหมด", count: totals.all },
              ]}
            />
            <select aria-label="Keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} className={cn(selectCls, "w-auto min-w-[10rem] max-w-full")}>
              <option value="">ทุก keyword</option>
              {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <SearchPill value={query} onChange={setQuery} placeholder="ค้นหาหัวข้อ เว็บ หมายเหตุ" className="w-full sm:w-64" />
          </div>

          <div className="mb-3 flex flex-wrap gap-1.5">
            <Chip active={platform === "all"} tone={platform === "all" ? "info" : "muted"} onClick={() => setPlatform("all")}>ทุกแพลตฟอร์ม</Chip>
            {activePlatforms.map((pl) => (
              <Chip key={pl} active={platform === pl} tone={platform === pl ? "info" : "muted"} onClick={() => setPlatform(platform === pl ? "all" : pl)}>
                {PLATFORM_LABEL[pl]} {counts.get(pl) ?? 0}
              </Chip>
            ))}
          </div>

          <BulkBar
            count={selectedIds.length}
            onAssignee={(name) => onPatch(selectedIds, { assignee: name })}
            onStatus={(s: WorkStatus) => onPatch(selectedIds, { workStatus: s })}
            onClear={() => onPatch(selectedIds, { selected: false })}
          />

          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-500">
              {view === "selected" ? "ยังไม่ได้ติ๊กโพสต์ไหน" : "ไม่พบโพสต์ที่ตรงกับตัวกรอง"}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[60rem] text-left">
                  <thead>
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
                      <th className="px-2 py-2 text-center font-medium">อันดับ</th>
                      <th className="px-2 py-2 font-medium">ประเภท</th>
                      <th className="px-2 py-2 font-medium">หัวข้อ</th>
                      <th className="px-2 py-2 font-medium">Keyword</th>
                      <th className="px-2 py-2 text-center font-medium">comment</th>
                      <th className="px-2 py-2 font-medium">ผู้รับผิดชอบ</th>
                      <th className="px-2 py-2 font-medium">สถานะ</th>
                      <th className="px-2 py-2 font-medium">หมายเหตุ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => <PostRow key={p.id} post={p} onPatch={onPatch} />)}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                <span>แสดง {shown.length} จาก {filtered.length} โพสต์</span>
                {shown.length < filtered.length ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setLimit((n) => n + PAGE)}>แสดงเพิ่ม</Button>
                ) : null}
              </div>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
