// Sales from the status change to the queue and the reports. Nothing is sent: events are
// queued only, and the credentials below are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import React from "react";
import { prisma } from "@/lib/prisma";
import { CONNECTOR_META } from "@/lib/line-tracking/connectors";
import type { ConnectionType } from "@/lib/line-tracking/enums";
import { changeLeadStatus, recordRepeatSale } from "./leadService";
import { listSales, sumSales } from "./sales";
import { saveValueStatusChoice } from "./saleSettings";
import { getConnectionConfig, saveConnectionConfig } from "./connectionStore";

const LOCAL = /@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "");
const opts = { skip: LOCAL ? false : "needs the local dev database" };

/** React has cache() only inside a server render, so the page module gets a pass-through. */
async function loadProjectService() {
  const react = React as { cache?: unknown };
  react.cache ??= <T>(fn: T): T => fn;
  return import("./projectService");
}

const configFor = (type: ConnectionType) =>
  Object.fromEntries(CONNECTOR_META[type].realKeys.map((k) => [k, "1234567890"]));

async function withProject(run: (projectId: string) => Promise<void>) {
  const tag = `test-sales-${randomUUID()}`;
  const agency = await prisma.ltWorkspace.create({ data: { name: tag } });
  try {
    const project = await prisma.ltProject.create({
      data: { agencyId: agency.id, name: tag, clientName: tag, slug: tag, businessType: "test", status: "LIVE" },
    });
    await run(project.id);
    await prisma.ltLeadChange.deleteMany({ where: { projectId: project.id } });
  } finally {
    await prisma.ltWorkspace.delete({ where: { id: agency.id } });
  }
}

const connect = (projectId: string, type: ConnectionType) =>
  prisma.projectConnection.create({
    data: { projectId, type, status: "CONNECTED", configJson: JSON.stringify(configFor(type)) },
  });

async function metaEvents(leadId: string) {
  const rows = await prisma.conversionEvent.findMany({
    where: { leadId, platform: "meta" },
    orderBy: { createdAt: "asc" },
    select: { eventName: true, eventValue: true },
  });
  return rows.map((r) => `${r.eventName}:${r.eventValue}`);
}

test("a sale that goes through WON and PAID queues its value once", opts, () =>
  withProject(async (projectId) => {
    await connect(projectId, "META_ADS");
    await saveValueStatusChoice(projectId, "PAID");
    const lead = await prisma.lead.create({ data: { projectId, value: 5000 } });
    await changeLeadStatus(lead.id, "WON");
    await changeLeadStatus(lead.id, "PAID");
    assert.deepEqual(await metaEvents(lead.id), ["Schedule:0", "Purchase:5000"]);
  }));

test("a value already sent with WON is not sent again with PAID", opts, () =>
  withProject(async (projectId) => {
    await connect(projectId, "META_ADS");
    await saveValueStatusChoice(projectId, "WON");
    const lead = await prisma.lead.create({ data: { projectId, value: 5000 } });
    await changeLeadStatus(lead.id, "WON");
    await prisma.conversionEvent.updateMany({ where: { leadId: lead.id }, data: { status: "SENT" } });
    await changeLeadStatus(lead.id, "PAID");
    assert.deepEqual(await metaEvents(lead.id), ["Schedule:5000", "Purchase:0"]);
  }));

test("Google Ads gets one event when WON and PAID share the action, two when they differ", opts, () =>
  withProject(async (projectId) => {
    await connect(projectId, "GOOGLE_ADS");
    const click = await prisma.adClick.create({ data: { projectId, clickId: randomUUID(), gclid: "test-gclid" } });
    const sell = async () => {
      const lead = await prisma.lead.create({
        data: { projectId, value: 900, clickId: click.clickId, gclid: "test-gclid" },
      });
      await changeLeadStatus(lead.id, "WON");
      await changeLeadStatus(lead.id, "PAID");
      return prisma.conversionEvent.count({ where: { leadId: lead.id, platform: "google_ads" } });
    };
    assert.equal(await sell(), 1);

    const rule = await prisma.conversionRule.findFirstOrThrow({ where: { projectId, leadStatus: "WON" } });
    const platforms = JSON.parse(rule.platformsJson);
    platforms.google_ads = { ...platforms.google_ads, enabled: true, conversionActionId: "777" };
    await prisma.conversionRule.update({ where: { id: rule.id }, data: { platformsJson: JSON.stringify(platforms) } });
    assert.equal(await sell(), 2);
  }));

