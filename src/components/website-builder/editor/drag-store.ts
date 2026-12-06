"use client";

/**
 * One small drag state shared by the canvas overlay, the layers panel and the add palette.
 *
 * A drag starts with `armDrag` on pointerdown (it only becomes a drag after the pointer moved a few pixels, so a
 * plain click still works). While it runs, this module owns the window listeners (move, up, cancel, Escape) and
 * forwards them to the registered zones; the zone under the pointer shows its drop mark and takes the drop.
 */
import { useSyncExternalStore } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";

export type DragSource =
  | { kind: "move"; id: string; label: string }
  | {
      kind: "new";
      label: string;
      /** Catalogue type of the new thing ("container" for a ready-made block). */
      newType: string;
      /** Levels the new thing brings (a widget 1, the three-column block 3). */
      newHeight: number;
      build: (pos: { parentId: string | null; index: number }) => PatchOp[];
    };

export interface DragZone {
  /** Pointer moved (window coordinates). The zone shows or clears its own drop mark. */
  move: (x: number, y: number, source: DragSource) => void;
  /** Pointer released. Returns true when the zone took the drop. */
  drop: (x: number, y: number, source: DragSource) => boolean;
  /** The drag ended (dropped or cancelled): clear the drop mark. */
  end: () => void;
}

const MOVE_THRESHOLD = 5;

let current: DragSource | null = null;
const listeners = new Set<() => void>();
const zones = new Set<DragZone>();

function emit(): void {
  listeners.forEach((l) => l());
}

export function getDrag(): DragSource | null {
  return current;
}

export function subscribeDrag(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useDrag(): DragSource | null {
  return useSyncExternalStore(subscribeDrag, getDrag, () => null);
}

export function registerZone(zone: DragZone): () => void {
  zones.add(zone);
  return () => {
    zones.delete(zone);
  };
}

function finish(): void {
  window.removeEventListener("pointermove", onMove, true);
  window.removeEventListener("pointerup", onUp, true);
  window.removeEventListener("pointercancel", cancelDrag, true);
  window.removeEventListener("keydown", onKey, true);
  current = null;
  zones.forEach((z) => z.end());
  emit();
}

function onMove(e: PointerEvent): void {
  if (!current) return;
  const src = current;
  zones.forEach((z) => z.move(e.clientX, e.clientY, src));
}

function onUp(e: PointerEvent): void {
  const src = current;
  if (!src) return;
  let taken = false;
  zones.forEach((z) => {
    if (!taken && z.drop(e.clientX, e.clientY, src)) taken = true;
  });
  finish();
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  cancelDrag();
}

export function cancelDrag(): void {
  if (current) finish();
}

function beginDrag(source: DragSource, x: number, y: number): void {
  if (current) return;
  current = source;
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", cancelDrag, true);
  window.addEventListener("keydown", onKey, true);
  emit();
  zones.forEach((z) => z.move(x, y, source));
}

/** Call from onPointerDown of a draggable element. Only the primary button starts it. */
export function armDrag(e: ReactPointerEvent, source: DragSource): void {
  if (e.button !== 0 || current) return;
  const sx = e.clientX;
  const sy = e.clientY;
  const clear = () => {
    window.removeEventListener("pointermove", probe, true);
    window.removeEventListener("pointerup", clear, true);
    window.removeEventListener("pointercancel", clear, true);
  };
  const probe = (ev: PointerEvent) => {
    if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < MOVE_THRESHOLD) return;
    clear();
    beginDrag(source, ev.clientX, ev.clientY);
  };
  window.addEventListener("pointermove", probe, true);
  window.addEventListener("pointerup", clear, true);
  window.addEventListener("pointercancel", clear, true);
}
