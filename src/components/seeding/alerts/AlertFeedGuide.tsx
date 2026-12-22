"use client";

import { ChevronDown } from "lucide-react";
import { ALERT_FEED_PREFIX } from "@/lib/seeding/alerts/types";

const ALERTS_SITE = "https://www.google.com/alerts";

function Step({ n, title, children }: { n: number; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-blue text-xs font-semibold text-white">{n}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-brand-navy">{title}</p>
        {children}
      </div>
    </li>
  );
}

const listCls = "mt-1 list-disc space-y-1 pl-5 text-xs text-gray-600";
const codeCls = "rounded bg-gray-100 px-1 py-0.5 text-[11px] [overflow-wrap:anywhere] dark:bg-white/10";

/**
 * How to make a Google Alerts RSS link, step by step. Google has no API for Alerts, so a person makes the alert once
 * and pastes its link here. Open when the project has no link yet, closed after that.
 */
export default function AlertFeedGuide({ defaultOpen }: { defaultOpen: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-2xl border border-brand-blue/30 bg-brand-mist/40 p-3">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-brand-navy [&::-webkit-details-marker]:hidden">
        <span>วิธีสร้างลิงก์ RSS ของ Google Alerts (ฟรี ทำครั้งเดียวต่อ 1 คำ)</span>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ol className="mt-3 grid grid-cols-1 gap-3">
        <Step
          n={1}
          title={
            <>
              เปิด{" "}
              <a href={ALERTS_SITE} target="_blank" rel="noopener noreferrer" className="text-brand-blue hover:underline">google.com/alerts</a>{" "}
              แล้วพิมพ์คำที่ต้องการในช่องค้นหา 1 คำต่อ 1 alert
            </>
          }
        >
          <ul className={listCls}>
            <li>ชื่อแบรนด์: ใส่เครื่องหมายคำพูด เช่น <code className={codeCls}>&quot;ชื่อแบรนด์&quot;</code></li>
            <li>keyword: พิมพ์ตามปกติ</li>
            <li>
              โดเมน: <code className={codeCls}>&quot;example.com&quot; -site:example.com</code> (หาคนที่พูดถึงเว็บเรา โดยไม่เอาหน้าในเว็บเราเอง)
            </li>
          </ul>
        </Step>
        <Step n={2} title="กด Show options แล้วตั้งค่าตามนี้">
          <ul className={listCls}>
            <li>
              <span className="font-medium text-brand-navy">Deliver to: เปลี่ยนจากอีเมลเป็น RSS feed</span> ข้อนี้สำคัญที่สุด ถ้ายังเป็นอีเมลจะไม่มีลิงก์ RSS
            </li>
            <li>Language: Thai หรือ Any Language (ถ้าเป็น English จะไม่เจอเนื้อหาภาษาไทย)</li>
            <li>Region: Thailand หรือ Any Region</li>
            <li>How many: All results (ถ้าใช้ Only the best results จะได้น้อยมาก)</li>
            <li>Sources: Automatic</li>
          </ul>
        </Step>
        <Step n={3} title="กด Create Alert (หรือ Update alert ถ้าแก้ alert เดิม)" />
        <Step n={4} title="คัดลอกลิงก์ RSS">
          <p className="mt-1 text-xs text-gray-600">
            ในรายการ My alerts ด้านบน จะมีไอคอน RSS ข้าง alert นั้น คลิกขวาที่ไอคอน แล้วเลือก Copy link address ลิงก์ต้องขึ้นต้นด้วย{" "}
            <code className={codeCls}>{ALERT_FEED_PREFIX}</code>
          </p>
        </Step>
        <Step n={5} title="วางลิงก์ในช่อง “ลิงก์ RSS ของ Google Alerts” ด้านล่าง แล้วกดเพิ่ม">
          <p className="mt-1 text-xs text-gray-600">
            คำที่เพิ่มไว้แล้ว กด “ใส่ลิงก์ RSS” ที่คำนั้นได้เลย ระบบอ่านลิงก์นี้ทุกวันทำงาน (จันทร์–ศุกร์) โดยไม่มีค่าใช้จ่าย
            alert ใหม่ของ Google อาจยังว่างอยู่ช่วงแรก รายการจะเข้ามาเมื่อ Google เจอเนื้อหาใหม่
          </p>
        </Step>
      </ol>
    </details>
  );
}
