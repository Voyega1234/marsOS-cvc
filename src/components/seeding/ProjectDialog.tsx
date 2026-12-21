"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_COMPETITORS, type ProjectDTO } from "@/lib/seeding/types";
import { formatCompetitorLines, parseCompetitorLines } from "./filters";
import { SD_API, Field, api, errMsg } from "./shared";

/** Creates a project (no project given) or edits one. Saving never starts a paid pull. */
export default function ProjectDialog({ open, onOpenChange, project, onSaved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  project?: ProjectDTO;
  onSaved?: (p: ProjectDTO) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [competitors, setCompetitors] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? "");
    setBrand(project?.brandName ?? "");
    setCompetitors(project ? formatCompetitorLines(project.competitors) : "");
  }, [open, project]);

  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    const body = { name: name.trim(), brandName: brand.trim() || null, competitors: parseCompetitorLines(competitors) };
    try {
      if (project) {
        const r = await api<{ project: ProjectDTO }>(`${SD_API}/projects/${project.id}`, { method: "PATCH", json: body });
        toast.success("บันทึกแล้ว");
        onSaved?.(r.project);
        onOpenChange(false);
      } else {
        const r = await api<{ project: ProjectDTO }>(`${SD_API}/projects`, { method: "POST", json: body });
        toast.success("สร้างโปรเจกต์แล้ว ยังไม่ได้ดึงอันดับ ใส่ keyword ได้ที่หน้าโปรเจกต์");
        onOpenChange(false);
        router.push(`/seeding/${r.project.id}`);
      }
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{project ? "แก้ไขโปรเจกต์" : "สร้างโปรเจกต์"}</DialogTitle>
          <DialogDescription>ใส่ชื่อแบรนด์และคู่แข่งไว้ให้ทีมรู้ว่าโปรเจกต์นี้เกี่ยวกับอะไร</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label="ชื่อโปรเจกต์" htmlFor="sd-name">
            <Input id="sd-name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="ชื่อแบรนด์ (ไม่บังคับ)" htmlFor="sd-brand">
            <Input id="sd-brand" value={brand} maxLength={120} onChange={(e) => setBrand(e.target.value)} />
          </Field>
          <Field
            label="คู่แข่ง (ไม่บังคับ)"
            htmlFor="sd-competitors"
            hint={`หนึ่งบรรทัดต่อหนึ่งราย เขียนว่า ชื่อ, ชื่อเรียกอื่น, ชื่อเรียกอื่น (ไม่เกิน ${MAX_COMPETITORS} ราย)`}
          >
            <Textarea id="sd-competitors" rows={4} value={competitors} onChange={(e) => setCompetitors(e.target.value)} />
          </Field>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={saving || !name.trim()} onClick={() => void save()}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {project ? "บันทึก" : "สร้างโปรเจกต์"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
