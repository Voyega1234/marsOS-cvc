"use client";

import Link from "next/link";
import { Library } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, Panel } from "@/components/ds";
import type { ProjectDto } from "@/lib/website-builder/types";
import ProjectAiPanel from "./ai/ProjectAiPanel";
import ProjectDesignPicker from "./design-library/ProjectDesignPicker";

/** Stage 2: company analysis, design direction and variants, plus the way to the design library. */
export default function ProjectDesignClient({ project }: { project: ProjectDto }) {
  const here = `/website-builder/projects/${encodeURIComponent(project.id)}/design`;
  const library = `/website-builder/design-library?returnTo=${encodeURIComponent(here)}`;
  const closed = project.locked || project.status === "ARCHIVED";
  return (
    <div className="grid gap-5">
      <PageHeader
        title="ทิศทางดีไซน์"
        subtitle={`${project.name} · เลือก DESIGN.md จากคลังดีไซน์ หรือให้ AI เสนอแนวทาง`}
        actions={<Link href={library} className={buttonVariants({ variant: "outline" })}><Library className="mr-1.5 h-4 w-4" />เปิดคลังดีไซน์</Link>}
      />
      {closed ? (
        <Panel>
          <p className="text-sm text-gray-500">โปรเจกต์นี้ถูกล็อกหรือเก็บแล้ว เปลี่ยนทิศทางดีไซน์ไม่ได้</p>
        </Panel>
      ) : (
        <>
          <Panel title="เลือกจากคลังดีไซน์ (DESIGN.md)" subtitle="เลือกแบบที่มีในระบบได้เลย ไม่มีค่าใช้จ่าย AI">
            <ProjectDesignPicker projectId={project.id} />
          </Panel>
          <ProjectAiPanel projectId={project.id} customerId={project.customerId} defaultOpen />
        </>
      )}
    </div>
  );
}
