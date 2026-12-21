import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shown where the picture will appear while it is being drawn: light sweeps across the frame and the icon pulses.
 * Give it a size with className. With an old picture behind it, the frame lets that picture show through.
 */
export default function ImageDrawing({ className, compact, over }: { className?: string; compact?: boolean; over?: boolean }) {
  return (
    <div
      role="status"
      className={cn(
        "relative flex flex-col items-center justify-center gap-2 overflow-hidden text-white",
        over ? "bg-black/60" : "bg-gradient-to-br from-violet-700 via-blue-700 to-sky-700",
        className,
      )}
    >
      <span aria-hidden className="animate-sweep-bar absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent" />
      <ImageIcon aria-hidden className={cn("relative animate-pulse motion-reduce:animate-none", compact ? "h-4 w-4" : "h-7 w-7")} />
      <span className={cn("relative", compact ? "sr-only" : "text-xs font-medium")}>กำลังสร้างรูป</span>
    </div>
  );
}
