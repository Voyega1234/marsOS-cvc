"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Link as LinkIcon, Loader2, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LINK_TYPES } from "@/lib/backlink-management/types";
import { PRICE_TYPES } from "@/lib/backlink-management/vendor-detail";
import {
  ACCEPT_ATTR, ALLOWED_LABEL, CATEGORY_LABELS, MAX_FILE_BYTES, MAX_FILES_PER_REQUEST, formatBytes, normalizeAttachmentLink,
  type AttachmentCategory,
} from "@/lib/backlink-management/attachments";
import { VENDOR_RANK_LABEL, vendorRank } from "@/lib/backlink-management/vendor-rank";
import { api, dateInput, selectCls, type BlmRow, type Meta, type Vendor } from "./shared";

/** " · High Authority" / " · General" after the vendor price; nothing when the site has no price. */
const rankSuffix = (price: number) => { const r = vendorRank(price); return r ? ` · ${VENDOR_RANK_LABEL[r]}` : ""; };
import SearchSelect from "./SearchSelect";
import AsanaProjectSelect from "./AsanaProjectSelect";
import type { AsanaStatus } from "./AsanaDialog";
import { ATTACHMENT_BOXES, LINK_ERROR_TEXT, addAttachmentLink, checkAttachmentFile, uploadAttachment } from "./RequestAttachments";
import type { QuotaPackageView, QuotaSheetLink } from "@/lib/backlink-management/quota-types";
import { quotaNoteLine, quotaOptionsForProject, withQuotaNote, type QuotaRequestOption } from "@/lib/backlink-management/quota-request";
import { OverwriteCancelled, quotaWarningToast, quotaWrite, useOverwriteConfirm } from "./QuotaOverwriteConfirm";

const QUOTA_KIND_LABEL: Record<QuotaRequestOption["kind"], string> = { reserved: "จองไว้แล้ว (On Process · จองใน MarsOS)", sheet: "จองไว้แล้ว (On Process ในชีท)", free: "ช่องว่าง — ระบบจองให้ตอนส่งคำขอ" };
/** ค่าในตัวเลือกของแท็บคลังเว็บที่หมายถึงโควต้าว่าง (ไม่ใช่ id ของเว็บในคลัง) */
const LIBRARY_QUOTA_PREFIX = "quota:";

