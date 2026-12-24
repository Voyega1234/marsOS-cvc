import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { bangkokDay, isAiReadLimitReached, MAX_AI_READS_PER_DAY, takeAiRead } from "./aiReadLimit";

// The counter test writes rows, so it only runs against the local dev database.
const LOCAL = /@(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? "");
const opts = { skip: LOCAL ? false : "needs the local dev database" };

test("the day changes at midnight in Bangkok", () => {
  assert.equal(bangkokDay(new Date("2026-12-23T16:59:59Z")), "2026-12-23");
  assert.equal(bangkokDay(new Date("2026-12-23T17:00:00Z")), "2026-12-24");
});

test("concurrent reads stop at the cap and start again the next day", opts, async () => {
  const project = await prisma.ltProject.findFirst({ select: { id: true } });
  if (!project) return;
  const user = `test:${randomUUID()}`;
  // A day far in the past, so no real counter is mistaken for this one. The lead id does
  // not exist, so no history note is written.
  const day = new Date("2000-01-01T05:00:00Z");
  try {
    const results = await Promise.all(
      Array.from({ length: MAX_AI_READS_PER_DAY + 5 }, () => takeAiRead(project.id, user, "missing", day))
    );
    assert.equal(results.filter(Boolean).length, MAX_AI_READS_PER_DAY);
    assert.equal(await isAiReadLimitReached(project.id, user, day), true);
    assert.equal(await takeAiRead(project.id, user, "missing", new Date("2000-01-02T05:00:00Z")), true);
  } finally {
    await prisma.projectConnection.deleteMany({ where: { projectId: project.id, type: "AI_READ_COUNTER" } });
  }
});
