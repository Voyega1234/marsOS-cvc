"use client";

/** AI analysis: one paid AI call, started only from the confirmed button. Earlier analyses can be reopened. */
import { useEffect, useState, type ReactNode } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, Panel, type ChipTone } from "@/components/ds";
import { LS_COST } from "@/lib/local-seo/config";
import type { AnalysesResponse, AnalysisDTO, AnalysisResult } from "@/lib/local-seo/types";
import { ConfirmDialog, LS_API, api, errMsg, fmtDateTime, thb, useApiData } from "./shared";

const LEVEL_LABEL = { high: "สูง", medium: "กลาง", low: "ต่ำ" } as const;
// Impact: high is good. Effort: high is a cost.
const IMPACT_TONE: Record<"high" | "medium" | "low", ChipTone> = { high: "ok", medium: "warn", low: "muted" };
const EFFORT_TONE: Record<"high" | "medium" | "low", ChipTone> = { high: "bad", medium: "warn", low: "ok" };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-2 text-sm font-semibold text-brand-navy">{title}</h3>
      {children}
    </section>
  );
}

function ResultView({ r }: { r: AnalysisResult }) {
  return (
    <div>
      {r.summary ? <p className="rounded-2xl bg-brand-mist/60 p-3 text-sm leading-relaxed text-brand-navy dark:bg-white/5 dark:text-gray-100">{r.summary}</p> : null}

      {r.competitorStrengths.length ? (
        <Section title="จุดแข็งของคู่แข่ง">
          <ul className="grid gap-2">
            {r.competitorStrengths.map((s, i) => (
              <li key={i} className="rounded-xl border border-gray-100 p-3 text-sm">
                <div className="font-medium text-brand-navy">{s.title}</div>
                <p className="mt-0.5 text-gray-700 dark:text-gray-200">{s.detail}</p>
                {s.who.length ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {s.who.map((w) => (
                      <Chip key={w} tone="info">{w}</Chip>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {r.gaps.length ? (
        <Section title="สิ่งที่เรายังขาด">
          <ul className="grid gap-2">
            {r.gaps.map((g, i) => (
              <li key={i} className="rounded-xl border border-gray-100 p-3 text-sm">
                <div className="font-medium text-brand-navy">{g.title}</div>
                <p className="mt-0.5 text-gray-700 dark:text-gray-200">{g.detail}</p>
                {g.evidence ? <p className="mt-1 text-xs text-gray-500">หลักฐาน: {g.evidence}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {r.actions.length ? (
        <Section title="สิ่งที่ควรทำ">
          <ol className="grid gap-2">
            {r.actions.map((a, i) => (
              <li key={i} className="rounded-xl border border-gray-100 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-brand-navy">{i + 1}. {a.title}</span>
                  <span className="flex flex-wrap gap-1.5">
                    <Chip tone={IMPACT_TONE[a.impact]}>ผลกระทบ {LEVEL_LABEL[a.impact]}</Chip>
                    <Chip tone={EFFORT_TONE[a.effort]}>แรงที่ใช้ {LEVEL_LABEL[a.effort]}</Chip>
                  </span>
                </div>
                <p className="mt-0.5 text-gray-700 dark:text-gray-200">{a.detail}</p>
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      {r.sentiment.length ? (
        <Section title="ลูกค้าพูดถึงอะไร">
          <ul className="grid gap-2 md:grid-cols-2">
            {r.sentiment.map((s, i) => (
              <li key={i} className="rounded-xl border border-gray-100 p-3 text-sm">
                <div className="mb-1 flex items-center gap-2 font-medium text-brand-navy">
                  <span className="truncate">{s.place}</span>
                  {s.isUs ? <Chip tone="info">ร้านเรา</Chip> : null}
                </div>
                {s.positive.length ? (
                  <ul className="mb-1 list-disc pl-4 text-emerald-700 dark:text-emerald-300">
                    {s.positive.map((t, j) => <li key={j}>{t}</li>)}
                  </ul>
                ) : null}
                {s.negative.length ? (
                  <ul className="list-disc pl-4 text-red-700 dark:text-red-300">
                    {s.negative.map((t, j) => <li key={j}>{t}</li>)}
                  </ul>
                ) : null}
                {!s.positive.length && !s.negative.length ? <p className="text-xs text-gray-500">ข้อมูลไม่พอ</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

export function AnalysisPanel({
  locationId,
  scanId,
  keywordId,
  remainingUsd = null,
}: {
  locationId: string;
  scanId: string | null;
  keywordId: string | null;
  /** Budget left this month in USD; null = not known (the server still checks). */
  remainingUsd?: number | null;
}) {
  const { data, error, reload } = useApiData<AnalysesResponse>(`${LS_API}/analyses?locationId=${encodeURIComponent(locationId)}`);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  // A different shop starts with nothing opened.
  useEffect(() => {
    setOpenId(null);
    setActionError(null);
  }, [locationId]);

  // A different scan or keyword is a different question: drop the analysis opened by hand.
  useEffect(() => {
    setOpenId(null);
  }, [scanId, keywordId]);

  const list = data?.analyses ?? [];
  // Only an analysis of the scan (and keyword) on screen counts as the result; older ones stay in the list below.
  const shown: AnalysisDTO | null =
    list.find((a) => a.id === openId && a.status !== "RUNNING") ??
    list.find((a) => a.status === "DONE" && a.scanId === scanId && a.keywordId === keywordId) ??
    null;
  const costUsd = LS_COST.analysis;
  const overBudget = remainingUsd !== null && remainingUsd < costUsd;

  async function run() {
    if (!scanId) return;
    setBusy(true);
    setActionError(null);
    try {
      const r = await api<{ analysis: AnalysisDTO }>(`${LS_API}/analyses`, {
        method: "POST",
        json: { locationId, scanId, ...(keywordId ? { keywordId } : {}) },
      });
      setOpenId(r.analysis.id);
      setConfirmOpen(false);
      await reload();
    } catch (e) {
      setActionError(errMsg(e));
      setConfirmOpen(false);
      void reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="วิเคราะห์ด้วย AI"
      subtitle="สรุปว่าทำไมคู่แข่งถึงติดอันดับ และเราควรทำอะไรต่อ จากข้อมูลในตารางและรีวิวที่ดึงไว้"
      actions={
        <Button type="button" disabled={!scanId || busy || overBudget} onClick={() => setConfirmOpen(true)}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
          วิเคราะห์ด้วย AI (ประมาณ {thb(costUsd)})
        </Button>
      }
    >
      {actionError ? <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/15 dark:text-red-200">{actionError}</p> : null}
      {overBudget ? <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">งบ Local SEO ของเดือนนี้เหลือไม่พอ (เหลือ {thb(remainingUsd ?? 0)} ต้องใช้ประมาณ {thb(costUsd)})</p> : null}
      {error && !data ? <p className="text-sm text-red-700 dark:text-red-300">{error}</p> : null}

      {shown && shown.result ? (
        <>
          <div className="mb-3 text-xs text-gray-500">
            วิเคราะห์เมื่อ {fmtDateTime(shown.createdAt)} · โมเดล {shown.model ?? "–"} · ค่าใช้จ่าย {thb(shown.costUsd)}
          </div>
          <ResultView r={shown.result} />
        </>
      ) : shown && shown.status === "FAILED" ? (
        <p className="text-sm text-red-700 dark:text-red-300">{shown.error ?? "วิเคราะห์ไม่สำเร็จ"}</p>
      ) : !error ? (
        <EmptyState icon={<Sparkles className="h-6 w-6" />} title="ยังไม่เคยวิเคราะห์ผลสแกนนี้" description="กดปุ่ม วิเคราะห์ด้วย AI เพื่อให้ AI สรุปจากข้อมูลที่มีอยู่ ถ้าดึงรีวิวไว้ก่อน คำตอบจะแม่นขึ้น" />
      ) : null}

      {list.length ? (
        <Section title="การวิเคราะห์ก่อนหน้า">
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
            {list.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <span className="text-brand-navy">{fmtDateTime(a.createdAt)}</span>
                  <span className="ml-2 text-xs text-gray-500">{a.model ?? "–"} · {thb(a.costUsd)}</span>
                  {a.status === "FAILED" ? <p className="text-xs text-red-700 dark:text-red-300">{a.error ?? "ไม่สำเร็จ"}</p> : null}
                </div>
                <div className="flex items-center gap-2">
                  {a.status === "FAILED" ? <Chip tone="bad">ไม่สำเร็จ</Chip> : null}
                  {a.status === "RUNNING" ? <Chip tone="warn"><Loader2 className="h-3 w-3 animate-spin" aria-hidden />กำลังวิเคราะห์</Chip> : null}
                  {a.status === "DONE" ? (
                    <Button type="button" size="sm" variant={shown?.id === a.id ? "secondary" : "outline"} onClick={() => setOpenId(a.id)}>
                      {shown?.id === a.id ? "กำลังดู" : "เปิดดู"}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="วิเคราะห์ด้วย AI"
        description={
          <>
            เรียก AI 1 ครั้ง ค่าใช้จ่ายประมาณ <strong>{thb(costUsd)}</strong> หักจากงบ Local SEO ของเดือนนี้ (ราคาจริงขึ้นกับโมเดลและปริมาณข้อมูล)
            <br />
            คำแนะนำ: ถ้าดึงรีวิวของร้านคู่แข่งไว้ก่อน AI จะวิเคราะห์ได้ละเอียดและแม่นกว่า
          </>
        }
        confirmLabel={`ยืนยัน วิเคราะห์ (ประมาณ ${thb(costUsd)})`}
        busy={busy}
        onConfirm={() => void run()}
      />
    </Panel>
  );
}
