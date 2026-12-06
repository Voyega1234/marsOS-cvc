"use client";

import { PageHeader } from "@/components/ds";
import type { PageDto } from "@/lib/website-builder/pages-types";
import type { ProjectDto } from "@/lib/website-builder/types";
import ProjectPagesPanel from "./ProjectPagesPanel";

/** Stage 4: the page list of the project; each page opens the editor. */
export default function ProjectPagesClient({ project, pages }: { project: ProjectDto; pages: PageDto[] }) {
  return (
    <div className="grid gap-5">
      <PageHeader title="แก้ไขหน้า" subtitle={`${project.name} · เลือกหน้าที่ต้องการแก้ไขด้วยตัวแก้ไขภาพ`} />
      <ProjectPagesPanel projectId={project.id} locked={project.locked || project.status === "ARCHIVED"} initialPages={pages} />
    </div>
  );
}
