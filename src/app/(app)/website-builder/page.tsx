import Link from "next/link";
import { redirect } from "next/navigation";
import { FolderKanban, MessageSquare, Plug, ShieldCheck, Users } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, KpiTile, PageHeader, Panel } from "@/components/ds";
import StorageMissing from "@/components/website-builder/StorageMissing";
import WorkflowStrip from "@/components/website-builder/WorkflowStrip";
import { ProjectStatusChip, fmtDate } from "@/components/website-builder/shared";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getOverview } from "@/lib/website-builder/overview-server";
import type { OverviewDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function WebsiteBuilderOverviewPage() {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let data: OverviewDto;
  try {
    data = await getOverview(ctx.orgId);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing />;
    throw e;
  }

  const inProgress = data.projectsTotal - (data.projectsByStatus.ARCHIVED ?? 0) - (data.projectsByStatus.HANDED_OVER ?? 0);

  return (
    <div className="grid gap-5">
      <PageHeader
        eyebrow="Website Builder"
        title="Website Builder"
        subtitle="สร้างและส่งมอบเว็บไซต์ให้ลูกค้า ตั้งแต่ข้อมูลบริษัทจนถึงขึ้นเว็บจริง"
        actions={
          <>
            <Link href="/website-builder/customers?new=1" className={buttonVariants({ variant: "outline" })}>เพิ่มลูกค้า</Link>
            <Link href="/website-builder/projects?new=1" className={buttonVariants()}>สร้างโปรเจกต์เว็บไซต์</Link>
          </>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <KpiTile label="ลูกค้าที่ใช้งานอยู่" value={data.customersActive} icon={<Users className="h-4 w-4" />} />
        <KpiTile label="โปรเจกต์ที่กำลังทำ" value={inProgress} icon={<FolderKanban className="h-4 w-4" />} tone="blue" />
        <KpiTile label="รออนุมัติ" value={data.pendingApprovals} icon={<ShieldCheck className="h-4 w-4" />} />
        <KpiTile label="คอมเมนต์ที่ยังเปิดอยู่" value={data.openComments} icon={<MessageSquare className="h-4 w-4" />} />
        <KpiTile label="WordPress ที่เชื่อมต่อแล้ว" value={data.connectionsByStatus.CONNECTED ?? 0} icon={<Plug className="h-4 w-4" />} />
      </div>
      <WorkflowStrip />
      <Panel title="โปรเจกต์ล่าสุด" actions={<Link href="/website-builder/projects" className={buttonVariants({ variant: "outline", size: "sm" })}>ดูทั้งหมด</Link>}>
        {data.recentProjects.length === 0 ? (
          <EmptyState title="ยังไม่มีโปรเจกต์เว็บไซต์" description="เพิ่มลูกค้าแล้วสร้างโปรเจกต์แรก" className="py-6" />
        ) : (
          <ul className="grid gap-2">
            {data.recentProjects.map((p) => (
              <li key={p.id}>
                <Link href={`/website-builder/projects/${p.id}`} className="flex items-center justify-between gap-3 rounded-2xl bg-brand-mist/60 px-3 py-2.5 hover:bg-brand-mist">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-brand-navy">{p.name}</span>
                    <span className="block truncate text-xs text-gray-500">{p.customerName} · {fmtDate(p.updatedAt)}</span>
                  </span>
                  <ProjectStatusChip status={p.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
