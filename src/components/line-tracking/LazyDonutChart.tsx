"use client";

import dynamic from "next/dynamic";

/**
 * DonutChart loaded on its own, so a page that shows only donuts does not ship the chart library in its first load.
 * The box keeps the chart's height while the chunk loads.
 */
export const LazyDonutChart = dynamic(
  () => import("@/components/line-tracking/Charts").then((m) => m.DonutChart),
  { ssr: false, loading: () => <div className="h-[220px]" aria-hidden /> },
);
