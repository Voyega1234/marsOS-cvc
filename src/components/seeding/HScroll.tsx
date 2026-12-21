"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Give it one child, the wide thing (a table or a row of columns).
 * Wide content that scrolls sideways inside its own box instead of being squeezed. The bar is always drawn (macOS
 * hides it otherwise), and two buttons appear when something is out of view, for a mouse without a sideways wheel.
 */
export default function HScroll({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdge((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);

  useEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    const content = box.current?.firstElementChild;
    if (content) ro.observe(content);
    return () => ro.disconnect();
  }, [measure]);

  function step(dir: 1 | -1) {
    const el = box.current;
    if (el) el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.7), behavior: "smooth" });
  }

  return (
    <div className="min-w-0 max-w-full">
      {edge.left || edge.right ? (
        <div className="mb-1.5 flex items-center justify-end gap-1.5 text-xs text-gray-500">
          <span>เลื่อนซ้ายขวาเพื่อดูส่วนที่เหลือ</span>
          <Button type="button" size="sm" variant="outline" className="h-7 w-7 p-0" aria-label={`เลื่อน${label}ไปทางซ้าย`} disabled={!edge.left} onClick={() => step(-1)}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 w-7 p-0" aria-label={`เลื่อน${label}ไปทางขวา`} disabled={!edge.right} onClick={() => step(1)}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
      <div
        ref={box}
        role="region"
        aria-label={label}
        tabIndex={0}
        onScroll={measure}
        className={cn(
          "max-w-full overflow-auto overscroll-x-contain focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          "[&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-gray-100",
          "[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-300 hover:[&::-webkit-scrollbar-thumb]:bg-gray-400",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
