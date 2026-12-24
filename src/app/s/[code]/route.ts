import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { isTrackingPaused } from "@/lib/line-tracking/projectPause";

/**
 * Short link resolver: /s/{code} → redirect to the full tracking URL.
 * Increments the click counter. Any extra query params are forwarded/merged.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const link = await prisma.shortLink.findUnique({
    where: { code },
    select: { id: true, targetUrl: true, project: { select: { status: true } } },
  });
  if (!link) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // A stored target that is not a full address cannot be followed: answer as for an unknown code.
  let targetUrl: URL;
  try {
    targetUrl = new URL(link.targetUrl);
  } catch {
    console.error(`[short-link] bad target stored for code ${code}`);
    return NextResponse.redirect(new URL("/", req.url));
  }

  // Query params on the short link (an fbclid added by Meta, for one) are passed on, but
  // they never replace what the target already says.
  const incoming = new URL(req.url).searchParams;
  const own = new Set(targetUrl.searchParams.keys());
  let target = link.targetUrl;
  incoming.forEach((v, k) => {
    if (own.has(k)) return;
    targetUrl.searchParams.append(k, v);
    target = targetUrl.toString();
  });

  // A paused project is redirected without being counted.
  if (!isTrackingPaused(link.project)) {
    // Count the click (best-effort) without delaying the redirect. waitUntil keeps the
    // function alive until the write is done; a bare promise can be cut off and lose the count.
    waitUntil(
      prisma.shortLink
        .update({ where: { id: link.id }, data: { clicks: { increment: 1 } }, select: { id: true } })
        .then(() => undefined, () => undefined)
    );
  }

  return NextResponse.redirect(target);
}
