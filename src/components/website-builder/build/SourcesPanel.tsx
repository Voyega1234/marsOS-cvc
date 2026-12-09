"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Chip, Panel } from "@/components/ds";
import { SOURCE_FILES_PER_PROJECT, SOURCE_LIMITS, SCREENSHOT_LIMITS, type ChannelLinks, type SourceDto, type SourcesAnswer } from "@/lib/website-builder/sources/types";
import { ConfirmDialog, Field, api, errMsg } from "../shared";
import AssetsPanel from "./AssetsPanel";
import ChannelsForm from "./ChannelsForm";
import DropZone from "./DropZone";
import SampleScanCard from "./SampleScanCard";
import { checkScreenshotFile, checkSourceFile, sourcesReady } from "./build-logic";
import { sliceImageFile } from "./slice-image";

export interface SourcesState {
  ready: boolean;
  dirty: boolean;
}

const base = (projectId: string) => `/api/website-builder/projects/${projectId}/sources`;

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function SubTitle({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <div className="mb-2">
      <h3 className="text-sm font-semibold text-brand-navy">{children}</h3>
      {hint ? <p className="text-xs text-gray-500">{hint}</p> : null}
    </div>
  );
}

function StepTitle({ n, children }: { n: number; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-blue text-xs font-semibold text-white">{n}</span>
      {children}
    </span>
  );
}

export { StepTitle };

/**
 * Steps 1 and 2 of the build page: what the business is (files, links, note) and how the site should look
 * (design in use, page-design images with the AI reading, site images).
 */