test("a repeat sale queues a second purchase, and a double click records it once", opts, () =>
  withProject(async (projectId) => {
    await connect(projectId, "META_ADS");
    const lead = await prisma.lead.create({ data: { projectId, value: 5000 } });
    const paid = await changeLeadStatus(lead.id, "PAID");
    await prisma.conversionEvent.updateMany({ where: { leadId: lead.id }, data: { status: "SENT" } });

    const sale = { value: 700, currentSaleId: paid.purchaseId, changedBy: "test" };
    const results = await Promise.all([recordRepeatSale(lead.id, sale), recordRepeatSale(lead.id, sale)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(results.find(Boolean)?.purchaseId, `${paid.purchaseId}_s2`);
    assert.deepEqual(await metaEvents(lead.id), ["Purchase:5000", "Purchase:700"]);
    assert.equal(sumSales(await listSales(projectId)), 5700);
  }));

test("revenue counts on the day of the sale, for the channel of the lead", opts, () =>
  withProject(async (projectId) => {
    const day = (d: string) => new Date(`${d}T05:00:00Z`);
    const lead = (data: { value: number; status: string; createdAt: Date; purchasedAt?: Date; purchaseId?: string }) =>
      prisma.lead.create({ data: { projectId, channelGroup: "Meta Ads", ...data } });
    await lead({ value: 1000, status: "PAID", createdAt: day("2026-10-20"), purchasedAt: day("2026-11-10"), purchaseId: "a" });
    await lead({ value: 200, status: "WON", createdAt: day("2026-11-12") });
    await lead({ value: 9999, status: "QUOTED", createdAt: day("2026-11-12") });
    const again = await lead({ value: 50, status: "PAID", createdAt: day("2026-10-01"), purchasedAt: day("2026-10-02"), purchaseId: "b" });
    await recordRepeatSale(again.id, { value: 70, currentSaleId: "b", changedBy: "test" });

    const october = { gte: day("2026-10-01"), lte: day("2026-10-31") };
    const november = { gte: day("2026-11-01"), lte: day("2026-11-30") };
    assert.equal(sumSales(await listSales(projectId, october)), 50);
    assert.equal(sumSales(await listSales(projectId, november)), 1200);

    const { getChannelBreakdown } = await loadProjectService();
    const rows = await getChannelBreakdown(projectId, { from: november.gte, to: november.lte });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].revenue, 1200);
    assert.equal(rows[0].leads, 2);
  }));

test("a connection that cannot be opened is replaced only when asked", opts, () =>
  withProject(async (projectId) => {
    const before = process.env.WP_ENCRYPTION_KEY;
    try {
      process.env.WP_ENCRYPTION_KEY = "throwaway-key-a";
      await saveConnectionConfig(projectId, "META_ADS", configFor("META_ADS"));
      const row = await prisma.projectConnection.findFirstOrThrow({ where: { projectId, type: "META_ADS" } });
      assert.ok(row.configJson.startsWith("enc:v1:"));
      assert.deepEqual(await getConnectionConfig(projectId, "META_ADS"), configFor("META_ADS"));

      process.env.WP_ENCRYPTION_KEY = "throwaway-key-b";
      await assert.rejects(saveConnectionConfig(projectId, "META_ADS", configFor("META_ADS")));
      await saveConnectionConfig(projectId, "META_ADS", configFor("META_ADS"), { replaceUnreadable: true });
      assert.deepEqual(await getConnectionConfig(projectId, "META_ADS"), configFor("META_ADS"));
    } finally {
      if (before === undefined) delete process.env.WP_ENCRYPTION_KEY;
      else process.env.WP_ENCRYPTION_KEY = before;
    }
  }));
