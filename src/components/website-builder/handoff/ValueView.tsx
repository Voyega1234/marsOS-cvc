import { asColor, formatValue } from "./handoff-logic";

/** A value from a Figma change: text as is, objects as short JSON, colours with a small swatch. */
export function ValueView({ value, className }: { value: unknown; className?: string }) {
  const color = asColor(value);
  return (
    <span className={`inline-flex min-w-0 items-center gap-1 align-middle ${className ?? ""}`}>
      {color ? (
        <span
          aria-hidden
          className="inline-block h-3.5 w-3.5 shrink-0 rounded border border-black/20"
          style={{ backgroundColor: color }}
        />
      ) : null}
      <span className="break-all font-mono text-[12px]">{formatValue(value)}</span>
    </span>
  );
}
