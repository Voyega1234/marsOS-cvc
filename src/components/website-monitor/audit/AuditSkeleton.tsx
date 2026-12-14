"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { Panel } from "@/components/ds";

/** Placeholder shaped like the report while the first answer loads. */
export default function AuditSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="กำลังโหลดรายงาน">
      <Panel>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-14 w-40" />
            <Skeleton className="h-3 w-full" />
          </div>
          <Skeleton className="h-32 w-full" />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}
        </div>
      </Panel>
      <Panel>
        <Skeleton className="mb-4 h-5 w-32" />
        <div className="space-y-2.5">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      </Panel>
      <div className="grid gap-4 md:grid-cols-2">
        <Panel><Skeleton className="h-40 w-full" /></Panel>
        <Panel><Skeleton className="h-40 w-full" /></Panel>
      </div>
    </div>
  );
}
