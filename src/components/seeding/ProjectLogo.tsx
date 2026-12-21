"use client";

import { useCallback, useState } from "react";
import { cn } from "@/lib/utils";
import { initials } from "./filters";
import { logoFit, SHOW_WHOLE, type LogoFit } from "./logoFit";
import { SD_API } from "./shared";

const SAMPLE = 32;

/** Looks at the loaded picture's own pixels. A picture that cannot be read is shown whole. */
function measure(img: HTMLImageElement): LogoFit {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SAMPLE;
    const ctx = canvas.getContext("2d");
    if (!ctx || !img.naturalWidth || !img.naturalHeight) return SHOW_WHOLE;
    ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
    return logoFit(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data, SAMPLE, img.naturalWidth / img.naturalHeight);
  } catch {
    return SHOW_WHOLE;
  }
}

/** The project's logo in a round frame, edge to edge when it has its own background colour, or the initials. Give it a size with className. */
export default function ProjectLogo({ name, logoId, src, className }: { name: string; logoId?: string | null; /** A picture that is not saved yet. */ src?: string | null; className?: string }) {
  const url = src ?? (logoId ? `${SD_API}/images/${logoId}` : null);
  const [broken, setBroken] = useState<string | null>(null);
  const [fit, setFit] = useState<LogoFit>(SHOW_WHOLE);
  // A cached picture can finish loading before React listens for it, so it is also measured when it is attached.
  const attach = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth) setFit(measure(img));
  }, []);
  if (url && broken !== url) {
    return (
      <span aria-hidden className={cn("force-light inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white", fit.fill ? "" : "border border-gray-200", className)} style={fit.background ? { backgroundColor: fit.background } : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={attach} src={url} alt="" className={cn("h-full w-full", fit.fill ? "object-cover" : "object-contain p-1.5")} onLoad={(e) => setFit(measure(e.currentTarget))} onError={() => setBroken(url)} />
      </span>
    );
  }
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-brand-blue text-sm font-semibold text-white", className)}>
      {initials(name) || "–"}
    </span>
  );
}
