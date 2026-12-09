"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Chip, Panel, type ChipTone } from "@/components/ds";
import { cn } from "@/lib/utils";
import type { PageBuildResponse, SitePlanResponse } from "@/lib/website-builder/ai/api-types";
import AiCostNotice from "../ai/AiCostNotice";
import { ConfirmDialog } from "../shared";
import { postRaw } from "./build-api";
import { StepTitle } from "./SourcesPanel";
import {
  hasPending, homeItem, itemsFromPlan, markBuilding, markDone, markFailed, nextToStart, progress, restore, retry,
  type BuildItem, type BuildStatus,
} from "./build-logic";

const STATUS_LABEL: Record<BuildStatus, string> = { queued: "รอคิว", building: "กำลังสร้าง", done: "เสร็จแล้ว", failed: "ไม่สำเร็จ" };
const STATUS_TONE: Record<BuildStatus, ChipTone> = { queued: "muted", building: "info", done: "ok", failed: "bad" };

const storageKey = (projectId: string) => `wb-build:${projectId}`;

function saveRun(projectId: string, planJobId: string, items: BuildItem[]) {
  try {
    window.sessionStorage.setItem(storageKey(projectId), JSON.stringify({ planJobId, items }));
  } catch {
    // Storage may be blocked; the run still works without it.
  }
}

function clearRun(projectId: string) {
  try {
    window.sessionStorage.removeItem(storageKey(projectId));
  } catch {
    // ignore
  }
}

function DroppedNote({ dropped }: { dropped: string[] }) {
  if (dropped.length === 0) return null;
  return (
    <details className="mt-1.5 text-xs text-gray-500">
      <summary className="cursor-pointer">ระบบตัดบางส่วนที่ไม่ผ่านกฎออก {dropped.length} รายการ</summary>
      <ul className="mt-1 grid gap-0.5 font-mono text-[11px] text-gray-500">
        {dropped.map((d, i) => <li key={i} className="break-words">{d}</li>)}
      </ul>
    </details>
  );
}

const PAGE_MODES = [
  { value: "single", label: "หน้าเดียวตามรูป", hint: "สร้างตามรูปตัวอย่างเป็นหน้ายาวหน้าเดียว ไม่มีรูปก็สร้างเท่าที่ข้อมูลมี" },
  { value: "menu", label: "สร้างหน้าตามเมนู", hint: "หน้าละ 1 เมนูจากรูปตัวอย่าง หน้าแรกตามรูป หน้าอื่นเขียนจากไฟล์ข้อมูลในสไตล์เดียวกัน ต้องให้ AI อ่านรูปตัวอย่างก่อน" },
] as const;

