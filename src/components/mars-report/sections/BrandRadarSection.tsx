"use client";

import { AnswerBreakdownCard, LatestAnswersTable, SourcesCard, TopCompetitorsCard } from "@/components/brand-radar/ReportCards";
import { QueryGroupsCard, SentimentSection } from "@/components/brand-radar/InsightSections";
import { BottomRow, DossierHeader, HeroRow } from "@/components/brand-radar/ReportDossier";
import { ScanProgressSection } from "@/components/brand-radar/ScanProgressSection";
import ScorecardSection from "@/components/brand-radar/ScorecardSection";
import type { RadarFilters } from "@/lib/brand-radar/types";
import type { BrandRadarData } from "@/lib/mars-report/collect/brand-radar";
import type { SectionProps } from "./types";

/** Buttons of these cards that lead to another tab: the tabs only exist on the Brand Radar page. */
function openModule() {
  window.open("/brand-radar", "_blank", "noopener");
}

/** One card of the Brand Radar overview at a time. `clientView` hides the controls that need the live page. */
export default function BrandRadarSection({ result, block }: SectionProps<BrandRadarData>) {
  const data = result.data;
  if (!data) return null;
  const { feed, brand } = data;
  const filters: RadarFilters = { from: result.period.from, to: result.period.to, country: "all", language: "all", provider: "all" };
  switch (block) {
    case "overview":
      return (
        <div className="space-y-4">
          <DossierHeader dto={feed} filters={filters} onGoTab={openModule} brand={brand} />
          <HeroRow dto={feed} filters={filters} clientView />
        </div>
      );
    case "sentiment-card": return <BottomRow dto={feed} clientView onOpenAnswer={openModule} />;
    case "scan-progress": return <ScanProgressSection scans={feed.scans ?? []} />;
    case "answers": return <AnswerBreakdownCard dto={feed} clientView />;
    case "query-groups": return <QueryGroupsCard insight={feed.insight} clientView />;
    case "competitors": return <TopCompetitorsCard dto={feed} onGoTab={openModule} brand={brand} />;
    case "sources": return <SourcesCard dto={feed} onGoTab={openModule} />;
    case "sentiment": return <SentimentSection insight={feed.insight} clientView onOpenAnswer={openModule} />;
    case "latest": return <LatestAnswersTable dto={feed} onOpen={openModule} onGoTab={openModule} clientView />;
    case "scorecard": return <ScorecardSection scorecard={feed.scorecard} />;
    default: return null;
  }
}
