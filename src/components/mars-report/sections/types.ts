import type { SourceResult } from "@/lib/mars-report/types";

/** One slide of a report: the source result and the local id of the block (the part of the id after the dot) */
export interface SectionProps<T> {
  result: SourceResult<T>;
  block: string;
}
