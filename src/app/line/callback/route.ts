import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { stringifyJson } from "@/lib/line-tracking/json";
import { isTrackingPaused } from "@/lib/line-tracking/projectPause";
import { getProjectBySlug } from "@/lib/line-tracking/services/projectService";
import { getConnectionConfig } from "@/lib/line-tracking/services/connectionStore";
import {
  decodeLineState,
  exchangeCodeForProfile,
  upsertLineUser,
} from "@/lib/line-tracking/services/lineService";
import { upsertLeadFromClick } from "@/lib/line-tracking/services/leadService";
import { pushLeads } from "@/lib/line-tracking/services/sheetService";
import { processQueue } from "@/lib/line-tracking/services/conversionQueueService";
import { isConnectorReal } from "@/lib/line-tracking/services/connectionStore";
import { getTrackingBaseUrl } from "@/lib/line-tracking/services/trackingService";
import type { LineConfig } from "@/lib/line-tracking/connectors";

/** Send generate_lead (+ enabled platforms) to GA4/ads, then update the Google Sheet. */
async function syncNewLead(projectId: string): Promise<void> {
  try {
    await processQueue({ projectId });
  } catch (err) {
    // The scheduled run retries the queue.
    console.error("[line-callback] conversion queue failed", err);
  }
  try {
    if (await isConnectorReal(projectId, "GOOGLE_SHEET")) await pushLeads(projectId);
  } catch (err) {
    console.error("[line-callback] sheet sync failed", err);
  }
}

/**
 * REAL LINE Login callback. LINE redirects here with ?code=&state=. We decode
 * the state (projectSlug + clickId), exchange the code for the user's profile,
 * create/update the LINE user + Lead, best-effort sync the Sheet, then redirect
 * to the success page. Falls back to an error message if credentials/flow fail.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const state = decodeLineState(searchParams.get("state"));
  const error = searchParams.get("error");

  if (error) {
    // The customer pressed cancel. Without mode=login, /line/start goes to the add-friend
    // address. A project with no such address would be sent to LINE Login again, and round
    // and round, so it keeps the plain error answer.
    const cancelled = typeof state?.projectSlug === "string" ? await getProjectBySlug(state.projectSlug) : null;
    if (cancelled) {
      const { addFriendUrl } = await getConnectionConfig<LineConfig>(cancelled.id, "LINE");
      if (addFriendUrl) {
        return NextResponse.redirect(`${origin}/line/start?project=${encodeURIComponent(cancelled.slug)}`);
      }
    }
    return NextResponse.redirect(`${origin}/line/start?error=${encodeURIComponent(error)}`);
  }
  if (!code || !state?.projectSlug) {
    return NextResponse.json({ error: "missing code/state" }, { status: 400 });
  }

  const project = await getProjectBySlug(state.projectSlug);
  if (!project) return NextResponse.json({ error: "project not found" }, { status: 404 });

  const config = await getConnectionConfig<LineConfig>(project.id, "LINE");

  // A paused project writes no LINE user or lead; the person is only sent on to LINE.
  // Without an add-friend address /line/start would return to LINE Login again and again,
  // so that case gets a plain notice.
  if (isTrackingPaused(project)) {
    if (config.addFriendUrl) {
      return NextResponse.redirect(`${origin}/line/start?project=${encodeURIComponent(project.slug)}`);
    }
    return new NextResponse("ขอบคุณค่ะ กรุณากลับไปที่แอป LINE", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  try {
    const profile = await exchangeCodeForProfile(config, {
      code,
      redirectUri: `${getTrackingBaseUrl()}/line/callback`,
    });

    // The state is not signed, so its click id could be anything: keep it only when it is
    // a click of this project.
    const clickId =
      typeof state.clickId === "string" &&
      (await prisma.adClick.findFirst({
        where: { clickId: state.clickId, projectId: project.id },
        select: { id: true },
      }))
        ? state.clickId
        : undefined;

    const lineUser = await upsertLineUser({
      projectId: project.id,
      lineUserId: profile.userId,
      displayName: profile.displayName,
      pictureUrl: profile.pictureUrl,
      clickId,
    });

    const { lead } = await upsertLeadFromClick({
      projectId: project.id,
      lineUserId: lineUser.id,
      clickId,
      displayName: profile.displayName,
      defaultValue: project.defaultConversionValue,
      currency: project.currency,
    });

    // After the redirect: the customer must not wait for the ad platforms or the sheet.
    waitUntil(syncNewLead(project.id));

    return NextResponse.redirect(`${origin}/line/success?lead_id=${lead.id}`);
  } catch (err) {
    await prisma.webhookLog.create({
      data: {
        projectId: project.id,
        source: "LINE",
        payload: stringifyJson({ code: "***", state }),
        status: "FAILED",
        errorMessage: err instanceof Error ? err.message : String(err),
      },
    });
    return NextResponse.redirect(
      `${origin}/line/start?project=${project.slug}&error=login_failed`
    );
  }
}
