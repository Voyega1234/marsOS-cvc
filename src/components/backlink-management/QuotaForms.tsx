"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  QUOTA_STATUS_IN_PROCESS,
  type QuotaPackageInput,
  type QuotaPackageView,
  type QuotaReservationInput,
  type QuotaSlotView,
  type QuotaSourceView,
  type QuotaView,
  type QuotaWriteResult,
} from "@/lib/backlink-management/quota-types";
import { OverwriteCancelled, quotaWarningToast, quotaWrite, useOverwriteConfirm } from "./QuotaOverwriteConfirm";
import SearchSelect from "./SearchSelect";
import { api, selectCls, type Meta } from "./shared";

const BASE = "/api/backlink-management/quota";

function report(r: QuotaWriteResult, onDone: (v: QuotaView) => void) {
  if (r.warning) quotaWarningToast(r.warning, r.warningLink, 4000);
  onDone(r.view);
}

/** จองช่อง (slot ว่าง) หรือแก้การจองเดิม (reservation ไม่ว่าง) */
export function ReserveDialog({ open, onOpenChange, meta, view, pkg, slot, onDone }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  meta: Meta | null;
  view: QuotaView;
  pkg: QuotaPackageView | null;
  /** ช่องที่เลือก: ว่าง = จองช่องนี้; มีการจอง = แก้การจอง; ไม่ส่ง = จองช่องว่างช่องแรก */
  slot?: QuotaSlotView | null;
  onDone: (v: QuotaView) => void;
}) {
  const editing = slot?.reservation ?? null;
  const [reservedById, setReservedById] = useState("");
  const [website, setWebsite] = useState("");
  const [projectId, setProjectId] = useState("");
  const [client, setClient] = useState("");
  const [clientTouched, setClientTouched] = useState(false);
  const [status, setStatus] = useState(QUOTA_STATUS_IN_PROCESS);
  const [remark, setRemark] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const overwrite = useOverwriteConfirm();

  useEffect(() => {
    if (!open) return;
    setReservedById(editing?.reservedById ?? meta?.me.id ?? "");
    setWebsite(editing?.website ?? "");
    setProjectId(editing?.projectId ?? "");
    setClient(slot?.client ?? "");
    setClientTouched(false);
    setStatus(slot?.status || QUOTA_STATUS_IN_PROCESS);
    setRemark(slot?.remark ?? "");
    setNote(editing?.note ?? "");
  }, [open, editing, slot, meta?.me.id]);

  const userOptions = useMemo(() => (meta?.users ?? []).map((u) => ({ value: u.id, label: u.name || u.email, hint: u.email })), [meta]);
  const projectOptions = useMemo(
    () => (meta?.projects ?? []).map((p) => ({ value: p.id, label: p.name, hint: p.clientName, keywords: p.clientName })),
    [meta],
  );

  function pickProject(id: string) {
    setProjectId(id);
    if (!clientTouched && !editing) {
      const p = meta?.projects.find((x) => x.id === id);
      setClient(p ? p.clientName || p.name : "");
    }
  }

  const websites = pkg?.websites ?? [];

  async function submit() {
    if (!pkg) return;
    if (!reservedById) return toast.error("เลือกผู้จอง");
    setBusy(true);
    try {
      let r: QuotaWriteResult;
      if (editing) {
        r = await api<QuotaWriteResult>(`${BASE}/reservations/${editing.id}`, {
          method: "PATCH",
          json: { reservedById, website, projectId, note },
        });
      } else {
        if (!client.trim()) { setBusy(false); return toast.error("กรอก Clients"); }
        const body: QuotaReservationInput = {
          packageId: pkg.id,
          ...(slot ? { slotIndex: slot.index } : {}),
          reservedById,
          website,
          projectId,
          client: client.trim(),
          status: status.trim() || QUOTA_STATUS_IN_PROCESS,
          remark,
          note,
        };
        r = await quotaWrite<QuotaWriteResult>(`${BASE}/reservations`, { method: "POST", json: { ...body } }, overwrite.ask);
      }
      toast.success(editing ? "แก้การจองแล้ว" : "จองแล้ว");
      report(r, onDone);
      onOpenChange(false);
    } catch (e) {
      // กด Cancel ใน popup เขียนทับ = ยังไม่ได้เขียนอะไร ฟอร์มเปิดค้างไว้ให้แก้ต่อ
      if (!(e instanceof OverwriteCancelled)) toast.error(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  const label = pkg ? pkg.vendorName || pkg.websites[0] || pkg.type || "แพ็กเกจ" : "";

  return (
    <>
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "แก้การจอง" : slot ? `จองช่อง #${slot.index + 1}` : "จองโควต้า"}</DialogTitle>
          <DialogDescription>
            {label}
            {!editing ? " — ระบบจะเขียน Clients / Status / REMARK ลงช่องว่างถัดไปของแพ็กเกจในชีท" : " — แก้ได้เฉพาะข้อมูลฝั่งระบบ (ไม่เขียนลงชีท)"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div>
            <Label>ผู้จอง *</Label>
            <SearchSelect value={reservedById} onChange={setReservedById} options={userOptions} placeholder="เลือกผู้จอง" ariaLabel="ผู้จอง" />
          </div>
          <div>
            <Label>เว็บ</Label>
            {websites.length > 0 ? (
              <select className={selectCls} value={website} onChange={(e) => setWebsite(e.target.value)}>
                <option value="">ไม่ระบุ</option>
                {websites.map((w) => <option key={w} value={w}>{w}</option>)}
                {website && !websites.includes(website) ? <option value={website}>{website}</option> : null}
              </select>
            ) : (
              <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="เว็บที่จะลง (พิมพ์เอง)" />
            )}
          </div>
          <div>
            <Label>โปรเจกต์</Label>
            <SearchSelect value={projectId} onChange={pickProject} options={projectOptions} emptyLabel="ไม่ระบุ" ariaLabel="โปรเจกต์" />
          </div>
          {!editing ? (
            <>
              <div>
                <Label>Clients *</Label>
                <Input list="quota-client-options" value={client} onChange={(e) => { setClient(e.target.value); setClientTouched(true); }} />
                <datalist id="quota-client-options">{view.clientOptions.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
              <div>
                <Label>Status</Label>
                <Input list="quota-status-options" value={status} onChange={(e) => setStatus(e.target.value)} />
                <datalist id="quota-status-options">{view.statusOptions.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
              <div>
                <Label>REMARK</Label>
                <Input value={remark} onChange={(e) => setRemark(e.target.value)} />
              </div>
            </>
          ) : null}
          <div>
            <Label>บันทึกภายใน</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-1 text-xs text-gray-500">เก็บในระบบเท่านั้น ไม่เขียนลงชีท</p>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>ยกเลิก</Button>
          <Button onClick={submit} disabled={busy || !pkg}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}{editing ? "บันทึก" : "จอง"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {overwrite.dialog}
    </>
  );
}

/** แถว URL ของ vendor ตอนเพิ่มแพ็กเกจ: 1 แถว = 1 ก้อนในชีท */
type UrlRow = { key: number; url: string; units: string; price: string };

/** เพิ่ม / แก้แพ็กเกจ (ครบ 6 ช่องของชีท) */
export function PackageDialog({ open, onOpenChange, sources, pkg, typeOptions = [], vendorOptions = [], onDone }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sources: QuotaSourceView[];
  /** Type ที่เคยใช้ในชีท (ไว้เลือก) */
  typeOptions?: string[];
  /** ชื่อ vendor ที่เคยใช้ในชีท (ไว้เลือกตอนเพิ่มแพ็กเกจ) */
  vendorOptions?: string[];
  /** null = สร้างใหม่ */
  pkg: QuotaPackageView | null;
  onDone: (v: QuotaView) => void;
}) {
  const [sourceId, setSourceId] = useState("");
  const [tabTitle, setTabTitle] = useState("");
  const [type, setType] = useState("");
  const [websiteText, setWebsiteText] = useState("");
  const [siteUrl, setSiteUrl] = useState("");
  const [priceText, setPriceText] = useState("");
  const [units, setUnits] = useState("");
  const [startDate, setStartDate] = useState("");
  const [expireDate, setExpireDate] = useState("");
  const rowSeq = useRef(0);
  const newRow = (): UrlRow => ({ key: ++rowSeq.current, url: "", units: "", price: "" });
  const [rows, setRows] = useState<UrlRow[]>(() => [newRow()]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const overwrite = useOverwriteConfirm();

  useEffect(() => {
    if (!open) return;
    const src = pkg ? sources.find((s) => s.id === pkg.sourceId) : sources[0];
    setSourceId(pkg?.sourceId ?? src?.id ?? "");
    setTabTitle(pkg?.tabTitle ?? src?.tabs[0] ?? "");
    setType(pkg?.type ?? "");
    setWebsiteText(pkg?.websiteText ?? "");
    setSiteUrl(pkg?.siteUrl ?? "");
    setRows([newRow()]);
    setProgress(null);
    setPriceText(pkg?.priceText ?? "");
    setUnits(pkg?.units != null ? String(pkg.units) : "");
    setStartDate(pkg?.startDate ?? "");
    setExpireDate(pkg?.expireDate ?? "");
    // รีเซ็ตฟอร์มเฉพาะตอนเปิด / เปลี่ยนแพ็กเกจ — ข้อมูลโหลดใหม่ระหว่างพิมพ์ต้องไม่ล้างสิ่งที่พิมพ์ค้างไว้
  }, [open, pkg?.id]);

  // dropdown ของช่อง Type ในชีท (Data validation) — strict = ชีทปฏิเสธค่านอกรายการ
  const [sheetTypes, setSheetTypes] = useState<{ options: string[]; strict: boolean } | null>(null);
  useEffect(() => {
    if (!open) return;
    setSheetTypes(null);
    const url = pkg
      ? `${BASE}/packages/${pkg.id}/options`
      : sourceId && tabTitle
        ? `${BASE}/packages/new/options?sourceId=${encodeURIComponent(sourceId)}&tabTitle=${encodeURIComponent(tabTitle)}`
        : null;
    if (!url) return;
    let alive = true;
    api<{ type: { options: string[]; strict: boolean } | null }>(url)
      .then((r) => { if (alive) setSheetTypes(r.type && r.type.options.length ? r.type : null); })
      .catch(() => { /* อ่านไม่ได้ = พิมพ์เองได้ตามเดิม */ });
    return () => { alive = false; };
  }, [open, pkg?.id, sourceId, tabTitle]);

  const typeChoices = useMemo(() => {
    const seen = new Set<string>();
    return [...(sheetTypes?.options ?? []), ...typeOptions].filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
  }, [sheetTypes, typeOptions]);
  const typeOutsideList = !!sheetTypes?.strict && type.trim() !== "" && !sheetTypes.options.includes(type.trim());

  const tabs = sources.find((s) => s.id === sourceId)?.tabs ?? [];

  function changeSource(id: string) {
    setSourceId(id);
    setTabTitle(sources.find((s) => s.id === id)?.tabs[0] ?? "");
  }

  const splitUrlColumn = !!pkg?.hasSiteUrlColumn;
  const updateRow = (key: number, patch: Partial<UrlRow>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  /**
   * เพิ่มแพ็กเกจใหม่ — vendor เดียวหลาย URL ส่งเป็นคำสั่งเดียว (sites) ให้เซิร์ฟเวอร์เขียนเป็นกลุ่มเดียวในชีท:
   * ชื่อ vendor ช่องเดียวรวมเซลล์คลุมทุกเว็บ ส่วน Website / ราคา / Unit แยกของแต่ละเว็บ.
   * แท็บที่ไม่มีคอลัมน์ Vendor กับ Website แยกกัน (เซิร์ฟเวอร์ตอบ groupUnsupported โดยยังไม่เขียนอะไร) ถอยไปส่งทีละแถว
   */
  async function submitCreate() {
    if (!sourceId || !tabTitle) return toast.error("เลือกชีทและแท็บ");
    if (typeOutsideList) return toast.error("Type นี้ไม่อยู่ใน dropdown ของชีท — เลือกจากรายการ หรือเพิ่มตัวเลือกในชีทก่อน");
    const list = rows.map((r) => ({ ...r, url: r.url.trim(), n: r.units.trim() === "" ? null : Number(r.units) }));
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const at = list.length > 1 ? ` (แถวที่ ${i + 1})` : "";
      if (list.length > 1 && !r.url) return toast.error(`กรอก URL${at}`);
      if (r.n === null) return toast.error(`กรอก Unit${at}`);
      if (!Number.isInteger(r.n) || r.n < 1) return toast.error(`Unit ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป${at}`);
    }
    if (list.length > 1 && !websiteText.trim()) return toast.error("กรอกชื่อ Vendor");
    setBusy(true);
    if (list.length > 1) {
      try {
        const body: QuotaPackageInput = {
          sourceId, tabTitle, type, websiteText, startDate, expireDate,
          sites: list.map((r) => ({ siteUrl: r.url, units: r.n as number, ...(r.price.trim() ? { priceText: r.price } : {}) })),
        };
        const res = await quotaWrite<QuotaWriteResult>(`${BASE}/packages`, { method: "POST", json: { ...body } }, overwrite.ask);
        setBusy(false);
        toast.success(`เพิ่ม ${list.length} เว็บของ vendor นี้แล้ว`);
        report(res, onDone);
        onOpenChange(false);
        return;
      } catch (e) {
        const unsupported = !!(e as { data?: { groupUnsupported?: unknown } } | null)?.data?.groupUnsupported;
        if (!unsupported) {
          setBusy(false);
          // กด Cancel ใน popup เขียนทับ = ยังไม่ได้เขียนอะไร ฟอร์มเปิดค้างไว้ให้แก้ต่อ
          if (!(e instanceof OverwriteCancelled)) toast.error(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
          return;
        }
      }
    }
    let saved = 0;
    let last: QuotaWriteResult | null = null;
    let failure: unknown = null;
    try {
      for (const r of list) {
        setProgress({ done: saved + 1, total: list.length });
        const body: QuotaPackageInput = {
          sourceId, tabTitle, type, websiteText,
          ...(r.url ? { siteUrl: r.url } : {}),
          priceText: r.price, units: r.n, startDate, expireDate,
        };
        last = await quotaWrite<QuotaWriteResult>(`${BASE}/packages`, { method: "POST", json: { ...body } }, overwrite.ask);
        saved += 1;
        const savedKey = r.key;
        setRows((cur) => (cur.length > 1 ? cur.filter((x) => x.key !== savedKey) : cur));
      }
    } catch (e) {
      failure = e;
    } finally {
      setBusy(false);
      setProgress(null);
    }
    if (failure === null) {
      toast.success(list.length > 1 ? `เพิ่ม ${list.length} แพ็กเกจแล้ว` : "เพิ่มแพ็กเกจแล้ว");
      if (last) report(last, onDone);
      onOpenChange(false);
      return;
    }
    // บันทึกไปแล้วบางแถว: ข้อมูลหน้าจอต้องตรงกับชีทแม้แถวที่เหลือจะไม่สำเร็จ
    if (last) report(last, onDone);
    // กด Cancel ใน popup เขียนทับ = ยังไม่ได้เขียนแถวนั้น ฟอร์มเปิดค้างไว้ให้แก้ต่อ
    if (!(failure instanceof OverwriteCancelled)) {
      const msg = failure instanceof Error ? failure.message : "บันทึกไม่สำเร็จ";
      toast.error(saved > 0 ? `${msg} — บันทึกแล้ว ${saved} จาก ${list.length} แถว (แถวที่บันทึกแล้วถูกเอาออกจากฟอร์ม)` : msg);
    }
  }

  async function submit() {
    if (!pkg) return submitCreate();
    const n = units.trim() === "" ? null : Number(units);
    if (n !== null && (!Number.isInteger(n) || n < 1)) return toast.error("Unit ต้องเป็นจำนวนเต็มตั้งแต่ 1 ขึ้นไป");
    if (typeOutsideList && type !== pkg.type) {
      return toast.error("Type นี้ไม่อยู่ใน dropdown ของชีท — เลือกจากรายการ หรือเพิ่มตัวเลือกในชีทก่อน");
    }
    setBusy(true);
    try {
      const body: QuotaPackageInput = {};
      if (type !== pkg.type) body.type = type;
      if (websiteText !== pkg.websiteText) body.websiteText = websiteText;
      if (splitUrlColumn && siteUrl !== pkg.siteUrl) body.siteUrl = siteUrl;
      if (priceText !== pkg.priceText) body.priceText = priceText;
      if (n !== pkg.units) body.units = n;
      if (startDate !== (pkg.startDate ?? "")) body.startDate = startDate;
      if (expireDate !== (pkg.expireDate ?? "")) body.expireDate = expireDate;
      if (Object.keys(body).length === 0) { onOpenChange(false); return; }
      const r = await quotaWrite<QuotaWriteResult>(`${BASE}/packages/${pkg.id}`, { method: "PATCH", json: { ...body } }, overwrite.ask);
      toast.success("แก้แพ็กเกจแล้ว");
      report(r, onDone);
      onOpenChange(false);
    } catch (e) {
      // กด Cancel ใน popup เขียนทับ = ยังไม่ได้เขียนอะไร ฟอร์มเปิดค้างไว้ให้แก้ต่อ
      if (!(e instanceof OverwriteCancelled)) toast.error(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{pkg ? "แก้แพ็กเกจ" : "เพิ่มแพ็กเกจ"}</DialogTitle>
          <DialogDescription>บันทึกแล้วระบบจะเขียนลง Google Sheet ทันที</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          {!pkg ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>ชีท *</Label>
                <select className={selectCls} value={sourceId} onChange={(e) => changeSource(e.target.value)}>
                  {sources.map((s) => <option key={s.id} value={s.id}>{s.label || s.title}</option>)}
                </select>
              </div>
              <div>
                <Label>แท็บ *</Label>
                <select className={selectCls} value={tabTitle} onChange={(e) => setTabTitle(e.target.value)}>
                  {tabs.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>
          ) : null}
          <div>
            <Label htmlFor="quota-pkg-type">Type</Label>
            <Input
              id="quota-pkg-type"
              list="quota-pkg-type-options"
              autoComplete="off"
              value={type}
              onChange={(e) => setType(e.target.value)}
              placeholder={typeChoices.length ? "พิมพ์ หรือเลือกจากรายการ" : "เช่น Guest Post"}
            />
            <datalist id="quota-pkg-type-options">{typeChoices.map((t) => <option key={t} value={t} />)}</datalist>
            {sheetTypes ? (
              <p className="mt-1 text-xs text-gray-500">
                {sheetTypes.strict ? "ชีทนี้รับเฉพาะค่าใน dropdown — เลือกจากรายการด้านล่าง" : "รายการจาก dropdown ในชีท"}
              </p>
            ) : null}
            {typeOutsideList ? (
              <p className="mt-1 text-xs text-red-600">ค่านี้ไม่อยู่ใน dropdown ของชีท บันทึกไม่ได้ — เลือกจากรายการ หรือเพิ่มตัวเลือกในชีทก่อน</p>
            ) : null}
            {typeChoices.length ? (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {(sheetTypes?.strict ? sheetTypes.options : typeChoices).slice(0, 16).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setType(t)}
                    className={`rounded-full border px-2 py-0.5 text-xs ${type === t ? "border-[#1d48f3] bg-[#1d48f3] text-white" : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50"}`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {!pkg ? (
            <>
              <div>
                <Label htmlFor="quota-pkg-vendor">Vendor</Label>
                <Input
                  id="quota-pkg-vendor"
                  list="quota-pkg-vendor-options"
                  autoComplete="off"
                  value={websiteText}
                  onChange={(e) => setWebsiteText(e.target.value)}
                  placeholder={vendorOptions.length ? "พิมพ์ หรือเลือกจากรายการ" : "ชื่อ vendor เช่น Nectar"}
                />
                <datalist id="quota-pkg-vendor-options">{vendorOptions.map((v) => <option key={v} value={v} />)}</datalist>
                <p className="mt-1 text-xs text-gray-500">ชื่อ vendor ลงคอลัมน์ Vendor ของชีท — หลายเว็บ: ชื่อ vendor ช่องเดียว รวมเซลล์คลุมทุกเว็บด้านล่าง</p>
              </div>
              <div className="space-y-2">
                <Label>เว็บของ vendor (URL · Unit · ราคา ของแต่ละเว็บ)</Label>
                {rows.map((r, i) => (
                  <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_72px_minmax(0,1fr)_32px] items-center gap-2">
                    <Input value={r.url} onChange={(e) => updateRow(r.key, { url: e.target.value })} placeholder="www.example.com" aria-label={`URL แถวที่ ${i + 1}`} disabled={busy} />
                    <Input type="number" min={1} step={1} value={r.units} onChange={(e) => updateRow(r.key, { units: e.target.value })} placeholder="Unit" aria-label={`Unit แถวที่ ${i + 1}`} disabled={busy} />
                    <Input value={r.price} onChange={(e) => updateRow(r.key, { price: e.target.value })} placeholder="80,000 THB หรือ 2,666/Link" aria-label={`ราคา แถวที่ ${i + 1}`} disabled={busy} />
                    <Button
                      type="button" variant="outline" size="sm" className="h-8 w-8 p-0"
                      disabled={busy || rows.length <= 1}
                      onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))}
                      aria-label={`เอาแถวที่ ${i + 1} ออก`} title="เอาแถวนี้ออก"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setRows((cur) => [...cur, newRow()])}>
                    <Plus className="mr-1 h-3.5 w-3.5" />เพิ่ม URL
                  </Button>
                  <span className="text-xs text-gray-500">Unit * (จำนวนเต็มตั้งแต่ 1) · URL เว้นว่างได้เมื่อมีแถวเดียว</span>
                </div>
                <p className="text-xs text-gray-500">
                  Unit = จำนวนโควต้าของเว็บนั้นที่ใช้ทำ backlink ได้ (เว็บที่มี n Unit กิน n แถวในชีท) · ราคา = ราคารวมของเว็บนั้น หรือพิมพ์แบบ 5,500/Link
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label>Start</Label>
                  <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div>
                  <Label>EXP.</Label>
                  <Input type="date" value={expireDate} onChange={(e) => setExpireDate(e.target.value)} />
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <Label>{splitUrlColumn ? "Vendor" : "Website"}</Label>
                {splitUrlColumn && !pkg?.websiteText.includes("\n") ? (
                  <Input value={websiteText} onChange={(e) => setWebsiteText(e.target.value)} placeholder="ชื่อ vendor" />
                ) : (
                  <Textarea rows={4} value={websiteText} onChange={(e) => setWebsiteText(e.target.value)} placeholder={"ชื่อ vendor (บรรทัดแรก)\nwww.example.com\nwww.example2.com"} />
                )}
                {splitUrlColumn && pkg && pkg.websiteText === "" && pkg.siteUrl !== "" && pkg.vendorName ? (
                  <p className="mt-1 text-xs text-gray-500">
                    เว็บนี้อยู่ในกลุ่ม vendor “{pkg.vendorName}” (ชื่ออยู่ที่แถวแรกของกลุ่มในชีท) — เว้นว่างไว้เพื่อคงอยู่ในกลุ่มเดิม
                  </p>
                ) : null}
              </div>
              {splitUrlColumn ? (
                <div>
                  <Label>URL</Label>
                  <Input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="www.example.com" />
                </div>
              ) : null}
              <div>
                <Label>Price / Link</Label>
                <Textarea rows={2} value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder={"80,000 THB\n2,666/Link"} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label>Unit</Label>
                  <Input type="number" min={1} step={1} value={units} onChange={(e) => setUnits(e.target.value)} />
                </div>
                <div>
                  <Label>Start</Label>
                  <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </div>
                <div>
                  <Label>EXP.</Label>
                  <Input type="date" value={expireDate} onChange={(e) => setExpireDate(e.target.value)} />
                </div>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>ยกเลิก</Button>
          <Button onClick={submit} disabled={busy}>
            {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
            {progress && progress.total > 1 ? `กำลังบันทึก ${progress.done}/${progress.total}` : "บันทึก"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {overwrite.dialog}
    </>
  );
}
