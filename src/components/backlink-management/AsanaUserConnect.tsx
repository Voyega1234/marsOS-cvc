"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Chip } from "@/components/ds";
import { api } from "./shared";

/** สถานะการเชื่อม Asana ของผู้ใช้ที่ล็อกอินอยู่ (ไม่มี token) */
export interface MyAsanaStatus {
  configured: boolean; // ตั้ง ASANA_OAUTH_CLIENT_ID / SECRET แล้ว
  available: boolean; // ตารางในฐานข้อมูลพร้อม
  connected: boolean;
  needsReconnect: boolean;
  name: string;
  email: string;
}

const START_URL = "/api/backlink-management/asana/oauth/start";

/** ปุ่มทรงเดียวกับปุ่มอื่นบนหัวหน้า BLM (Export Excel) */
const PILL = "inline-flex items-center rounded-full border border-gray-200 bg-white/80 text-xs font-medium text-gray-700";

/** เครื่องหมาย Asana (สามจุด) สีของแบรนด์ Asana */
function AsanaLogo() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" aria-hidden>
      <g fill="#F06A6A">
        <circle cx="12" cy="6.6" r="4.6" />
        <circle cx="5.4" cy="17.4" r="4.6" />
        <circle cx="18.6" cy="17.4" r="4.6" />
      </g>
    </svg>
  );
}

const ERROR_TEXT: Record<string, string> = {
  denied: "ยกเลิกการอนุญาตใน Asana — ยังไม่ได้เชื่อม",
  not_configured: "ระบบยังไม่ได้ตั้งค่า Asana OAuth — แจ้งผู้ดูแลระบบ",
  state_missing: "หมดเวลาการเชื่อม กรุณากดเชื่อม Asana ใหม่",
  state_expired: "หมดเวลาการเชื่อม กรุณากดเชื่อม Asana ใหม่",
  state_mismatch: "การเชื่อมไม่ตรงกับบัญชีที่ล็อกอินอยู่ กรุณากดเชื่อม Asana ใหม่",
  expired_code: "รหัสจาก Asana หมดอายุ กรุณากดเชื่อม Asana ใหม่",
  network: "ติดต่อ Asana ไม่ได้ ลองใหม่อีกครั้ง",
  save_failed: "บันทึกการเชื่อมไม่สำเร็จ (ฐานข้อมูลอาจยังไม่พร้อม) — แจ้งผู้ดูแลระบบ",
};

/** อ่านผลจาก ?asana= ที่ callback ส่งกลับมา แล้วลบออกจาก URL */
function consumeCallbackResult(): void {
  const url = new URL(window.location.href);
  const result = url.searchParams.get("asana");
  if (!result) return;
  const reason = url.searchParams.get("reason") ?? "";
  url.searchParams.delete("asana");
  url.searchParams.delete("reason");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  if (result === "connected") toast.success("เชื่อม Asana ของคุณแล้ว — งานที่คุณสั่งจะขึ้นชื่อคุณใน Asana");
  else toast.error(ERROR_TEXT[reason] ?? "เชื่อม Asana ไม่สำเร็จ ลองใหม่อีกครั้ง");
}

/**
 * ปุ่มบนหัวหน้า BLM (โลโก้ Asana + Connect / Disconnect): เชื่อมบัญชี Asana ของตัวเอง (OAuth) — งานที่สร้าง/แก้จาก MarsOS จะขึ้นชื่อคนที่กด ไม่ใช่เจ้าของ token กลาง
 * ซ่อนเมื่อระบบยังไม่ได้ตั้ง OAuth (ยกเว้นผู้อนุมัติ ที่เห็นคำเตือนให้ตั้งค่า)
 */
export default function AsanaUserConnect({ canApprove }: { canApprove: boolean }) {
  const [me, setMe] = useState<MyAsanaStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<MyAsanaStatus>("/api/backlink-management/asana/me").then(setMe).catch(() => {});
  }, []);

  useEffect(() => {
    consumeCallbackResult();
    load();
  }, [load]);

  async function disconnect() {
    if (!confirm(`ยกเลิกการเชื่อม Asana ของคุณ${me?.name ? ` (${me.name})` : ""}? หลังจากนี้งานที่คุณสั่งจะขึ้นชื่อบัญชีกลางของระบบ`)) return;
    setBusy(true);
    try {
      await api("/api/backlink-management/asana/me", { method: "DELETE" });
      toast.success("ยกเลิกการเชื่อม Asana ของคุณแล้ว");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  if (!me) return null;
  if (!me.configured || !me.available) {
    if (!canApprove) return null;
    return (
      <Chip tone="muted" dot title={!me.configured ? "ตั้ง ASANA_OAUTH_CLIENT_ID และ ASANA_OAUTH_CLIENT_SECRET บนเซิร์ฟเวอร์" : "ยังไม่ได้รัน SQL add-blm-asana-user-token.sql"}>
        Asana ส่วนตัว: ยังไม่เปิดใช้
      </Chip>
    );
  }

  if (!me.connected || me.needsReconnect) {
    return (
      <a
        href={START_URL}
        aria-label="เชื่อมบัญชี Asana ของฉัน"
        title={me.needsReconnect ? "การเชื่อมหมดอายุ กดเพื่อเชื่อมบัญชี Asana ของคุณใหม่" : "ให้งานใน Asana ขึ้นชื่อคุณเป็นคนสั่ง"}
        className={`${PILL} gap-1.5 px-3 py-1 hover:bg-white`}
      >
        <AsanaLogo />
        {me.needsReconnect ? "Reconnect Asana" : "Connect Asana"}
      </a>
    );
  }

  const who = me.name || me.email || "เชื่อมแล้ว";
  return (
    <span className={`${PILL} overflow-hidden`}>
      <span className="inline-flex items-center gap-1.5 py-1 pl-3 pr-2" title={`เชื่อมกับ Asana ของ ${me.email || who} แล้ว`}>
        <AsanaLogo />
        <span className="max-w-[10rem] truncate">{who}</span>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
      </span>
      <button
        type="button"
        onClick={disconnect}
        disabled={busy}
        aria-label="ยกเลิกการเชื่อม Asana ของฉัน"
        className="self-stretch border-l border-gray-200 py-1 pl-2 pr-3 text-gray-500 hover:bg-white hover:text-red-600 disabled:opacity-50"
      >
        Disconnect
      </button>
    </span>
  );
}
