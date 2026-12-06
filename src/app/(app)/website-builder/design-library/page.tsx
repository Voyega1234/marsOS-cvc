import { redirect } from "next/navigation";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { listDesigns } from "@/lib/website-builder/design-library-server";
import type { DesignLibrarySort } from "@/lib/website-builder/design-library-types";
import Link from "next/link";
import { safeReturnTo } from "@/lib/website-builder/flow-logic";
import DesignLibraryGallery, { type DesignLibraryInitial } from "@/components/website-builder/design-library/DesignLibraryGallery";

export const dynamic = "force-dynamic";

export default async function DesignLibraryPage({ searchParams }: {
  searchParams?: { q?: string | string[]; sort?: string | string[]; returnTo?: string | string[] };
}) {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const back = safeReturnTo(one(searchParams?.returnTo) || null);
  const q = one(searchParams?.q).slice(0, 200);
  const sortRaw = one(searchParams?.sort);
  const sort: DesignLibrarySort = sortRaw === "popular" || sortRaw === "newest" ? sortRaw : "trending";

  // The first page comes with the HTML, so the gallery opens with cards instead of a second request.
  // Any other failure is left to the gallery, which loads in the browser and shows its own retry.
  const initial: DesignLibraryInitial = { q, sort, result: null, storageMissing: false };
  try {
    initial.result = await listDesigns(ctx.orgId, { q: q || undefined, sort, page: 1 });
  } catch (e) {
    if (isMissingStorage(e)) initial.storageMissing = true;
    else console.error("[website-builder] design library first page", e instanceof Error ? e.message : e);
  }
  return (
    <>
      {back ? <Link href={back} className="mb-3 inline-block text-sm text-brand-blue hover:underline">กลับไปที่โปรเจกต์</Link> : null}
      <DesignLibraryGallery initial={initial} />
    </>
  );
}
