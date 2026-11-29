import { redirect } from "next/navigation";
import StorageMissing from "@/components/website-builder/StorageMissing";
import WordPressClient from "@/components/website-builder/WordPressClient";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { listConnections } from "@/lib/website-builder/connections-server";
import { listCustomers } from "@/lib/website-builder/customers-server";
import type { ConnectionDto } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function WordPressPage() {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let connections: ConnectionDto[];
  let customers: { id: string; name: string }[];
  try {
    const [conns, cust] = await Promise.all([listConnections(ctx.orgId), listCustomers(ctx.orgId, { status: "ACTIVE" })]);
    connections = conns;
    customers = cust.map((c) => ({ id: c.id, name: c.name }));
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="WordPress Connections" />;
    throw e;
  }
  return <WordPressClient initial={connections} customers={customers} />;
}
