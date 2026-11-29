"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { CompanyAnalysis } from "@/lib/website-builder/ai/api-types";
import type { CompanyProfileDto } from "@/lib/website-builder/types";
import { Field } from "../shared";
import { fetchProfile, runCompanyAnalysis, saveProfile } from "./ai-api";
import {
  aiErrorMessage, analysisRows, defaultTicked, mergeAnalysisIntoProfile, type AiErrorLike, type AnalysisKey,
} from "./ai-logic";
import AiCostNotice from "./AiCostNotice";

const MAX_TEXT = 12000;

export default function CompanyAnalysisPanel({ projectId, customerId, disabled }: { projectId: string; customerId: string; disabled: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [analysis, setAnalysis] = useState<CompanyAnalysis | null>(null);
  const [profile, setProfile] = useState<CompanyProfileDto | null>(null);
  const [ticked, setTicked] = useState<AnalysisKey[]>([]);

  const rows = analysis ? analysisRows(analysis, profile) : [];

  async function run() {
    setBusy(true);
    try {
      const res = await runCompanyAnalysis(projectId, text);
      let current: CompanyProfileDto | null = null;
      try {
        current = await fetchProfile(customerId);
      } catch {
        current = null;
      }
      setProfile(current);
      setAnalysis(res.analysis);
      setTicked(defaultTicked(analysisRows(res.analysis, current)));
      toast.success("AI วิเคราะห์ธุรกิจเสร็จแล้ว เลือกข้อมูลที่ต้องการนำไปใช้");
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  function toggle(key: AnalysisKey) {
    setTicked((t) => (t.indexOf(key) >= 0 ? t.filter((k) => k !== key) : t.concat(key)));
  }

  async function apply() {
    if (!analysis || ticked.length === 0) return;
    setSaving(true);
    try {
      // Merge over the latest saved profile so nothing else is lost.
      const latest = await fetchProfile(customerId);
      const saved = await saveProfile(customerId, mergeAnalysisIntoProfile(latest, analysis, ticked));
      setProfile(saved);
      setAnalysis(null);
      setTicked([]);
      toast.success("นำข้อมูลไปใช้กับโปรไฟล์ลูกค้าแล้ว");
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-gray-600">AI อ่านบรีฟและข้อมูลลูกค้า แล้วเสนอข้อมูลบริษัท ระบบยังไม่บันทึกอะไรจนกว่าคุณจะเลือกและกดนำไปใช้</p>
      <Field label="ข้อความจากเว็บไซต์ลูกค้า (ถ้ามี)" htmlFor="wb-ai-ca-text" hint={`วางข้อความจากเว็บเดิมของลูกค้าเพื่อให้วิเคราะห์แม่นขึ้น (ไม่เกิน ${MAX_TEXT.toLocaleString("en-US")} ตัวอักษร)`}>
        <Textarea id="wb-ai-ca-text" rows={4} value={text} maxLength={MAX_TEXT} disabled={disabled || busy} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={disabled || busy} onClick={() => void run()}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}วิเคราะห์ธุรกิจด้วย AI
        </Button>
        <AiCostNotice />
      </div>

      {analysis ? (
        <div className="grid gap-2">
          {rows.length === 0 ? (
            <p className="text-[13px] text-gray-600">AI ไม่พบข้อมูลที่ใช้ได้จากข้อมูลที่มี</p>
          ) : (
            <ul className="grid gap-2">
              {rows.map((r) => (
                <li key={r.key} className="rounded-xl border border-input bg-white/70 p-3 text-[13px]">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4"
                      checked={ticked.indexOf(r.key) >= 0}
                      disabled={saving}
                      onChange={() => toggle(r.key)}
                    />
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="font-semibold text-brand-navy">{r.label}{r.same ? " (เหมือนของเดิม)" : ""}</span>
                      <span className="break-words text-gray-500">ปัจจุบัน: {r.current || "ยังไม่มีข้อมูล"}</span>
                      <span className="break-words text-brand-navy">AI เสนอ: {r.suggested}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {analysis.unknown.length > 0 ? (
            <p className="text-xs text-gray-500">สิ่งที่ข้อมูลไม่ได้บอก: {analysis.unknown.join(", ")}</p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={() => { setAnalysis(null); setTicked([]); }}>ทิ้งผลนี้</Button>
            <Button type="button" disabled={saving || ticked.length === 0} onClick={() => void apply()}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}นำไปใช้กับโปรไฟล์
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
