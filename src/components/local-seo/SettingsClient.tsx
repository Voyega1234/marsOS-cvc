"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BarChart, KpiTile, MeterBar, PageHeader, Panel, Segmented } from "@/components/ds";
import { fmtInt, fmtUsd, thbToUsd, usdToThb } from "@/lib/ai-cost-format";
import { GRID_SIZES, RADIUS_OPTIONS_KM, estimateScanUsd, gridPointCount } from "@/lib/local-seo/config";
import type { LsSettingsDTO, ScanMode, SettingsResponse, UsageKind, UsageResponse } from "@/lib/local-seo/types";
import {
  Field, LS_API, LoadError, LoadingBlock, StorageMissingNotice,
  api, errMsg, fmtDateTime, selectCls, thb, useApiData,
} from "./shared";

const KIND_LABEL: Record<UsageKind, string> = {
  maps_queue: "สแกนแบบประหยัด",
  maps_live: "สแกนแบบเร็ว",
  place_search: "ค้นหาร้าน",
  reviews: "ดึงรีวิว",
  ai: "วิเคราะห์ด้วย AI",
};

const MODE_OPTIONS: { value: ScanMode; label: string }[] = [
  { value: "queue", label: "ประหยัด" },
  { value: "live", label: "เร็ว" },
];

type Days = "7" | "30" | "90";
const DAYS_OPTIONS: { value: Days; label: string }[] = [
  { value: "7", label: "7 วัน" },
  { value: "30", label: "30 วัน" },
  { value: "90", label: "90 วัน" },
];

const TH = "py-1 pr-2 font-medium";
const ROW = "border-t border-gray-100";

/** "2026-12" → "12/26" (month/year). */
function monthLabel(key: string): string {
  return `${key.slice(5)}/${key.slice(2, 4)}`;
}

