import { redirect } from "next/navigation";
import SettingsClient from "@/components/website-builder/SettingsClient";
import StorageMissing from "@/components/website-builder/StorageMissing";
import { getWbCtx } from "@/lib/website-builder/server";
import { isMissingStorage } from "@/lib/website-builder/util";
import { getSettings } from "@/lib/website-builder/settings-server";
import type { WbSettings } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await getWbCtx();
  if (!ctx) redirect("/");

  let settings: WbSettings;
  try {
    settings = await getSettings(ctx.orgId);
  } catch (e) {
    if (isMissingStorage(e)) return <StorageMissing title="Settings" />;
    throw e;
  }
  return <SettingsClient initial={settings} canEdit={ctx.isAdmin} />;
}
