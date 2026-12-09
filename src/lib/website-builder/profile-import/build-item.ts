/** Turns an internal Extraction into the item the client receives (no table, no headings). Pure. */
import { mapToProfile } from "./map";
import type { Extraction, ImportedItem } from "./types";

export function buildImportedItem(ex: Extraction): ImportedItem {
  const suggestions = mapToProfile({ text: ex.text, table: ex.table, headings: ex.headings });
  return {
    source: {
      kind: ex.kind, label: ex.label, url: ex.url, ...(ex.inputUrl ? { inputUrl: ex.inputUrl } : {}),
      text: ex.text, truncated: ex.truncated, units: ex.units,
    },
    suggestions,
  };
}
