"use client";

import { DEFAULT_GRID_SIZE, DEFAULT_RADIUS_KM, GRID_SIZES, RADIUS_OPTIONS_KM, estimateScanUsd, gridPointCount } from "@/lib/local-seo/config";
import { Field, selectCls, thb } from "./shared";

export const DEFAULT_GRID = { gridSize: DEFAULT_GRID_SIZE, radiusKm: DEFAULT_RADIUS_KM };

/** Grid size + radius selects with the live cost line. Shared by the add and edit dialogs. */
export function LocationGridFields({ idPrefix, gridSize, radiusKm, keywordCount, onGridSize, onRadius, disabled }: {
  idPrefix: string;
  gridSize: number;
  radiusKm: number;
  keywordCount: number;
  onGridSize: (v: number) => void;
  onRadius: (v: number) => void;
  disabled?: boolean;
}) {
  const queue = estimateScanUsd(gridSize, keywordCount, "queue");
  const live = estimateScanUsd(gridSize, keywordCount, "live");
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ขนาดตาราง" htmlFor={`${idPrefix}-grid`}>
          <select id={`${idPrefix}-grid`} className={selectCls} value={gridSize} disabled={disabled} onChange={(e) => onGridSize(Number(e.target.value))}>
            {GRID_SIZES.map((g) => <option key={g} value={g}>{g} x {g} ({gridPointCount(g)} จุด)</option>)}
          </select>
        </Field>
        <Field label="รัศมี" htmlFor={`${idPrefix}-radius`}>
          <select id={`${idPrefix}-radius`} className={selectCls} value={radiusKm} disabled={disabled} onChange={(e) => onRadius(Number(e.target.value))}>
            {RADIUS_OPTIONS_KM.map((r) => <option key={r} value={r}>{r} กม.</option>)}
          </select>
        </Field>
      </div>
      <p className="rounded-xl bg-brand-mist/60 px-3 py-2 text-xs text-brand-navy">
        {keywordCount > 0
          ? `สแกน 1 ครั้ง ≈ ${queue.points} จุด ≈ ${thb(queue.costUsd)} (แบบประหยัด) / ${thb(live.costUsd)} (แบบเร็ว)`
          : `ใส่คำค้นหาอย่างน้อย 1 คำ เพื่อดูราคาสแกน (ตารางนี้ ${gridPointCount(gridSize)} จุดต่อ 1 คำ)`}
      </p>
    </div>
  );
}
