import { NextResponse } from "next/server";
import { COLLECTORS, reportCtx } from "@/lib/mars-report/server";
import { SOURCE_IDS, type SourceTargets } from "@/lib/mars-report/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET → { sources: SourceTargets[] } what each data source can report on. One source failing does not stop the rest. */
export async function GET() {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const sources: SourceTargets[] = await Promise.all(
    SOURCE_IDS.map(async (source) => {
      try {
        return { source, targets: await COLLECTORS[source].list(auth.ctx.orgId) };
      } catch (e) {
        console.error(`[mars-report] targets of ${source} failed:`, e);
        return { source, targets: [], error: "อ่านรายชื่อไม่สำเร็จ" };
      }
    }),
  );
  return NextResponse.json({ sources });
}
