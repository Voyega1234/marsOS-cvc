import { redirect } from "next/navigation";
import { getWbCtx } from "@/lib/website-builder/server";
import { WbError, isMissingStorage } from "@/lib/website-builder/util";
import { getDesign } from "@/lib/website-builder/design-library-server";
import Link from "next/link";
import { safeReturnTo } from "@/lib/website-builder/flow-logic";
import DesignDetailClient, { type DesignDetailInitial } from "@/components/website-builder/design-library/DesignDetailClient";

export const dynamic = "force-dynamic";

export default async function DesignLibraryItemPage({ params, searchParams }: { params: { id: string }; searchParams?: { returnTo?: string | string[] } }) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  const rt = searchParams?.returnTo;
  const back = safeReturnTo(Array.isArray(rt) ? rt[0] : rt);
  // The item comes with the HTML. Any other failure is left to the client, which loads it and shows its own retry.
  const initial: DesignDetailInitial = { item: null, notFound: false, storageMissing: false };
  try {
    initial.item = await getDesign(ctx.orgId, params.id);
  } catch (e) {
    if (e instanceof WbError && e.status === 404) initial.notFound = true;
    else if (isMissingStorage(e)) initial.storageMissing = true;
    else console.error("[website-builder] design library item", e instanceof Error ? e.message : e);
  }
  return (
    <>
      {back ? <Link href={back} className="mb-3 inline-block text-sm text-brand-blue hover:underline">กลับไปที่โปรเจกต์</Link> : null}
      <DesignDetailClient id={params.id} initial={initial} />
    </>
  );
}
