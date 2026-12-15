"use client";

/**
 * Website Monitor: help for a table heading. Rest the pointer on the heading (or focus it with Tab) to read
 * what the column is and what its numbers or labels mean. The texts live in column-help.ts and are written
 * by us, never by an API.
 */
import type { ReactElement, ReactNode } from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";

const HOVER_DELAY_MS = 150;

/** Dotted underline that marks a heading as having help. */
export const HELP_UNDERLINE = "underline decoration-gray-300 decoration-dotted underline-offset-4";

export function HeadHelp({ help, children, align = "center", asChild = false }: {
  /** No text = the heading is rendered as it is, with no tooltip. */
  help?: string;
  children: ReactNode;
  align?: "start" | "center" | "end";
  /** The child is already a focusable element (a sort button): use it as the trigger instead of wrapping it. */
  asChild?: boolean;
}) {
  if (!help) return <>{children}</>;
  return (
    <TooltipPrimitive.Provider delayDuration={HOVER_DELAY_MS} skipDelayDuration={0}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          {asChild ? (
            (children as ReactElement)
          ) : (
            <span
              tabIndex={0}
              className={cn("cursor-help rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-blue", HELP_UNDERLINE)}
            >
              {children}
            </span>
          )}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side="top"
            align={align}
            sideOffset={6}
            collisionPadding={12}
            className="z-[100] max-w-xs whitespace-normal rounded-xl border bg-popover px-3 py-2.5 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-popover-foreground shadow-lg"
          >
            {help}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
