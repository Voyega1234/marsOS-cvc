"use client";

import Link from "next/link";
import { UserX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ds";
import type { CompanyProfileDto, CustomerDto, ProjectDto } from "@/lib/website-builder/types";
import ProfileForm from "./ProfileForm";
import { notifyProgress } from "./ProjectFlowFrame";

/** Stage 1: the customer's company profile, edited inside the project. */
export default function ProjectProfileClient({ project, customer, profile }: {
  project: ProjectDto;
  customer: CustomerDto | null;
  profile: CompanyProfileDto | null;
}) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="ข้อมูลลูกค้า"
        subtitle={`${project.name} · ข้อมูลบริษัทและแนวทางแบรนด์ที่ AI ใช้สร้างเว็บ`}
        actions={customer ? (
          <Link href={`/website-builder/customers/${customer.id}`} className={buttonVariants({ variant: "outline" })}>ข้อมูลติดต่อลูกค้า</Link>
        ) : undefined}
      />
      {customer && profile ? (
        <ProfileForm customerId={customer.id} website={customer.website} initial={profile} onSaved={notifyProgress} />
      ) : (
        <EmptyState
          icon={<UserX className="h-6 w-6" />}
          title="โปรเจกต์นี้ยังไม่มีลูกค้า"
          description="ไม่พบข้อมูลลูกค้าของโปรเจกต์นี้ กลับไปที่หน้าโปรเจกต์เพื่อตรวจสอบ"
          action={<Link href={`/website-builder/projects/${project.id}`} className={buttonVariants({ variant: "outline" })}>ไปที่หน้าโปรเจกต์</Link>}
        />
      )}
    </div>
  );
}
