import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import React from "react";
import { prisma } from "@/lib/prisma";
import { loadClickSignals, saveBrowserIds } from "./clickSignalService";

const LOCAL = /@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "");
const opts = { skip: LOCAL ? false : "needs the local dev database" };

/** React has cache() only inside a server render, so the modules get a pass-through. */
async function services() {
  const react = React as { cache?: unknown };
  react.cache ??= <T>(fn: T): T => fn;
  return { ...(await import("./pageService")), ...(await import("./projectService")) };
}

async function withProject(run: (projectId: string, tag: string) => Promise<void>) {
  const tag = `test-pages-${randomUUID()}`;
  const agency = await prisma.ltWorkspace.create({ data: { name: tag } });
  try {
    const project = await prisma.ltProject.create({
      data: { agencyId: agency.id, name: tag, clientName: tag, slug: tag, businessType: "test", status: "LIVE" },
    });
    await run(project.id, tag);
  } finally {
    await prisma.ltWorkspace.delete({ where: { id: agency.id } });
  }
}

const click = (projectId: string, clickId: string, landingUrl: string, pressed = true) =>
  prisma.adClick.create({ data: { projectId, clickId, landingUrl, lineClickedAt: pressed ? new Date() : null } });

test("the page funnel adds up to the channel funnel", opts, () =>
  withProject(async (projectId, tag) => {
    const { getPageFunnel, getChannelFunnel } = await services();
    const id = (n: number) => `${tag}-${n}`;
    await click(projectId, id(1), "https://example.com/?gclid=1");
    await click(projectId, id(2), "https://example.com/");
    await click(projectId, id(3), "/go/YOUR-PROJECT-SLUG");
    await click(projectId, id(4), "https://example.com/visit-only", false);
    await saveBrowserIds(projectId, id(1), { linePage: "https://example.com/promo" });
    await prisma.lead.createMany({
      data: [
        { projectId, clickId: id(1), status: "PAID", value: 5000, purchasedAt: new Date() },
        { projectId, clickId: id(2), status: "QUALIFIED" },
        { projectId, clickId: id(3), status: "NEW" },
        { projectId, status: "NEW" },
      ],
    });
    const rows = await getPageFunnel(projectId);
    const byKey = new Map(rows.map((r) => [r.page.key, r]));
    assert.deepEqual(Array.from(byKey.keys()).sort(), ["direct", "example.com/", "example.com/promo", "unknown"]);
    const promo = byKey.get("example.com/promo")!;
    assert.deepEqual([promo.btnClicks, promo.leads, promo.purchases, promo.revenue, promo.entryLeads], [1, 1, 1, 5000, 0]);
    assert.equal(byKey.get("example.com/")!.entryLeads, 1);

    const channels = await getChannelFunnel(projectId);
    for (const key of ["btnClicks", "leads", "contacted", "qualified", "quoted", "purchases", "revenue"] as const) {
      const sum = (list: { [k in typeof key]: number }[]) => list.reduce((n, r) => n + r[key], 0);
      assert.equal(sum(rows), sum(channels), key);
    }
    const noClicks = await getPageFunnel(projectId, undefined, { withClicks: false });
    assert.equal(noClicks.reduce((n, r) => n + r.btnClicks, 0), 0);
  }));

test("a click of another project gives no page", opts, () =>
  withProject(async (projectId, tag) => {
    const { loadSourcePages } = await services();
    await click(projectId, tag, "https://example.com/a");
    assert.equal((await loadSourcePages(projectId, [tag, null])).get(tag)?.key, "example.com/a");
    assert.equal((await loadSourcePages("some-other-project", [tag])).size, 0);
  }));

test("the pressed page is kept from the ad platforms, and stays as it was when the friend was added", opts, () =>
  withProject(async (projectId, tag) => {
    const { loadSourcePages } = await services();
    await click(projectId, tag, "https://example.com/");
    await saveBrowserIds(projectId, tag, { linePage: "https://example.com/first" });
    await saveBrowserIds(projectId, tag, { linePage: "https://example.com/second", fbp: "fb.1.1795000000000.1" });
    const pageKey = async () => (await loadSourcePages(projectId, [tag])).get(tag)?.key;
    assert.equal(await pageKey(), "example.com/second");
    const signals = (await loadClickSignals([tag])).get(tag)!;
    assert.equal(signals.fbp, "fb.1.1795000000000.1");
    assert.equal("linePage" in signals, false);

    await prisma.lead.create({ data: { projectId, clickId: tag } });
    await saveBrowserIds(projectId, tag, { linePage: "https://example.com/later" });
    assert.equal(await pageKey(), "example.com/second");
  }));

test("only a lead matched by time is marked as an estimate", opts, () =>
  withProject(async (projectId) => {
    const { guessedLeadIds } = await services();
    const make = async (how: string) => {
      const lead = await prisma.lead.create({ data: { projectId } });
      await prisma.leadStatusHistory.create({
        data: { leadId: lead.id, newStatus: "NEW", changedBy: "System", note: `Lead created from LINE add (${how})` },
      });
      return lead.id;
    };
    const exact = await make("exact click");
    const guess = await make("guess: latest visit within 30 minutes");
    assert.deepEqual(Array.from(await guessedLeadIds([exact, guess])), [guess]);
    assert.equal((await guessedLeadIds([])).size, 0);
  }));
