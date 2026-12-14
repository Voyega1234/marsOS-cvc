"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

export interface SectionNavItem {
  id: string;
  label: string;
}

/** Smooth scroll to a section of the report (sections carry scroll-mt so the sticky bar does not cover the heading). */
export function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Sticky bar of anchors to the sections of the report. Scrolls sideways on a phone. */
export default function SectionNav({ items }: { items: SectionNavItem[] }) {
  const [active, setActive] = useState(items[0]?.id ?? "");
  const key = items.map((i) => i.id).join("|");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const els = key.split("|").map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const first = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (first) setActive(first.target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    els.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [key]);

  return (
    <nav
      aria-label="ไปยังส่วนของรายงาน"
      className="sticky top-0 z-20 rounded-2xl border border-white/80 bg-white/70 px-2 py-1.5 shadow-sm backdrop-blur-xl"
    >
      <ul className="flex gap-1 overflow-x-auto">
        {items.map((it) => (
          <li key={it.id} className="shrink-0">
            <button
              type="button"
              aria-current={active === it.id ? "true" : undefined}
              onClick={() => { setActive(it.id); scrollToSection(it.id); }}
              className={cn(
                "whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                active === it.id ? "bg-brand-blue text-white" : "text-gray-600 hover:bg-brand-mist",
              )}
            >
              {it.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