/** สร้าง / แก้ไขคำขอ (edit: ส่งแถวเดิมมา) */
export default function RequestDialog({ open, onOpenChange, meta, edit, duplicateFrom, asana, defaultProjectId, defaultPeriod, onSaved }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  meta: Meta | null;
  edit: BlmRow | null;
  /** ทำซ้ำจากคำขอเดิม (ใช้เมื่อ edit เป็น null) — สร้างคำขอใหม่ที่กรอกข้อมูลไว้ให้ */
  duplicateFrom?: BlmRow | null;
  asana?: AsanaStatus | null;
  defaultProjectId: string;
  defaultPeriod: string;
  onSaved: () => void;
}) {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [f, setF] = useState({
    projectId: "", vendorSiteId: "", targetUrl: "", anchorText: "", keyword: "", linkType: "dofollow",
    quotedPrice: "", budgetPeriod: "", assigneeId: "", dueDate: "", notes: "",
  });
  /** แพ็กเกจโควต้า (อ่านจาก DB อย่างเดียว ไม่ดึงชีท); null = ยังไม่โหลด/โหลดไม่ได้ */
  const [quotaPkgs, setQuotaPkgs] = useState<QuotaPackageView[] | null>(null);
  /** แหล่งเว็บที่จะฝาก: คลังเว็บ หรือ ช่องโควต้าของโปรเจกต์ */
  const [siteSource, setSiteSource] = useState<"vendor" | "quota">("vendor");
  const [quotaKey, setQuotaKey] = useState("");
  /** ผู้ใช้กดเลือกแหล่งเองแล้ว = ไม่สลับให้อัตโนมัติอีก */
  const sourceTouched = useRef(false);
  const [saving, setSaving] = useState(false);
  const [staged, setStaged] = useState<{ file: File; category: AttachmentCategory }[]>([]);
  const [stagedLinks, setStagedLinks] = useState<{ url: string; label: string; name: string; category: AttachmentCategory }[]>([]);
  const [linkText, setLinkText] = useState<Record<AttachmentCategory, string>>({ article: "", image: "" });
  const [linkName, setLinkName] = useState<Record<AttachmentCategory, string>>({ article: "", image: "" });
  const [asanaProjectGid, setAsanaProjectGid] = useState("");
  const dup = !edit ? duplicateFrom ?? null : null;
  const asanaOn = !!asana && asana.tokenSource !== "none";
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const articleFileRef = useRef<HTMLInputElement>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);
  const fileRefs: Record<AttachmentCategory, React.RefObject<HTMLInputElement>> = { article: articleFileRef, image: imageFileRef };
  /** ราคาที่ระบบเติมให้ล่าสุด (จากเว็บที่เลือก หรือจากคำขอต้นฉบับตอนทำซ้ำ) — ถ้าผู้ใช้ยังไม่แก้ เปลี่ยนเว็บแล้วเปลี่ยนราคาตาม */
  const autoPrice = useRef("");
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const locked = !!edit && edit.status !== "REQUESTED" && !meta?.me.canApprove;

  /** โควต้าเป็นตัวเลือกเสริม: โหลดไม่ได้ก็ใช้คลังเว็บตามเดิม */
  function loadQuota() {
    api<{ packages: QuotaPackageView[] }>("/api/backlink-management/quota?pull=0").then((d) => setQuotaPkgs(Array.isArray(d?.packages) ? d.packages : [])).catch(() => setQuotaPkgs(null));
  }

  useEffect(() => {
    setStaged([]);
    setStagedLinks([]);
    setLinkText({ article: "", image: "" });
    setLinkName({ article: "", image: "" });
    setAsanaProjectGid("");
    if (!open) return;
    api<{ vendors: Vendor[] }>("/api/backlink-management/vendors?status=ACTIVE").then((d) => setVendors(d.vendors)).catch(() => {});
    loadQuota();
    sourceTouched.current = false;
    setQuotaKey("");
    // คำขอเดิมที่ไม่มีเว็บจากคลังแต่มีชื่อเว็บ = มาจากโควต้า
    const src = edit ?? duplicateFrom ?? null;
    setSiteSource(src && !src.vendorSiteId && src.vendorDomain ? "quota" : "vendor");
    autoPrice.current = !edit && duplicateFrom ? String(duplicateFrom.quotedPrice) : "";
    setF(edit ? {
      projectId: edit.projectId, vendorSiteId: edit.vendorSiteId ?? "", targetUrl: edit.targetUrl, anchorText: edit.anchorText,
      keyword: edit.keyword, linkType: edit.linkType, quotedPrice: String(edit.quotedPrice), budgetPeriod: edit.budgetPeriod,
      assigneeId: edit.assigneeId ?? "", dueDate: dateInput(edit.dueDate), notes: edit.notes,
    } : duplicateFrom ? {
      projectId: duplicateFrom.projectId, vendorSiteId: duplicateFrom.vendorSiteId ?? "", targetUrl: duplicateFrom.targetUrl,
      anchorText: duplicateFrom.anchorText, keyword: duplicateFrom.keyword, linkType: duplicateFrom.linkType,
      quotedPrice: String(duplicateFrom.quotedPrice), budgetPeriod: defaultPeriod || duplicateFrom.budgetPeriod,
      assigneeId: duplicateFrom.assigneeId ?? "",
      // กำหนดส่งที่ผ่านมาแล้วไม่ต้องคัดลอก
      dueDate: (() => { const d = dateInput(duplicateFrom.dueDate); const n = new Date(); const today = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`; return d && d >= today ? d : ""; })(),
      notes: duplicateFrom.notes,
    } : {
      projectId: defaultProjectId, vendorSiteId: "", targetUrl: "", anchorText: "", keyword: "", linkType: "dofollow",
      quotedPrice: "", budgetPeriod: defaultPeriod, assigneeId: "", dueDate: "", notes: "",
    });
  }, [open, edit, duplicateFrom, defaultProjectId, defaultPeriod]);

  // คลังเว็บ → ฟอร์มคำขอ: จัดกลุ่มตามหมวดเดียวกับหน้าคลังเว็บ และดึงราคาแยกประเภทของเว็บที่เลือกมาให้กดใช้
  const vendorGroups = useMemo(() => {
    const m = new Map<string, Vendor[]>();
    for (const v of vendors) { const k = v.category || "ไม่ระบุหมวด"; m.set(k, [...(m.get(k) ?? []), v]); }
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], "th"));
  }, [vendors]);
  const picked = vendors.find((x) => x.id === f.vendorSiteId) ?? null;
  const pickedPrices = picked ? PRICE_TYPES.filter((p) => typeof picked[p.key] === "number") : [];
  // เว็บของคำขอเดิม (แก้ไข/ทำซ้ำ) ที่ไม่อยู่ในรายการเว็บที่ใช้งานแล้ว — ยังแสดงชื่อไว้ ไม่ให้ช่องดูเหมือนว่าง
  const srcRow = edit ?? dup;
  const missingVendor = !picked && !!f.vendorSiteId && srcRow?.vendorSiteId === f.vendorSiteId && !!srcRow.vendorDomain
    // รายการเว็บยังโหลดไม่เสร็จ = แสดงแค่ชื่อเว็บ ยังไม่ติดป้ายว่าไม่อยู่ในรายการ
    ? { value: f.vendorSiteId, label: vendors.length > 0 ? `${srcRow.vendorDomain} (ไม่อยู่ในรายการเว็บที่ใช้งาน)` : srcRow.vendorDomain }
    : null;

  function pickVendor(id: string) {
    set("vendorSiteId", id);
    const v = vendors.find((x) => x.id === id);
    if (v && !edit) {
      const prevAuto = autoPrice.current;
      const next = String(v.price);
      autoPrice.current = next;
      // ราคาว่าง หรือยังเป็นราคาที่ระบบเติมให้ = ใช้ราคาของเว็บใหม่; ราคาที่ผู้ใช้พิมพ์เองไม่แตะ
      setF((p) => ({
        ...p, vendorSiteId: id,
        quotedPrice: !p.quotedPrice || (prevAuto !== "" && p.quotedPrice === prevAuto) ? next : p.quotedPrice,
        linkType: v.linkType || p.linkType,
      }));
    }
  }

  // โควต้าที่ผูกกับโปรเจกต์นี้ (จองไว้ใน MarsOS หรือชีทระบุชื่อลูกค้า) = ตัวเลือกของแท็บ "ใช้โควต้า" เท่านั้น
  // ช่องว่างของแพ็กเกจ (เฉพาะตอนสร้างคำขอ) อยู่ในแท็บ "เลือกจากคลังเว็บ": เลือกแล้วกดส่ง ระบบจองช่องในหน้า Quota / Google Sheet ให้
  const project = (meta?.projects ?? []).find((p) => p.id === f.projectId) ?? null;
  const quotaOptions = useMemo(
    () => (project ? quotaOptionsForProject(quotaPkgs, { id: project.id, name: project.name, clientName: project.clientName }, { free: !edit }) : []),
    [quotaPkgs, project, edit],
  );
  /** ช่องที่จองให้โปรเจกต์นี้อยู่แล้ว — แท็บ "ใช้โควต้า" แสดงเฉพาะชุดนี้ จำนวนต้องตรงกับตัวเลขบนปุ่ม */
  const bookedOptions = useMemo(() => quotaOptions.filter((o) => o.kind !== "free"), [quotaOptions]);
  /** ช่องว่างที่ระบบจองให้ตอนส่งคำขอ — เลือกได้จากแท็บ "เลือกจากคลังเว็บ" */
  const freeOptions = useMemo(() => quotaOptions.filter((o) => o.kind === "free"), [quotaOptions]);
  const bookedCount = bookedOptions.length;
  const overwrite = useOverwriteConfirm();
  const pickedQuota = quotaOptions.find((o) => o.key === quotaKey) ?? null;
  /** ชื่อเว็บโควต้าของคำขอเดิม (แก้ไข/ทำซ้ำ) เมื่อยังไม่ได้เลือกช่องใหม่ */
  const srcQuotaDomain = srcRow && !srcRow.vendorSiteId ? srcRow.vendorDomain : "";
  const showQuota = bookedCount > 0 || (siteSource === "quota" && !!srcQuotaDomain);
  const useQuota = showQuota && siteSource === "quota";
  /** โควต้าว่างที่เลือกจากแท็บคลังเว็บ — กดส่งแล้วระบบจองช่องให้ */
  const libraryQuota = !useQuota && pickedQuota?.kind === "free" ? pickedQuota : null;

  // โปรเจกต์มีโควต้า = เปิดตัวเลือกโควต้าให้ก่อน (ถ้าผู้ใช้ยังไม่ได้เลือกเว็บจากคลังหรือกดสลับเอง)
  useEffect(() => {
    if (!open || edit || sourceTouched.current) return;
    if (bookedCount > 0 && !f.vendorSiteId && !quotaKey) setSiteSource("quota");
    else if (bookedCount === 0 && !srcQuotaDomain) setSiteSource("vendor");
  }, [open, edit, bookedCount, f.vendorSiteId, srcQuotaDomain, quotaKey]);

  // เปลี่ยนโปรเจกต์ = ช่องโควต้าที่เลือกไว้ใช้ไม่ได้แล้ว
  useEffect(() => {
    if (quotaKey && !quotaOptions.some((o) => o.key === quotaKey)) {
      setQuotaKey("");
      setF((p) => ({ ...p, notes: withQuotaNote(p.notes, null) }));
    }
  }, [quotaOptions, quotaKey]);

  function switchSource(next: "vendor" | "quota") {
    sourceTouched.current = true;
    setSiteSource(next);
    // สลับแท็บ = ล้างช่องโควต้าที่เลือกไว้ของอีกแท็บ (ช่องที่จองไว้ กับ โควต้าว่าง อยู่คนละแท็บ)
    setQuotaKey("");
    setF((p) => ({ ...p, notes: withQuotaNote(p.notes, null), ...(next === "quota" ? { vendorSiteId: "" } : {}) }));
  }

  /** ตัวเลือกของแท็บคลังเว็บ: เว็บในคลัง หรือโควต้าว่าง (ค่าขึ้นต้นด้วย quota:) */
  function pickFromLibrary(value: string) {
    if (value.startsWith(LIBRARY_QUOTA_PREFIX)) return pickQuota(value.slice(LIBRARY_QUOTA_PREFIX.length));
    if (quotaKey) {
      setQuotaKey("");
      setF((p) => ({ ...p, notes: withQuotaNote(p.notes, null) }));
    }
    pickVendor(value);
  }

  function pickQuota(key: string) {
    setQuotaKey(key);
    const o = quotaOptions.find((x) => x.key === key) ?? null;
    setF((p) => {
      const next = { ...p, vendorSiteId: "", notes: withQuotaNote(p.notes, o ? quotaNoteLine(o) : null) };
      // ราคาต่อลิงก์ของแพ็กเกจ: เติมให้เมื่อราคาว่างหรือยังเป็นราคาที่ระบบเติม; ราคาที่ผู้ใช้พิมพ์เองไม่แตะ
      if (o && o.pricePerLink != null && !locked) {
        const prevAuto = autoPrice.current;
        const price = String(o.pricePerLink);
        if (!p.quotedPrice || (prevAuto !== "" && p.quotedPrice === prevAuto)) next.quotedPrice = price;
        autoPrice.current = price;
      }
      return next;
    });
  }

  async function save() {
    if (!f.projectId) return toast.error("กรุณาเลือกโปรเจกต์");
    const keepEmptyUrl = !!edit && !edit.targetUrl.trim() && !f.targetUrl.trim();
    if (!keepEmptyUrl && !/^https?:\/\//i.test(f.targetUrl.trim())) return toast.error("URL หน้าลูกค้าต้องขึ้นต้นด้วย http:// หรือ https://");
    if (!edit && asanaOn && !asana?.projectGid && !asanaProjectGid) return toast.error("เลือกโปรเจกต์ Asana ก่อน — ระบบไม่ได้ล็อกโปรเจกต์เริ่มต้น");
    // เว็บจากโควต้า: ช่องที่เลือกใหม่ หรือเว็บโควต้าเดิมของคำขอ
    const quotaDomain = useQuota ? (pickedQuota?.website || srcQuotaDomain || "") : libraryQuota ? libraryQuota.website : "";
    let bookedSlotRequest = false;
    setSaving(true);
    try {
      if (edit) {
        const saved = await api<{ warning?: string }>(`/api/backlink-management/requests/${edit.id}`, {
          method: "PATCH",
          json: {
            targetUrl: f.targetUrl, anchorText: f.anchorText, keyword: f.keyword, linkType: f.linkType, notes: f.notes,
            assigneeId: f.assigneeId || null, dueDate: f.dueDate || null,
            ...(locked ? {} : {
              vendorSiteId: useQuota ? null : f.vendorSiteId || null,
              ...(useQuota ? { vendorDomain: quotaDomain } : {}),
              quotedPrice: Number(f.quotedPrice || 0), budgetPeriod: f.budgetPeriod,
            }),
          },
        });
        toast.success("บันทึกแล้ว");
        // คำขอที่ปิดงานแล้วและราคาเปลี่ยน: เซิร์ฟเวอร์แก้ Cost ในชีท Budget Tracker ให้ — แก้ไม่ได้ต้องบอก
        if (saved?.warning) toast.warning(saved.warning, { duration: 12_000 });
      } else {
        // ช่องว่างของแพ็กเกจ: เซิร์ฟเวอร์จองช่องในหน้า Quota + Google Sheet ไปพร้อมกับการสร้างคำขอ
        const bookQuota = libraryQuota;
        // ช่องที่จองไว้ให้โปรเจกต์แล้ว (จองใน MarsOS หรือ On Process ในชีท): ผูกช่องนั้นกับคำขอ ไม่เขียนชีท
        const slotQuota = useQuota && pickedQuota && pickedQuota.kind !== "free" && typeof pickedQuota.slotIndex === "number" ? pickedQuota : null;
        bookedSlotRequest = !!slotQuota;
        const json = {
          projectId: f.projectId, vendorSiteId: useQuota || bookQuota ? undefined : f.vendorSiteId || undefined,
          ...(quotaDomain ? { vendorDomain: quotaDomain } : {}),
          ...(bookQuota ? { quota: { packageId: bookQuota.packageId } } : {}),
          ...(slotQuota ? { quota: { packageId: slotQuota.packageId, slotIndex: slotQuota.slotIndex } } : {}),
          targetUrl: f.targetUrl, anchorText: f.anchorText,
          keyword: f.keyword, linkType: f.linkType, quotedPrice: f.quotedPrice === "" ? undefined : Number(f.quotedPrice),
          budgetPeriod: f.budgetPeriod || undefined, assigneeId: f.assigneeId || undefined, dueDate: f.dueDate || undefined, notes: f.notes,
          ...(asanaOn && asanaProjectGid ? { asanaProjectGid } : {}),
        };
        type Created = { request: { id: string; asanaSyncError?: string }; quotaWarning?: string; quotaWarningLink?: QuotaSheetLink };
        const created = bookQuota
          ? await quotaWrite<Created>("/api/backlink-management/requests", { method: "POST", json }, overwrite.ask)
          : await api<Created>("/api/backlink-management/requests", { method: "POST", json });
        if (created?.quotaWarning) quotaWarningToast(created.quotaWarning, created.quotaWarningLink);
        // คำขอถูกสร้างแล้ว — ไฟล์ที่แนบไม่ได้ต้องบอกชัด และไม่เปิดฟอร์มค้างไว้ (กดส่งซ้ำจะได้คำขอซ้ำ)
        let missed = 0;
        const totalStaged = staged.length + stagedLinks.length;
        if (totalStaged > 0 && created?.request?.id) {
          setUploadingFiles(true);
          for (const { file, category } of staged) {
            try {
              const r = await uploadAttachment(created.request.id, file, category);
              if (r.warning) toast.warning(r.warning);
            } catch (err) {
              missed++;
              toast.error(`${file.name}: ${err instanceof Error ? err.message : "อัปโหลดไม่สำเร็จ"}`);
            }
          }
          for (const link of stagedLinks) {
            try {
              const r = await addAttachmentLink(created.request.id, link.url, { category: link.category, name: link.name });
              if (r.warning) toast.warning(r.warning);
            } catch (err) {
              missed++;
              toast.error(`${link.name || link.label}: ${err instanceof Error ? err.message : "แนบลิงก์ไม่สำเร็จ"}`);
            }
          }
          setUploadingFiles(false);
        } else if (totalStaged > 0) {
          missed = totalStaged;
        }
        if (created?.request?.asanaSyncError) {
          toast.warning(`บันทึกคำขอแล้ว แต่ส่งเข้า Asana ไม่ได้: ${created.request.asanaSyncError}`, { duration: 10_000 });
        }
        if (missed > 0) {
          toast.warning(`สร้างคำขอแล้ว แต่แนบไฟล์/ลิงก์ไม่สำเร็จ ${missed} จาก ${totalStaged} รายการ — เปิดคำขอแล้วแนบอีกครั้ง`, { duration: 10_000 });
        } else {
          toast.success(bookQuota ? "สร้างคำขอและจองโควต้าแล้ว" : "สร้างคำขอแล้ว");
        }
      }
      onSaved();
      onOpenChange(false);
    } catch (e) {
      // กด Cancel ใน popup เขียนทับ = ยังไม่ได้สร้างคำขอและยังไม่ได้เขียนชีท ฟอร์มเปิดค้างไว้
      if (!(e instanceof OverwriteCancelled)) toast.error(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      // ช่องที่เลือกถูกคนอื่นใช้ไปแล้ว (409): โหลดรายการช่องใหม่ ช่องที่หายไปจะถูกล้างจากตัวเลือกเอง
      if (bookedSlotRequest && (e as { status?: number })?.status === 409) loadQuota();
    } finally {
      setSaving(false);
      setUploadingFiles(false);
    }
  }

  function stageLink(category: AttachmentCategory) {
    const link = normalizeAttachmentLink(linkText[category]);
    if (!link) return toast.error(LINK_ERROR_TEXT);
    const clear = () => { setLinkText((p) => ({ ...p, [category]: "" })); setLinkName((p) => ({ ...p, [category]: "" })); };
    if (stagedLinks.some((x) => x.url === link.url && x.category === category)) { clear(); return; }
    if (staged.length + stagedLinks.length >= MAX_FILES_PER_REQUEST) return toast.warning(`แนบได้สูงสุด ${MAX_FILES_PER_REQUEST} รายการ`);
    setStagedLinks((p) => [...p, { ...link, name: linkName[category].trim(), category }]);
    clear();
  }

  function stageFiles(e: React.ChangeEvent<HTMLInputElement>, category: AttachmentCategory) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    // คำนวณนอก setState: ตัว updater ต้องไม่มี side effect (toast จะเด้งซ้ำใน StrictMode)
    const next = [...staged];
    for (const file of picked) {
      const bad = checkAttachmentFile(file);
      if (bad) { toast.error(`${file.name}: ${bad}`); continue; }
      if (next.some((x) => x.file.name === file.name && x.file.size === file.size && x.category === category)) continue;
      if (next.length + stagedLinks.length >= MAX_FILES_PER_REQUEST) { toast.warning(`แนบได้สูงสุด ${MAX_FILES_PER_REQUEST} รายการ`); break; }
      next.push({ file, category });
    }
    setStaged(next);
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{edit ? "แก้ไขคำขอ backlink" : dup ? "ทำซ้ำคำขอ" : "สร้างคำขอ backlink"}</DialogTitle>
          <DialogDescription>
            {locked ? "คำขอผ่านขั้นรออนุมัติแล้ว ราคา เดือนตัดงบ และเว็บ แก้ได้เฉพาะผู้อนุมัติ" : "ระบุหน้าลูกค้าที่ต้องการลิงก์ เว็บที่จะฝาก และราคา"}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div>
            <Label>โปรเจกต์</Label>
            <SearchSelect
              value={f.projectId}
              onChange={(v) => set("projectId", v)}
              disabled={!!edit}
              emptyLabel="— เลือกโปรเจกต์ —"
              ariaLabel="โปรเจกต์"
              options={(meta?.projects ?? []).map((p) => ({ value: p.id, label: `${p.name}${p.manual ? " (เพิ่มเอง)" : ""}`, hint: p.clientName || undefined }))}
            />
          </div>
          {showQuota ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="ที่มาของเว็บที่จะฝากลิงก์">
              {([
                ["quota", `ใช้โควต้า${bookedCount > 0 ? ` (${bookedCount})` : ""}`],
                ["vendor", "เลือกจากคลังเว็บ"],
              ] as const).map(([k, label]) => (
                <button key={k} type="button" disabled={locked} aria-pressed={siteSource === k} onClick={() => switchSource(k)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium disabled:opacity-50 ${siteSource === k ? "border-brand-blue bg-brand-blue text-white" : "border-gray-200 bg-white text-gray-700 hover:bg-brand-mist"}`}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          {useQuota ? (
            <div>
              <Label>เว็บที่จะฝากลิงก์ (เฉพาะช่องโควต้าที่จองไว้ — สถานะ On Process)</Label>
              <SearchSelect
                value={quotaKey}
                onChange={pickQuota}
                disabled={locked}
                emptyLabel={srcQuotaDomain ? `${srcQuotaDomain} (เดิม)` : "— เลือกช่องโควต้า —"}
                ariaLabel="ช่องโควต้า"
                options={bookedOptions.map((o) => ({
                  value: o.key,
                  label: `${o.website}${o.pricePerLink != null ? ` · ${o.pricePerLink.toLocaleString("th-TH")} บาท/ลิงก์` : ""}`,
                  hint: [
                    QUOTA_KIND_LABEL[o.kind],
                    [o.sourceTitle, o.tabTitle].filter(Boolean).join(" / "),
                    o.expireDate ? `หมดอายุ ${o.expireDate.slice(0, 10)}` : "",
                    o.usable != null ? `ใช้ได้ ${o.usable}` : "",
                  ].filter(Boolean).join(" · "),
                }))}
              />
              {pickedQuota ? (
                <div className="mt-2 rounded-xl bg-brand-mist/40 p-2.5 text-xs text-gray-700">
                  {QUOTA_KIND_LABEL[pickedQuota.kind]} · {pickedQuota.slotIndex === null ? "ช่องว่างใหม่ในแพ็กเกจ" : `ช่องที่ ${pickedQuota.slotIndex + 1}`}
                  {pickedQuota.pricePerLink != null ? ` · ราคาต่อลิงก์ ${pickedQuota.pricePerLink.toLocaleString("th-TH")} บาท` : " · แพ็กเกจไม่มีราคาต่อลิงก์ ใส่ราคาเอง"}
                  <div className="mt-1 text-gray-500">ช่องนี้จองไว้แล้ว ระบบจดช่องโควต้าไว้ในหมายเหตุ ไม่เขียนลง Google Sheet</div>
                </div>
              ) : null}
            </div>
          ) : (
          <div>
            <Label>{freeOptions.length > 0 ? "เว็บที่จะฝากลิงก์ (จากคลังเว็บ หรือโควต้าว่างที่ให้ระบบจองให้)" : "เว็บที่จะฝากลิงก์ (จากคลังเว็บ)"}</Label>
            <SearchSelect
              value={libraryQuota ? `${LIBRARY_QUOTA_PREFIX}${libraryQuota.key}` : f.vendorSiteId}
              onChange={pickFromLibrary}
              disabled={locked}
              emptyLabel="— ยังไม่เลือกเว็บ —"
              ariaLabel="เว็บที่จะฝากลิงก์"
              options={[
                ...(missingVendor ? [missingVendor] : []),
                ...freeOptions.map((o) => ({
                  value: `${LIBRARY_QUOTA_PREFIX}${o.key}`,
                  label: `${o.website}${o.pricePerLink != null ? ` · ${o.pricePerLink.toLocaleString("th-TH")} บาท/ลิงก์` : ""}`,
                  hint: [
                    QUOTA_KIND_LABEL[o.kind],
                    [o.sourceTitle, o.tabTitle].filter(Boolean).join(" / "),
                    o.expireDate ? `หมดอายุ ${o.expireDate.slice(0, 10)}` : "",
                    o.usable != null ? `ใช้ได้ ${o.usable}` : "",
                  ].filter(Boolean).join(" · "),
                })),
                ...vendorGroups.flatMap(([cat, list]) => list.map((v) => ({
                  value: v.id, label: `${v.domain} · ${v.price.toLocaleString("th-TH")} บาท${rankSuffix(v.price)}`, hint: cat,
                }))),
              ]}
            />
            {libraryQuota ? (
              <div className="mt-2 rounded-xl bg-brand-mist/40 p-2.5 text-xs text-gray-700">
                {QUOTA_KIND_LABEL[libraryQuota.kind]}
                {libraryQuota.pricePerLink != null ? ` · ราคาต่อลิงก์ ${libraryQuota.pricePerLink.toLocaleString("th-TH")} บาท` : " · แพ็กเกจไม่มีราคาต่อลิงก์ ใส่ราคาเอง"}
                <div className="mt-1 text-gray-500">กดบันทึกแล้วระบบจองช่องว่างถัดไปของแพ็กเกจนี้ให้ (สถานะ On Process) ทั้งในหน้า Quota และ Google Sheet</div>
              </div>
            ) : null}
            {!libraryQuota && picked && (pickedPrices.length > 0 || picked.contactChannel || picked.expiration) ? (
              <div className="mt-2 space-y-1.5 rounded-xl bg-brand-mist/40 p-2.5 text-xs text-gray-700">
                {pickedPrices.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-gray-500">ราคาในคลังเว็บ:</span>
                    {pickedPrices.map((p) => (
                      <button key={p.key} type="button" disabled={locked} onClick={() => set("quotedPrice", String(picked[p.key]))}
                        className="rounded-full border border-gray-200 bg-white px-2 py-0.5 hover:bg-brand-mist disabled:opacity-50"
                        title="กดเพื่อใช้ราคานี้">
                        {p.label} {(picked[p.key] as number).toLocaleString("th-TH")}
                      </button>
                    ))}
                  </div>
                ) : null}
                {picked.priceNote ? <div className="text-gray-500">หมายเหตุราคา: {picked.priceNote}</div> : null}
                {picked.expiration ? <div>อายุลิงก์: {picked.expiration}</div> : null}
                {picked.contactChannel ? <div className="line-clamp-3 whitespace-pre-line">ติดต่อ: {picked.contactName ? `${picked.contactName} · ` : ""}{picked.contactChannel}</div> : null}
              </div>
            ) : null}
          </div>
          )}
          <div>
            <Label>URL หน้าลูกค้าที่ลิงก์ต้องชี้มา</Label>
            <Input value={f.targetUrl} onChange={(e) => set("targetUrl", e.target.value)} placeholder="https://" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label>Anchor text</Label><Input value={f.anchorText} onChange={(e) => set("anchorText", e.target.value)} /></div>
            <div><Label>Keyword</Label><Input value={f.keyword} onChange={(e) => set("keyword", e.target.value)} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>ประเภทลิงก์</Label>
              <select className={selectCls} value={f.linkType} onChange={(e) => set("linkType", e.target.value)}>
                {LINK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <Label>ราคา (บาท)</Label>
              <Input type="number" min={0} value={f.quotedPrice} disabled={locked} onChange={(e) => set("quotedPrice", e.target.value)} placeholder={useQuota ? "ราคาต่อลิงก์จากโควต้า" : "ใช้ราคาจากคลังเว็บ"} />
            </div>
            <div>
              <Label>ตัดงบเดือน</Label>
              <Input type="month" value={f.budgetPeriod} disabled={locked} onChange={(e) => set("budgetPeriod", e.target.value)} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>ผู้รับผิดชอบ</Label>
              <SearchSelect
                value={f.assigneeId}
                onChange={(v) => set("assigneeId", v)}
                emptyLabel="— ยังไม่มอบหมาย —"
                ariaLabel="ผู้รับผิดชอบ"
                options={(meta?.users ?? []).map((u) => ({ value: u.id, label: u.name, hint: u.email }))}
              />
              {asanaOn ? <p className="mt-1 text-xs text-gray-500">ผู้รับผิดชอบจะได้รับงานใน Asana (จับคู่ด้วยอีเมล)</p> : null}
            </div>
            <div><Label>กำหนดส่ง</Label><Input type="date" value={f.dueDate} onChange={(e) => set("dueDate", e.target.value)} /></div>
          </div>
          {!edit && asanaOn ? (
            <div>
              <Label>โปรเจกต์ Asana{!asana?.projectGid ? <span className="text-red-600"> *</span> : null}</Label>
              <AsanaProjectSelect value={asanaProjectGid} onChange={setAsanaProjectGid} defaultProjectName={asana?.projectName} disabled={saving} />
            </div>
          ) : null}
          <div><Label>หมายเหตุ</Label><Textarea rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></div>
          {!edit ? (
            <div>
              <Label>แนบไฟล์ (ไม่บังคับ)</Label>
              <p className="mt-0.5 text-xs text-gray-400">{ALLOWED_LABEL} ไม่เกิน {formatBytes(MAX_FILE_BYTES)} ต่อไฟล์ หรือแนบลิงก์ Google Drive / Google Docs (ตั้งชื่อได้ ไม่ตั้ง = ใช้ชื่อเอกสาร ถ้าเปิดดูได้)</p>
              {ATTACHMENT_BOXES.map((cat) => {
                const files = staged.filter((x) => x.category === cat);
                const links = stagedLinks.filter((x) => x.category === cat);
                const full = staged.length + stagedLinks.length >= MAX_FILES_PER_REQUEST;
                return (
                  <section key={cat} className="mt-2 rounded-xl border border-gray-200 p-2.5" aria-label={CATEGORY_LABELS[cat]}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-brand-navy">{CATEGORY_LABELS[cat]}</span>
                      <Button type="button" size="sm" variant="outline" disabled={saving || full} onClick={() => fileRefs[cat].current?.click()}>
                        <Paperclip className="mr-1 h-4 w-4" /> เลือกไฟล์
                      </Button>
                      <input ref={fileRefs[cat]} type="file" multiple accept={ACCEPT_ATTR} className="hidden" aria-label={`เลือก${CATEGORY_LABELS[cat]}`}
                        onChange={(e) => stageFiles(e, cat)} />
                    </div>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Input value={linkText[cat]} onChange={(e) => setLinkText((p) => ({ ...p, [cat]: e.target.value }))}
                        placeholder="วางลิงก์ Google Drive / Google Docs" aria-label={`ลิงก์${CATEGORY_LABELS[cat]}`}
                        disabled={saving} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); stageLink(cat); } }} />
                      <Input value={linkName[cat]} onChange={(e) => setLinkName((p) => ({ ...p, [cat]: e.target.value }))}
                        placeholder="ชื่อไฟล์ (ไม่บังคับ)" aria-label={`ชื่อลิงก์${CATEGORY_LABELS[cat]}`} className="sm:max-w-[40%]"
                        disabled={saving} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); stageLink(cat); } }} />
                      <Button type="button" size="sm" variant="outline" disabled={saving || !linkText[cat].trim()} onClick={() => stageLink(cat)}>
                        <LinkIcon className="mr-1 h-4 w-4" /> แนบลิงก์
                      </Button>
                    </div>
                    {files.length + links.length > 0 ? (
                      <ul className="mt-2 space-y-1">
                        {files.map(({ file }) => (
                          <li key={`${file.name}-${file.size}`} className="flex items-center gap-2 rounded-lg border border-gray-200 px-2 py-1 text-xs">
                            <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
                            <span className="shrink-0 text-gray-400">{formatBytes(file.size)}</span>
                            <button type="button" aria-label={`เอา ${file.name} ออก`} title="เอาออก" disabled={saving}
                              onClick={() => setStaged((p) => p.filter((x) => x.file !== file || x.category !== cat))}
                              className="shrink-0 rounded p-1 text-gray-400 hover:text-red-600 disabled:opacity-50">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                        {links.map((link) => (
                          <li key={link.url} className="flex items-center gap-2 rounded-lg border border-gray-200 px-2 py-1 text-xs">
                            <LinkIcon className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            <span className="min-w-0 flex-1 truncate" title={link.url}>{link.name || link.label} · {link.url}</span>
                            <button type="button" aria-label={`เอาลิงก์ ${link.name || link.label} ออก`} title="เอาออก" disabled={saving}
                              onClick={() => setStagedLinks((p) => p.filter((x) => x !== link))}
                              className="shrink-0 rounded p-1 text-gray-400 hover:text-red-600 disabled:opacity-50">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>ยกเลิก</Button>
          <Button onClick={save} disabled={saving}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}{uploadingFiles ? "กำลังอัปโหลดไฟล์…" : "บันทึก"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {overwrite.dialog}
    </>
  );
}
