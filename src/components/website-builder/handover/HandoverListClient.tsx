"use client";

import Link from "next/link";
import { PackageCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, PageHeader, Panel, type ChipTone } from "@/components/ds";
import { HANDOVER_STATUS_LABEL_TH } from "./handover-labels";
import type { HandoverDto, HandoverStatus } from "@/lib/website-builder/deploy-types";
import { fmtDateTime } from "../shared";

const TONE: Record<HandoverStatus, ChipTone> = { OPEN: "muted", RUNNING: "info", NEEDS_CONFIRMATION: "warn", INCOMPLETE: "bad", DONE: "ok" };

export default function HandoverListClient({ handovers }: { handovers: HandoverDto[] }) {
  return (
    <div>
      <PageHeader
        eyebrow="Website Builder"
        title="Handover"
        subtitle="ส่งมอบเว็บไซต์และตัดการเชื่อมต่อกับ WordPress ของลูกค้า"
      />
      <Panel padded={false}>
        {handovers.length === 0 ? (
          <EmptyState
            icon={<PackageCheck className="h-6 w-6" />}
            title="ยังไม่มีรายการส่งมอบ"
            description="Handover คือขั้นตอนสุดท้ายหลัง push จริงและผ่าน QA: MarsOS ตัดการเชื่อมต่อ ถอด Bridge และลบรหัสเข้าเว็บของลูกค้าตามลำดับ เริ่มได้จากหน้าโปรเจกต์ที่ push จริงเสร็จแล้ว"
            action={<Button asChild variant="outline"><Link href="/website-builder/projects">ไปที่ Website Projects</Link></Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-xs text-gray-500">
                  <th className="px-4 py-3 font-medium">โปรเจกต์</th>
                  <th className="px-4 py-3 font-medium">ลูกค้า</th>
                  <th className="px-4 py-3 font-medium">เว็บไซต์</th>
                  <th className="px-4 py-3 font-medium">สถานะ</th>
                  <th className="px-4 py-3 font-medium">เริ่มเมื่อ</th>
                  <th className="px-4 py-3 font-medium">ยืนยันรหัสเดิมใช้ไม่ได้เมื่อ</th>
                </tr>
              </thead>
              <tbody>
                {handovers.map((h) => (
                  <tr key={h.id} className="border-b border-gray-50 last:border-0 hover:bg-brand-mist/40">
                    <td className="px-4 py-3">
                      <Link href={`/website-builder/projects/${h.projectId}/handover`} className="font-medium text-brand-navy hover:text-brand-blue">
                        {h.projectName || "(ไม่พบโปรเจกต์)"}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{h.customerName || "-"}</td>
                    <td className="px-4 py-3 text-gray-600">{h.siteUrl ?? "-"}</td>
                    <td className="px-4 py-3"><Chip tone={TONE[h.status]} dot>{HANDOVER_STATUS_LABEL_TH[h.status]}</Chip></td>
                    <td className="px-4 py-3 text-gray-600">{fmtDateTime(h.createdAt)}</td>
                    <td className="px-4 py-3 text-gray-600">{fmtDateTime(h.verifiedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
