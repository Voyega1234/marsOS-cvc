"use client";

import Link from "next/link";
import { Database, FileSearch, MousePointerClick, ScanSearch, SearchX } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ds";

/** Placeholder rows while the first load of a site / tab runs. */
export function CrawlerSkeleton() {
  return (
    <div className="space-y-2.5 p-4" role="status" aria-label="กำลังโหลด">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="h-9 flex-1 animate-pulse rounded-lg bg-gray-200/70 motion-reduce:animate-none" />
          <div className="hidden h-9 w-20 animate-pulse rounded-lg bg-gray-200/70 motion-reduce:animate-none sm:block" />
          <div className="hidden h-9 w-40 animate-pulse rounded-lg bg-gray-200/70 motion-reduce:animate-none md:block" />
        </div>
      ))}
    </div>
  );
}

function AuditLink({ monitorId, label }: { monitorId: string; label: string }) {
  return <Link href={`/website-monitor/links/${monitorId}`} className={buttonVariants({ size: "sm" })}>{label}</Link>;
}

export function PickSiteState() {
  return (
    <Panel>
      <EmptyState
        icon={<MousePointerClick className="h-6 w-6" />}
        title="เลือกเว็บ"
        description="เลือกเว็บจากช่องด้านบน เพื่อดูหน้า ลิงก์ และรูปทั้งหมดที่การสแกนล่าสุดเจอ"
      />
    </Panel>
  );
}

export function NoSitesState() {
  return (
    <Panel>
      <EmptyState
        icon={<ScanSearch className="h-6 w-6" />}
        title="ยังไม่มีเว็บใน Website Monitor"
        description="เพิ่มเว็บที่หน้า Monitors ก่อน แล้วเปิด Site Audit ให้เว็บนั้น Crawler จะแสดงผลหลังสแกนเสร็จ"
        action={<Link href="/website-monitor" className={buttonVariants({ size: "sm" })}>ไปหน้า Monitors</Link>}
      />
    </Panel>
  );
}

export function NoScanState({ monitorId, running }: { monitorId: string; running: boolean }) {
  return (
    <Panel>
      <EmptyState
        icon={<ScanSearch className="h-6 w-6" />}
        title="เว็บนี้ยังไม่มีผลสแกน"
        description={
          running
            ? "กำลังสแกนอยู่ ผลจะขึ้นที่นี่เองเมื่อสแกนเสร็จ"
            : "Crawler ใช้ข้อมูลจากการสแกนของ Site Audit ไปที่หน้า Site Audit ของเว็บนี้แล้วกดสแกน 1 รอบ"
        }
        action={running ? undefined : <AuditLink monitorId={monitorId} label="ไปเริ่มสแกนที่ Site Audit" />}
      />
    </Panel>
  );
}

export function MissingState({ message }: { message: string | null }) {
  return (
    <Panel>
      <EmptyState
        icon={<Database className="h-6 w-6" />}
        title="ยังเปิดส่วนนี้ไม่ได้"
        description={message ?? "ยังไม่ได้สร้างตารางที่ Crawler ต้องใช้ ให้เจ้าของระบบรันไฟล์ SQL ก่อน แล้วโหลดหน้านี้ใหม่"}
      />
    </Panel>
  );
}

export function RescanState({ monitorId, tabLabel, running }: { monitorId: string; tabLabel: string; running: boolean }) {
  return (
    <Panel>
      <EmptyState
        icon={<FileSearch className="h-6 w-6" />}
        title={`ยังไม่มีข้อมูล ${tabLabel} ของเว็บนี้`}
        description={
          running
            ? "กำลังสแกนอยู่ ข้อมูลส่วนนี้จะถูกเก็บจากสแกนรอบนี้ แล้วขึ้นที่นี่เอง"
            : "สแกนรอบล่าสุดทำก่อนที่ระบบจะเก็บ Links และ Images จะเก็บให้ตั้งแต่สแกนครั้งถัดไป ไปที่หน้า Site Audit แล้วกดสแกน 1 รอบ"
        }
        action={running ? undefined : <AuditLink monitorId={monitorId} label="ไปสแกนที่ Site Audit" />}
      />
    </Panel>
  );
}

export function EmptyResult({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <EmptyState
      icon={<SearchX className="h-6 w-6" />}
      title={filtered ? "ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้น" : "สแกนรอบนี้ไม่พบรายการ"}
      description={filtered ? "ลองเปลี่ยนตัวกรองหรือคำค้น หรือล้างตัวกรองเพื่อดูทั้งหมด" : undefined}
      action={filtered ? <Button type="button" variant="outline" size="sm" onClick={onClear}>ล้างตัวกรอง</Button> : undefined}
    />
  );
}
