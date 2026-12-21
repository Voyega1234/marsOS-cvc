"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ds";
import type { ProjectDTO } from "@/lib/seeding/types";
import ProjectDialog from "./ProjectDialog";
import { SD_API, BackLink, ConfirmDialog, api, errMsg } from "./shared";

export default function ProjectHeader({ project, onSaved }: { project: ProjectDTO; onSaved: () => void }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  async function archive() {
    setArchiving(true);
    try {
      await api(`${SD_API}/projects/${project.id}`, { method: "DELETE" });
      toast.success("เก็บโปรเจกต์แล้ว");
      router.push("/seeding");
    } catch (e) {
      toast.error(errMsg(e));
      setArchiving(false);
    }
  }

  const competitorNames = project.competitors.map((c) => c.name).join(", ");

  return (
    <div>
      <BackLink href="/seeding">กลับไปโปรเจกต์ทั้งหมด</BackLink>
      <PageHeader
        eyebrow="Seeding"
        title={project.name}
        subtitle={
          <>
            {project.brandName ? `แบรนด์ ${project.brandName}` : "ยังไม่ระบุแบรนด์"}
            {competitorNames ? ` · คู่แข่ง ${competitorNames}` : ""}
          </>
        }
        actions={
          <>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-1.5 h-4 w-4" />
              แก้ไข
            </Button>
            <Button variant="outline" onClick={() => setArchiveOpen(true)}>
              <Archive className="mr-1.5 h-4 w-4" />
              เก็บโปรเจกต์
            </Button>
          </>
        }
      />
      <ProjectDialog open={editOpen} onOpenChange={setEditOpen} project={project} onSaved={onSaved} />
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="เก็บโปรเจกต์นี้"
        description="โปรเจกต์จะหายจากรายการ ข้อมูลไม่ถูกลบ"
        confirmLabel="เก็บโปรเจกต์"
        busy={archiving}
        onConfirm={() => void archive()}
      />
    </div>
  );
}
