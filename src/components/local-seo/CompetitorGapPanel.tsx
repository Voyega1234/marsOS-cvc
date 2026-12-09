"use client";

/** "เราขาดอะไร": our business next to the average of the top 3 competitors. */
import { useMemo } from "react";
import { Check, X } from "lucide-react";
import { Chip, MeterBar, Panel } from "@/components/ds";
import type { CompetitorDTO } from "@/lib/local-seo/types";

function avg(values: Array<number | null>): number | null {
  const v = values.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

const fmt = (n: number | null, digits = 0): string => (n == null ? "–" : n.toLocaleString(undefined, { maximumFractionDigits: digits }));

function Metric({ label, us, lead, digits = 0 }: { label: string; us: number | null; lead: number | null; digits?: number }) {
  const max = Math.max(us ?? 0, lead ?? 0, 1);
  const diff = us != null && lead != null ? us - lead : null;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-brand-navy">{label}</span>
        {diff == null ? (
          <span className="text-xs text-gray-500">ยังไม่มีข้อมูลเทียบ</span>
        ) : (
          <span className={diff >= 0 ? "text-xs font-medium text-emerald-700 dark:text-emerald-300" : "text-xs font-medium text-red-700 dark:text-red-300"}>
            {diff >= 0 ? "นำอยู่ " : "ตามอยู่ "}
            {fmt(Math.abs(diff), digits)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs text-gray-500">
        <span>เรา</span>
        <MeterBar value={us ?? 0} max={max} tone="blue" ariaLabel={`${label} ของเรา`} />
        <span className="text-right tabular-nums text-brand-navy">{fmt(us, digits)}</span>
        <span>ผู้นำ 3 อันดับ</span>
        <MeterBar value={lead ?? 0} max={max} tone="navy" ariaLabel={`${label} เฉลี่ยของผู้นำ`} />
        <span className="text-right tabular-nums text-brand-navy">{fmt(lead, digits)}</span>
      </div>
    </div>
  );
}

function YesNo({ label, us, leaders, of }: { label: string; us: boolean | null; leaders: number; of: number }) {
  const gap = us === false && leaders > 0;
  return (
    <li className="flex items-center justify-between gap-2 py-2 text-sm">
      <span className="text-brand-navy">{label}</span>
      <span className="flex items-center gap-2">
        <span className="text-xs text-gray-500">ผู้นำมี {leaders}/{of} ร้าน</span>
        <Chip tone={us ? "ok" : gap ? "bad" : "muted"}>
          {us ? <Check className="h-3 w-3" aria-hidden /> : <X className="h-3 w-3" aria-hidden />}
          {us ? "เรามี" : us === false ? "เราไม่มี" : "ไม่ทราบ"}
        </Chip>
      </span>
    </li>
  );
}

export function CompetitorGapPanel({ competitors }: { competitors: CompetitorDTO[] }) {
  const us = competitors.find((c) => c.isUs) ?? null;
  const leaders = useMemo(() => competitors.filter((c) => !c.isUs).slice(0, 3), [competitors]);

  const extraCategories = useMemo(() => {
    if (!us) return [];
    const ours = new Set([us.category, ...us.additionalCategories].filter((c): c is string => !!c).map((c) => c.toLowerCase()));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const l of leaders) {
      for (const c of [l.category, ...l.additionalCategories]) {
        if (!c) continue;
        const k = c.toLowerCase();
        if (ours.has(k) || seen.has(k)) continue;
        seen.add(k);
        out.push(c);
      }
    }
    return out.slice(0, 8);
  }, [us, leaders]);

  if (!us || !leaders.length) {
    return (
      <Panel title="เราขาดอะไร" subtitle="เทียบกับผู้นำ 3 อันดับแรก">
        <p className="text-sm text-gray-500">ยังไม่มีคู่แข่งให้เทียบ</p>
      </Panel>
    );
  }
  const n = leaders.length;
  return (
    <Panel title="เราขาดอะไร" subtitle={`เทียบกับค่าเฉลี่ยของผู้นำ ${n} อันดับแรก`}>
      <div className="grid gap-4">
        <Metric label="คะแนนรีวิว" us={us.rating} lead={avg(leaders.map((l) => l.rating))} digits={1} />
        <Metric label="จำนวนรีวิว" us={us.votesCount} lead={avg(leaders.map((l) => l.votesCount))} />
        <Metric label="จำนวนรูปภาพ" us={us.totalPhotos} lead={avg(leaders.map((l) => l.totalPhotos))} />
      </div>
      <ul className="mt-4 divide-y divide-gray-100 border-t border-gray-100">
        <YesNo label="ยืนยันความเป็นเจ้าของโปรไฟล์" us={us.isClaimed} leaders={leaders.filter((l) => l.isClaimed).length} of={n} />
        <YesNo label="มีเว็บไซต์" us={Boolean(us.domain)} leaders={leaders.filter((l) => l.domain).length} of={n} />
        <YesNo label="ใส่เวลาเปิด-ปิด" us={us.hasHours} leaders={leaders.filter((l) => l.hasHours).length} of={n} />
      </ul>
      <div className="mt-3 border-t border-gray-100 pt-3">
        <div className="mb-1.5 text-sm font-medium text-brand-navy">หมวดหมู่ที่ผู้นำมี แต่เราไม่มี</div>
        {extraCategories.length ? (
          <div className="flex flex-wrap gap-1.5">
            {extraCategories.map((c) => (
              <Chip key={c} tone="warn">{c}</Chip>
            ))}
          </div>
        ) : (
          <p className="text-xs text-gray-500">ไม่มีหมวดหมู่ที่ขาด</p>
        )}
      </div>
    </Panel>
  );
}
