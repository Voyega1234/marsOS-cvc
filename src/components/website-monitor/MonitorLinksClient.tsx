"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import type { MonitorDetailResponse } from "@/lib/website-monitor/types";
import LinksPanel from "./LinksPanel";
import { API, BackLink, LoadError, StorageMissingNotice, useApiData } from "./shared";

export default function MonitorLinksClient({ id }: { id: string }) {
  const detail = useApiData<MonitorDetailResponse>(`${API}/monitors/${id}`, 60_000);

  if (detail.storageMissing) return <StorageMissingNotice title="Monitor" />;
  if (detail.notFound) {
    return (
      <div>
        <BackLink href="/website-monitor">← Monitors</BackLink>
        <Panel><EmptyState title="ไม่พบ monitor นี้" description="อาจถูกลบไปแล้ว" /></Panel>
      </div>
    );
  }
  const m = detail.data?.monitor ?? null;
  if (!m && !detail.loading) {
    return (
      <div>
        <BackLink href="/website-monitor">← Monitors</BackLink>
        <LoadError message={detail.error ?? "ไม่พบข้อมูล"} onRetry={detail.reload} />
      </div>
    );
  }

  return (
    <div>
      <BackLink href={`/website-monitor/${id}`}>← กลับไปหน้า monitor</BackLink>
      <PageHeader
        eyebrow="Website Monitor · Broken Links"
        title={m ? m.name : "Broken Links"}
        subtitle={m ? <span className="break-all">{m.url}</span> : undefined}
        actions={
          <Link href={`/website-monitor/links/${id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>ดูรายงาน Site Audit</Link>
        }
      />
      <LinksPanel monitorId={id} />
    </div>
  );
}
