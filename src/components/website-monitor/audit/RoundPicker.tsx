"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fmtDateTime } from "../shared";

export interface RoundOption {
  id: string;
  /** End of the round (ISO). */
  at: string | null;
}

/**
 * Picker of the scan round to look at. `rounds` is newest first; the first one is the latest round.
 * `value` null means the latest. Hidden when there is only one round.
 */
export default function RoundPicker({ rounds, value, onChange }: { rounds: RoundOption[]; value: string | null; onChange: (id: string | null) => void }) {
  if (rounds.length <= 1) return null;
  const latestId = rounds[0].id;
  return (
    <Select value={value ?? latestId} onValueChange={(v) => onChange(v === latestId ? null : v)}>
      <SelectTrigger aria-label="เลือกรอบสแกน" className="h-9 w-auto min-w-[9rem] max-w-full text-xs sm:min-w-[10rem]">
        <SelectValue placeholder="เลือกรอบสแกน" />
      </SelectTrigger>
      <SelectContent>
        {rounds.map((r, i) => (
          <SelectItem key={r.id} value={r.id} className="text-xs">
            สแกน {fmtDateTime(r.at)}{i === 0 ? " · ล่าสุด" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
