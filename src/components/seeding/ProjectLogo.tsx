"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { initials } from "./filters";
import { SD_API } from "./shared";

/** The project's logo in a round white frame (logos are drawn for white), or its initials. Give it a size with className. */
export default function ProjectLogo({ name, logoId, src, className }: { name: string; logoId?: string | null; /** A picture that is not saved yet. */ src?: string | null; className?: string }) {
  const url = src ?? (logoId ? `${SD_API}/images/${logoId}` : null);
  const [broken, setBroken] = useState<string | null>(null);
  if (url && broken !== url) {
    return (
      <span aria-hidden className={cn("force-light inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-gray-200 bg-white", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="h-full w-full object-contain p-1.5" onError={() => setBroken(url)} />
      </span>
    );
  }
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-brand-blue text-sm font-semibold text-white", className)}>
      {initials(name) || "–"}
    </span>
  );
}
