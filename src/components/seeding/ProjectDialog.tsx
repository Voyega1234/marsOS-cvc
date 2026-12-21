"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_WEIGHTS, MAX_BRAND_INFO, MAX_COMPETITORS, type ProjectDTO, type ScoreWeights } from "@/lib/seeding/types";
import { MAX_LINKS, formatLinkLines, parseLinkLines } from "@/lib/seeding/links";
import { formatAliasList, formatCompetitorLines, parseAliasList, parseCompetitorLines, parseWeight } from "./filters";
import ProjectLogo from "./ProjectLogo";
import { fileToDownscaledDataUrl } from "@/lib/imageDownscale";
import { SD_API, Field, api, errMsg } from "./shared";

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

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
  const [aliases, setAliases] = useState("");
  const [brandInfo, setBrandInfo] = useState("");
  const [linkText, setLinkText] = useState("");
  const [weights, setWeights] = useState<Record<keyof ScoreWeights, string>>({ rank: "", comments: "", competitor: "" });
  const [saving, setSaving] = useState(false);
  // undefined = leave the saved logo as it is, null = remove it, text = a new picture that is not saved yet
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const logoInput = useRef<HTMLInputElement>(null);
  const hasLogo = logo === undefined ? !!project?.logoId : logo !== null;

  const parsed: ScoreWeights = {
    rank: parseWeight(weights.rank) ?? 0,
    comments: parseWeight(weights.comments) ?? 0,
    competitor: parseWeight(weights.competitor) ?? 0,
  };
  const linkParse = parseLinkLines(linkText);
  const linkLineCount = linkText.split(/\r?\n/).filter((l) => l.trim()).length;
  const linksError =
    linkParse.bad.length > 0
      ? `บรรทัดนี้ใช้ไม่ได้: ${linkParse.bad[0]} (ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://)`
      : linkLineCount > MAX_LINKS
        ? `ใส่ได้ไม่เกิน ${MAX_LINKS} ลิงก์ (ตอนนี้ ${linkLineCount} บรรทัด)`
        : null;
  const weightsOk = parsed.rank + parsed.comments + parsed.competitor > 0;

  // Filled once per opening. The page reloads the project every few seconds while a job runs, and that must not
  // wipe what the user is typing.
  const latest = useRef(project);
  latest.current = project;
  useEffect(() => {
    if (!open) return;
    const project = latest.current;
    setLogo(undefined);
    setName(project?.name ?? "");
    setBrand(project?.brandName ?? "");
    setCompetitors(project ? formatCompetitorLines(project.competitors) : "");
    setAliases(project ? formatAliasList(project.brandAliases) : "");
    setBrandInfo(project?.brandInfo ?? "");
    setLinkText(project ? formatLinkLines(project.links) : "");
    const w = project?.weights ?? DEFAULT_WEIGHTS;
    setWeights({ rank: String(w.rank), comments: String(w.comments), competitor: String(w.competitor) });
  }, [open]);

  async function pickLogo(file: File | undefined) {
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      toast.error("โลโก้ต้องเป็นไฟล์ PNG, JPG หรือ WebP");
      return;
    }
    try {
      setLogo(await fileToDownscaledDataUrl(file, 512));
    } catch {
      toast.error("อ่านไฟล์รูปนี้ไม่ได้ ลองไฟล์อื่น");
    }
  }

  /** Saved after the project itself, so a logo that fails never loses what was typed. */
  async function saveLogo(p: ProjectDTO): Promise<ProjectDTO> {
    if (logo === undefined || (logo === null && !p.logoId)) return p;
    try {
      const r = logo === null
        ? await api<{ logoId: string | null }>(`${SD_API}/projects/${p.id}/logo`, { method: "DELETE" })
        : await api<{ logoId: string | null }>(`${SD_API}/projects/${p.id}/logo`, { method: "POST", json: { image: logo } });
      return { ...p, logoId: r.logoId };
    } catch (e) {
      toast.error(`บันทึกโปรเจกต์แล้ว แต่บันทึกโลโก้ไม่สำเร็จ ${errMsg(e)}`);
      return p;
    }
  }

  async function save() {
    if (!name.trim() || saving || linksError) return;
    if (!weightsOk) {
      toast.error("น้ำหนักคะแนนต้องมีอย่างน้อยหนึ่งช่องที่มากกว่า 0");
      return;
    }
    setSaving(true);
    const body = {
      name: name.trim(),
      brandName: brand.trim() || null,
      brandAliases: parseAliasList(aliases),
      brandInfo: brandInfo.trim() || null,
      competitors: parseCompetitorLines(competitors),
      weights: parsed,
      links: linkParse.links,
    };
    try {
      if (project) {
        const r = await api<{ project: ProjectDTO }>(`${SD_API}/projects/${project.id}`, { method: "PATCH", json: body });
        const saved = await saveLogo(r.project);
        toast.success("บันทึกแล้ว");
        onSaved?.(saved);
        onOpenChange(false);
      } else {
        const r = await api<{ project: ProjectDTO }>(`${SD_API}/projects`, { method: "POST", json: body });
        await saveLogo(r.project);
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
      <DialogContent className="grid-cols-1 max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{project ? "แก้ไขโปรเจกต์" : "สร้างโปรเจกต์"}</DialogTitle>
          <DialogDescription>ระบบใช้ชื่อแบรนด์และคู่แข่งหาว่าใครถูกพูดถึงใน comment และใช้เขียนคำแนะนำคำตอบ</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3">
          <div className="flex items-center gap-3">
            <ProjectLogo name={name || "?"} src={logo ?? null} logoId={logo === undefined ? project?.logoId : null} className="h-16 w-16 text-lg" />
            <div className="grid min-w-0 grid-cols-1 gap-1.5">
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => logoInput.current?.click()}>{hasLogo ? "เปลี่ยนโลโก้" : "อัปโหลดโลโก้"}</Button>
                {hasLogo ? <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setLogo(null)}>ลบโลโก้</Button> : null}
              </div>
              <p className="text-xs text-gray-500">ไม่บังคับ ไฟล์ PNG, JPG หรือ WebP</p>
            </div>
            <input
              ref={logoInput}
              type="file"
              accept={LOGO_TYPES.join(",")}
              aria-label="ไฟล์โลโก้"
              className="hidden"
              onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ""; }}
            />
          </div>
          <Field label="ชื่อโปรเจกต์" htmlFor="sd-name">
            <Input id="sd-name" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="ชื่อแบรนด์ (ไม่บังคับ)" htmlFor="sd-brand">
            <Input id="sd-brand" value={brand} maxLength={120} onChange={(e) => setBrand(e.target.value)} />
          </Field>
          <Field label="ชื่อเรียกแบรนด์อื่น ๆ (ไม่บังคับ)" htmlFor="sd-aliases" hint="คั่นด้วยเครื่องหมายจุลภาค เช่น ชื่อภาษาอังกฤษ ชื่อย่อ คำที่คนพิมพ์ใน comment">
            <Input id="sd-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
          </Field>
          <Field
            label="ข้อมูลแบรนด์ (ไม่บังคับ)"
            htmlFor="sd-brand-info"
            hint={`จุดเด่น ราคา ช่องทางติดต่อ ข้อที่ห้ามพูด AI จะใช้เฉพาะข้อเท็จจริงที่อยู่ในช่องนี้ (${brandInfo.length}/${MAX_BRAND_INFO})`}
          >
            <Textarea id="sd-brand-info" rows={5} value={brandInfo} maxLength={MAX_BRAND_INFO} onChange={(e) => setBrandInfo(e.target.value)} />
          </Field>
          <Field
            label="ลิงก์เว็บเราที่อยากให้คนกดเข้ามา (ไม่บังคับ)"
            htmlFor="sd-links"
            hint={`หนึ่งบรรทัดต่อหนึ่งลิงก์ เขียนว่า https://example.com/page | หน้านี้เรื่องอะไร (ไม่เกิน ${MAX_LINKS} ลิงก์) AI เลือกหน้าที่ตรงกับโพสต์`}
          >
            <Textarea id="sd-links" rows={3} value={linkText} onChange={(e) => setLinkText(e.target.value)} />
            {linksError ? <p className="mt-1 text-xs text-red-600">{linksError}</p> : null}
          </Field>
          <Field
            label="คู่แข่ง (ไม่บังคับ)"
            htmlFor="sd-competitors"
            hint={`หนึ่งบรรทัดต่อหนึ่งราย เขียนว่า ชื่อ, ชื่อเรียกอื่น, ชื่อเรียกอื่น (ไม่เกิน ${MAX_COMPETITORS} ราย)`}
          >
            <Textarea id="sd-competitors" rows={4} value={competitors} onChange={(e) => setCompetitors(e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-1.5">
            <span className="text-[13px] text-brand-navy">น้ำหนักคะแนน</span>
            <div className="grid grid-cols-3 gap-2">
              {([
                ["rank", "อันดับ Google"],
                ["comments", "จำนวนคน comment"],
                ["competitor", "คู่แข่งถูกพูดถึง"],
              ] as const).map(([k, label]) => (
                <label key={k} className="grid grid-cols-1 gap-1 text-xs text-gray-600">
                  {label}
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    value={weights[k]}
                    aria-label={`น้ำหนัก ${label}`}
                    onChange={(e) => setWeights((w) => ({ ...w, [k]: e.target.value }))}
                  />
                </label>
              ))}
            </div>
            <p className={weightsOk ? "text-xs text-gray-500" : "text-xs text-red-600"}>
              {weightsOk ? "ใส่ 0 ถึง 100 ไม่ต้องรวมกันได้ 100 ระบบคิดสัดส่วนให้เอง" : "ต้องมีอย่างน้อยหนึ่งช่องที่มากกว่า 0"}
            </p>
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={saving || !name.trim() || !weightsOk || linksError !== null} onClick={() => void save()}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {project ? "บันทึก" : "สร้างโปรเจกต์"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
