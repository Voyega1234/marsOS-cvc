"use client";

import { useMemo, useState } from "react";
import { MessagesSquare, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, EntityAvatar, EntityCard, EntityGrid, PageHeader, Panel, SearchPill } from "@/components/ds";
import type { ProjectListItem } from "@/lib/seeding/types";
import ProjectDialog from "./ProjectDialog";
import { SD_API, LoadError, LoadingBlock, StorageMissingNotice, useApiData } from "./shared";

export default function ProjectsClient() {
  // The list is read once and on a reload. It never starts a paid pull.
  const { data, error, storageMissing, loading, reload } = useApiData<{ projects: ProjectListItem[] }>(`${SD_API}/projects`);
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? projects.filter((p) => p.name.toLowerCase().includes(q) || (p.brandName ?? "").toLowerCase().includes(q)) : projects;
  }, [projects, query]);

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
        eyebrow="Seeding"
        title="โปรเจกต์"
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
            <div className="flex justify-end">
              <SearchPill value={query} onChange={setQuery} placeholder="ค้นหาโปรเจกต์" className="w-full sm:w-64" />
            </div>
            {filtered.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-500">ไม่พบโปรเจกต์ที่ตรงกับคำค้น</p>
            ) : (
              <EntityGrid>
                {filtered.map((p) => (
                  <EntityCard
                    key={p.id}
                    href={`/seeding/${p.id}`}
                    avatar={<EntityAvatar label={p.name} />}
                    title={p.name}
                    subtitle={p.brandName ? `แบรนด์ ${p.brandName}` : "ยังไม่ระบุแบรนด์"}
                    stats={[
                      { label: "keyword", value: p.searchCount },
                      { label: "ตอบได้", value: p.answerableCount },
                      { label: "ติ๊กแล้ว", value: p.selectedCount },
                      { label: "ตอบแล้ว", value: p.doneCount, tone: p.doneCount > 0 ? "ok" : "default" },
                    ]}
                  />
                ))}
              </EntityGrid>
            )}
          </div>
        )
      ) : null}

      <ProjectDialog open={createOpen} onOpenChange={setCreateOpen} />
    </div>
  );
}
