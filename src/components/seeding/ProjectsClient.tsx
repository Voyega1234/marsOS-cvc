"use client";

import { useMemo, useState } from "react";
import { MessagesSquare, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, PageHeader, Panel, SearchPill, Segmented } from "@/components/ds";
import type { ProjectListItem } from "@/lib/seeding/types";
import ProjectCard, { projectState } from "./ProjectCard";
import ProjectDialog from "./ProjectDialog";
import { SD_API, LoadError, LoadingBlock, StorageMissingNotice, useApiData } from "./shared";

type StateFilter = "all" | "ready" | "todo" | "new";
const FILTERS: { value: StateFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "ready", label: "พร้อมตอบ" },
  { value: "todo", label: "รอทำ" },
  { value: "new", label: "ยังไม่ได้ดึง keyword" },
];

type Sort = "recent" | "answerable" | "name";
const SORTS: { value: Sort; label: string }[] = [
  { value: "recent", label: "ล่าสุด" },
  { value: "answerable", label: "ตอบได้มากสุด" },
  { value: "name", label: "ก-ฮ" },
];
const compare: Record<Sort, (a: ProjectListItem, b: ProjectListItem) => number> = {
  recent: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
  answerable: (a, b) => b.answerableCount - a.answerableCount,
  name: (a, b) => a.name.localeCompare(b.name, "th"),
};

export default function ProjectsClient() {
  // The list is read once and on a reload. It never starts a paid pull.
  const { data, error, storageMissing, loading, reload } = useApiData<{ projects: ProjectListItem[] }>(`${SD_API}/projects`);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<StateFilter>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [createOpen, setCreateOpen] = useState(false);

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((p) => (state === "all" || projectState(p).state === state) && (!q || p.name.toLowerCase().includes(q) || (p.brandName ?? "").toLowerCase().includes(q)))
      .sort(compare[sort]);
  }, [projects, query, state, sort]);

  if (storageMissing) return <StorageMissingNotice title="โปรเจกต์" />;

  const createButton = (
    <Button onClick={() => setCreateOpen(true)}>
      <Plus className="mr-1.5 h-4 w-4" />
      สร้างโปรเจกต์
    </Button>
  );

  return (
    <div>
      <PageHeader
        eyebrow={projects.length > 0 ? `${projects.length.toLocaleString("th-TH")} โปรเจกต์` : "Seeding"}
        title="Seeding"
        subtitle="หาโพสต์และกระทู้ที่ติดอันดับบน Google ที่ทีมเข้าไปตอบได้"
        actions={projects.length > 0 ? createButton : undefined}
      />

      {loading && !data ? <LoadingBlock /> : null}
      {error && !data ? <LoadError message={error} onRetry={() => void reload()} /> : null}

      {data ? (
        projects.length === 0 ? (
          <Panel>
            <EmptyState
              icon={<MessagesSquare className="h-6 w-6" />}
              title="ยังไม่มีโปรเจกต์"
              description="สร้างโปรเจกต์แรก ใส่ keyword แล้วดูว่ามีกระทู้ไหนให้ทีมเข้าไปตอบ"
              action={createButton}
            />
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <SearchPill value={query} onChange={setQuery} placeholder="ค้นหาโปรเจกต์" className="w-full sm:w-64" />
                {FILTERS.map((f) => <Chip key={f.value} active={state === f.value} onClick={() => setState(f.value)}>{f.label}</Chip>)}
              </div>
              <Segmented size="sm" ariaLabel="เรียงโปรเจกต์" options={SORTS} value={sort} onChange={setSort} />
            </div>
            {filtered.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-500">ไม่พบโปรเจกต์ที่ตรงกับคำค้นหรือตัวกรอง</p>
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {filtered.map((p) => <ProjectCard key={p.id} project={p} />)}
              </ul>
            )}
          </div>
        )
      ) : null}

      <ProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
