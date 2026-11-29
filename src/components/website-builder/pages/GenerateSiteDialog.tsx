"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { GenerationPlan } from "@/lib/website-builder/generate-server";
import { api, errMsg } from "../shared";

const LAYOUT_LABEL: Record<string, { name: string; hint: string }> = {
  centred: { name: "จัดกลาง", hint: "หัวข้อและข้อความอยู่กึ่งกลาง โปร่ง อ่านง่าย" },
  split: { name: "แบ่งซ้ายขวา", hint: "ข้อความซ้าย รูปหรือส่วนเสริมขวา กระชับ" },
  bold: { name: "ตัวหนาเข้ม", hint: "พื้นเข้ม ตัวอักษรใหญ่หนา เน้นพลัง" },
};

type Mode = "append" | "replace";

export default function GenerateSiteDialog({ projectId, open, onOpenChange, onDone }: {
  projectId: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const [plan, setPlan] = useState<GenerationPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [layout, setLayout] = useState("");
  const [mode, setMode] = useState<Mode>("append");
  const [confirmText, setConfirmText] = useState("");
  const [useImages, setUseImages] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    setPlan(null);
    setMode("append");
    setConfirmText("");
    setUseImages(false);
    api<{ plan: GenerationPlan }>(`/api/website-builder/projects/${projectId}/generate`)
      .then((d) => {
        if (cancelled) return;
        setPlan(d.plan);
        setLayout(d.plan.layout);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(errMsg(e, "โหลดแผนการสร้างไม่สำเร็จ"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId]);

  const hasPages = (plan?.existingPageCount ?? 0) > 0;
  const replaceReady = mode !== "replace" || confirmText === "REPLACE";
  const canSubmit = Boolean(plan) && !plan?.locked && !busy && replaceReady;

  async function submit() {
    if (!plan || !canSubmit) return;
    setBusy(true);
    try {
      const d = await api<{ created: number; replaced: number }>(`/api/website-builder/projects/${projectId}/generate`, {
        method: "POST",
        json: {
          layout,
          mode: hasPages ? mode : "append",
          ...(hasPages && mode === "replace" ? { confirm: "REPLACE" } : {}),
          ...(useImages ? { imageAssetIds: plan.images.map((i) => i.id) } : {}),
        },
      });
      toast.success(`สร้างเว็บไซต์แล้ว ${d.created} หน้า`);
      onOpenChange(false);
      onDone();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>สร้างเว็บไซต์ทั้งเว็บ</DialogTitle>
          <DialogDescription>ระบบสร้างทุกหน้าให้ในครั้งเดียวจากข้อมูลบริษัทและสไตล์ของโปรเจกต์ ไม่ใช้ AI และไม่ส่งข้อมูลออกนอกระบบ</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลดแผน...</div>
        ) : loadError ? (
          <p className="py-4 text-sm text-red-600">{loadError}</p>
        ) : plan ? (
          <div className="grid gap-4">
            {plan.locked ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">โปรเจกต์นี้ถูกล็อกหรือเก็บแล้ว จึงสร้างหน้าไม่ได้</p> : null}

            <div>
              <p className="mb-1.5 text-[13px] font-medium text-brand-navy">หน้าที่จะถูกสร้าง ({plan.pages.length} หน้า)</p>
              <ul className="grid gap-1 rounded-xl border border-gray-200 bg-white/70 p-2 text-sm">
                {plan.pages.map((p) => (
                  <li key={p.key} className="flex items-center justify-between gap-2 px-1.5 py-0.5">
                    <span className="text-brand-navy">{p.title}</span>
                    <span className="font-mono text-xs text-gray-500">/{p.slug}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p className="mb-1.5 text-[13px] font-medium text-brand-navy">รูปแบบเลย์เอาต์</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {plan.layouts.map((key) => {
                  const info = LAYOUT_LABEL[key] ?? { name: key, hint: "" };
                  const active = layout === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setLayout(key)}
                      className={cn(
                        "rounded-2xl border px-3 py-2.5 text-left text-sm transition-colors",
                        active ? "border-brand-blue bg-brand-mist text-brand-navy" : "border-gray-200 bg-white/70 text-gray-600 hover:border-gray-300",
                      )}
                    >
                      <span className="block font-medium">{info.name}</span>
                      <span className="mt-0.5 block text-xs text-gray-500">{info.hint}</span>
                      {key === plan.layout ? <span className="mt-1 block text-xs text-brand-blue">แนะนำตามสไตล์</span> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {!plan.hasDesign ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
                ยังไม่ได้เลือกสไตล์ ระบบจะใช้สไตล์เริ่มต้น{" "}
                <Link href="/website-builder/design-library" className="font-medium underline">เลือกสไตล์ในคลังดีไซน์</Link>
              </p>
            ) : null}
            {!plan.hasProfile ? (
              <p className="text-xs text-gray-500">ยังไม่มีข้อมูลบริษัทของลูกค้า ข้อความในหน้าจะเป็นข้อความตั้งต้นให้แก้ภายหลัง</p>
            ) : null}
            <p className="text-xs text-gray-500">
              ฟอนต์และสีเปลี่ยนได้ภายหลังจากสไตล์ที่ใช้อยู่ ในหน้า{" "}
              <Link href="/website-builder/design-library" className="text-brand-blue underline">คลังดีไซน์</Link>
            </p>

            {plan.images.length > 0 ? (
              <label className="flex items-start gap-2 text-sm text-brand-navy">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={useImages} onChange={(e) => setUseImages(e.target.checked)} />
                <span>ใช้รูปที่อัปโหลดไว้ ({plan.images.length} รูป) ใส่ในหน้าที่เหมาะสม</span>
              </label>
            ) : null}

            {hasPages ? (
              <div className="grid gap-2 rounded-2xl border border-gray-200 bg-white/70 p-3">
                <p className="text-[13px] font-medium text-brand-navy">โปรเจกต์นี้มี {plan.existingPageCount} หน้าอยู่แล้ว</p>
                <label className="flex items-start gap-2 text-sm text-brand-navy">
                  <input type="radio" name="wb-gen-mode" className="mt-1 h-4 w-4" checked={mode === "append"} onChange={() => setMode("append")} />
                  <span>เพิ่มต่อจากหน้าที่มี<span className="block text-xs text-gray-500">เพิ่มเฉพาะหน้าที่ slug ยังไม่มี หน้าเดิมไม่ถูกแตะ</span></span>
                </label>
                <label className="flex items-start gap-2 text-sm text-brand-navy">
                  <input type="radio" name="wb-gen-mode" className="mt-1 h-4 w-4" checked={mode === "replace"} onChange={() => setMode("replace")} />
                  <span>แทนที่ทุกหน้า<span className="block text-xs text-red-600">ลบหน้าเดิมทั้งหมดพร้อมประวัติเวอร์ชัน กู้คืนไม่ได้</span></span>
                </label>
                {mode === "replace" ? (
                  <div className="grid gap-1.5">
                    <label htmlFor="wb-gen-confirm" className="text-xs text-gray-600">พิมพ์ REPLACE เพื่อยืนยันการแทนที่</label>
                    <Input id="wb-gen-confirm" value={confirmText} autoComplete="off" onChange={(e) => setConfirmText(e.target.value)} placeholder="REPLACE" />
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" variant={mode === "replace" && hasPages ? "destructive" : "default"} disabled={!canSubmit} onClick={submit}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
            {hasPages && mode === "replace" ? "แทนที่และสร้างเว็บไซต์" : "สร้างเว็บไซต์"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