export default function SettingsClient({ isAdmin }: { isAdmin: boolean }) {
  const [days, setDays] = useState<Days>("30");
  const settings = useApiData<SettingsResponse>(`${LS_API}/settings`);
  const usage = useApiData<UsageResponse>(`${LS_API}/usage?days=${days}`);

  const [budgetThb, setBudgetThb] = useState("");
  const [gridSize, setGridSize] = useState<number>(9);
  const [radiusKm, setRadiusKm] = useState<number>(2);
  const [mode, setMode] = useState<ScanMode>("queue");
  const [busy, setBusy] = useState<"budget" | "defaults" | null>(null);

  const s = settings.data?.settings ?? null;
  useEffect(() => {
    if (!s) return;
    setBudgetThb(String(Math.round(usdToThb(s.monthlyBudgetUsd))));
    setGridSize(s.defaultGridSize);
    setRadiusKm(s.defaultRadiusKm);
    setMode(s.defaultMode);
  }, [s]);

  const u = usage.data;
  const dailyRows = useMemo(() => (u ? [...u.daily].reverse().filter((d) => d.calls > 0 || d.costUsd > 0) : []), [u]);
  const dailyTotal = useMemo(
    () => (u ? u.daily.reduce((t, d) => ({ costUsd: t.costUsd + d.costUsd, calls: t.calls + d.calls }), { costUsd: 0, calls: 0 }) : { costUsd: 0, calls: 0 }),
    [u],
  );

  if (settings.storageMissing || usage.storageMissing) return <StorageMissingNotice title="Settings" />;

  const header = <PageHeader eyebrow="Local SEO" title="Settings" subtitle="งบประมาณ ค่าเริ่มต้นของร้านใหม่ และค่าใช้จ่ายของ Local SEO" />;
  if (settings.loading && !s) return <div>{header}<LoadingBlock /></div>;
  if (!s) return <div>{header}<LoadError message={settings.error ?? "ไม่พบข้อมูล"} onRetry={settings.reload} /></div>;

  async function put(body: Partial<LsSettingsDTO>, which: "budget" | "defaults") {
    setBusy(which);
    try {
      await api<SettingsResponse>(`${LS_API}/settings`, { method: "PUT", json: body });
      toast.success("บันทึกแล้ว");
      await Promise.all([settings.reload(), usage.reload()]);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  function saveBudget() {
    const baht = Number(budgetThb);
    if (!Number.isFinite(baht) || baht < 0) {
      toast.error("กรอกงบเป็นจำนวนบาทตั้งแต่ 0 ขึ้นไป");
      return;
    }
    void put({ monthlyBudgetUsd: thbToUsd(Math.round(baht)) }, "budget");
  }

  function saveDefaults() {
    void put({ defaultGridSize: gridSize, defaultRadiusKm: radiusKm, defaultMode: mode }, "defaults");
  }

  const used = u?.budget.usedShare ?? 0;
  const tone = used >= 1 ? "bad" : used >= 0.8 ? "warn" : "blue";

  return (
    <div>
      {header}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="min-w-0 space-y-4">
          <Panel title="งบต่อเดือน" subtitle="เมื่อค่าใช้จ่ายของเดือนนี้ถึงงบ การสแกนใหม่ การดึงรีวิว และการวิเคราะห์ด้วย AI จะหยุดจนถึงเดือนหน้า หรือจนกว่าจะเพิ่มงบ">
            <Field label="งบต่อเดือน (บาท)" htmlFor="ls-budget" hint={isAdmin ? "เป็นจำนวนบาทเต็ม" : "เฉพาะ Admin ปรับงบได้"}>
              <Input
                id="ls-budget"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={budgetThb}
                disabled={!isAdmin || busy !== null}
                onChange={(e) => setBudgetThb(e.target.value)}
                className="max-w-[220px]"
              />
            </Field>
            {isAdmin ? (
              <div className="mt-3">
                <Button onClick={saveBudget} disabled={busy !== null}>
                  {busy === "budget" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                  บันทึกงบ
                </Button>
              </div>
            ) : null}
          </Panel>

          <Panel title="ค่าเริ่มต้นของร้านใหม่" subtitle="ใช้ตอนเพิ่มร้านใหม่ ร้านที่เพิ่มแล้วไม่เปลี่ยนตาม">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="ขนาดกริด" htmlFor="ls-grid" hint={`${gridPointCount(gridSize)} จุดต่อคำค้น`}>
                <select id="ls-grid" className={selectCls} value={gridSize} disabled={busy !== null} onChange={(e) => setGridSize(Number(e.target.value))}>
                  {GRID_SIZES.map((g) => (
                    <option key={g} value={g}>{g} × {g} ({gridPointCount(g)} จุด)</option>
                  ))}
                </select>
              </Field>
              <Field label="รัศมี" htmlFor="ls-radius">
                <select id="ls-radius" className={selectCls} value={radiusKm} disabled={busy !== null} onChange={(e) => setRadiusKm(Number(e.target.value))}>
                  {RADIUS_OPTIONS_KM.map((r) => (
                    <option key={r} value={r}>{r} กม.</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="mt-4">
              <Field label="วิธีสแกน" hint={mode === "queue" ? "ประหยัด: ราคาถูกกว่า รอผลประมาณ 2–3 นาที" : "เร็ว: ได้ผลทันที ราคาสูงกว่า"}>
                <div>
                  <Segmented<ScanMode> ariaLabel="วิธีสแกนเริ่มต้น" value={mode} onChange={setMode} options={MODE_OPTIONS} />
                </div>
              </Field>
            </div>
            <div className="mt-4">
              <Button onClick={saveDefaults} disabled={busy !== null}>
                {busy === "defaults" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                บันทึกค่าเริ่มต้น
              </Button>
            </div>
          </Panel>

          <Panel title="สถานะระบบ">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-gray-500">ยอดเงินคงเหลือใน DataForSEO</dt>
                <dd className="mt-0.5 font-semibold text-brand-navy tabular-nums">
                  {u ? (u.providerBalanceUsd == null ? "ไม่ทราบ" : fmtUsd(u.providerBalanceUsd)) : "–"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">สแกนรายสัปดาห์ (cron)</dt>
                <dd className="mt-0.5 font-semibold text-brand-navy">
                  {u ? (u.cron.ready ? "พร้อมทำงาน" : "ยังไม่พร้อม") : "–"}
                </dd>
                {u ? (
                  <dd className="mt-0.5 text-xs text-gray-500">
                    {u.cron.ready
                      ? `ทำงานล่าสุด ${u.cron.lastTickAt ? fmtDateTime(u.cron.lastTickAt) : "ยังไม่เคยทำงาน"}`
                      : "ยังไม่ได้ตั้งค่า cron บนเซิร์ฟเวอร์ สแกนรายสัปดาห์จะไม่ทำงาน"}
                  </dd>
                ) : null}
              </div>
            </dl>
          </Panel>

          <Panel title="ราคาอ้างอิง" subtitle="ต่อ 1 คำค้น ต่อการสแกน 1 ครั้ง คิดเป็นบาท">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-gray-500">
                  <tr>
                    <th className={TH}>กริด</th>
                    <th className={`${TH} text-right`}>จุด</th>
                    <th className={`${TH} text-right`}>ประหยัด</th>
                    <th className={`${TH} text-right`}>เร็ว</th>
                  </tr>
                </thead>
                <tbody>
                  {GRID_SIZES.map((g) => (
                    <tr key={g} className={ROW}>
                      <td className="py-1.5 pr-2 text-gray-700">{g} × {g}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{gridPointCount(g)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{thb(estimateScanUsd(g, 1, "queue").costUsd)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{thb(estimateScanUsd(g, 1, "live").costUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="min-w-0">
          <Panel title="ค่าใช้จ่าย" subtitle="เป็นบาท คิดจากค่าที่ระบบบันทึกไว้ตอนเรียกบริการ">
            {usage.loading && !u ? (
              <LoadingBlock />
            ) : !u ? (
              <LoadError message={usage.error ?? "โหลดข้อมูลไม่สำเร็จ"} onRetry={usage.reload} />
            ) : (
              <div>
                <div className="grid grid-cols-3 gap-2">
                  <KpiTile tone="blue" label="ใช้เดือนนี้" value={thb(u.month.costUsd)} />
                  <KpiTile label="เรียกบริการเสียเงิน" value={fmtInt(u.month.calls)} hint="ครั้ง" />
                  <KpiTile label="สแกน" value={fmtInt(u.month.scans)} hint="ครั้ง" />
                </div>

                <div className="mt-4">
                  <div className="mb-1 text-xs text-gray-500">
                    ใช้งบไปแล้ว {(used * 100).toFixed(1)}% ของ {thb(u.budget.budgetUsd)}
                  </div>
                  <MeterBar value={Math.min(100, used * 100)} max={100} tone={tone} ariaLabel="งบที่ใช้ไปในเดือนนี้" />
                </div>

                {u.byKind.length > 0 ? (
                  <div className="mt-4">
                    <div className="mb-1 text-xs font-medium text-gray-600">แยกตามประเภท (เดือนนี้)</div>
                    <table className="w-full text-left text-xs">
                      <thead className="text-gray-500">
                        <tr>
                          <th className={TH}>ประเภท</th>
                          <th className={`${TH} text-right`}>ครั้ง</th>
                          <th className={`${TH} text-right`}>ค่าใช้จ่าย</th>
                        </tr>
                      </thead>
                      <tbody>
                        {u.byKind.map((r) => (
                          <tr key={r.kind} className={ROW}>
                            <td className="py-1.5 pr-2 text-gray-700">{KIND_LABEL[r.kind] ?? r.kind}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">{fmtInt(r.calls)}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{thb(r.costUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}

                <div className="mt-4">
                  <div className="mb-1 text-xs font-medium text-gray-600">รายเดือน 6 เดือนล่าสุด</div>
                  <BarChart
                    height={140}
                    formatValue={(n) => thb(n)}
                    data={u.months.map((m) => ({ label: monthLabel(m.key), value: m.costUsd, hint: `${m.key}: ${thb(m.costUsd)} (${fmtInt(m.calls)} ครั้ง)` }))}
                    ariaLabel="ค่าใช้จ่ายรายเดือน 6 เดือนล่าสุด"
                  />
                </div>

                <div className="mt-4">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-gray-600">รายวัน {u.daily.length} วันล่าสุด</span>
                    <Segmented<Days> size="sm" ariaLabel="ช่วงเวลาค่าใช้จ่ายรายวัน" value={days} onChange={setDays} options={DAYS_OPTIONS} />
                  </div>
                  <div className="text-xs text-gray-500">
                    รวม <span className="font-medium text-gray-700 tabular-nums">{thb(dailyTotal.costUsd)}</span>
                    {" · "}<span className="tabular-nums">{fmtInt(dailyTotal.calls)}</span> ครั้ง
                  </div>
                  {dailyRows.length === 0 ? (
                    <p className="mt-2 text-xs text-gray-400">ไม่มีการใช้งานในช่วงนี้</p>
                  ) : (
                    <div className="mt-1 max-h-64 overflow-y-auto pr-1">
                      <table className="w-full text-left text-xs">
                        <thead className="text-gray-500">
                          <tr>
                            <th className={TH}>วัน</th>
                            <th className={`${TH} text-right`}>ครั้ง</th>
                            <th className={`${TH} text-right`}>ค่าใช้จ่าย</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dailyRows.map((d) => (
                            <tr key={d.key} className={ROW}>
                              <td className="py-1.5 pr-2">{d.key}</td>
                              <td className="py-1.5 pr-2 text-right tabular-nums">{fmtInt(d.calls)}</td>
                              <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{thb(d.costUsd)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {isAdmin ? (
                  <p className="mt-4 text-xs text-gray-500">
                    ดูรวมทุกระบบได้ที่หน้า{" "}
                    <Link href="/settings/ai-cost" className="text-brand-blue hover:underline">AI Cost</Link>
                  </p>
                ) : null}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
