import type { ReactNode } from "react";
import Link from "next/link";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { Button } from "@/components/ui/button";

/**
 * A menu page whose feature is not built yet. It says so plainly and shows the real number of
 * projects, so nobody mistakes an empty screen for "nothing to review".
 */
export default function PendingSection({ title, subtitle, icon, what, projectCount }: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  /** One sentence: what this page will hold once the feature exists. */
  what: string;
  projectCount: number;
}) {
  return (
    <div>
      <PageHeader eyebrow="Website Builder" title={title} subtitle={subtitle} />
      <Panel>
        <EmptyState
          icon={icon}
          title="ส่วนนี้ยังไม่เปิดใช้งาน"
          description={`${what} ตอนนี้มี Website Projects ${projectCount} โปรเจกต์`}
          action={
            <Button asChild variant="outline">
              <Link href="/website-builder/projects">ไปที่ Website Projects</Link>
            </Button>
          }
        />
      </Panel>
    </div>
  );
}
