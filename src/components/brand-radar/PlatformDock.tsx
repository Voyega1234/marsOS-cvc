"use client";

/**
 * Brand Radar — the report-wide AI platform filter, docked on the right edge of the screen.
 * It shows only while the filter row at the top of the report is scrolled out of view, so the reader can change the
 * AI platform from any table without scrolling back up. It is the same filter (same value, same change) as the row.
 * The reader can fold it into one small button when it covers something; on a phone it starts folded.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Loader2 } from "lucide-react";
import type { ProviderKey } from "@/lib/brand-radar/types";
import { PlatformFilter, type PlatformChoice } from "./PlatformFilter";
import { ProviderLogo } from "./ProviderLogo";
import { providerShort } from "./shared";

/** Height of the app's sticky top bar: a filter row that sits under it counts as out of view */
const TOP_BAR = 72;

/** Class the loading box of a report section carries (LoadState); the height hold below waits for it to go away */
export const RADAR_LOADING_CLASS = "radar-loading";
/** A section that is loading: the loading box of LoadState, or a skeleton (those carry aria-busy) */
const LOADING_SELECTOR = `.${RADAR_LOADING_CLASS}, [aria-busy="true"]`;

export function PlatformDock({ anchorRef, value, onChange, providers, busy }: {
  /** the filter row at the top of the report; the dock shows when this is out of view */
  anchorRef: RefObject<HTMLElement>;
  value: PlatformChoice;
  onChange: (next: PlatformChoice) => void;
  providers?: readonly ProviderKey[] | null;
  /** the report is reloading after a change */
  busy?: boolean;
}) {
  const [away, setAway] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!window.matchMedia("(min-width: 768px)").matches) setOpen(false);
  }, []);

  useEffect(() => {
    const el = anchorRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      // a row that is not laid out at all (hidden page) is not "scrolled away"
      ([entry]) => setAway(!entry.isIntersecting && entry.boundingClientRect.height > 0),
      { rootMargin: `-${TOP_BAR}px 0px 0px 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [anchorRef]);

  if (!away) return null;
  const name = value === "all" ? "ทุก AI" : providerShort(value);
  return createPortal(
    <div className="fixed right-1 top-1/2 z-30 -translate-y-1/2 print:hidden">
      <div className="flex flex-col items-center gap-1 rounded-2xl border border-gray-200 bg-white/95 p-1 shadow-lg backdrop-blur">
        {open ? (
          <>
            <PlatformFilter
              orientation="column"
              value={value}
              onChange={onChange}
              providers={providers}
              label="เลือก AI platform ของทั้งรายงาน (แถบด้านขวา)"
              className="max-h-[min(60vh,26rem)]"
            />
            <button
              type="button"
              aria-label="ย่อแถบเลือก AI platform"
              title="ย่อแถบ"
              onClick={() => setOpen(false)}
              className="inline-flex h-7 w-10 items-center justify-center rounded-xl text-gray-500 hover:bg-brand-mist focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-expanded={false}
            aria-label={`เปิดแถบเลือก AI platform (ตอนนี้ดู ${name})`}
            title={`AI platform: ${name}`}
            onClick={() => setOpen(true)}
            className={`inline-flex h-10 w-10 items-center justify-center rounded-xl text-[11px] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${value === "all" ? "text-gray-600 hover:bg-brand-mist" : "bg-brand-mist text-brand-blue"}`}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : value === "all" ? "AI" : <ProviderLogo provider={value} size={18} title={name} />}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Keeps the report from collapsing while it reloads after `key` changes (the AI platform). Without it the sections turn
 * into one short loading box, the page gets shorter and the browser throws the reader back up — the opposite of what
 * the dock is for. The area keeps the height it had; the hold ends when no section is loading any more.
 * Returns the ref for the area and whether the hold is on.
 */
export function useHoldHeightWhileLoading(key: string): { ref: RefObject<HTMLDivElement>; busy: boolean } {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef(key);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    const el = ref.current;
    if (!el) return;
    // runs before the sections switch to their loading box, so this is the height of the report as the reader sees it
    el.style.minHeight = `${el.offsetHeight}px`;
    setBusy(true);
    let seen = false;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      observer.disconnect();
      window.clearTimeout(quick);
      window.clearTimeout(safety);
      el.style.minHeight = "";
      setBusy(false);
    };
    const check = () => {
      if (el.querySelector(LOADING_SELECTOR)) seen = true;
      else if (seen) end();
    };
    const observer = new MutationObserver(check);
    observer.observe(el, { childList: true, subtree: true });
    // nothing started loading: the answer was already in memory
    const quick = window.setTimeout(() => { check(); if (!seen) end(); }, 500);
    const safety = window.setTimeout(end, 20000);
    return end;
  }, [key]);
  return { ref, busy };
}
