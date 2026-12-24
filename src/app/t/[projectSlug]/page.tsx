import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getProjectBySlug } from "@/lib/line-tracking/services/projectService";
import { capCapturedParams, recordAdClick, extractParams } from "@/lib/line-tracking/services/trackingService";
import { isBotRequest, requestPurpose } from "@/lib/line-tracking/botRequest";
import { isTrackingPaused } from "@/lib/line-tracking/projectPause";

export const dynamic = "force-dynamic";

export default async function TrackingPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { projectSlug } = await params;
  const query = await searchParams;
  const project = await getProjectBySlug(projectSlug);
  if (!project) notFound();

  // Build a URLSearchParams from the incoming query for the extractor.
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (typeof v === "string") sp.set(k, v);
  }

  const h = await headers();
  const captured = capCapturedParams({
    ...extractParams(sp),
    landingUrl: `/t/${project.slug}?${sp.toString()}`,
    referrer: h.get("referer") ?? undefined,
    userAgent: h.get("user-agent") ?? undefined,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined,
  });
  // A link preview or prefetch still sees the page but is not an ad click. A server page is
  // not told the request method, so a HEAD is only caught here by its headers.
  const isBot = isBotRequest({ userAgent: h.get("user-agent"), purpose: requestPurpose(h) });
  // A paused project records no visit; the buttons still lead to LINE.
  const click = isBot || isTrackingPaused(project) ? null : await recordAdClick(project.id, captured);

  const continueHref = click
    ? `/line/start?project=${project.slug}&click_id=${click.clickId}`
    : `/line/start?project=${project.slug}`;

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-lg">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#06C755] text-2xl font-bold text-white">
          {project.name.charAt(0)}
        </div>
        <h1 className="text-2xl font-bold text-gray-900">{project.name}</h1>
        <p className="mt-1 text-sm text-gray-500">{project.clientName}</p>

        <p className="mt-6 text-gray-600">
          สนใจสอบถามข้อมูลเพิ่มเติม? แอดไลน์เพื่อคุยกับทีมงานของเราได้เลย 🙌
        </p>

        <Link href={continueHref} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#06C755] px-4 py-3 text-base font-medium text-white hover:brightness-95 disabled:opacity-50 mt-6 w-full">
          ➕ แอด LINE คุยกับเรา
        </Link>
        <Link href={continueHref} className="mt-3 block text-sm text-gray-400 hover:text-gray-600">
          Continue to LINE →
        </Link>

        {project.websiteUrl && (
          <a
            href={project.websiteUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-4 block text-sm text-brand-blue hover:underline"
          >
            🌐 เยี่ยมชมเว็บไซต์
          </a>
        )}

        {click && (
          <p className="mt-6 text-[11px] text-gray-300">
            click_id: {click.clickId}
            {captured.source ? ` · source: ${captured.source}` : ""}
          </p>
        )}
      </div>
    </main>
  );
}
