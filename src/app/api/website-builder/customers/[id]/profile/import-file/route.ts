import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getCustomer } from "@/lib/website-builder/customers-server";
import { readLimitedBytes } from "@/lib/website-builder/read-limited-text";
import { extractFile, cleanFileName } from "@/lib/website-builder/profile-import/ooxml-text";
import { buildImportedItem } from "@/lib/website-builder/profile-import/build-item";
import { IMPORT_LIMITS, type ImportFileResponse } from "@/lib/website-builder/profile-import/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** File name from the x-file-name header: URI-decoded, basename only, control characters removed. Label only. */
function fileNameFrom(header: string | null): string {
  if (!header) return "";
  let name = header;
  try {
    name = decodeURIComponent(header);
  } catch {
    /* keep the raw header */
  }
  return cleanFileName(name);
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!(await getCustomer(ctx.orgId, params.id))) return NextResponse.json({ error: "ไม่พบลูกค้า" }, { status: 404 });
    const bytes = await readLimitedBytes(req, IMPORT_LIMITS.maxFileBytes);
    if (bytes === null) return NextResponse.json({ error: "ไฟล์ใหญ่เกิน 4 MB" }, { status: 413 });
    if (bytes.length === 0) return NextResponse.json({ error: "ไม่พบไฟล์ที่ส่งมา" }, { status: 400 });
    const extraction = await extractFile(bytes, fileNameFrom(req.headers.get("x-file-name")));
    const body: ImportFileResponse = buildImportedItem(extraction);
    return NextResponse.json(body);
  } catch (e) {
    return serverError(e);
  }
}
