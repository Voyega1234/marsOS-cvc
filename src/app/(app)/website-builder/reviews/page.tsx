import { redirect } from "next/navigation";
import ReviewsClient from "@/components/website-builder/reviews/ReviewsClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { countProjects } from "@/lib/website-builder/projects-server";

export const dynamic = "force-dynamic";

export default async function ClientReviewsPage() {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  try {
    await countProjects(ctx.orgId);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Client Reviews" />;
    throw e;
  }
  return <ReviewsClient />;
}
