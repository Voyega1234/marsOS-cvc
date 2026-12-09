"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { LocationDTO, UpdateLocationBody } from "@/lib/local-seo/types";
import { LocationGridFields } from "./LocationGridFields";
import { LocationKeywordInput } from "./LocationKeywordInput";
import { Field, LS_API, api, errMsg } from "./shared";

export default function EditLocationDialog({ open, onOpenChange, location, onSaved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  location: LocationDTO;
  onSaved: () => void;
}) {
  const [name, setName] = useState(location.name);
  const [gridSize, setGridSize] = useState(location.gridSize);
  const [radiusKm, setRadiusKm] = useState(location.radiusKm);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(location.name);
    setGridSize(location.gridSize);
    setRadiusKm(location.radiusKm);
    setKeywords(location.keywords.filter((k) => k.active).map((k) => k.keyword));
  }, [open, location]);

  async function save() {
    setBusy(true);
    try {
      const body: UpdateLocationBody = { name: name.trim(), gridSize, radiusKm, keywords };
      await api(`${LS_API}/locations/${location.id}`, { method: "PATCH", json: body });
      toast.success("บันทึกแล้ว");
      onSaved();
      onOpenChange(false);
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
          <DialogTitle>แก้ไขร้าน</DialogTitle>
          <DialogDescription>การเปลี่ยนตารางหรือคำค้นหามีผลกับการสแกนครั้งต่อไป ผลสแกนเดิมไม่เปลี่ยน</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="ชื่อร้าน" htmlFor="edit-loc-name">
            <Input id="edit-loc-name" value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
          </Field>
          <LocationKeywordInput id="edit-loc-keywords" value={keywords} onChange={setKeywords} disabled={busy} />
          <LocationGridFields
            idPrefix="edit-loc"
            gridSize={gridSize}
            radiusKm={radiusKm}
            keywordCount={keywords.length}
            onGridSize={setGridSize}
            onRadius={setRadiusKm}
            disabled={busy}
          />
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button type="button" disabled={busy || !name.trim() || keywords.length === 0} onClick={() => void save()}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            บันทึก
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
