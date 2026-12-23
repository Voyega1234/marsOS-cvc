"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Link as LinkIcon, Loader2, Paperclip, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ds";
import {
  ACCEPT_ATTR, ALLOWED_LABEL, CATEGORY_LABELS, MAX_FILE_BYTES, formatBytes, isLinkMime, normalizeAttachmentLink, sanitizeFileName,
  type AttachmentCategory, type AttachmentRow,
} from "@/lib/backlink-management/attachments";
import { api, fmtDate } from "./shared";

interface ListResponse {
  available: boolean;
  attachments: AttachmentRow[];
  asanaTaskGid: string | null;
  limits: { maxBytes: number; maxFiles: number };
}

const baseUrl = (requestId: string) => `/api/backlink-management/requests/${requestId}/attachments`;

/** ช่องแนบไฟล์ตามลำดับที่แสดง */
export const ATTACHMENT_BOXES: AttachmentCategory[] = ["article", "image"];

/** อัปโหลดไฟล์เดียวเข้าคำขอ (multipart field `file` + `category`) */
export async function uploadAttachment(
  requestId: string, file: File, category: AttachmentCategory,
): Promise<{ attachment: AttachmentRow; warning?: string }> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("category", category);
  return api<{ attachment: AttachmentRow; warning?: string }>(baseUrl(requestId), { method: "POST", body: fd });
}

/** แนบลิงก์ Google Drive / Docs เข้าคำขอ (JSON `{ link, name, category }`) — ไม่ตั้งชื่อ = เซิร์ฟเวอร์หาชื่อเอกสารให้ */
export async function addAttachmentLink(
  requestId: string, link: string, opts: { category: AttachmentCategory; name?: string },
): Promise<{ attachment: AttachmentRow; warning?: string }> {
  return api<{ attachment: AttachmentRow; warning?: string }>(baseUrl(requestId), {
    method: "POST", json: { link, category: opts.category, ...(opts.name?.trim() ? { name: opts.name.trim() } : {}) },
  });
}

const EMPTY_TEXT: Record<AttachmentCategory, string> = { article: "", image: "" };

export const LINK_ERROR_TEXT = "ลิงก์ต้องเป็น https ของ Google Drive หรือ Google Docs";

/** ตรวจไฟล์ฝั่งเบราว์เซอร์ก่อนส่ง (เซิร์ฟเวอร์ตรวจซ้ำอีกครั้ง) — คืนข้อความไทยเมื่อไม่ผ่าน */
export function checkAttachmentFile(file: File): string | null {
  if (!sanitizeFileName(file.name)) return `ไม่รองรับไฟล์ชนิดนี้ — แนบได้เฉพาะ ${ALLOWED_LABEL}`;
  if (file.size === 0) return "ไฟล์ว่างเปล่า";
  if (file.size > MAX_FILE_BYTES) return `ไฟล์ใหญ่เกิน ${formatBytes(MAX_FILE_BYTES)} (ไฟล์นี้ ${formatBytes(file.size)})`;
  return null;
}

