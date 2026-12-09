"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ds";
import type { PageDto } from "@/lib/website-builder/pages-types";
import type { ProjectDto } from "@/lib/website-builder/types";
import BuildRunner from "./BuildRunner";
import DesignInUse from "./DesignInUse";
import SourcesPanel, { type SourcesState } from "./SourcesPanel";

export default function BuildClient({ project }: { project: ProjectDto; existingPages: PageDto[] }) {
  const [state, setState] = useState<SourcesState>({ ready: false, dirty: false });
  const blocked = project.locked || project.status === "ARCHIVED";

  return (
    <div className="grid gap-6">
      <PageHeader
        eyebrow={
          <Link href={`/website-builder/projects/${project.id}`} className="inline-flex items-center gap-1 hover:text-brand-blue">
            <ArrowLeft className="h-3.5 w-3.5" />
            {project.name}
          </Link>
        }
        title="สร้างเว็บด้วย AI"
        subtitle="ใส่ข้อมูลที่มี แล้วให้ AI วางโครงและเขียนทุกหน้าให้จนเสร็จ"
        className="mb-0"
      />
      {blocked ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">โปรเจกต์ถูกล็อกหรือเก็บเข้าคลังแล้ว จึงสร้างเว็บไม่ได้</p> : null}
      {blocked ? null : <DesignInUse projectId={project.id} />}
      <SourcesPanel projectId={project.id} disabled={blocked} onChange={setState} />
      <BuildRunner projectId={project.id} disabled={blocked} dirty={state.dirty} ready={state.ready} />
    </div>
  );
}
