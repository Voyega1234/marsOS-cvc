/**
 * The contract between the parts of the visual editor (shell, canvas, layers, inspector, palette).
 * Types only, no runtime code besides the device table.
 */
import type { WbDocument, WbNode } from "@/lib/website-builder/tree/types";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";
import type { ResolvedDesignSystem } from "@/lib/website-builder/elementor/types";

export type Device = "desktop" | "tablet" | "mobile";

/** Canvas widths, the same three the visual QA measures. */
export const DEVICE_WIDTH: Record<Device, number> = { desktop: 1440, tablet: 768, mobile: 390 };
export const DEVICE_LABEL: Record<Device, string> = { desktop: "เดสก์ท็อป", tablet: "แท็บเล็ต", mobile: "มือถือ" };

export interface EditorAsset {
  id: string;
  name: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  /** Same-origin URL of the file, session required. */
  url: string;
}

export interface EditorPageRef {
  id: string;
  title: string;
  slug: string;
  isHome: boolean;
}

/** GET /api/website-builder/projects/[id]/render-context */
export interface EditorRenderContext {
  ds: ResolvedDesignSystem;
  /** Every token id the project's design system defines, e.g. "color.primary", "type.h1", "space.section". */
  tokenIds: string[];
  assets: EditorAsset[];
  pages: EditorPageRef[];
  /** True when the project is locked after client approval: nothing may be edited. */
  locked: boolean;
}

/** Sends operations to the editor state: applied at once on screen, then saved in order. */
export type EmitOps = (ops: PatchOp[], reason?: string) => void;

export interface InspectorProps {
  doc: WbDocument;
  /** The selected node. Every op that targets it must carry `expectHash: node.h`. */
  node: WbNode;
  /** Desktop edits write the base value; tablet and mobile write under `responsive.<device>.` for fields marked `r`. */
  device: Device;
  ctx: EditorRenderContext;
  disabled: boolean;
  onOps: EmitOps;
  /** Call after an upload so the shell reloads `ctx.assets`. */
  onAssetsChanged: () => void;
}

export interface AddPaletteProps {
  doc: WbDocument;
  /** New nodes go inside the selected container, or after the selected widget, or at the end of the page. */
  selectedId: string | null;
  ctx: EditorRenderContext;
  disabled: boolean;
  onOps: EmitOps;
}
