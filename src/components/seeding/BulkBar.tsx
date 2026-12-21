"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WORK_STATUSES, WORK_STATUS_LABEL, type WorkStatus } from "@/lib/seeding/types";

/** Acts on the ticked posts. Nothing here calls a paid route. */
export default function BulkBar({ count, onAssignee, onStatus, onClear }: {
  count: number;
  onAssignee: (name: string) => void;
  onStatus: (s: WorkStatus) => void;
  onClear: () => void;
}) {
  const [name, setName] = useState("");
  if (count === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-blue/30 bg-brand-mist/60 p-3 text-sm">
      <span className="font-medium text-brand-navy">ติ๊กแล้ว {count} โพสต์</span>
      <div className="flex items-center gap-1.5">
        <Input
          value={name}
          maxLength={80}
          placeholder="ชื่อผู้รับผิดชอบ"
          aria-label="ชื่อผู้รับผิดชอบ"
          className="h-9 w-40"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onAssignee(name.trim()); } }}
        />
        <Button type="button" size="sm" variant="outline" onClick={() => onAssignee(name.trim())}>
          {name.trim() ? "ตั้งผู้รับผิดชอบ" : "ล้างผู้รับผิดชอบ"}
        </Button>
      </div>
      <select
        aria-label="ตั้งสถานะ"
        value=""
        className="h-9 rounded-full border border-input bg-white/90 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        onChange={(e) => { if (e.target.value) onStatus(e.target.value as WorkStatus); }}
      >
        <option value="">ตั้งสถานะ…</option>
        {WORK_STATUSES.map((w) => <option key={w} value={w}>{WORK_STATUS_LABEL[w]}</option>)}
      </select>
      <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={onClear}>
        <X className="mr-1.5 h-4 w-4" />
        เอาติ๊กออก
      </Button>
    </div>
  );
}
