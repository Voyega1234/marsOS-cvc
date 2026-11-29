import { notFound, redirect } from "next/navigation";
import CustomerDetailClient from "@/components/website-builder/CustomerDetailClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getCustomerDetail } from "@/lib/website-builder/customers-server";
import type { CustomerDetail } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({ params }: { params: { id: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let detail: CustomerDetail | null;
  try {
    detail = await getCustomerDetail(ctx.orgId, params.id);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Customers" />;
    throw e;
  }
  if (!detail) notFound();
  return <CustomerDetailClient detail={detail} />;
}
