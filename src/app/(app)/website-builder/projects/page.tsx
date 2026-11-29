import { redirect } from "next/navigation";
import ProjectsClient from "@/components/website-builder/ProjectsClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { listProjects } from "@/lib/website-builder/projects-server";
import { listCustomers } from "@/lib/website-builder/customers-server";
import { getSettings } from "@/lib/website-builder/settings-server";
import type { ProjectListItem, WbSettings } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function ProjectsPage({ searchParams }: { searchParams: { new?: string; customerId?: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let projects: ProjectListItem[];
  let customers: { id: string; name: string }[];
  let settings: WbSettings;
  try {
    const [p, c, s] = await Promise.all([
      listProjects(ctx.orgId),
      listCustomers(ctx.orgId, { status: "ACTIVE" }),
      getSettings(ctx.orgId),
    ]);
    projects = p;
    customers = c.map((x) => ({ id: x.id, name: x.name }));
    settings = s;
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Website Projects" />;
    throw e;
  }
  return (
    <ProjectsClient
      initial={projects}
      customers={customers}
      openNew={searchParams.new === "1"}
      presetCustomerId={searchParams.customerId ?? ""}
      defaultLanguage={settings.defaultLanguage}
    />
  );
}
