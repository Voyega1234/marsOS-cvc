import { redirect } from "next/navigation";
import HandoverListClient from "@/components/website-builder/handover/HandoverListClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { listHandovers } from "@/lib/website-builder/handover-server";
import type { HandoverDto } from "@/lib/website-builder/deploy-types";

export const dynamic = "force-dynamic";

export default async function HandoverPage() {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let handovers: HandoverDto[];
  try {
    handovers = await listHandovers(ctx.orgId);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Handover" />;
    throw e;
  }
  return <HandoverListClient handovers={handovers} />;
}
