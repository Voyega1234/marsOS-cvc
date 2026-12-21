import { CATEGORICAL, OTHER_COLOR } from "@/components/ui/Widgets";
import { LEAD_STATUS_LABEL } from "@/lib/line-tracking/enums";

// Pipeline order of the lead statuses, by their display label. The colour slot of a status is its
// place here, so a status keeps its colour when another one has no leads and drops out of the data.
const STATUS_SLOTS = Object.values(LEAD_STATUS_LABEL) as string[];

/** Colour of a lead status, by its display label. Statuses past the palette share the "other" colour. */
export function statusColor(label: string): string {
  const k = STATUS_SLOTS.indexOf(label);
  return (k >= 0 ? CATEGORICAL[k] : undefined) ?? OTHER_COLOR;
}
