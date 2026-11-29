import { Database } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { STORAGE_MISSING_MESSAGE } from "@/lib/website-builder/storage-message";

/** Shown instead of a page when the wb_* tables are not in this database yet. */
export default function StorageMissing({ title = "Website Builder" }: { title?: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <Panel>
        <EmptyState
          icon={<Database className="h-6 w-6" />}
          title="ยังไม่ได้สร้างตารางของ Website Builder"
          description={STORAGE_MISSING_MESSAGE}
        />
      </Panel>
    </div>
  );
}
