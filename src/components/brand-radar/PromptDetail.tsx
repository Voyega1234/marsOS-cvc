"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ChevronDown, ChevronRight, Download, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AreaChart, BarChart, Chip, EmptyState, KpiTile, Panel } from "@/components/ds";
import {
  PROMPT_INTENT_LABEL, PROMPT_SOURCE_LABEL, type PromptCitedView, type PromptDetailDTO, type RadarFilters, type ResponseDTO,
} from "@/lib/brand-radar/types";
import { PlatformFilter, type PlatformChoice } from "./PlatformFilter";
import { ProviderLogo } from "./ProviderLogo";
import { fmtDateTime, fmtNum, fmtPct, fmtRange, isSmallSample, methodLabel, providerShort, radarQuery } from "./shared";
import { CitedDomainsTable, EntityTable, LoadState, exportCitedCsv, useApiData } from "./PromptDialogs";
import ResponseViewer, { type ViewerTarget } from "./ResponseViewer";
import { BRAND_ROW_CLS, BrandHighlight } from "./BrandHighlight";
import { ColumnHelp } from "./ColumnHelp";
import { brandTermsOf } from "@/lib/brand-radar/highlight";
import { cn } from "@/lib/utils";

function ResponseItem({ r, onView, clientView, brandTerms }: { r: ResponseDTO; onView: () => void; clientView?: boolean; brandTerms?: string[] }) {
  const [open, setOpen] = useState(false);
  const failed = r.status === "FAILED" || r.status === "SKIPPED";
  const terms = useMemo(() => {
    const own = r.mentions.find((m) => m.entityType === "brand");
    return brandTermsOf(own?.name, own?.aliases, brandTerms);
  }, [r.mentions, brandTerms]);
  return (
    <li className={cn("rounded-2xl border border-gray-100 bg-white/70", r.status === "DONE" && r.brandMentioned === true && BRAND_ROW_CLS)}>
      <div className="flex flex-wrap items-center gap-2 pr-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
          {open ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
          <ProviderLogo provider={r.provider} title={r.providerLabel || providerShort(r.provider)} />
          {clientView ? null : <span className="text-xs text-gray-500">{r.model || "-"}</span>}
          <Chip tone="muted">{methodLabel(r.collectionMethod)}</Chip>
          <span className="text-xs text-gray-500">{fmtDateTime(r.collectedAt)}</span>
          {clientView ? null : <Chip tone={failed ? "bad" : r.status === "DONE" ? "ok" : "muted"}>{r.status}</Chip>}
          {r.status === "DONE" ? <Chip tone={r.brandMentioned ? "ok" : "muted"}>{r.brandMentioned ? "พูดถึงเรา" : "ไม่พูดถึงเรา"}</Chip> : null}
        </button>
        <Button size="sm" variant="outline" className="h-9 shrink-0 px-2 text-xs sm:h-7" onClick={onView}>
          <Eye className="mr-1 h-3.5 w-3.5" /> ดูคำตอบแบบเต็ม
        </Button>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-gray-100 px-3 py-3 text-sm">
          {failed ? <p className="rounded-xl bg-red-50 p-2 text-xs text-red-700">{clientView ? "คำตอบนี้ยังไม่พร้อมแสดง" : (r.error || "ไม่มีรายละเอียดข้อผิดพลาด")}</p> : null}
          {r.responseText ? <p className="whitespace-pre-wrap break-words"><BrandHighlight text={r.responseText} terms={terms} /></p> : null}
          {r.mentions.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {r.mentions.map((m) => (
                <Chip key={`${m.entityType}-${m.key}`} tone={m.entityType === "brand" ? "info" : "muted"}>
                  {m.name} ×{m.occurrences}{m.recommended ? " · recommended" : ""}
                </Chip>
              ))}
            </div>
          ) : null}
          {r.citations.length > 0 ? (
            <div>
              <p className="mb-1 text-xs font-medium text-gray-600">Citations ({r.citations.length})</p>
              <ol className="list-decimal space-y-0.5 pl-5 text-xs">
                {r.citations.map((c, i) => (
                  <li key={`${c.url}-${i}`} className="break-all">
                    {/^https?:\/\//i.test(c.url) ? (
                      <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">{c.title || c.url}</a>
                    ) : <span>{c.url}</span>}
                    <span className="ml-1 text-gray-400">{c.domain} · {c.ownerType}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : r.status === "DONE" ? <p className="text-xs text-gray-500">คำตอบนี้ไม่มีลิงก์อ้างอิง</p> : null}
        </div>
      ) : null}
    </li>
  );
}

export default function PromptDetail({ projectId, filters, promptId, refreshKey, onBack, clientView, brandTerms }: {
  clientView?: boolean;
  /** our brand name + aliases, used to highlight our brand inside answer text */
  brandTerms?: string[];
  projectId: string;
  filters: RadarFilters;
  promptId: string;
  refreshKey: number;
  onBack: () => void;
}) {
  const url = `/api/brand-radar/prompts/${encodeURIComponent(promptId)}/detail?${radarQuery(projectId, filters)}`;
  const { data, loading, error, reload } = useApiData<PromptDetailDTO>(url, refreshKey, true);
  const [buyableOnly, setBuyableOnly] = useState(false);
  // AI platform of the "Cited websites" table only; the rest of the page follows the report-wide filter
  const [citedPlatform, setCitedPlatform] = useState<PlatformChoice>("all");
  const [viewing, setViewing] = useState<ViewerTarget | null>(null);
  // the prompt is not in this brand (deleted, or an old link from another brand): back to the list
  const notFound = error === "Prompt not found";
  useEffect(() => {
    if (!notFound) return;
    toast.info("ไม่พบ Prompt นี้ในแบรนด์ที่เลือก กลับไปที่รายการ Prompt");
    onBack();
  }, [notFound, onBack]);

  const back = (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" onClick={onBack}><ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> กลับไปรายการ Prompt</Button>
      <Button size="sm" onClick={() => setViewing({ promptId })}><Eye className="mr-1.5 h-3.5 w-3.5" /> ดูคำตอบของ AI</Button>
      <ResponseViewer clientView={clientView} projectId={projectId} filters={filters} target={viewing} onClose={() => setViewing(null)} />
    </div>
  );

  if (loading || error || !data) {
    return (
      <div className="space-y-4">
        {back}
        <Panel><LoadState loading={loading} error={error} onRetry={reload} /></Panel>
      </div>
    );
  }

  const { prompt } = data;
  const brand = data.entities.find((e) => e.entityType === "brand");
  // "Cited websites" table: every platform first, one view per platform that answered. A response from before the views
  // existed (cached) falls back to the cited list without Found but not cited.
  const citedViews: PromptCitedView[] = data.citedViews ?? [];
  const citedPlatforms = citedViews.flatMap((v) => (v.provider ? [v.provider] : []));
  const citedView = citedViews.find((v) => v.provider === citedPlatform) ?? citedViews[0] ?? null;
  // the platform kept in state may have no answers under the report filters in use: the table then shows every platform
  const citedPick: PlatformChoice = citedView?.provider ?? "all";
  const citedRows = citedView ? citedView.rows : data.citedDomains;
  const citedFound = citedView?.found;
  const domains = buyableOnly && !clientView ? citedRows.filter((d) => d.vendor) : citedRows;
  const citedNote = !citedFound ? ""
    : citedFound.withFound > 0
      ? `Found but not cited = AI เปิดอ่านเว็บนี้แต่ไม่ได้อ้างอิง ตัวเลขมาจาก ${citedFound.providers.map(providerShort).join(", ")} ${fmtNum(citedFound.withFound)} คำตอบ`
      : "Found but not cited = AI เปิดอ่านเว็บนี้แต่ไม่ได้อ้างอิง มุมมองนี้ยังไม่มีคำตอบที่บอกว่า AI อ่านหน้าไหนบ้าง คอลัมน์จึงว่าง";

  function exportDomains() {
    const suffix = citedPick === "all" ? "" : `-${citedPick}`;
    exportCitedCsv(`brand-radar-cited-websites-${promptId}${suffix}.csv`, citedRows.filter((d) => d.ownerType !== "own"), clientView, !!citedFound);
  }

  return (
    <div className="space-y-4">
      {back}
      <div className="space-y-2">
        <h2 className="break-words text-lg font-semibold text-brand-navy">{prompt.text}</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip tone="muted">{PROMPT_INTENT_LABEL[prompt.intent]}</Chip>
          {clientView ? null : (
            <>
              <Chip tone={prompt.source === "ai_generated" ? "warn" : "muted"}>
                {prompt.source === "ai_generated" ? "AI generated (ไม่ใช่คำถามจริงของผู้ใช้)" : PROMPT_SOURCE_LABEL[prompt.source]}
              </Chip>
              <Chip tone={prompt.status === "ACTIVE" ? "ok" : "muted"}>{prompt.status}</Chip>
              <Chip tone="muted">Volume {fmtNum(prompt.searchVolume)}</Chip>
            </>
          )}
          {prompt.topic ? <Chip tone="muted">{prompt.topic}</Chip> : null}
        </div>
      </div>

      {data.responses === 0 ? (
        <Panel>
          <EmptyState title="ยังไม่มีคำตอบของ Prompt นี้ในช่วงที่เลือก" description="ลองขยายช่วงวันที่ หรือรันสแกนใหม่" />
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiTile label="Responses" value={fmtNum(data.responses)} hint="จำนวนคำตอบ AI ที่เก็บได้" />
            <KpiTile
              label="เราขึ้น" tone="blue" value={fmtPct(brand?.mentionRate ?? null)}
              hint={brand
                ? `${fmtNum(brand.mentions)} จาก ${fmtNum(data.responses)} คำตอบ${fmtRange(brand.mentionRate ?? null, data.responses) ? ` · ${fmtRange(brand.mentionRate ?? null, data.responses)} (n=${data.responses})` : ""}`
                : undefined}
            />
            <KpiTile label="ถูกแนะนำ" value={brand ? `${fmtNum(brand.recommended)} ครั้ง` : "N/A"} hint="ประมาณจากถ้อยคำรอบชื่อแบรนด์" />
            <KpiTile label="ถูกอ้างอิงเว็บเรา" value={brand ? `${fmtNum(brand.cited)} ครั้ง` : "N/A"} hint="คำตอบที่ใส่ลิงก์ไปเว็บของเรา" />
          </div>

          <Panel title="Brand vs competitors" subtitle="สัดส่วนคำตอบที่กล่าวถึงแต่ละแบรนด์ใน Prompt นี้" padded={false}>
            <EntityTable entities={data.entities} />
            <div className="px-4 pb-4 pt-2 md:px-5">
              <BarChart
                horizontal
                height={Math.max(120, data.entities.length * 34)}
                data={data.entities.filter((e) => e.mentionRate !== null).map((e) => ({ label: e.name, value: (e.mentionRate ?? 0) * 100 }))}
                formatValue={(n) => `${n.toFixed(1)}%`}
                showValues
                ariaLabel="Appearance % ของแต่ละแบรนด์"
              />
              <p className="mt-2 text-xs text-gray-500">Recommended ตรวจจากถ้อยคำรอบชื่อ เป็นการประมาณ</p>
            </div>
          </Panel>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel title="By AI platform" padded={false}>
              <div className="overflow-x-auto">
                <Table className="min-w-[480px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead><ColumnHelp k="aiPlatform">AI platform</ColumnHelp></TableHead>
                      <TableHead className="text-right"><ColumnHelp k="platformResponses" align="end">Responses</ColumnHelp></TableHead>
                      <TableHead className="text-right"><ColumnHelp k="platformMentionRate" align="end">เราขึ้น</ColumnHelp></TableHead>
                      <TableHead className="text-right"><ColumnHelp k="platformRecommended" align="end">Recommended</ColumnHelp></TableHead>
                      <TableHead className="text-right"><ColumnHelp k="platformCited" align="end">Cited</ColumnHelp></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.byProvider.map((p) => (
                      <TableRow key={p.provider}>
                        <TableCell className="whitespace-nowrap"><ProviderLogo provider={p.provider} title={p.label || providerShort(p.provider)} /></TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(p.responses)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtPct(p.mentionRate)}
                          {p.mentionRate !== null && fmtRange(p.mentionRate, p.responses) ? (
                            <div className="text-[11px] font-normal text-gray-500">
                              {fmtRange(p.mentionRate, p.responses)} · n={p.responses}
                              {isSmallSample(p.responses) ? (
                                <span title="ถามน้อยกว่า 10 รอบ ตัวเลขยังแกว่งมาก" className="ml-1 rounded-full border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">ตัวอย่างน้อย</span>
                              ) : null}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(p.brandRecommended)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(p.ownedCited)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </Panel>
            <Panel title="Trend" subtitle="เราเทียบคู่แข่งอันดับ 1 ในแต่ละสแกน">
              {data.trend.length < 2 ? (
                <p className="py-6 text-center text-sm text-gray-500">ต้องมีอย่างน้อย 2 สแกนจึงจะแสดงแนวโน้ม</p>
              ) : (
                <AreaChart
                  showLegend
                  height={220}
                  formatValue={(n) => `${(n * 100).toFixed(0)}%`}
                  series={[
                    { name: "เรา", points: data.trend.map((t) => ({ label: fmtDateTime(t.date).split(" ").slice(0, 2).join(" "), value: t.brandMentionRate })) },
                    { name: "คู่แข่งอันดับ 1", dashed: true, fill: false, points: data.trend.map((t) => ({ label: fmtDateTime(t.date).split(" ").slice(0, 2).join(" "), value: t.topCompetitorRate })) },
                  ]}
                  ariaLabel="แนวโน้มของ Prompt"
                />
              )}
            </Panel>
          </div>

          <Panel
            title="Cited websites"
            subtitle={citedFound
              ? "เว็บไซต์ที่ AI ใส่ลิงก์อ้างอิงเมื่อตอบ Prompt นี้ ต่อด้วยเว็บที่ AI เปิดอ่านแต่ยังไม่ได้อ้างอิง (Citations เป็น 0)"
              : "เว็บไซต์ที่ AI ใส่ลิงก์อ้างอิงเมื่อตอบ Prompt นี้ — เว็บจะอยู่ในตารางนี้ก็ต่อเมื่อคำตอบของ AI มีลิงก์ไปหาเว็บนั้นจริง ๆ"}
            actions={
              <>
                {citedPlatforms.length >= 2 ? (
                  <PlatformFilter value={citedPick} onChange={setCitedPlatform} providers={citedPlatforms} label="เลือก AI platform ของตาราง Cited websites" />
                ) : null}
                {clientView ? null : (
                  <label className="flex items-center gap-1.5 text-xs">
                    <input type="checkbox" checked={buyableOnly} onChange={(e) => setBuyableOnly(e.target.checked)} />
                    เฉพาะเว็บที่ซื้อ backlink ได้
                  </label>
                )}
                <Button size="sm" variant="outline" onClick={exportDomains} disabled={citedRows.length === 0}>
                  <Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV
                </Button>
              </>
            }
            padded={false}
          >
            {/* one line of the same height whichever platform is chosen, so the table does not move when the platform changes */}
            {citedNote ? <p className="truncate border-b border-gray-100 px-4 py-2 text-xs text-gray-600 md:px-5" title={citedNote}>{citedNote}</p> : null}
            {domains.length === 0 ? (
              <EmptyState
                title={buyableOnly && !clientView ? "ไม่มีเว็บในคลัง Backlink ในมุมมองนี้" : citedPick === "all" ? "ยังไม่มีเว็บที่ถูกอ้างอิง" : `ยังไม่มีเว็บที่ ${providerShort(citedPick)} อ้างอิง`}
                description={buyableOnly && !clientView ? "ปิดตัวกรองเพื่อดูเว็บทั้งหมด" : undefined}
              />
            ) : <CitedDomainsTable rows={domains} clientView={clientView} found={citedFound ? { available: citedFound.withFound > 0 } : undefined} />}
          </Panel>
        </>
      )}

      <Panel title="Response history" subtitle="คำตอบล่าสุดของ AI สำหรับ Prompt นี้ (ข้อความล้วน)">
        {data.history.length === 0 ? (
          <p className="py-4 text-center text-sm text-gray-500">ยังไม่มีประวัติคำตอบ</p>
        ) : (
          <ul className="space-y-2">
            {data.history.map((r) => (
              <ResponseItem key={r.id} r={r} clientView={clientView} brandTerms={brandTerms} onView={() => setViewing({ promptId, runId: r.runId, provider: r.provider, responseId: r.id })} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
