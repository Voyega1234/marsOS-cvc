import { Activity, Link2, MapPin, MessageCircle, Newspaper, Radar, SearchCheck, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SourceId } from "@/lib/mars-report/types";

const ICONS: Record<SourceId, LucideIcon> = {
  "brand-radar": Radar,
  gsc: SearchCheck,
  articles: Newspaper,
  backlinks: Link2,
  "website-monitor": Activity,
  "local-seo": MapPin,
  "line-tracking": MessageCircle,
};

export function SourceIcon({ source, className }: { source: SourceId; className?: string }) {
  const Icon = ICONS[source];
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} />;
}
