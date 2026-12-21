import { cn } from "@/lib/utils";

export function LoadingSpinner({ className }: { className?: string }) {
  return (
    <div className={cn("h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin", className)} />
  );
}
