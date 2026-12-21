"use client";

/**
 * Seeding: helpers shared by every Seeding screen.
 * The generic fetch / dialog helpers are the ones Website Monitor already uses (same as Local SEO).
 */
import { Database } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { fmtThb } from "@/lib/ai-cost-format";

export {
  api,
  ApiError,
  errMsg,
  fmtDate,
  fmtDateTime,
  useApiData,
  Field,
  selectCls,
  LoadError,
  LoadingBlock,
  BackLink,
  ConfirmDialog,
  type FetchState,
} from "@/components/website-monitor/shared";

export const SD_API = "/api/seeding";

/** Money is stored in USD and shown in baht everywhere in MarsOS. fmtThb takes USD and converts it itself. */
export function thb(usd: number | null | undefined): string {
  return fmtThb(usd ?? 0);
}

/** Shown instead of a page when the Seeding tables are not in the database yet. */
export function StorageMissingNotice({ title }: { title: string }) {
  return (
    <div>
      <PageHeader eyebrow="Seeding" title={title} />
      <Panel>
        <EmptyState
          icon={<Database className="h-6 w-6" />}
          title="ยังไม่ได้สร้างตารางของ Seeding"
          description="เจ้าของระบบต้องรันไฟล์ scripts/sql/add-seeding-tables.sql ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่"
        />
      </Panel>
    </div>
  );
}
