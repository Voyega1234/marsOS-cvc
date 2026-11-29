"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isBundledIcon } from "@/lib/website-builder/tree/icons-fa5";
import { cn } from "@/lib/utils";
import { compactInput, isRecord, type FieldProps } from "./common";

const LIBRARY: Record<string, string> = { fas: "fa-solid", far: "fa-regular", fab: "fa-brands" };

const SOLID = ("star bolt heart check check-circle phone envelope map-marker-alt clock calendar-alt user users cog tools wrench shield-alt lock key " +
  "lightbulb rocket chart-line chart-bar globe home building briefcase shopping-cart shopping-bag tag gift award trophy medal thumbs-up smile comments " +
  "comment-dots bell search camera image video music book graduation-cap pen paint-brush palette code laptop mobile-alt wifi cloud database server truck " +
  "plane car leaf tree sun moon fire tint coffee utensils heartbeat stethoscope medkit dollar-sign credit-card percent handshake hands-helping bullhorn " +
  "flag link thumbtack arrow-right arrow-up play quote-left info-circle question-circle exclamation-triangle magic puzzle-piece layer-group sliders-h " +
  "language fingerprint balance-scale hammer recycle bullseye crown gem infinity magnet seedling spa dumbbell paw").split(" ");
const REGULAR = "star heart envelope clock calendar-alt user comment bell lightbulb smile building".split(" ");
const BRANDS = "facebook line instagram youtube twitter tiktok linkedin whatsapp google".split(" ");

/** Starter list: only names that Elementor Free really ships (checked with isBundledIcon). */
const CANDIDATES: string[] = SOLID.map((n) => `fas fa-${n}`)
  .concat(REGULAR.map((n) => `far fa-${n}`), BRANDS.map((n) => `fab fa-${n}`))
  .filter((n) => isBundledIcon(n));

/** `{ value: "fas fa-star", library: "fa-solid" }`, picked from a searchable list. */
export default function IconField({ value, disabled, onChange }: FieldProps) {
  const cur = isRecord(value) && typeof value.value === "string" ? value.value : "";
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^fa-/, "");
    const list = t === "" ? CANDIDATES : CANDIDATES.filter((n) => n.indexOf(t) >= 0);
    const out = list.slice(0, 60);
    // An exact name typed in full is accepted when Elementor ships it, even if it is not in the starter list.
    if (/^[a-z0-9]+(?:-[a-z0-9]+){0,5}$/.test(t)) {
      for (const p of ["fas", "far", "fab"]) {
        const name = `${p} fa-${t}`;
        if (isBundledIcon(name) && out.indexOf(name) < 0) out.unshift(name);
      }
    }
    return out;
  }, [q]);

  const pick = (name: string) => {
    onChange({ value: name, library: LIBRARY[name.slice(0, 3)] });
    setOpen(false);
  };

  return (
    <div className="grid gap-1.5">
      <div className="flex gap-1.5">
        <Button type="button" variant="outline" size="sm" className="h-9 flex-1 justify-start rounded-lg px-2.5 text-[13px] font-normal" disabled={disabled} onClick={() => setOpen(!open)}>
          {cur || "เลือกไอคอน"}
        </Button>
        {cur ? (
          <Button type="button" variant="outline" size="sm" className="h-9 w-9 rounded-lg p-0" disabled={disabled} aria-label="ล้างไอคอน" onClick={() => onChange(undefined)}>
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
      {open && !disabled ? (
        <div className="grid gap-1.5 rounded-xl border border-input bg-white/90 p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
            <Input className={cn(compactInput, "pl-8")} placeholder="ค้นหาชื่อไอคอน เช่น star, phone" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="grid max-h-48 gap-0.5 overflow-y-auto">
            {results.length === 0 ? <p className="p-2 text-xs text-gray-500">ไม่พบไอคอน</p> : null}
            {results.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => pick(name)}
                className={cn("rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-gray-100", name === cur && "bg-gray-100 font-medium")}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
