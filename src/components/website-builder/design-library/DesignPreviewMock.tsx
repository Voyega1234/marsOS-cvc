import type { CSSProperties } from "react";
import { sanitizeCssColor, sanitizeFontFamily } from "@/lib/website-builder/design-md";
import type { DesignPreview } from "@/lib/website-builder/design-library-types";
import { cn } from "@/lib/utils";

/**
 * Drawing of a library style from its `preview` values only. This file is the one place where
 * data-driven colours and fonts go into inline styles; every value is passed through the
 * sanitizers first and falls back to a token class when it is rejected.
 */

function colorStyle(prop: "background" | "color" | "borderColor", value: string): CSSProperties | undefined {
  const c = sanitizeCssColor(value);
  return c ? { [prop]: c } : undefined;
}

function fontStyle(value: string): CSSProperties | undefined {
  const f = sanitizeFontFamily(value);
  return f ? { fontFamily: `${f}, ui-sans-serif, system-ui, sans-serif` } : undefined;
}

const MOCK_WIDTH_PX = 420;

/** A CSS length from the preview, scaled to a share of the mock's width. Rejects anything that is not a plain length. */
function scaledLength(value: string, fallbackCqw: number): string {
  const m = /^(\d{1,4}(?:\.\d+)?)(px|rem|em|%)?$/.exec(value.trim());
  if (!m) return `${fallbackCqw}cqw`;
  const n = Number(m[1]);
  const unit = m[2] ?? "px";
  if (unit === "%") return `${Math.min(n, 50)}%`;
  const px = unit === "px" ? n : n * 16;
  return `${Math.min((px / MOCK_WIDTH_PX) * 100, 50).toFixed(2)}cqw`;
}