export function RequestAttachments({ requestId, onChanged }: { requestId: string; onChanged?: () => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [uploading, setUploading] = useState("");
  const [syncing, setSyncing] = useState(false);
  // รอบล่าสุดเขียน description ใน Asana ไม่สำเร็จ — แสดงข้อความให้กดลองใหม่ (ล้างเมื่อรอบถัดไปไม่มี descriptionError)
  const [descriptionFailed, setDescriptionFailed] = useState(false);
  const articleInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const inputs: Record<AttachmentCategory, React.RefObject<HTMLInputElement>> = { article: articleInput, image: imageInput };
  const [linkText, setLinkText] = useState<Record<AttachmentCategory, string>>(EMPTY_TEXT);
  const [linkName, setLinkName] = useState<Record<AttachmentCategory, string>>(EMPTY_TEXT);
  const [addingLink, setAddingLink] = useState<AttachmentCategory | "">("");
  const seq = useRef(0);
  const requestIdRef = useRef(requestId);
  requestIdRef.current = requestId;
  const autoSyncedFor = useRef<string | null>(null);

  const runSync = useCallback(async (silentSuccess: boolean, manual = false) => {
    const rid = requestId;
    setSyncing(true);
    try {
      const r = await api<{ attachments: AttachmentRow[]; pushed: number; failed: number; reason?: "no_task" | "no_token"; descriptionError?: string }>(`${baseUrl(rid)}/sync`, { method: "POST", ...(manual ? { json: { manual: true } } : {}) });
      if (requestIdRef.current !== rid) return;
      setData((p) => (p ? { ...p, attachments: r.attachments } : p));
      setDescriptionFailed(!!r.descriptionError);
      const nothingToPush = r.pushed === 0 && r.failed === 0;
      if (r.pushed > 0 && !silentSuccess) toast.success(`ส่งไป Asana แล้ว ${r.pushed} ไฟล์`);
      if (r.failed > 0) toast.error(`ส่งไป Asana ไม่สำเร็จ ${r.failed} ไฟล์`);
      if (r.descriptionError) {
        toast.error((manual && nothingToPush ? "อัปเดต description ใน Asana ไม่สำเร็จ: " : "ส่งไฟล์เข้า Asana แล้ว แต่เพิ่มลงใน description ไม่สำเร็จ: ") + r.descriptionError);
      } else if (manual && nothingToPush && !r.reason) {
        toast.success("อัปเดต description ใน Asana แล้ว"); // กดปุ่มอัปเดต description แล้วไม่มีไฟล์ค้างส่ง
      }
      // กดปุ่มเองแล้วไม่ได้ส่งอะไรเลย ต้องบอกเหตุ (ตอนเปิดหน้าเองไม่เด้งเตือน)
      if (!silentSuccess && r.reason === "no_token") toast.error("ยังส่งไป Asana ไม่ได้ — ยังไม่ได้ตั้ง Asana token ของระบบ");
      if (!silentSuccess && r.reason === "no_task") toast.error("คำขอนี้ยังไม่มีงานใน Asana");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ส่งไป Asana ไม่สำเร็จ");
    } finally {
      setSyncing(false);
    }
  }, [requestId]);

  const reload = useCallback(async (): Promise<ListResponse | null> => {
    const mine = ++seq.current;
    try {
      const d = await api<ListResponse>(baseUrl(requestId));
      if (mine !== seq.current) return null;
      setData(d);
      setLoadError("");
      return d;
    } catch (e) {
      if (mine !== seq.current) return null;
      setLoadError(e instanceof Error ? e.message : "โหลดไฟล์แนบไม่สำเร็จ");
      return null;
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    setLinkText(EMPTY_TEXT);
    setLinkName(EMPTY_TEXT);
    setData(null);
    setLoading(true);
    setLoadError("");
    setDescriptionFailed(false);
    void reload().then((d) => {
      if (!d || !d.available || autoSyncedFor.current === requestId) return;
      autoSyncedFor.current = requestId;
      if (d.asanaTaskGid && d.attachments.some((a) => a.asana === "pending")) void runSync(true);
    });
    return () => { seq.current++; };
  }, [requestId, reload, runSync]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>, category: AttachmentCategory) {
    const input = e.target;
    const picked = Array.from(input.files ?? []);
    if (!data || picked.length === 0) { input.value = ""; return; }
    const rid = requestId;
    const room = Math.max(0, data.limits.maxFiles - data.attachments.length);
    const usable = picked.slice(0, room);
    if (picked.length > usable.length) toast.warning(`แนบได้สูงสุด ${data.limits.maxFiles} ไฟล์ — ข้าม ${picked.length - usable.length} ไฟล์`);
    let done = 0;
    let ok = 0;
    try {
      for (const file of usable) {
        done++;
        const bad = checkAttachmentFile(file);
        if (bad) { toast.error(`${file.name}: ${bad}`); continue; }
        setUploading(`กำลังอัปโหลด ${done}/${usable.length}…`);
        try {
          const r = await uploadAttachment(rid, file, category);
          ok++;
          if (r.warning) toast.warning(r.warning);
        } catch (err) {
          toast.error(`${file.name}: ${err instanceof Error ? err.message : "อัปโหลดไม่สำเร็จ"}`);
        }
      }
    } finally {
      setUploading("");
      input.value = "";
    }
    if (requestIdRef.current === rid) await reload();
    if (ok > 0) onChanged?.();
  }

  async function onAddLink(category: AttachmentCategory) {
    const rid = requestId;
    if (!normalizeAttachmentLink(linkText[category])) return toast.error(LINK_ERROR_TEXT);
    setAddingLink(category);
    try {
      const r = await addAttachmentLink(rid, linkText[category], { category, name: linkName[category] });
      if (r.warning) toast.warning(r.warning);
      if (requestIdRef.current === rid) {
        setLinkText((p) => ({ ...p, [category]: "" }));
        setLinkName((p) => ({ ...p, [category]: "" }));
        await reload();
      }
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "แนบลิงก์ไม่สำเร็จ");
    } finally {
      setAddingLink("");
    }
  }

  async function remove(a: AttachmentRow) {
    if (!confirm(`ลบไฟล์แนบ "${a.fileName}"?`)) return;
    try {
      const r = await api<{ ok: boolean; warning?: string }>(`${baseUrl(requestId)}/${a.id}`, { method: "DELETE" });
      if (r?.warning) toast.warning(r.warning);
      await reload();
      onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ลบไม่สำเร็จ");
    }
  }

  if (loading && !data) return <div className="text-xs text-gray-400">กำลังโหลด…</div>;
  if (loadError && !data) return <div className="text-xs text-gray-400">{loadError}</div>;
  if (!data) return null;
  if (!data.available) return <div className="text-xs text-gray-400">ยังไม่เปิดใช้ไฟล์แนบ (ต้องสร้างตารางในฐานข้อมูลก่อน)</div>;

  const { attachments, limits, asanaTaskGid } = data;
  const full = attachments.length >= limits.maxFiles;
  const needsResend = !!asanaTaskGid && attachments.some((a) => a.asana === "pending" || a.asana === "error");

  const renderItem = (a: AttachmentRow) => {
      const url = `${baseUrl(requestId)}/${a.id}`;
      if (isLinkMime(a.mimeType)) {
        return (
          <li key={a.id} className="flex items-center gap-2.5 rounded-xl border border-gray-200 p-2">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-mist/40 text-gray-500">
              <LinkIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <a href={a.linkUrl || undefined} target="_blank" rel="noopener noreferrer" title={a.linkUrl} className="block truncate text-sm text-brand-blue underline">{a.fileName}</a>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-gray-400">
                <span>ลิงก์ · {a.uploadedByName || "—"} · {fmtDate(a.createdAt)}</span>
                {a.asana === "sent" ? <Chip tone="ok">ส่ง Asana แล้ว</Chip> : null}
                {a.asana === "pending" ? <Chip tone="muted">รอส่ง Asana</Chip> : null}
                {a.asana === "error" ? <Chip tone="warn" title={a.asanaError}>ส่ง Asana ไม่สำเร็จ</Chip> : null}
              </div>
              {a.asana === "error" && a.asanaError ? <div className="text-xs text-gray-400">{a.asanaError}</div> : null}
            </div>
            {a.canDelete ? (
              <button type="button" aria-label="ลบลิงก์แนบ" title="ลบลิงก์แนบ" onClick={() => void remove(a)}
                className="shrink-0 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600">
                <Trash2 className="h-4 w-4" />
              </button>
            ) : null}
          </li>
        );
      }
      return (
        <li key={a.id} className="flex items-center gap-2.5 rounded-xl border border-gray-200 p-2">
          {a.isImage ? (
            <a href={url} download={a.fileName} className="shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={a.fileName} loading="lazy" className="h-10 w-10 rounded-lg border border-gray-200 object-cover" />
            </a>
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-mist/40 text-gray-500">
              <FileText className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <a href={url} download={a.fileName} title={a.fileName} className="block truncate text-sm text-brand-blue underline">{a.fileName}</a>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-gray-400">
              <span>{formatBytes(a.sizeBytes)} · {a.uploadedByName || "—"} · {fmtDate(a.createdAt)}</span>
              {a.asana === "sent" ? <Chip tone="ok">ส่ง Asana แล้ว</Chip> : null}
              {a.asana === "pending" ? <Chip tone="muted">รอส่ง Asana</Chip> : null}
              {a.asana === "error" ? <Chip tone="warn" title={a.asanaError}>ส่ง Asana ไม่สำเร็จ</Chip> : null}
            </div>
            {a.asana === "error" && a.asanaError ? <div className="text-xs text-gray-400">{a.asanaError}</div> : null}
          </div>
          {a.canDelete ? (
            <button type="button" aria-label="ลบไฟล์แนบ" title="ลบไฟล์แนบ" onClick={() => void remove(a)}
              className="shrink-0 rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-600">
              <Trash2 className="h-4 w-4" />
            </button>
          ) : null}
        </li>
      );
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-brand-navy">ไฟล์แนบ ({attachments.length}/{limits.maxFiles})</h3>
      </div>
      <p className="text-xs text-gray-400">{ALLOWED_LABEL} ไม่เกิน {formatBytes(limits.maxBytes)} ต่อไฟล์ · ลิงก์ Google Drive / Docs ตั้งชื่อได้ (ไม่ตั้ง = ใช้ชื่อเอกสาร ถ้าเปิดดูได้)</p>
      {asanaTaskGid ? <p className="text-xs text-gray-400">ไฟล์และลิงก์ที่แนบจะถูกเพิ่มลงใน description ของงาน Asana ของคำขอนี้โดยอัตโนมัติ แยกหัวข้อตามช่อง</p> : null}
      {uploading ? <p className="mt-1 text-xs text-gray-500">{uploading}</p> : null}

      {ATTACHMENT_BOXES.map((cat) => {
        const rows = attachments.filter((a) => a.category === cat);
        const busy = addingLink === cat;
        return (
          <section key={cat} className="mt-3 rounded-xl border border-gray-200 p-2.5" aria-label={CATEGORY_LABELS[cat]}>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <h4 className="text-[13px] font-medium text-brand-navy">{CATEGORY_LABELS[cat]} ({rows.length})</h4>
              <Button type="button" size="sm" variant="outline" disabled={!!uploading || full} onClick={() => inputs[cat].current?.click()}>
                {uploading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Paperclip className="mr-1 h-4 w-4" />}
                แนบ{CATEGORY_LABELS[cat]}
              </Button>
              <input ref={inputs[cat]} type="file" multiple accept={ACCEPT_ATTR} className="hidden" aria-label={`เลือก${CATEGORY_LABELS[cat]}`}
                onChange={(e) => void onPick(e, cat)} />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input value={linkText[cat]} onChange={(e) => setLinkText((p) => ({ ...p, [cat]: e.target.value }))}
                placeholder="วางลิงก์ Google Drive / Google Docs" aria-label={`ลิงก์${CATEGORY_LABELS[cat]}`}
                disabled={busy || full} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void onAddLink(cat); } }} />
              <Input value={linkName[cat]} onChange={(e) => setLinkName((p) => ({ ...p, [cat]: e.target.value }))}
                placeholder="ชื่อไฟล์ (ไม่บังคับ)" aria-label={`ชื่อลิงก์${CATEGORY_LABELS[cat]}`} className="sm:max-w-[40%]"
                disabled={busy || full} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void onAddLink(cat); } }} />
              <Button type="button" size="sm" variant="outline" disabled={!!addingLink || full || !linkText[cat].trim()} onClick={() => void onAddLink(cat)}>
                {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <LinkIcon className="mr-1 h-4 w-4" />}แนบลิงก์
              </Button>
            </div>
            {rows.length === 0 ? (
              <p className="mt-2 text-xs text-gray-400">ยังไม่มี{CATEGORY_LABELS[cat]}</p>
            ) : (
              <ul className="mt-2 space-y-2">{rows.map(renderItem)}</ul>
            )}
          </section>
        );
      })}

      {needsResend ? (
        <Button type="button" size="sm" variant="outline" className="mt-2" disabled={syncing || !!uploading} onClick={() => void runSync(false, true)}>
          {syncing ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}ส่งไป Asana อีกครั้ง
        </Button>
      ) : !!asanaTaskGid && attachments.length > 0 ? (
        <Button type="button" size="sm" variant="ghost" className="mt-2 h-7 px-2 text-xs" disabled={syncing || !!uploading} onClick={() => void runSync(false, true)}>
          {syncing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}อัปเดต description ใน Asana
        </Button>
      ) : null}
      {descriptionFailed ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">description ใน Asana ยังไม่อัปเดต กดปุ่มเพื่อลองใหม่</p> : null}
    </div>
  );
}
