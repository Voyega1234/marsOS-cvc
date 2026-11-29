/**
 * Cost tracking of runAiJob against the LOCAL database only, with a FAKE model caller (no network, no paid call).
 * Proves that the AI Cost row exists before the model answers and already carries the money spent when the
 * request dies half way.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/ai/server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { AiCaller, AiResult } from "./types";

const REQ = { operation: "website_builder.site_copy" as const, system: "s", user: "u", maxTokens: 10, jsonMode: true as const };
const JOB_TYPE = "WEBSITE_BUILDER_SITE_COPY";

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const { runAiJob } = await import("./server");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const MARK = `itest-wbcost-${stamp}`;
  const orgId = `itest-wbcost-org-${stamp}`;
  const userId = `itest-wbcost-user-${stamp}`;
  const ctx = { orgId, userId };
  const paid: AiCaller = async () => ({ text: "{}", tokens: 100, costUsd: 0.01, model: "fake-model" });
  const costRows = () => prisma.aIJob.findMany({ where: { organizationId: orgId, jobType: JOB_TYPE, input: { contains: MARK } }, orderBy: { createdAt: "asc" } });

  try {
    await prisma.organization.create({ data: { id: orgId, name: MARK, slug: MARK } });
    await prisma.user.create({ data: { id: userId, email: `${MARK}@itest.local`, organizationId: orgId } });

    await test("the cost row exists before the model answers and holds the cost right after each call", async () => {
      const seen: Array<{ when: string; status: string; tokens: number | null; cost: number | null }> = [];
      const snap = async (when: string) => {
        const rows = await costRows();
        assert.equal(rows.length, 1, `${when}: exactly one cost row`);
        seen.push({ when, status: rows[0].status, tokens: rows[0].tokenUsed, cost: rows[0].estimatedCost });
      };
      const { jobId, result } = await runAiJob(
        ctx,
        {
          operation: REQ.operation,
          inputSummary: `${MARK} mid-flight`,
          run: async (call): Promise<AiResult<{ done: true }>> => {
            await snap("before first call");
            await call(REQ);
            await snap("after first call");
            await call(REQ);
            await snap("after second call");
            return { ok: true, value: { done: true }, usage: { tokens: 200, costUsd: 0.02, model: "fake-model" } };
          },
        },
        { call: paid },
      );
      assert.equal(result.ok, true);
      assert.deepEqual(seen, [
        { when: "before first call", status: "RUNNING", tokens: 0, cost: 0 },
        { when: "after first call", status: "RUNNING", tokens: 100, cost: 0.01 },
        { when: "after second call", status: "RUNNING", tokens: 200, cost: 0.02 },
      ]);
      const rows = await costRows();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, "SUCCESS");
      assert.equal(rows[0].tokenUsed, 200);
      assert.equal(rows[0].estimatedCost, 0.02);
      const wb = await prisma.wbAiJob.findFirst({ where: { id: jobId } });
      assert.equal(wb?.status, "DONE");
      assert.equal(wb?.tokens, 200);
      assert.equal(wb?.costUsd, 0.02);
      await prisma.aIJob.deleteMany({ where: { id: rows[0].id } });
    });

    await test("an operation that throws after the model answered still records what was spent", async () => {
      const { jobId, result } = await runAiJob(
        ctx,
        {
          operation: REQ.operation,
          inputSummary: `${MARK} throws`,
          run: async (call): Promise<AiResult<never>> => {
            await call(REQ);
            throw new Error("boom after the model answered");
          },
        },
        { call: paid },
      );
      assert.equal(result.ok, false);
      const rows = await costRows();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, "FAILED");
      assert.equal(rows[0].tokenUsed, 100);
      assert.equal(rows[0].estimatedCost, 0.01);
      assert.match(rows[0].errorMessage || "", /boom/);
      const wb = await prisma.wbAiJob.findFirst({ where: { id: jobId } });
      assert.equal(wb?.status, "FAILED");
      assert.equal(wb?.tokens, 100);
      assert.equal(wb?.costUsd, 0.01);
      await prisma.aIJob.deleteMany({ where: { id: rows[0].id } });
    });

    await test("an operation that under-reports its usage is corrected to what the calls returned", async () => {
      const { result } = await runAiJob(
        ctx,
        {
          operation: REQ.operation,
          inputSummary: `${MARK} under-report`,
          run: async (call): Promise<AiResult<never>> => {
            await call(REQ);
            await call(REQ);
            return { ok: false, error: "invalid_answer", usage: { tokens: 0, costUsd: 0, model: "" } };
          },
        },
        { call: paid },
      );
      assert.equal(result.ok, false);
      const rows = await costRows();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, "FAILED");
      assert.equal(rows[0].tokenUsed, 200);
      assert.equal(rows[0].estimatedCost, 0.02);
    });
  } finally {
    await prisma.aIJob.deleteMany({ where: { organizationId: orgId, input: { contains: MARK } } });
    await prisma.wbAiJob.deleteMany({ where: { organizationId: orgId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
