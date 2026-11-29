import { redirect } from "next/navigation";
import CustomersClient from "@/components/website-builder/CustomersClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { listCustomers } from "@/lib/website-builder/customers-server";
import type { CustomerListItem } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function CustomersPage({ searchParams }: { searchParams: { new?: string } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let customers: CustomerListItem[];
  try {
    customers = await listCustomers(ctx.orgId, { status: "ALL" });
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Customers" />;
    throw e;
  }
  return <CustomersClient initial={customers} openNew={searchParams.new === "1"} />;
}
