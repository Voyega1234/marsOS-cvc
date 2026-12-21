"use client";

import type { SectionProps } from "./types";
import type { LineTrackingData } from "@/lib/mars-report/collect/line-tracking";
import { SectionCard } from "@/components/line-tracking/ui";
import { statusColor } from "@/components/line-tracking/AgencyCharts";
import { DonutChart, ChartLegend } from "@/components/line-tracking/Charts";
import {
  ChannelLeadsTable,
  ChannelTable,
  DailyLeadsCard,
  LeadPeriodPerformance,
  PeriodPerformance,
} from "@/components/line-tracking/OverviewBlocks";

/** The LINE Tracking project Overview, one card at a time, fed with data the server already read: no fetching here. */
export default function LineTrackingSection({ result, block }: SectionProps<LineTrackingData>) {
  const d = result.data;
  if (!d) return null;
  const compareTitle = "เทียบกับช่วงก่อนหน้า";

  if (block === "performance") {
    return d.mode === "LEAD" ? (
      <LeadPeriodPerformance
        periodLabel={d.periodLabel}
        compareTitle={compareTitle}
        comparedLabel={d.compareLabel}
        notCompared="ไม่มีช่วงก่อนหน้าให้เทียบ"
        leads={d.current.leads}
        comparedLeads={d.compared.leads}
        qualified={d.qualified}
        spend={d.spend}
        cpa={d.cpa}
        comparedCpa={d.comparedCpa}
        spendHint={d.spendHint}
        days={d.days}
        currency={d.currency}
      />
    ) : (
      <PeriodPerformance
        periodLabel={d.periodLabel}
        compareTitle={compareTitle}
        comparedLabel={d.compareLabel}
        notCompared="ไม่มีช่วงก่อนหน้าให้เทียบ"
        current={d.current}
        compared={d.compared}
        currency={d.currency}
      />
    );
  }
  if (block === "daily") return <DailyLeadsCard daily={d.daily} periodLabel={d.periodLabel} />;
  if (block === "donuts") {
    const channelDonut = d.channels.map((c) => ({ name: c.channelGroup, value: c.leads }));
    const statusDonut = d.statuses.map((s) => ({ name: s.label, value: s.count }));
    const statusColors = statusDonut.map((s) => statusColor(s.name));
    const total = d.current.leads.toLocaleString();
    return (
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <SectionCard title="Lead แยกตามช่องทาง">
          <DonutChart data={channelDonut} centerValue={total} centerLabel="leads" />
          <div className="mt-3">
            <ChartLegend data={channelDonut} decimals={1} />
          </div>
        </SectionCard>
        <SectionCard title="สถานะ Lead">
          <DonutChart data={statusDonut} colors={statusColors} centerValue={total} centerLabel="ทั้งหมด" />
          <div className="mt-3">
            <ChartLegend data={statusDonut} colors={statusColors} decimals={1} />
          </div>
        </SectionCard>
      </div>
    );
  }
  if (block === "channels") {
    return d.mode === "LEAD" ? <ChannelLeadsTable channels={d.channels} /> : <ChannelTable channels={d.channels} currency={d.currency} />;
  }
  return null;
}
