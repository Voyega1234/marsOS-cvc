"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Palette, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import type { VariantDto } from "@/lib/website-builder/ai/api-types";
import { ConfirmDialog } from "../shared";
import { notifyProgress } from "../ProjectFlowFrame";
import { fetchVariants, runDesignDirection, selectVariant } from "./ai-api";
import { aiErrorMessage, directionCards, hasReplaceableDirections, type AiErrorLike } from "./ai-logic";
import AiCostNotice from "./AiCostNotice";

function PreviewStrip({ v }: { v: VariantDto }) {
  const p = v.preview;
  if (!p) return <p className="text-xs text-gray-500">ไม่มีตัวอย่างสี (สไตล์ในคลังถูกลบไปแล้ว)</p>;
  const colors = p.palette.length > 0 ? p.palette : [p.background, p.surface, p.accent, p.text];
  return (
    <div className="grid gap-1">
      <div className="flex gap-1" aria-hidden>
        {colors.slice(0, 8).map((c, i) => (
          <span key={`${c}-${i}`} className="h-5 w-5 rounded-md border border-input" style={{ backgroundColor: c }} />
        ))}
      </div>
      <p className="text-xs text-gray-500">ฟอนต์: {p.headingFont} / {p.bodyFont}</p>
    </div>
  );
}

export default function DesignDirectionPanel({ projectId, disabled }: { projectId: string; disabled: boolean }) {
  const [variants, setVariants] = useState<VariantDto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetchVariants(projectId);
      setVariants(d.variants);
      setLoadError(null);
    } catch (e) {
      setLoadError(aiErrorMessage(e as AiErrorLike));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run() {
    setConfirmOpen(false);
    setBusy(true);
    try {
      await runDesignDirection(projectId);
      await load();
      toast.success("AI เสนอแนวทางดีไซน์เสร็จแล้ว");
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setBusy(false);
    }
  }

  function start() {
    if (variants && hasReplaceableDirections(variants)) setConfirmOpen(true);
    else void run();
  }

  async function choose(v: VariantDto) {
    setSelecting(v.id);
    try {
      const r = await selectVariant(projectId, v.id);
      toast.success(`ใช้แนวทาง "${r.libraryName ?? v.name}" แล้ว`);
      await load();
      notifyProgress();
    } catch (e) {
      toast.error(aiErrorMessage(e as AiErrorLike));
    } finally {
      setSelecting(null);
    }
  }

  const cards = variants ? directionCards(variants) : [];

  return (
    <div className="grid gap-3">
      <p className="text-[13px] text-gray-600">AI เลือกสไตล์จากคลังดีไซน์ที่เหมาะกับธุรกิจและเสนอเป็นแนวทางให้เลือก การเลือกแนวทางจะเปลี่ยนดีไซน์ของโปรเจกต์</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={disabled || busy || selecting !== null} onClick={start}>
          {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}ให้ AI เสนอแนวทางดีไซน์
        </Button>
        <AiCostNotice />
      </div>

      {loadError ? <p className="text-[13px] text-red-600">{loadError}</p> : null}
      {variants === null && !loadError ? (
        <p className="inline-flex items-center text-[13px] text-gray-500"><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />กำลังโหลด…</p>
      ) : null}
      {variants !== null && cards.length === 0 ? <p className="text-[13px] text-gray-500">ยังไม่มีแนวทางที่ AI เสนอ</p> : null}

      <ul className="grid gap-2 md:grid-cols-2">
        {cards.map((v) => (
          <li key={v.id} className="grid content-start gap-2 rounded-xl border border-input bg-white/70 p-3 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <Palette className="h-4 w-4 text-gray-500" aria-hidden />
              <span className="font-semibold text-brand-navy">{v.name}</span>
              {v.active ? <Chip tone="ok" dot>กำลังใช้งาน</Chip> : v.selected ? <Chip tone="info">เคยเลือกแล้ว</Chip> : null}
              {v.score !== null ? <Chip tone="muted">คะแนน {v.score}</Chip> : null}
            </div>
            <p className="break-words text-gray-600">{v.reason}</p>
            <PreviewStrip v={v} />
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="outline" disabled={disabled || busy || selecting !== null || v.active} onClick={() => void choose(v)}>
                {selecting === v.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}ใช้แนวทางนี้
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="ให้ AI เสนอแนวทางใหม่?"
        description="แนวทางที่ AI เคยเสนอและยังไม่ได้เลือกจะถูกลบและแทนที่ด้วยชุดใหม่ แนวทางที่เลือกไว้แล้วจะไม่ถูกลบ และการเรียก AI มีค่าใช้จ่าย"
        confirmLabel="เสนอแนวทางใหม่"
        busy={busy}
        onConfirm={() => void run()}
      />
    </div>
  );
}
