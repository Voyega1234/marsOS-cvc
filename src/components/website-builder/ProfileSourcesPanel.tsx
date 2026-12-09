"use client";

import { useEffect, useRef, useState } from "react";
import { ImageIcon, Link2, Loader2, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ds";
import type { CompanyAnalysis, ProfileFillRequest, ProfileFillResponse } from "@/lib/website-builder/ai/api-types";
import type { ImportedItem, ImportFileResponse, ImportLinkResponse } from "@/lib/website-builder/profile-import/types";
import { Field, api, errMsg } from "./shared";
import { checkScreenshotFile } from "./build/build-logic";
import { sliceImageFile } from "./build/slice-image";
import { ANALYSIS_FIELDS, aiErrorMessage, analysisRows, defaultTicked, type AiErrorLike, type AnalysisKey, type AnalysisRow } from "./ai/ai-logic";
import {
  MAX_FILE_BYTES, MAX_SOURCES, appendNotes, checkDesignImages, combineSuggestions, draftPatchFromAnalysis, hasSuggestion, kindLabel,
  localDateString, mergeSourceUrls, needsReview, parseLinkLines, pendingLinks, sourceNoteLine, unitLabel,
  type ProfileDraft, type ProfileDraftPatch,
} from "./profile-sources-logic";

type Failure = ImportLinkResponse["failures"][number];
interface DesignImage { name: string; slices: string[] }

const SUCCESS_TOAST = "ใส่ลงฟอร์มแล้ว ตรวจแล้วกดบันทึกข้อมูลบริษัท";
const CUT_TOAST = "บันทึกแหล่งข้อมูลเต็ม 60,000 ตัวอักษร ตัดข้อความบางส่วน";
const FULL_TOAST = "เก็บแหล่งข้อมูลได้สูงสุด 6 รายการ ลบรายการเดิมก่อน";
const LINK_FAIL_TOAST = "อ่านลิงก์ไม่ได้ แก้ลิงก์หรือลบออก แล้วกดอีกครั้ง";
const MAX_DESIGN_FILES = 2;

function RowList({ rows, ticks, onToggle, disabled, marks }: {
  rows: AnalysisRow[];
  ticks: AnalysisKey[];
  onToggle: (k: AnalysisKey) => void;
  disabled?: boolean;
  marks?: Partial<Record<AnalysisKey, boolean>>;
}) {
  return (
    <ul className="grid gap-2">
      {rows.map((r) => (
        <li key={r.key} className="rounded-xl border border-input bg-white/70 p-3 text-[13px]">
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0"
              checked={ticks.indexOf(r.key) >= 0}
              disabled={disabled}
              onChange={() => onToggle(r.key)}
            />
            <span className="grid min-w-0 flex-1 gap-1">
              <span className="flex flex-wrap items-center gap-2 font-semibold text-brand-navy">
                {r.label}{r.same ? " (เหมือนของเดิม)" : ""}
                {marks?.[r.key] ? <Chip tone="warn">ตรวจสอบก่อนใช้</Chip> : null}
              </span>
              {r.current ? <span className="break-words text-gray-500">ปัจจุบัน: {r.current}</span> : null}
              <span className="break-words text-brand-navy">พบ: {r.suggested}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export default function ProfileSourcesPanel({ customerId, website, mode, getCurrent, onApply }: {
  customerId: string;
  website: string | null;
  mode: "import" | "ai";
  getCurrent: () => ProfileDraft;
  onApply: (patch: ProfileDraftPatch) => void;
}) {
  const base = `/api/website-builder/customers/${customerId}/profile`;
  const fileRef = useRef<HTMLInputElement>(null);
  const designRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<ImportedItem[]>([]);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [linkText, setLinkText] = useState(website && website.trim() ? website.trim() : "");
  const [includeSitePages, setIncludeSitePages] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [ticks, setTicks] = useState<AnalysisKey[]>([]);
  const [attachFullText, setAttachFullText] = useState(false);
  const [note, setNote] = useState("");
  const [rewrite, setRewrite] = useState<AnalysisKey[]>([]);
  const [fill, setFill] = useState<ProfileFillResponse | null>(null);
  const [aiTicks, setAiTicks] = useState<AnalysisKey[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiReading, setAiReading] = useState(false);
  const [designs, setDesigns] = useState<DesignImage[]>([]);
  const [designBusy, setDesignBusy] = useState(false);

  const busy = fileBusy || linkBusy || aiBusy;
  const links = parseLinkLines(linkText);
  const combined = combineSuggestions(items);
  const importRows = analysisRows(combined, getCurrent());

  // Re-tick the found fields whenever the list of sources changes.
  useEffect(() => {
    setTicks(defaultTicked(analysisRows(combineSuggestions(items), getCurrent())));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const toggle = (set: (f: (t: AnalysisKey[]) => AnalysisKey[]) => void) => (key: AnalysisKey) =>
    set((t) => (t.indexOf(key) >= 0 ? t.filter((k) => k !== key) : t.concat(key)));

  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      if (items.length >= MAX_SOURCES) { toast.error(FULL_TOAST); return; }
      if (file.size > MAX_FILE_BYTES) { toast.error("ไฟล์ใหญ่เกิน 4 MB"); return; }
      setFileBusy(true);
      const res = await api<ImportFileResponse>(`${base}/import-file`, {
        method: "POST",
        body: file,
        headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) },
      });
      setItems((cur) => (cur.length >= MAX_SOURCES ? cur : cur.concat({ source: res.source, suggestions: res.suggestions })));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setFileBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function fetchLinks() {
    if (links.urls.length === 0) return;
    if (items.length >= MAX_SOURCES) { toast.error(FULL_TOAST); return; }
    if (links.tooMany) toast.message("ใส่ได้ครั้งละ 5 ลิงก์ ใช้ 5 ลิงก์แรก");
    setLinkBusy(true);
    try {
      const res = await api<ImportLinkResponse>(`${base}/import-link`, { method: "POST", json: { urls: links.urls, includeSitePages } });
      const room = MAX_SOURCES - items.length;
      if (res.items.length > room) toast.error(FULL_TOAST);
      setItems((cur) => cur.concat(res.items.slice(0, Math.max(0, MAX_SOURCES - cur.length))));
      setFailures(res.failures);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setLinkBusy(false);
    }
  }

  async function onDesignFile(file: File | undefined) {
    if (!file) return;
    try {
      if (designs.length >= MAX_DESIGN_FILES) { toast.error(`แนบรูปดีไซน์ได้สูงสุด ${MAX_DESIGN_FILES} ไฟล์`); return; }
      const problem = checkScreenshotFile(file, 0);
      if (problem) { toast.error(problem); return; }
      setDesignBusy(true);
      const sliced = await sliceImageFile(file);
      const existing: string[] = [];
      designs.forEach((d) => d.slices.forEach((x) => existing.push(x)));
      const tooBig = checkDesignImages(existing, sliced.images);
      if (tooBig) { toast.error(tooBig); return; }
      setDesigns((cur) => cur.concat({ name: file.name.slice(0, 120), slices: sliced.images }));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDesignBusy(false);
      if (designRef.current) designRef.current.value = "";
    }
  }

  function applyImport() {
    if (items.length === 0) return;
    const cur = getCurrent();
    const date = localDateString();
    const lines = items.map((i) => sourceNoteLine(i.source, date));
    const notes = appendNotes(cur.sourceNotes, lines, attachFullText ? items.map((i) => i.source.text) : []);
    onApply({
      ...draftPatchFromAnalysis(combined, ticks),
      sourceUrls: mergeSourceUrls(cur.sourceUrls, items.map((i) => i.source.url)),
      sourceNotes: notes.value,
    });
    toast.success(SUCCESS_TOAST);
    if (notes.cut) toast.message(CUT_TOAST);
  }

  // The only place ai-fill is called: the click handler of the AI button. It costs money.
  // Links that are pasted but not read yet are read first (free); any failure stops before the paid call.
  async function runAiFill() {
    setAiBusy(true);
    try {
      let all = items;
      const pending = pendingLinks(linkText, items);
      if (pending.length > 0) {
        if (items.length + pending.length > MAX_SOURCES) { toast.error(FULL_TOAST); return; }
        setAiReading(true);
        let res: ImportLinkResponse;
        try {
          res = await api<ImportLinkResponse>(`${base}/import-link`, { method: "POST", json: { urls: pending, includeSitePages } });
        } finally {
          setAiReading(false);
        }
        all = items.concat(res.items.slice(0, Math.max(0, MAX_SOURCES - items.length)));
        setItems(all);
        setFailures(res.failures);
        if (res.failures.length > 0) { toast.error(LINK_FAIL_TOAST); return; }
      }
      const images: string[] = [];
      designs.forEach((d) => d.slices.forEach((x) => images.push(x)));
      const body: ProfileFillRequest = {
        current: { ...getCurrent() },
        sources: all.map((i) => ({ label: i.source.label, text: i.source.text })),
        note,
        rewrite,
        ...(images.length > 0 ? { images } : {}),
      };
      const res = await api<ProfileFillResponse>(`${base}/ai-fill`, { method: "POST", json: body });
      setFill(res);
      setAiTicks(analysisRows(withUnknown(res.analysis), getCurrent()).map((r) => r.key));
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setAiBusy(false);
    }
  }

  function applyAi() {
    if (!fill) return;
    onApply(draftPatchFromAnalysis(fill.analysis, aiTicks));
    toast.success(SUCCESS_TOAST);
    setFill(null);
    setAiTicks([]);
  }

  const aiRows = fill ? analysisRows(withUnknown(fill.analysis), getCurrent()) : [];
  const aiMarks: Partial<Record<AnalysisKey, boolean>> = {};
  if (fill) for (const r of aiRows) aiMarks[r.key] = needsReview((fill.analysis as Record<string, unknown>)[r.key] as string | string[] | undefined);
  const unknown = fill?.analysis.unknown ?? [];

  return (
    <div className="grid gap-4 rounded-2xl border border-input p-3 sm:p-4">
      <section className="grid gap-3" aria-label="แหล่งข้อมูล">
        <h3 className="text-[13px] font-semibold text-brand-navy">แหล่งข้อมูล</h3>

        <div className="grid gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept=".docx,.pptx,.xlsx,.csv"
            className="hidden"
            aria-label="เลือกไฟล์ Word, PowerPoint, Excel หรือ CSV"
            onChange={(e) => void onFile(e.target.files?.[0])}
          />
          <div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
              {fileBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}เลือกไฟล์
            </Button>
          </div>
          <p className="text-xs text-gray-500">รองรับ Word (.docx), PowerPoint (.pptx), Excel (.xlsx), CSV ไม่เกิน 4 MB</p>
        </div>

        <Field
          label="ลิงก์ (หนึ่งบรรทัดต่อหนึ่งลิงก์ สูงสุด 5)"
          htmlFor="wb-ps-links"
          hint={'หน้าเว็บ หรือ Google Docs / Sheets / Slides ที่แชร์แบบ "ทุกคนที่มีลิงก์"'}
        >
          <Textarea id="wb-ps-links" rows={3} value={linkText} disabled={linkBusy || aiBusy} onChange={(e) => setLinkText(e.target.value)} />
        </Field>
        <label className="flex cursor-pointer items-start gap-2 text-[13px] text-brand-navy">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={includeSitePages}
            disabled={linkBusy || aiBusy}
            onChange={(e) => setIncludeSitePages(e.target.checked)}
          />
          <span>อ่านหน้า เกี่ยวกับเรา / บริการ / ติดต่อ ของเว็บเดียวกันด้วย (สูงสุด 3 หน้า)</span>
        </label>
        <div>
          <Button type="button" variant="outline" size="sm" disabled={busy || links.urls.length === 0} onClick={() => void fetchLinks()}>
            {linkBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Link2 className="mr-1.5 h-4 w-4" />}ดึงข้อมูลจากลิงก์
          </Button>
        </div>

        {items.length === 0 ? (
          <p className="text-xs text-gray-500">ยังไม่มีแหล่งข้อมูล</p>
        ) : (
          <ul className="grid gap-2">
            {items.map((it, i) => (
              <li key={`${it.source.label}-${i}`} className="flex items-center justify-between gap-2 rounded-xl border border-input bg-white/70 px-3 py-2 text-[13px]">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-brand-navy">{it.source.label}</span>
                  <span className="block text-xs text-gray-500">
                    {kindLabel(it.source.kind)} · {it.source.units} {unitLabel(it.source.kind)}
                    {it.source.truncated ? " · ตัดข้อความบางส่วน" : ""}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="ลบแหล่งข้อมูลนี้"
                  onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))}
                >
                  ลบ
                </Button>
              </li>
            ))}
          </ul>
        )}

        {failures.length > 0 ? (
          <div className="grid gap-1.5 rounded-xl border border-input bg-white/70 p-3 text-[13px]">
            <ul className="grid gap-1.5">
              {failures.map((f, i) => (
                <li key={`${f.url}-${i}`} className="min-w-0">
                  <span className="block truncate text-xs text-gray-500">{f.url}</span>
                  <span className="block break-words text-brand-navy">{f.message}</span>
                </li>
              ))}
            </ul>
            <div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setFailures([])}>ปิด</Button>
            </div>
          </div>
        ) : null}
      </section>

      {mode === "import" ? (
        <section className="grid gap-3" aria-label="ข้อมูลที่พบ">
          {items.length > 0 ? (
            <>
              <h3 className="text-[13px] font-semibold text-brand-navy">ข้อมูลที่พบ</h3>
              {!hasSuggestion(combined) ? (
                <p className="text-[13px] text-gray-600">
                  ไม่พบหัวข้อที่ตรงกับช่องในฟอร์ม ใช้โหมด AI ช่วยเติม เพื่อให้ AI อ่านข้อความนี้ หรือแนบข้อความเต็มลงบันทึกแหล่งข้อมูล
                </p>
              ) : (
                <RowList rows={importRows} ticks={ticks} onToggle={toggle(setTicks)} />
              )}
              <label className="flex cursor-pointer items-start gap-2 text-[13px] text-brand-navy">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0"
                  checked={attachFullText}
                  onChange={(e) => setAttachFullText(e.target.checked)}
                />
                <span>แนบข้อความเต็มลงบันทึกแหล่งข้อมูล</span>
              </label>
              <div className="flex justify-end">
                <Button type="button" disabled={items.length === 0} onClick={applyImport}>ใส่ลงฟอร์ม</Button>
              </div>
            </>
          ) : null}
        </section>
      ) : (
        <section className="grid gap-3" aria-label="AI ช่วยเติม">
          <h3 className="text-[13px] font-semibold text-brand-navy">AI ช่วยเติม</h3>
          <p className="text-xs text-gray-500">
            AI เติมเฉพาะช่องที่ยังว่าง โดยอ่านจากข้อมูลที่พิมพ์ไว้ ข้อความเพิ่มเติม แหล่งข้อมูลที่อยู่ในรายการด้านบน และรูปดีไซน์ที่แนบเท่านั้น ลิงก์ที่วางไว้แต่ยังไม่ได้ดึง AI จะอ่านให้ก่อนเมื่อกดปุ่ม
            ลิงก์ Google ต้องแชร์เป็น "ทุกคนที่มีลิงก์" AI ไม่ได้ค้นหาข้อมูลจากอินเทอร์เน็ตเอง
          </p>
          <div className="grid gap-1.5">
            <input
              ref={designRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              aria-label="เลือกรูปดีไซน์หน้าเว็บ"
              onChange={(e) => void onDesignFile(e.target.files?.[0])}
            />
            <div>
              <Button type="button" variant="outline" size="sm" disabled={aiBusy || designBusy || designs.length >= MAX_DESIGN_FILES} onClick={() => designRef.current?.click()}>
                {designBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-1.5 h-4 w-4" />}แนบรูปดีไซน์หน้าเว็บ
              </Button>
            </div>
            <p className="text-xs text-gray-500">PNG, JPG, WEBP สูงสุด {MAX_DESIGN_FILES} ไฟล์ รูปยาวจะถูกตัดเป็นส่วน ๆ ให้อัตโนมัติ รูปไม่ถูกเก็บไว้ ใช้เฉพาะตอนกดปุ่ม AI</p>
            {designs.length > 0 ? (
              <ul className="grid gap-2">
                {designs.map((d, i) => (
                  <li key={`${d.name}-${i}`} className="flex items-center justify-between gap-2 rounded-xl border border-input bg-white/70 px-3 py-2 text-[13px]">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-brand-navy">{d.name}</span>
                      <span className="block text-xs text-gray-500">{d.slices.length} ส่วน</span>
                    </span>
                    <Button type="button" variant="ghost" size="sm" aria-label="ลบรูปนี้" disabled={aiBusy} onClick={() => setDesigns((cur) => cur.filter((_, j) => j !== i))}>
                      ลบ
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <Field label="ข้อมูลเพิ่มเติมให้ AI (ไม่บังคับ)" htmlFor="wb-ps-note">
            <Textarea id="wb-ps-note" rows={3} value={note} maxLength={4000} disabled={aiBusy} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-[13px] font-medium text-brand-navy">ให้ AI เขียนใหม่ในช่องที่กรอกแล้ว</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {ANALYSIS_FIELDS.map((f) => (
                <label key={f.key} className="flex cursor-pointer items-center gap-2 text-[13px] text-brand-navy">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    checked={rewrite.indexOf(f.key) >= 0}
                    disabled={aiBusy}
                    onChange={() => toggle(setRewrite)(f.key)}
                  />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <Button type="button" disabled={busy || designBusy} onClick={() => void runAiFill()}>
              {aiBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
              {aiReading ? "กำลังอ่านลิงก์…" : aiBusy ? "AI กำลังอ่านและเติมข้อมูล…" : "ให้ AI ช่วยเติม"}
            </Button>
          </div>

          {fill ? (
            <div className="grid gap-2">
              {fill.targets.length === 0 ? (
                <p className="text-[13px] text-gray-600">ทุกช่องมีข้อมูลแล้ว ติ๊กช่องที่ต้องการให้ AI เขียนใหม่ก่อน</p>
              ) : (
                <>
                  {aiRows.length === 0 ? (
                    <p className="text-[13px] text-gray-600">AI ไม่พบข้อมูลสำหรับช่องที่ว่าง เพิ่มแหล่งข้อมูลหรือข้อความแล้วลองใหม่</p>
                  ) : (
                    <RowList rows={aiRows} ticks={aiTicks} onToggle={toggle(setAiTicks)} marks={aiMarks} />
                  )}
                  {unknown.length > 0 ? <p className="text-xs text-gray-500">AI ไม่พบข้อมูล: {unknown.join(", ")}</p> : null}
                  {aiRows.length > 0 ? (
                    <div className="flex justify-end">
                      <Button type="button" disabled={aiTicks.length === 0} onClick={applyAi}>ใส่ลงฟอร์ม</Button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </section>
      )}
    </div>
  );
}

function withUnknown(a: Partial<CompanyAnalysis>): CompanyAnalysis {
  return { ...a, unknown: a.unknown ?? [] } as CompanyAnalysis;
}
