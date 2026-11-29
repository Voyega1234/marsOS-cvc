"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Chip, Panel } from "@/components/ds";
import { QA_VIEWPORTS, type QaResponse, type QaState, type QaStructuralPage } from "@/lib/website-builder/deploy-types";
import { ConfirmDialog, Field, errMsg, fmtDateTime, selectCls } from "../shared";
import {
  approveQa, downloadJson, fmtPercent, loadQa, readReportFile, runStructural, safeHttpUrl, uploadVisual,
} from "./qa-api";

/** The visual QA panel of one finished deployment. The props are the contract the push screen mounts it with. */
export interface QaPanelProps {
  deploymentId: string;
  /** Called after the QA state changed (a check ran, a report was uploaded, QA was approved). */
  onChanged?: () => void;
}

const FRAME_HEIGHT = 640;

function StructuralRow({ page }: { page: QaStructuralPage }) {
  const [open, setOpen] = useState(!page.ok);
  return (
    <li className="rounded-2xl border border-gray-100">
      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px]" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" /> : <ChevronRight className="h-4 w-4 shrink-0 text-gray-500" />}
        <span className="min-w-0 flex-1 truncate font-semibold text-brand-navy">{page.title || page.url}</span>
        <Chip tone={page.ok ? "ok" : "bad"}>{page.ok ? "ผ่าน" : "ไม่ผ่าน"}</Chip>
        <span className="text-xs text-gray-500">HTTP {page.httpStatus || "-"}</span>
      </button>
      {open ? (
        <div className="grid gap-2 border-t border-gray-100 px-3 py-2">
          {page.checks.map((c) => (
            <div key={c.key} className="grid gap-1 text-[13px]">
              <div className="flex items-center gap-2">
                <Chip tone={c.ok ? "ok" : "bad"}>{c.ok ? "ผ่าน" : "ไม่ผ่าน"}</Chip>
                <span className="font-semibold text-brand-navy">{c.label}</span>
              </div>
              {!c.ok ? (
                <div className="grid gap-1 text-xs sm:grid-cols-2">
                  <div className="min-w-0 rounded-xl bg-gray-50 p-2"><div className="text-gray-500">MarsOS</div><div className="break-words text-gray-800">{c.expected}</div></div>
                  <div className="min-w-0 rounded-xl bg-gray-50 p-2"><div className="text-gray-500">WordPress</div><div className="break-words text-gray-800">{c.actual}</div></div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** One framed page, scaled down with CSS so the whole width fits the column. */
function ScaledFrame({ src, width, title, sandboxed }: { src: string; width: number; title: string; sandboxed: boolean }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setBoxWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = boxWidth > 0 ? Math.min(1, boxWidth / width) : 1;
  return (
    <div ref={boxRef} className="overflow-hidden rounded-2xl border border-gray-100 bg-white" style={{ height: FRAME_HEIGHT }}>
      {sandboxed ? (
        <iframe
          title={title}
          src={src}
          sandbox=""
          referrerPolicy="no-referrer"
          loading="lazy"
          style={{ width, height: FRAME_HEIGHT / scale, transform: `scale(${scale})`, transformOrigin: "top left", border: 0 }}
        />
      ) : (
        <iframe
          title={title}
          src={src}
          loading="lazy"
          style={{ width, height: FRAME_HEIGHT / scale, transform: `scale(${scale})`, transformOrigin: "top left", border: 0 }}
        />
      )}
    </div>
  );
}

export function QaPanel({ deploymentId, onChanged }: QaPanelProps) {
  const [data, setData] = useState<QaResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [note, setNote] = useState("");
  const [viewPage, setViewPage] = useState("");
  const [viewWidth, setViewWidth] = useState<number>(QA_VIEWPORTS[0]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await loadQa(deploymentId);
      setData(r);
      setLoadError(null);
    } catch (e) {
      setLoadError(errMsg(e));
    }
  }, [deploymentId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  function applyState(qa: QaState) {
    setData((d) => (d ? { ...d, qa } : d));
    onChanged?.();
  }

  async function onRun() {
    setRunning(true);
    try {
      const r = await runStructural(deploymentId);
      applyState(r.qa);
      toast.success(r.qa.structural?.ok ? "ตรวจโครงสร้างผ่านทุกหน้า" : "ตรวจโครงสร้างเสร็จแล้ว มีหน้าที่ไม่ผ่าน");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setRunning(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const report = await readReportFile(file);
      const r = await uploadVisual(deploymentId, report);
      applyState(r.qa);
      toast.success("อัปโหลดรายงานเทียบภาพแล้ว");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function onApprove() {
    setApproving(true);
    try {
      const r = await approveQa(deploymentId, note);
      applyState(r.qa);
      setConfirmOpen(false);
      toast.success("อนุมัติ QA แล้ว");
    } catch (e) {
      toast.error(errMsg(e));
      setConfirmOpen(false);
    } finally {
      setApproving(false);
    }
  }

  if (!data) {
    return (
      <Panel title="ตรวจสอบหลัง push (QA)">
        {loadError ? <p className="text-sm text-red-700">{loadError}</p> : (
          <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด</p>
        )}
      </Panel>
    );
  }

  const { qa, plan } = data;
  const structural = qa.structural;
  const visual = qa.visual;
  const approval = qa.approval;
  const canApprove = !!structural && structural.ok;
  const visualFails = !!visual && !visual.ok;
  const selected = plan.pages.find((p) => p.pageId === viewPage) || plan.pages[0] || null;
  const wpSrc = selected ? safeHttpUrl(selected.wpUrl) : null;
  const visualByPage: Record<string, Record<number, number | null>> = {};
  if (visual) {
    visual.pages.forEach((p) => {
      const m: Record<number, number | null> = {};
      p.shots.forEach((s) => { m[s.viewport] = s.diffRatio; });
      visualByPage[p.pageId] = m;
    });
  }

  return (
    <Panel title="ตรวจสอบหลัง push (QA)" subtitle="พิสูจน์ว่าหน้าใน WordPress ตรงกับที่ MarsOS แสดง แล้วอนุมัติ QA">
      <div className="grid gap-5">
        {/* 1. structural check */}
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-semibold text-brand-navy">1. ตรวจโครงสร้างหน้าเว็บ</h3>
            {structural ? <Chip tone={structural.ok ? "ok" : "bad"}>{structural.ok ? "ผ่าน" : "ไม่ผ่าน"}</Chip> : <Chip tone="muted">ยังไม่ได้ตรวจ</Chip>}
            {structural ? <span className="text-xs text-gray-500">ตรวจเมื่อ {fmtDateTime(structural.ranAt)}</span> : null}
            <div className="ml-auto">
              <Button type="button" size="sm" disabled={running || plan.pages.length === 0} onClick={() => void onRun()}>
                {running ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}ตรวจโครงสร้างหน้าเว็บ
              </Button>
            </div>
          </div>
          <p className="text-xs text-gray-500">ระบบเปิดแต่ละหน้าจาก WordPress แล้วเทียบหัวข้อ ข้อความ รูป ปุ่ม และการตั้งค่า SEO กับเวอร์ชันที่ push (ตรวจได้สูงสุด 40 หน้าต่อครั้ง การตรวจใหม่จะล้างการอนุมัติเดิม)</p>
          {structural ? (
            <ul className="grid gap-2">
              {structural.pages.map((p) => <StructuralRow key={p.pageId} page={p} />)}
            </ul>
          ) : null}
        </section>

        {/* 2. pixel comparison */}
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-semibold text-brand-navy">2. เทียบภาพทีละพิกเซล</h3>
            {visual ? <Chip tone={visual.ok ? "ok" : "bad"}>{visual.ok ? "ผ่าน" : "ไม่ผ่าน"}</Chip> : <Chip tone="muted">ยังไม่มีรายงาน</Chip>}
            {visual ? <span className="text-xs text-gray-500">รันเมื่อ {fmtDateTime(visual.ranAt)} · เกณฑ์ไม่เกิน {fmtPercent(visual.threshold)}</span> : null}
          </div>
          <ol className="list-decimal pl-5 text-xs text-gray-600">
            <li>ดาวน์โหลดไฟล์แผน (plan.json)</li>
            <li>บนคอมพิวเตอร์ของทีมงาน รันคำสั่ง <code className="rounded bg-gray-100 px-1">node scripts/wb-visual-qa.mjs</code> พร้อมไฟล์แผน</li>
            <li>อัปโหลดไฟล์รายงาน JSON ที่สคริปต์สร้างขึ้นที่นี่</li>
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => downloadJson(`qa-plan-${plan.deploymentId}.json`, plan)}>
              <Download className="mr-1.5 h-4 w-4" />ดาวน์โหลดแผน (plan.json)
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}อัปโหลดรายงาน (JSON)
            </Button>
          </div>
          {visual ? (
            <div className="overflow-x-auto rounded-2xl border border-gray-100">
              <table className="w-full min-w-[420px] text-left text-[13px]">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">หน้า</th>
                    {QA_VIEWPORTS.map((v) => <th key={v} className="px-3 py-2 font-medium">{v}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {visual.pages.map((p) => (
                    <tr key={p.pageId}>
                      <td className="px-3 py-2 font-semibold text-brand-navy">{p.title || p.pageId}</td>
                      {QA_VIEWPORTS.map((v) => {
                        const r = visualByPage[p.pageId] ? visualByPage[p.pageId][v] : undefined;
                        const pass = r !== undefined && r !== null && r <= visual.threshold;
                        return (
                          <td key={v} className="px-3 py-2">
                            <span className="mr-1.5">{r === undefined ? "ไม่มี" : fmtPercent(r)}</span>
                            <Chip tone={pass ? "ok" : "bad"}>{pass ? "ผ่าน" : "ไม่ผ่าน"}</Chip>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>

        {/* 3. side by side */}
        <section className="grid gap-2">
          <h3 className="text-[13px] font-semibold text-brand-navy">3. ดูเทียบกันสองฝั่ง</h3>
          {selected ? (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="หน้า" htmlFor="wb-qa-page">
                  <select id="wb-qa-page" className={selectCls} value={selected.pageId} onChange={(e) => setViewPage(e.target.value)}>
                    {plan.pages.map((p) => <option key={p.pageId} value={p.pageId}>{p.title || p.pageId}</option>)}
                  </select>
                </Field>
                <Field label="ความกว้างหน้าจอ" htmlFor="wb-qa-width">
                  <select id="wb-qa-width" className={selectCls} value={viewWidth} onChange={(e) => setViewWidth(Number(e.target.value))}>
                    {QA_VIEWPORTS.map((v) => <option key={v} value={v}>{v} px</option>)}
                  </select>
                </Field>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <div className="grid min-w-0 gap-1.5">
                  <div className="flex items-center justify-between text-xs text-gray-600">
                    <span className="font-semibold text-brand-navy">MarsOS</span>
                    <a href={selected.marsosPath} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
                      เปิดในแท็บใหม่<ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <ScaledFrame key={"m" + selected.pageId + viewWidth} src={selected.marsosPath} width={viewWidth} title="MarsOS" sandboxed={false} />
                </div>
                <div className="grid min-w-0 gap-1.5">
                  <div className="flex items-center justify-between text-xs text-gray-600">
                    <span className="font-semibold text-brand-navy">WordPress</span>
                    {wpSrc ? (
                      <a href={wpSrc} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
                        เปิดในแท็บใหม่<ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </div>
                  {wpSrc ? (
                    <ScaledFrame key={"w" + selected.pageId + viewWidth} src={wpSrc} width={viewWidth} title="WordPress" sandboxed />
                  ) : (
                    <p className="rounded-2xl border border-gray-100 p-3 text-xs text-gray-500">ไม่มีที่อยู่ของหน้านี้ใน WordPress</p>
                  )}
                </div>
              </div>
              <p className="text-xs text-gray-500">บางเว็บไม่อนุญาตให้แสดงภายในกรอบ (frame) ถ้าฝั่ง WordPress ว่างเปล่า ให้ใช้ลิงก์ &quot;เปิดในแท็บใหม่&quot; เทียบแทน</p>
            </>
          ) : (
            <p className="text-sm text-gray-500">การ push นี้ไม่มีรายการหน้า</p>
          )}
        </section>

        {/* 4. approval */}
        <section className="grid gap-2">
          <h3 className="text-[13px] font-semibold text-brand-navy">4. อนุมัติ QA</h3>
          {approval ? (
            <div className="grid gap-1 rounded-2xl border border-gray-100 p-3 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone="ok"><CheckCircle2 className="h-3 w-3" />อนุมัติแล้ว</Chip>
                <span className="font-semibold text-brand-navy">{approval.approvedByName || approval.approvedById}</span>
                <span className="text-xs text-gray-500">{fmtDateTime(approval.approvedAt)}</span>
              </div>
              {approval.note ? <p className="whitespace-pre-wrap break-words text-gray-700">{approval.note}</p> : null}
            </div>
          ) : (
            <div className="grid gap-2">
              {!canApprove ? <p className="text-xs text-gray-500">ต้องตรวจโครงสร้างให้ผ่านทุกหน้าก่อน จึงจะอนุมัติ QA ได้</p> : null}
              {visualFails ? <p className="text-xs text-amber-700">ผลเทียบภาพยังไม่ผ่าน ถ้าจะอนุมัติ ต้องใส่หมายเหตุอธิบายเหตุผล</p> : null}
              <Field label={visualFails ? "หมายเหตุ (จำเป็น)" : "หมายเหตุ (ไม่บังคับ)"} htmlFor="wb-qa-note">
                <Textarea id="wb-qa-note" rows={2} maxLength={500} value={note} disabled={!canApprove || approving} onChange={(e) => setNote(e.target.value)} />
              </Field>
              <div>
                <Button type="button" disabled={!canApprove || approving || (visualFails && !note.trim())} onClick={() => setConfirmOpen(true)}>
                  อนุมัติ QA
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="อนุมัติ QA?"
        description="ยืนยันว่าหน้าใน WordPress ตรงกับที่ MarsOS แสดงแล้ว การตรวจโครงสร้างหรืออัปโหลดรายงานใหม่หลังจากนี้จะล้างการอนุมัติ"
        confirmLabel="อนุมัติ QA"
        busy={approving}
        onConfirm={() => void onApprove()}
      />
    </Panel>
  );
}
