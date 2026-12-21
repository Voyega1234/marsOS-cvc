import type { Platform } from "@/lib/seeding/types";

/** Full class names so Tailwind keeps them. 600-800 shades with white text read the same in dark mode. */
export const PLATFORM_BG: Record<Platform, string> = {
  pantip: "bg-violet-700",
  facebook: "bg-blue-700",
  tiktok: "bg-pink-700",
  youtube: "bg-red-700",
  lemon8: "bg-lime-700",
  reddit: "bg-orange-700",
  instagram: "bg-fuchsia-700",
  x: "bg-slate-800",
  threads: "bg-zinc-800",
  web: "bg-gray-700",
};
