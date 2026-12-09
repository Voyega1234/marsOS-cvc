"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MapPin, Search, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { LS_COST } from "@/lib/local-seo/config";
import type { CreateLocationBody, LocationDTO, PlaceCandidateDTO, PlaceSearchResponse } from "@/lib/local-seo/types";
import { DEFAULT_GRID, LocationGridFields } from "./LocationGridFields";
import { LocationKeywordInput } from "./LocationKeywordInput";
import { LS_API, api, errMsg, thb } from "./shared";

/** Two steps: find the shop on Google Maps (paid search, button only), then choose keywords and grid. Saving never starts a scan. */
export default function AddLocationDialog({ open, onOpenChange, providerReady }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  providerReady: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<PlaceCandidateDTO[] | null>(null);
  const [picked, setPicked] = useState<PlaceCandidateDTO | null>(null);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [gridSize, setGridSize] = useState<number>(DEFAULT_GRID.gridSize);
  const [radiusKm, setRadiusKm] = useState<number>(DEFAULT_GRID.radiusKm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCandidates(null);
    setPicked(null);
    setKeywords([]);
    setGridSize(DEFAULT_GRID.gridSize);
    setRadiusKm(DEFAULT_GRID.radiusKm);
  }, [open]);

  async function search() {
    const q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    try {
      const r = await api<PlaceSearchResponse>(`${LS_API}/places/search`, { method: "POST", json: { query: q } });
      setCandidates(r.candidates);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSearching(false);
    }
  }

  async function save() {
    if (!picked || keywords.length === 0) return;
    setSaving(true);
    try {
      const body: CreateLocationBody = { place: picked, keywords, gridSize, radiusKm };
      const r = await api<{ location: LocationDTO }>(`${LS_API}/locations`, { method: "POST", json: body });
      toast.success("เพิ่มร้านแล้ว ยังไม่ได้สแกน กดสแกนได้ที่หน้าร้าน");
      onOpenChange(false);
      router.push(`/local-seo/locations/${r.location.id}`);
    } catch (e) {
      toast.error(errMsg(e));
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!saving) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>เพิ่มร้าน</DialogTitle>
          <DialogDescription>
            {picked ? "ขั้นที่ 2 จาก 2: ตั้งค่าการสแกน" : `ขั้นที่ 1 จาก 2: ค้นหาร้านบน Google Maps (ค้นหาแต่ละครั้งคิดประมาณ ${thb(LS_COST.placeSearch)})`}
          </DialogDescription>
        </DialogHeader>

        {!picked ? (
          <div className="grid gap-3">
            <div className="flex gap-2">
              <Input
                value={query}
                autoFocus
                placeholder="ชื่อร้าน + พื้นที่ เช่น ชื่อร้าน สุขุมวิท"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void search(); } }}
              />
              <Button type="button" disabled={!providerReady || searching || !query.trim()} onClick={() => void search()}>
                {searching ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Search className="mr-1.5 h-4 w-4" />}
                ค้นหา
              </Button>
            </div>
            {!providerReady ? <p className="text-xs text-red-600 dark:text-red-300">เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO จึงค้นหาร้านไม่ได้</p> : null}
            {candidates && candidates.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">ไม่พบร้านที่ตรงกัน ลองใส่ชื่อร้านและพื้นที่ให้ชัดขึ้น</p> : null}
            {candidates && candidates.length > 0 ? (
              <ul className="grid max-h-80 gap-2 overflow-y-auto">
                {candidates.map((c) => (
                  <li key={c.placeId}>
                    <button
                      type="button"
                      onClick={() => setPicked(c)}
                      className="flex w-full items-start gap-3 rounded-2xl border border-input bg-white/80 p-3 text-left transition hover:border-brand-blue dark:bg-white/5"
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-blue" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-brand-navy">{c.title}</span>
                        {c.address ? <span className="block truncate text-xs text-gray-500">{c.address}</span> : null}
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-gray-500">
                          {c.category ? <span>{c.category}</span> : null}
                          {c.rating != null ? (
                            <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 text-amber-500" />{c.rating}{c.votesCount != null ? ` (${c.votesCount})` : ""}</span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="rounded-2xl bg-brand-mist/60 p-3">
              <div className="text-sm font-semibold text-brand-navy">{picked.title}</div>
              {picked.address ? <div className="text-xs text-gray-600 dark:text-gray-300">{picked.address}</div> : null}
              <button type="button" className="mt-1 text-xs text-brand-blue hover:underline" disabled={saving} onClick={() => setPicked(null)}>เลือกร้านอื่น</button>
            </div>
            <LocationKeywordInput id="add-loc-keywords" value={keywords} onChange={setKeywords} disabled={saving} />
            <LocationGridFields
              idPrefix="add-loc"
              gridSize={gridSize}
              radiusKm={radiusKm}
              keywordCount={keywords.length}
              onGridSize={setGridSize}
              onRadius={setRadiusKm}
              disabled={saving}
            />
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          {picked ? (
            <Button type="button" disabled={saving || keywords.length === 0} onClick={() => void save()}>
              {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              บันทึก
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
