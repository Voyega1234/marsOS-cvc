"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** File picker button plus a drag-and-drop area. Hands the chosen files to `onFiles`; checks belong to the caller. */
export default function DropZone({ accept, multiple, disabled, busy, buttonLabel, hint, onFiles }: {
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  busy?: boolean;
  buttonLabel: string;
  hint: string;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const off = Boolean(disabled || busy);

  function take(list: FileList | null) {
    if (!list || list.length === 0) return;
    onFiles(Array.from(list));
  }

  return (
    <div
      onDragOver={(e) => { if (!off) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!off) take(e.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-start gap-2 rounded-2xl border border-dashed p-3 sm:flex-row sm:items-center",
        over ? "border-brand-blue bg-brand-mist" : "border-gray-300 bg-white/50",
        off && "opacity-60",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        disabled={off}
        aria-label={buttonLabel}
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      <Button type="button" variant="outline" disabled={off} onClick={() => inputRef.current?.click()}>
        <Upload className="mr-1.5 h-4 w-4" />
        {buttonLabel}
      </Button>
      <p className="text-xs text-gray-500">{hint}</p>
    </div>
  );
}
