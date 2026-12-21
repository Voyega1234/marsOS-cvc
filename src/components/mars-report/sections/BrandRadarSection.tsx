"use client";

import { Panel } from "@/components/ds";
import { AnswerBreakdownCard, LatestAnswersTable, SourcesCard, TopCompetitorsCard } from "@/components/brand-radar/ReportCards";
import { QueryGroupsCard, SentimentSection } from "@/components/brand-radar/InsightSections";
import { BottomRow, DossierHeader, HeroRow } from "@/components/brand-radar/ReportDossier";
import { ScanProgressSection } from "@/components/brand-radar/ScanProgressSection";
import ScorecardSection from "@/components/brand-radar/ScorecardSection";
import type { RadarFilters } from "@/lib/brand-radar/types";
import type { BrandRadarData } from "@/lib/mars-report/collect/brand-radar";
import type { SourceResult } from "@/lib/mars-report/types";

/** Buttons of these cards that lead to another tab: the tabs only exist on the Brand Radar page. */
function openModule() {
  window.open("/brand-radar", "_blank", "noopener");
}

/** The Brand Radar overview, card for card. `clientView` hides the controls that need the live page. */
export default function BrandRadarSection({ result }: { result: SourceResult<BrandRadarData> }) {
  const data = result.data;
  if (result.empty || !data) {
    return (
      <Panel title="Brand Radar" subtitle={result.target.name}>
        <p className="text-sm text-gray-600">{result.emptyReason ?? "ไม่มีข้อมูลในช่วงนี้"}</p>
      </Panel>
    );
  }
  const { feed, brand } = data;
  const filters: RadarFilters = { from: result.period.from, to: result.period.to, country: "all", language: "all", provider: "all" };
  return (
    <div className="space-y-4">
      <DossierHeader dto={feed} filters={filters} onGoTab={openModule} brand={brand} />
      <HeroRow dto={feed} filters={filters} clientView />
      <BottomRow dto={feed} clientView onOpenAnswer={openModule} />
      <ScanProgressSection scans={feed.scans ?? []} />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0"><AnswerBreakdownCard dto={feed} clientView /></div>
        <div className="min-w-0"><QueryGroupsCard insight={feed.insight} clientView /></div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="min-w-0"><TopCompetitorsCard dto={feed} onGoTab={openModule} brand={brand} /></div>
        <div className="min-w-0"><SourcesCard dto={feed} onGoTab={openModule} /></div>
      </div>
      <SentimentSection insight={feed.insight} clientView onOpenAnswer={openModule} />
      <LatestAnswersTable dto={feed} onOpen={openModule} onGoTab={openModule} clientView />
      <ScorecardSection scorecard={feed.scorecard} />
    </div>
  );
}
