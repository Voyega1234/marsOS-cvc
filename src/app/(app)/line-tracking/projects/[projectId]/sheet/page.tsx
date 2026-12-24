import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ds";
import { prisma } from "@/lib/prisma";
import { getConnectionConfig } from "@/lib/line-tracking/services/connectionStore";
import { listSyncLogs, SHEET_COLUMNS } from "@/lib/line-tracking/services/sheetService";
import { isRealMode } from "@/lib/line-tracking/connectors";
import type { SheetConfig } from "@/lib/line-tracking/connectors";
import { sheetPushAction, sheetPullAction } from "@/lib/line-tracking/actions";
import { SectionCard, StatusBadge, MockBadge, EmptyRow } from "@/components/line-tracking/ui";
import { fmtDate } from "@/lib/line-tracking/format";
import { ResizableTable } from "@/components/line-tracking/ResizableTable";
import { guardProjectPage } from "@/lib/line-tracking/pageGuard";

export const dynamic = "force-dynamic";

export default async function SheetPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  await guardProjectPage(projectId, { clientAllowed: false });
  // Single round-trip wave — `project.id` is just `projectId` from the URL, so the
  // project row no longer has to come back before the rest can be issued.
  const [project, config, logs] = await Promise.all([
    prisma.ltProject.findUnique({ where: { id: projectId } }),
    getConnectionConfig<SheetConfig>(projectId, "GOOGLE_SHEET"),
    listSyncLogs(projectId),
  ]);
  if (!project) notFound();
  const real = isRealMode("GOOGLE_SHEET", config as Record<string, unknown>);
  const lastSync = logs[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={<>Google Sheet Sync · {project.name}</>}
        subtitle={<>ซิงก์ Lead ไป-กลับกับ Google Sheet ให้ทีมเซลส์อัปเดตสถานะ</>}
        actions={<>
        <MockBadge mock={!real} />
        </>}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SectionCard title="การตั้งค่า Sheet">
          <dl className="space-y-2 text-sm">
            <Row label="ลิงก์ชีท" value={config.sheetUrl || "— (ยังไม่ตั้งค่า)"} />
            <Row label="รหัสชีท" value={config.sheetId || "—"} />
            <Row label="ชื่อแท็บ" value={config.tabName || "Leads"} />
            <Row label="บัญชีบริการ (Service account)" value={config.serviceAccountJson ? "✓ ตั้งค่าแล้ว (ซ่อน)" : "— ยังไม่ตั้งค่า"} />
            <Row label="ซิงก์ล่าสุด" value={lastSync ? fmtDate(lastSync.createdAt) : "ยังไม่เคยซิงก์"} />
            <div className="flex items-center gap-2 pt-1">
              <span className="text-slate-400">สถานะการซิงก์:</span>
              {lastSync ? <StatusBadge status={lastSync.status} /> : <span className="text-slate-400">—</span>}
            </div>
          </dl>
          {lastSync && (
            <p className="mt-3 rounded-lg bg-slate-100 p-2 text-xs text-slate-600">
              ผลล่าสุด ({directionLabel(lastSync.direction)}): {lastSync.details}
              {lastSync.errorMessage && <span className="block text-rose-500">{lastSync.errorMessage}</span>}
            </p>
          )}
          {!real && (
            <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-700">
              โหมด Mock — ตั้งค่า Service Account JSON + Sheet ID ที่ Setup → Connect Google Sheet เพื่อใช้งานจริง
            </p>
          )}
        </SectionCard>

        <SectionCard title="คอลัมน์ในชีท">
          <div className="flex flex-wrap gap-1">
            {SHEET_COLUMNS.map((c) => (
              <span key={c} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-slate-100 text-slate-600">{c}</span>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-500">
            การส่งเข้าชีทจะเพิ่มเฉพาะ Lead ที่ยังไม่มีในชีทเท่านั้น ส่วนการดึงสถานะจะไม่ถอยสถานะ Lead กลับ
            และไม่แตะ Lead ที่ WON หรือ PAID (ยกเว้น WON เลื่อนเป็น PAID)
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <form action={sheetPushAction}>
              <input type="hidden" name="projectId" value={project.id} />
              <button className="btn-primary text-sm" type="submit">⬆ ส่ง Lead เข้าชีท</button>
            </form>
            <form action={sheetPullAction}>
              <input type="hidden" name="projectId" value={project.id} />
              <button className="btn-secondary text-sm" type="submit">⬇ ดึงสถานะจากชีท</button>
            </form>
          </div>
        </SectionCard>
      </div>

      <SectionCard title="ประวัติการซิงก์">
        <div className="overflow-x-auto"><ResizableTable storageKey="lt-sheet" className="min-w-full">
          <thead>
            <tr className="border-b border-slate-100">
              <th className="th">ทิศทาง</th>
              <th className="th">สถานะ</th>
              <th className="th">รายละเอียด</th>
              <th className="th">เวลา</th>
            </tr>
          </thead>
          <tbody>
            {logs.length === 0 && <EmptyRow colSpan={4} text="ยังไม่มี log การซิงก์" />}
            {logs.map((log) => (
              <tr key={log.id} className="border-b border-slate-50">
                <td className="td">{directionLabel(log.direction)}</td>
                <td className="td"><StatusBadge status={log.status} /></td>
                <td className="td text-slate-500">
                  {log.details}
                  {log.errorMessage && <span className="block text-rose-500">{log.errorMessage}</span>}
                </td>
                <td className="td text-slate-400">{fmtDate(log.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </ResizableTable></div>
      </SectionCard>
    </div>
  );
}

function directionLabel(direction: string): string {
  return direction === "PUSH" ? "ส่งเข้าชีท" : "ดึงจากชีท";
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-400">{label}</dt>
      <dd className="truncate text-right font-medium text-slate-700">{value}</dd>
    </div>
  );
}