export function DesignPreviewMock({ preview, name, className }: {
  preview: DesignPreview;
  name: string;
  className?: string;
}) {
  const radius = scaledLength(preview.radius, 1.6);
  const buttonRadius = scaledLength(preview.buttonRadius, 1.2);
  const heading = fontStyle(preview.headingFont);
  const body = fontStyle(preview.bodyFont);
  const palette = (preview.palette ?? []).slice(0, 8).filter((c) => sanitizeCssColor(c));

  return (
    <div
      aria-hidden
      className={cn("relative flex w-full flex-col overflow-hidden bg-white text-gray-900", className)}
      style={{
        aspectRatio: "16 / 10",
        containerType: "inline-size",
        ...colorStyle("background", preview.background),
        ...colorStyle("color", preview.text),
        ...body,
      }}
    >
      {/* top bar */}
      <div className="flex shrink-0 items-center" style={{ height: "8cqw", padding: "0 5cqw", gap: "2.4cqw" }}>
        <span
          className="block rounded-full bg-gray-400"
          style={{ width: "2.6cqw", height: "2.6cqw", ...colorStyle("background", preview.accent) }}
        />
        {[7, 6, 8].map((w, i) => (
          <span
            key={i}
            className="block rounded-full bg-gray-300"
            style={{ width: `${w}cqw`, height: "1cqw", ...colorStyle("background", preview.mutedText), opacity: 0.55 }}
          />
        ))}
        <span className="flex-1" />
        <span
          className="block bg-gray-800"
          style={{ width: "10cqw", height: "3.6cqw", borderRadius: buttonRadius, ...colorStyle("background", preview.accent) }}
        />
      </div>

      {/* hero */}
      <div className="shrink-0" style={{ padding: "3.5cqw 6cqw 0" }}>
        <div
          className="truncate font-bold"
          style={{ fontSize: "6.4cqw", lineHeight: 1.2, ...colorStyle("color", preview.text), ...heading }}
        >
          {name}
        </div>
        <div
          className="truncate text-gray-500"
          style={{ fontSize: "2.4cqw", lineHeight: 1.5, marginTop: "1.2cqw", ...colorStyle("color", preview.mutedText), ...body }}
        >
          A calm, clear starting point for your next site
        </div>
        <div
          className="inline-block bg-gray-800 text-white"
          style={{
            marginTop: "2.4cqw",
            padding: "1.2cqw 3.4cqw",
            fontSize: "2.4cqw",
            lineHeight: 1.3,
            fontWeight: 600,
            borderRadius: buttonRadius,
            ...colorStyle("background", preview.accent),
            ...colorStyle("color", preview.accentText),
            ...body,
          }}
        >
          Get started
        </div>
      </div>

      {/* cards */}
      <div className="min-h-0 flex-1" style={{ padding: "3.5cqw 6cqw 6cqw" }}>
        <div className="grid h-full grid-cols-3" style={{ gap: "2.4cqw" }}>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="overflow-hidden border border-gray-200 bg-gray-50"
              style={{
                borderWidth: "0.25cqw",
                borderStyle: "solid",
                borderRadius: radius,
                padding: "2cqw",
                ...colorStyle("background", preview.surface),
                ...colorStyle("borderColor", preview.border),
              }}
            >
              <span
                className="block rounded-full bg-gray-300"
                style={{ width: "55%", height: "1.2cqw", ...colorStyle("background", preview.text), opacity: 0.8 }}
              />
              <span
                className="mt-[1cqw] block rounded-full bg-gray-300"
                style={{ width: "80%", height: "0.9cqw", ...colorStyle("background", preview.mutedText), opacity: 0.5 }}
              />
              <span
                className="mt-[0.8cqw] block rounded-full bg-gray-300"
                style={{ width: "65%", height: "0.9cqw", ...colorStyle("background", preview.mutedText), opacity: 0.5 }}
              />
            </div>
          ))}
        </div>
      </div>

      {/* palette strip */}
      {palette.length > 0 ? (
        <div className="absolute inset-x-0 bottom-0 flex" style={{ height: "3cqw" }}>
          {palette.map((c, i) => (
            <span key={i} className="block flex-1" style={colorStyle("background", c)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Thumbnail image when the item has one, otherwise the drawn mock. */
export function DesignCover({ name, thumbnailAssetId, preview, className }: {
  name: string;
  thumbnailAssetId: string | null;
  preview: DesignPreview;
  className?: string;
}) {
  if (thumbnailAssetId) {
    return (
      <img
        src={`/api/website-builder/assets/${encodeURIComponent(thumbnailAssetId)}`}
        alt={name}
        loading="lazy"
        className={cn("block w-full object-cover", className)}
        style={{ aspectRatio: "16 / 10" }}
      />
    );
  }
  return <DesignPreviewMock preview={preview} name={name} className={className} />;
}

/** Round logo: the logo asset, else the first letter of the name on the accent colour. */
export function DesignLogo({ name, logoAssetId, preview, size = 40, className }: {
  name: string;
  logoAssetId: string | null;
  preview: DesignPreview;
  size?: number;
  className?: string;
}) {
  const box: CSSProperties = { width: size, height: size };
  if (logoAssetId) {
    return (
      <img
        src={`/api/website-builder/assets/${encodeURIComponent(logoAssetId)}`}
        alt=""
        loading="lazy"
        className={cn("shrink-0 rounded-full border border-gray-200 bg-white object-cover", className)}
        style={box}
      />
    );
  }
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span
      aria-hidden
      className={cn("flex shrink-0 items-center justify-center rounded-full bg-gray-800 font-semibold text-white", className)}
      style={{
        ...box,
        fontSize: Math.round(size * 0.42),
        ...colorStyle("background", preview.accent),
        ...colorStyle("color", preview.accentText),
      }}
    >
      {letter}
    </span>
  );
}

/** One colour swatch for the detail page; the value is sanitized before it is used. */
export function ColorSwatch({ value, className }: { value: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block rounded-lg border border-gray-200 bg-gray-100", className)}
      style={colorStyle("background", value)}
    />
  );
}