export default function SourcesPanel({ projectId, disabled, onChange, designSlot, onDesignChanged }: {
  projectId: string;
  disabled?: boolean;
  onChange: (s: SourcesState) => void;
  /** The "design in use" row, shown at the top of step 2. */
  designSlot?: ReactNode;
  /** Called after the colours of a page design were applied to the project. */
  onDesignChanged?: () => void;
}) {
  const [data, setData] = useState<SourcesAnswer | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [shotBusy, setShotBusy] = useState("");
  const [deleting, setDeleting] = useState<SourceDto | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [channelsDirty, setChannelsDirty] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [assetsKey, setAssetsKey] = useState(0);
  /** Files picked in this tab, by source id: the photo cutter uses them for sharper photos. */
  const originals = useRef(new Map<string, File>());

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const d = await api<SourcesAnswer>(base(projectId));
      setData(d);
      setNoteDraft(d.note);
    } catch (e) {
      setLoadError(errMsg(e, "โหลดข้อมูลไม่สำเร็จ"));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  /** Refreshes the source list only; unsaved text in the note box stays. */
  const refreshSources = useCallback(async () => {
    try {
      const d = await api<SourcesAnswer>(base(projectId));
      setData((prev) => (prev ? { ...prev, sources: d.sources } : d));
    } catch (e) {
      toast.error(errMsg(e));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const noteDirty = data !== null && noteDraft.trim() !== data.note.trim();
  const ready = data ? sourcesReady(data) : false;
  const dirty = channelsDirty || noteDirty;
  useEffect(() => {
    onChange({ ready, dirty });
  }, [ready, dirty, onChange]);

  const files = data ? data.sources.filter((s) => s.kind === "doc" || s.kind === "figma") : [];
  const shots = data ? data.sources.filter((s) => s.kind === "screenshot") : [];
  const shotsFull = shots.length >= SCREENSHOT_LIMITS.perProject;
  // The list is newest first; the build reads the oldest page design first, so that one is the main sample.
  const mainShot = shots.length ? shots[shots.length - 1] : null;

  async function uploadFiles(list: File[]) {
    setUploading(true);
    let count = files.length;
    let ok = 0;
    for (const file of list) {
      const problem = checkSourceFile(file, count);
      if (problem) {
        toast.error(`${file.name}: ${problem}`);
        continue;
      }
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(base(projectId), { method: "POST", body: form, cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(body.error ?? `เกิดข้อผิดพลาด (${res.status})`);
        count += 1;
        ok += 1;
      } catch (e) {
        toast.error(`${file.name}: ${errMsg(e)}`);
      }
    }
    if (ok > 0) {
      toast.success("อ่านไฟล์แล้ว");
      await refreshSources();
    }
    setUploading(false);
  }

  async function uploadShot(list: File[]) {
    const file = list[0];
    if (!file) return;
    const problem = checkScreenshotFile(file, shots.length);
    if (problem) {
      toast.error(problem);
      return;
    }
    try {
      setShotBusy("กำลังย่อและตัดรูป...");
      const sliced = await sliceImageFile(file);
      setShotBusy("กำลังอัปโหลดรูป...");
      const saved = await api<{ source?: SourceDto }>(base(projectId), {
        method: "POST",
        json: { kind: "screenshot", name: file.name, images: sliced.images, width: sliced.width, height: sliced.height },
      });
      if (saved.source?.id) originals.current.set(saved.source.id, file);
      toast.success("เพิ่มรูปหน้าเว็บแล้ว");
      await refreshSources();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setShotBusy("");
    }
  }

  async function remove() {
    if (!deleting) return;
    setDelBusy(true);
    try {
      await api(`${base(projectId)}/${deleting.id}`, { method: "DELETE" });
      toast.success("ลบแล้ว");
      setDeleting(null);
      await refreshSources();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDelBusy(false);
    }
  }

  async function saveNote() {
    setNoteBusy(true);
    try {
      const d = await api<{ note: string }>(`${base(projectId)}/note`, { method: "PUT", json: { text: noteDraft } });
      setData((prev) => (prev ? { ...prev, note: d.note } : prev));
      setNoteDraft(d.note);
      toast.success("บันทึกข้อความแล้ว");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setNoteBusy(false);
    }
  }

  const onSavedChannels = useCallback((c: ChannelLinks) => {
    setData((prev) => (prev ? { ...prev, channels: c } : prev));
  }, []);

  if (loading || loadError || !data) {
    return (
      <Panel title={<StepTitle n={1}>ข้อมูลธุรกิจ</StepTitle>}>
        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลดข้อมูล...</div>
        ) : (
          <div className="grid gap-2 py-2">
            <p className="text-sm text-red-600">{loadError || "โหลดข้อมูลไม่สำเร็จ"}</p>
            <div><Button type="button" variant="outline" onClick={() => void load()}>ลองอีกครั้ง</Button></div>
          </div>
        )}
      </Panel>
    );
  }

  return (
    <>
      <Panel
        title={<StepTitle n={1}>ข้อมูลธุรกิจ</StepTitle>}
        subtitle="AI ใช้เขียนเนื้อหาทุกหน้า ใส่เท่าที่มีได้เลย ถ้าโปรเจกต์มีบรีฟหรือข้อมูลลูกค้าอยู่แล้ว AI ใช้ข้อมูลนั้นด้วย"
      >
        <div className="grid gap-6">
          <section aria-label="ไฟล์ข้อมูล">
            <SubTitle hint={`Word, Excel, PowerPoint, CSV, .txt, .md หรือ Figma (.json) ไม่เกิน 4 MB สูงสุด ${SOURCE_FILES_PER_PROJECT} ไฟล์`}>ไฟล์ข้อมูล</SubTitle>
            <DropZone
              accept=".docx,.xlsx,.pptx,.csv,.txt,.md,.json"
              multiple
              disabled={disabled}
              busy={uploading}
              buttonLabel="เพิ่มไฟล์"
              hint="ลากไฟล์มาวางที่นี่ได้"
              onFiles={uploadFiles}
            />
            {uploading ? <p className="mt-2 flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />กำลังอ่านไฟล์...</p> : null}
            {files.length > 0 ? (
              <ul className="mt-3 grid gap-2">
                {files.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-2 rounded-2xl border border-gray-200 bg-white/70 p-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 break-all text-sm font-medium text-brand-navy">{s.name}</span>
                        <Chip tone="info">{s.kind === "figma" ? "Figma" : "เอกสาร"}</Chip>
                        {s.meta.truncated ? <Chip tone="warn">ยาวเกิน ตัดบางส่วน</Chip> : null}
                      </div>
                      <p className="mt-0.5 text-xs text-gray-500">{fmtSize(s.sizeBytes)} · อ่านได้ {s.chars.toLocaleString("th-TH")} ตัวอักษร</p>
                      {s.chars === 0 ? <p className="mt-1 text-xs text-red-600">อ่านข้อความจากไฟล์นี้ไม่ได้</p> : null}
                      {s.preview ? <p className="mt-1 break-words text-xs text-gray-500">{s.preview.slice(0, 160)}{s.preview.length > 160 ? "..." : ""}</p> : null}
                    </div>
                    <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={`ลบไฟล์ ${s.name}`} onClick={() => setDeleting(s)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section aria-label="ลิงก์และช่องทางติดต่อ">
            <SubTitle hint="AI ใส่ปุ่มและบล็อกติดต่อตามลิงก์เหล่านี้ ไม่แต่งลิงก์ขึ้นเอง">ลิงก์และช่องทางติดต่อ</SubTitle>
            <ChannelsForm projectId={projectId} saved={data.channels} disabled={disabled} onSaved={onSavedChannels} onDirty={setChannelsDirty} />
          </section>

          <section aria-label="ข้อความเพิ่มเติมถึง AI">
            <SubTitle>ข้อความเพิ่มเติมถึง AI</SubTitle>
            <Field label="ข้อความถึง AI" htmlFor="wb-build-note" hint={`เช่น เน้นสินค้าอะไร โทนแบบไหน · ${noteDraft.length}/${SOURCE_LIMITS.noteChars}`}>
              <Textarea
                id="wb-build-note"
                rows={3}
                value={noteDraft}
                maxLength={SOURCE_LIMITS.noteChars}
                disabled={disabled || noteBusy}
                onChange={(e) => setNoteDraft(e.target.value)}
              />
            </Field>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" disabled={disabled || noteBusy || !noteDirty} onClick={saveNote}>
                {noteBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                บันทึกข้อความ
              </Button>
              {noteDirty ? <span className="text-xs text-amber-700">ยังไม่ได้บันทึก</span> : null}
            </div>
          </section>
        </div>
      </Panel>

      <Panel
        title={<StepTitle n={2}>หน้าตาเว็บ</StepTitle>}
        subtitle="มีรูปหน้าเว็บที่อยากได้ ใส่ไว้ AI จะสร้างตามรูปนั้น ไม่มีก็ข้ามได้ ระบบใช้ดีไซน์ที่เลือกไว้"
      >
        <div className="grid gap-6">
          {designSlot}

          <section aria-label="รูปหน้าเว็บตัวอย่าง">
            <SubTitle hint="ระบบย่อและแบ่งรูปให้เอง รูปแรกที่ใส่เป็นตัวอย่างหลัก">รูปหน้าเว็บตัวอย่าง</SubTitle>
            <DropZone
              accept="image/png,image/jpeg,image/webp"
              disabled={disabled || shotsFull}
              busy={shotBusy !== ""}
              buttonLabel="เพิ่มรูปหน้าเว็บ"
              hint={shotsFull ? `ครบ ${SCREENSHOT_LIMITS.perProject} ชุดแล้ว ลบอันเก่าก่อนจึงเพิ่มได้` : "PNG, JPEG หรือ WebP ลากมาวางได้"}
              onFiles={uploadShot}
            />
            {shotBusy ? <p className="mt-2 flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />{shotBusy}</p> : null}
            {shots.length > 0 ? (
              <ul className="mt-3 grid gap-2">
                {shots.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-2 rounded-2xl border border-gray-200 bg-white/70 p-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-all text-sm font-medium text-brand-navy">{s.name}</span>
                        {s.id === mainShot?.id ? <Chip tone="info">ตัวอย่างหลัก</Chip> : null}
                      </div>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {s.meta.imageCount ? `แบ่งเป็น ${s.meta.imageCount} ส่วน` : "รูปหน้าเว็บ"}
                        {s.meta.width && s.meta.height ? ` · ${s.meta.width}×${s.meta.height}` : ""}
                      </p>
                    </div>
                    <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={`ลบรูปหน้าเว็บ ${s.name}`} onClick={() => setDeleting(s)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {mainShot ? (
              <SampleScanCard
                projectId={projectId}
                source={mainShot}
                original={originals.current.get(mainShot.id) ?? null}
                disabled={disabled}
                onScanned={refreshSources}
                onPhotosSaved={() => setAssetsKey((k) => k + 1)}
                onColorsApplied={() => onDesignChanged?.()}
              />
            ) : null}
          </section>

          <section aria-label="รูปที่จะใช้ในเว็บ">
            <SubTitle hint="โลโก้และรูปถ่ายที่ AI วางในหน้าต่าง ๆ รูปที่ตัดจากตัวอย่างอยู่ที่นี่ด้วย ลบได้">รูปที่จะใช้ในเว็บ</SubTitle>
            <AssetsPanel projectId={projectId} disabled={disabled} refreshKey={assetsKey} />
          </section>
        </div>
      </Panel>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(v) => { if (!v) setDeleting(null); }}
        title="ลบรายการนี้หรือไม่"
        description={deleting ? `${deleting.name} จะถูกลบ AI จะไม่ใช้ข้อมูลนี้อีก` : ""}
        confirmLabel="ลบ"
        busy={delBusy}
        onConfirm={remove}
      />
    </>
  );
}
