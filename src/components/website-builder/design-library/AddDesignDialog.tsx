"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DESIGN_IMPORT_LIMITS } from "@/lib/website-builder/design-library-types";
import type { DesignLibraryDetail } from "@/lib/website-builder/design-library-types";
import { apiJson, errorText } from "./api";

const RIGHTS: { value: string; label: string }[] = [
  { value: "owned", label: "เป็นเจ้าของเอง (owned)" },
  { value: "licensed", label: "มีสิทธิ์ใช้งาน (licensed)" },
  { value: "reference-only", label: "ใช้อ้างอิงเท่านั้น (reference-only)" },
  { value: "unknown", label: "ไม่ทราบ (unknown)" },
];

const SELECT_CLASS =
  "h-10 w-full rounded-xl border border-input bg-white/90 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function AddDesignDialog({ open, onOpenChange }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>เพิ่ม DESIGN.md</DialogTitle>
          <DialogDescription>วางเนื้อหาหรือเลือกไฟล์ .md แล้วบันทึกเป็นต้นแบบใหม่</DialogDescription>
        </DialogHeader>
        {open ? <AddDesignForm onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AddDesignForm({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [usageRights, setUsageRights] = useState("unknown");
  const [usageNotes, setUsageNotes] = useState("");
  const [designMd, setDesignMd] = useState("");
  const [fileName, setFileName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const max = DESIGN_IMPORT_LIMITS.maxDocumentBytes;

  async function onPickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > max) {
      setError(`ไฟล์ใหญ่เกิน ${max.toLocaleString("en-US")} bytes`);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    try {
      const text = await file.text();
      setDesignMd(text);
      setFileName(file.name);
    } catch {
      setError("อ่านไฟล์ไม่สำเร็จ");
    }
  }

  async function submit() {
    setError(null);
    if (!name.trim()) return setError("กรอกชื่อ");
    if (!category.trim()) return setError("กรอกหมวดหมู่");
    if (sourceUrl.trim() && !sourceUrl.trim().startsWith("https://")) return setError("ลิงก์ต้นทางต้องขึ้นต้นด้วย https://");
    if (!designMd.trim()) return setError("วางเนื้อหา DESIGN.md หรือเลือกไฟล์");
    if (new TextEncoder().encode(designMd).length > max) return setError(`เนื้อหาใหญ่เกิน ${max.toLocaleString("en-US")} bytes`);
    setBusy(true);
    try {
      const created = await apiJson<DesignLibraryDetail>("/api/website-builder/design-library", {
        method: "POST",
        json: {
          name: name.trim(),
          category: category.trim(),
          description: description.trim() || undefined,
          sourceUrl: sourceUrl.trim() || undefined,
          usageRights,
          usageNotes: usageNotes.trim() || undefined,
          designMd,
        },
      });
      onClose();
      router.push(`/website-builder/design-library/${encodeURIComponent(created.id)}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="dl-name">ชื่อ</Label>
          <Input id="dl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dl-cat">หมวดหมู่</Label>
          <Input id="dl-cat" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={80} placeholder="เช่น SaaS, Fintech" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="dl-desc">คำอธิบายสั้น (ไม่บังคับ)</Label>
        <Input id="dl-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="dl-url">ลิงก์ต้นทาง (ไม่บังคับ, https)</Label>
          <Input id="dl-url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://" inputMode="url" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dl-rights">สิทธิ์การใช้งาน</Label>
          <select id="dl-rights" value={usageRights} onChange={(e) => setUsageRights(e.target.value)} className={SELECT_CLASS}>
            {RIGHTS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="dl-notes">หมายเหตุสิทธิ์ (ไม่บังคับ)</Label>
        <Textarea id="dl-notes" value={usageNotes} onChange={(e) => setUsageNotes(e.target.value)} rows={2} maxLength={1000} />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="dl-md">เนื้อหา DESIGN.md</Label>
          <div className="flex items-center gap-2">
            {fileName ? <span className="max-w-[160px] truncate text-xs text-gray-500">{fileName}</span> : null}
            <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              เลือกไฟล์ .md
            </Button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".md,text/markdown,text/plain"
            className="hidden"
            onChange={(e) => onPickFile(e.target.files?.[0])}
          />
        </div>
        <Textarea
          id="dl-md"
          value={designMd}
          onChange={(e) => {
            setDesignMd(e.target.value);
            setFileName("");
          }}
          rows={10}
          className="font-mono text-xs"
          placeholder="# DESIGN.md"
          spellCheck={false}
        />
        <p className="text-xs text-gray-500">สูงสุด {max.toLocaleString("en-US")} bytes</p>
      </div>
      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>ยกเลิก</Button>
        <Button type="button" onClick={submit} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          บันทึก
        </Button>
      </div>
    </div>
  );
}