export default function BuildRunner({ projectId, disabled, dirty, ready }: {
  projectId: string;
  disabled?: boolean;
  dirty: boolean;
  ready: boolean;
}) {
  const [items, setItems] = useState<BuildItem[]>([]);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planDropped, setPlanDropped] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [existing, setExisting] = useState<number | null>(null);
  const [mode, setMode] = useState<"append" | "replace">("append");
  const [confirmText, setConfirmText] = useState("");
  const [dirtyAsk, setDirtyAsk] = useState(false);
  const [pageMode, setPageMode] = useState<"single" | "menu">("single");

  const itemsRef = useRef<BuildItem[]>([]);
  const planJobRef = useRef("");
  const runningRef = useRef(false);
  const stoppedRef = useRef(false);

  const commit = useCallback((next: BuildItem[]) => {
    itemsRef.current = next;
    setItems(next);
    if (planJobRef.current) saveRun(projectId, planJobRef.current, next);
  }, [projectId]);

  const setRun = useCallback((v: boolean) => {
    runningRef.current = v;
    setRunning(v);
  }, []);

  const setStop = useCallback((v: boolean) => {
    stoppedRef.current = v;
    setStopped(v);
  }, []);

  // pump and buildOne call each other, so they live in a ref-held object that always sees the latest closures.
  const pumpRef = useRef<() => void>(() => undefined);

  const buildOne = useCallback(async (key: string) => {
    const res = await postRaw<PageBuildResponse>(`/api/website-builder/projects/${projectId}/ai/page-build`, {
      planJobId: planJobRef.current,
      pageKey: key,
    });
    if (res.ok) commit(markDone(itemsRef.current, key, { pageId: res.data.pageId, dropped: res.data.dropped, needsImage: res.data.needsImage }));
    else commit(markFailed(itemsRef.current, key, res.error));
    pumpRef.current();
  }, [projectId, commit]);

  const pump = useCallback(() => {
    if (!runningRef.current) return;
    const keys = nextToStart(itemsRef.current, { running: true, stopped: stoppedRef.current });
    for (const k of keys) {
      commit(markBuilding(itemsRef.current, k));
      void buildOne(k);
    }
    const inFlight = itemsRef.current.some((i) => i.status === "building");
    if (!inFlight && (stoppedRef.current || !itemsRef.current.some((i) => i.status === "queued"))) setRun(false);
  }, [buildOne, commit, setRun]);

  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  // Pick up a run saved before a reload. Nothing starts by itself.
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(storageKey(projectId));
      if (!raw) return;
      const r = restore(JSON.parse(raw));
      if (!r) return;
      planJobRef.current = r.planJobId;
      commit(r.items);
      // Wait for an explicit resume click.
      setStop(true);
    } catch {
      // Unreadable saved run: ignore it.
    }
  }, [projectId, commit, setStop]);

  useEffect(() => {
    if (!running) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [running]);

  async function startPlan(planMode?: "append" | "replace") {
    setPlanError("");
    setExisting(null);
    setDirtyAsk(false);
    setPlanning(true);
    const res = await postRaw<SitePlanResponse>(`/api/website-builder/projects/${projectId}/ai/site-plan`, { ...(planMode ? { mode: planMode } : {}), pageMode });
    setPlanning(false);
    if (!res.ok) {
      if (res.status === 409 && res.code === "PAGES_EXIST") {
        const n = Number(res.body.existingPageCount);
        setExisting(Number.isFinite(n) ? n : 0);
        setMode("append");
        setConfirmText("");
        return;
      }
      setPlanError(res.error);
      return;
    }
    // The earlier run is dropped only now: a failed plan must leave its pages retryable under their own plan id.
    clearRun(projectId);
    planJobRef.current = res.data.jobId;
    setPlanDropped(res.data.dropped ?? []);
    commit(itemsFromPlan(res.data.pages));
    setStop(false);
    setRun(true);
    pump();
  }

  function onStartClick() {
    if (dirty) setDirtyAsk(true);
    else void startPlan();
  }

  function resume() {
    setStop(false);
    setRun(true);
    pump();
  }

  function retryPage(key: string) {
    commit(retry(itemsRef.current, key));
    setStop(false);
    setRun(true);
    pump();
  }

  const prog = progress(items);
  const home = homeItem(items);
  const active = running || planning;
  const hasRun = items.length > 0;
  const canResume = hasRun && !running && !planning && items.some((i) => i.status === "queued");
  const replaceReady = mode !== "replace" || confirmText === "REPLACE";

  return (
    <Panel title={<StepTitle n={3}>สร้างเว็บ</StepTitle>} subtitle="AI วางโครงเว็บก่อน แล้วเขียนทีละหน้า ทำพร้อมกันครั้งละ 2 หน้า">
      <div className="grid gap-4">
        <div className="grid gap-2">
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={disabled || active}>
            <legend className="mb-1 text-sm font-medium text-brand-navy">จำนวนหน้า</legend>
            {PAGE_MODES.map((m) => (
              <label key={m.value} className={cn("flex cursor-pointer items-start gap-2 rounded-2xl border p-3 text-sm", pageMode === m.value ? "border-brand-blue bg-brand-mist" : "border-gray-200 bg-white/70")}>
                <input type="radio" name="wb-page-mode" className="mt-1 h-4 w-4" checked={pageMode === m.value} onChange={() => setPageMode(m.value)} />
                <span className="text-brand-navy">{m.label}<span className="block text-xs text-gray-500">{m.hint}</span></span>
              </label>
            ))}
          </fieldset>
          <AiCostNotice />
          {!ready ? <p className="text-xs text-gray-500">ยังไม่มีข้อมูลที่บันทึกไว้ให้ AI ใช้ ถ้าโปรเจกต์มีบรีฟหรือข้อมูลลูกค้า AI จะใช้ข้อมูลนั้น</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              stopped ? (
                <Button type="button" variant="outline" disabled>
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />รอหน้าที่กำลังสร้างให้จบ
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => setStop(true)}>หยุดหลังหน้านี้</Button>
              )
            ) : (
              <Button type="button" disabled={disabled || planning} onClick={onStartClick}>
                {planning ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
                ให้ AI สร้างเว็บ
              </Button>
            )}
            {canResume ? (
              <Button type="button" variant="outline" disabled={disabled} onClick={resume}>สร้างหน้าที่เหลือต่อ</Button>
            ) : null}
          </div>
        </div>

        {planning ? (
          <div className="flex items-start gap-2 rounded-2xl border border-gray-200 bg-white/70 p-3">
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-brand-blue" />
            <div>
              <p className="text-sm font-medium text-brand-navy">AI กำลังวางโครงเว็บ...</p>
              <p className="text-xs text-gray-500">ขั้นนี้ใช้เวลาประมาณ 1 ถึง 2 นาที อย่าปิดหน้านี้</p>
            </div>
          </div>
        ) : null}

        {planError ? (
          <div className="grid gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-600">
            <p>{planError}</p>
            <div><Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => void startPlan()}>ลองอีกครั้ง</Button></div>
          </div>
        ) : null}

        {hasRun ? (
          <div className="grid gap-3">
            <div>
              <p className="text-sm text-brand-navy">
                สร้างแล้ว {prog.done} จาก {prog.total} หน้า
                {prog.failed > 0 ? <span className="text-red-600"> · ไม่สำเร็จ {prog.failed} หน้า</span> : null}
              </p>
              <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-brand-mist" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={prog.percent} aria-label="ความคืบหน้าการสร้างหน้า">
                <div className="h-full rounded-full bg-brand-blue transition-all" style={{ width: `${prog.percent}%` }} />
              </div>
            </div>

            <DroppedNote dropped={planDropped} />

            <ul className="grid gap-2">
              {items.map((it) => (
                <li key={it.key} className={cn("rounded-2xl border bg-white/70 p-3", it.status === "failed" ? "border-red-200" : "border-gray-200")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-brand-navy">{it.title}</p>
                      <p className="text-xs text-gray-500"><span className="font-mono">/{it.slug}</span> · {it.sections} ส่วน</p>
                    </div>
                    <Chip tone={STATUS_TONE[it.status]}>
                      {it.status === "building" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                      {STATUS_LABEL[it.status]}
                    </Chip>
                  </div>

                  {it.status === "failed" ? (
                    <div className="mt-2 grid gap-2">
                      <p className="text-xs text-red-600">{it.error}</p>
                      <div><Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => retryPage(it.key)}>ลองหน้านี้อีกครั้ง</Button></div>
                    </div>
                  ) : null}

                  {it.status === "done" ? (
                    <div className="mt-2 grid gap-1.5">
                      <div className="flex flex-wrap gap-2">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/website-builder/projects/${projectId}/pages/${it.builtPageId ?? it.pageId}`}>แก้ไขหน้านี้</Link>
                        </Button>
                        <Button asChild variant="outline" size="sm">
                          <a href={`/api/website-builder/pages/${it.builtPageId ?? it.pageId}/canvas?mode=view`} target="_blank" rel="noopener noreferrer">
                            ดูตัวอย่าง<ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                          </a>
                        </Button>
                      </div>
                      {it.needsImage.length > 0 ? <p className="text-xs text-gray-500">ส่วนที่ยังไม่มีรูป: {it.needsImage.join(", ")}</p> : null}
                      <DroppedNote dropped={it.dropped} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>

            {prog.allDone ? (
              <div className="grid gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-emerald-800">
                <p className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 className="h-4 w-4" aria-hidden />สร้างครบทุกหน้าแล้ว</p>
                <div className="flex flex-wrap gap-2">
                  {home ? (
                    <Button asChild>
                      <Link href={`/website-builder/projects/${projectId}/pages/${home.builtPageId ?? home.pageId}`}>ไปแก้ไขหน้าแรก</Link>
                    </Button>
                  ) : null}
                  <Button asChild variant="outline">
                    <Link href={`/website-builder/projects/${projectId}`}>กลับหน้าโปรเจกต์</Link>
                  </Button>
                </div>
              </div>
            ) : null}
            {!active && !prog.allDone && !hasPending(items) && prog.failed > 0 ? (
              <p className="text-xs text-gray-500">บางหน้าไม่สำเร็จ หน้าที่สร้างแล้วยังอยู่ครบ กดลองหน้านั้นอีกครั้งได้</p>
            ) : null}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={dirtyAsk}
        onOpenChange={setDirtyAsk}
        title="มีข้อมูลที่ยังไม่ได้บันทึก"
        description="ยังมีช่องทางหรือข้อความที่ยังไม่ได้บันทึก จะสร้างเว็บโดยไม่ใช้ส่วนที่ยังไม่บันทึกหรือไม่"
        confirmLabel="สร้างเว็บเลย"
        onConfirm={() => void startPlan()}
      />

      <Dialog open={existing !== null} onOpenChange={(v) => { if (!v) setExisting(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>โปรเจกต์นี้มีหน้าอยู่แล้ว {existing ?? 0} หน้า</DialogTitle>
            <DialogDescription>เลือกว่าจะให้ AI ทำอย่างไรกับหน้าเดิม</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <label className={cn("flex cursor-pointer items-start gap-2 rounded-2xl border p-3 text-sm", mode === "append" ? "border-brand-blue bg-brand-mist" : "border-gray-200 bg-white/70")}>
              <input type="radio" name="wb-build-mode" className="mt-1 h-4 w-4" checked={mode === "append"} onChange={() => setMode("append")} />
              <span className="text-brand-navy">เพิ่มหน้าใหม่ต่อจากของเดิม<span className="block text-xs text-gray-500">หน้าเดิมไม่ถูกแตะ</span></span>
            </label>
            <label className={cn("flex cursor-pointer items-start gap-2 rounded-2xl border p-3 text-sm", mode === "replace" ? "border-red-300 bg-red-50" : "border-gray-200 bg-white/70")}>
              <input type="radio" name="wb-build-mode" className="mt-1 h-4 w-4" checked={mode === "replace"} onChange={() => setMode("replace")} />
              <span className="text-brand-navy">ลบหน้าเดิมทั้งหมดแล้วสร้างใหม่<span className="block text-xs text-red-600">หน้าเดิมและประวัติเวอร์ชันจะถูกลบถาวร</span></span>
            </label>
            {mode === "replace" ? (
              <div className="grid gap-1.5">
                <label htmlFor="wb-build-confirm" className="text-xs text-gray-600">พิมพ์ REPLACE เพื่อยืนยัน</label>
                <Input id="wb-build-confirm" value={confirmText} autoComplete="off" placeholder="REPLACE" onChange={(e) => setConfirmText(e.target.value)} />
              </div>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setExisting(null)}>ยกเลิก</Button>
            <Button type="button" variant={mode === "replace" ? "destructive" : "default"} disabled={!replaceReady} onClick={() => void startPlan(mode)}>
              {mode === "replace" ? "ลบและสร้างใหม่" : "เพิ่มหน้าใหม่"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
