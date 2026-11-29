"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2, Lock, MessageSquareText, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Chip, EmptyState, PageHeader, Panel, SearchPill } from "@/components/ds";
import type { ProjectStatus } from "@/lib/website-builder/types";
import type { ReviewOverviewRow } from "@/lib/website-builder/reviews-types";
import { ProjectStatusChip, api, errMsg, fmtDate, fmtDateTime, selectCls } from "../shared";
import {
  OVERVIEW_FILTERS, OVERVIEW_FILTER_LABEL, decisionLabel, filterOverview, type OverviewFilter,
} from "./reviews-logic";

export default function ReviewsClient() {
  const [rows, setRows] = useState<ReviewOverviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<OverviewFilter>("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const d = await api<{ reviews: ReviewOverviewRow[] }>("/api/website-builder/reviews");
      setRows(d.reviews);
    } catch (e) {
      setError(errMsg(e, "โหลดข้อมูลไม่สำเร็จ"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => filterOverview(rows ?? [], q, filter), [rows, q, filter]);

  return (
    <div>
      <PageHeader
        eyebrow="Website Builder"
        title="Client Reviews"
        subtitle="ลิงก์พรีวิวที่ส่งให้ลูกค้า ความเห็นของลูกค้า และผลการอนุมัติของแต่ละโปรเจกต์ (ลูกค้าดูลิงก์ได้อย่างเดียว ทีมงานเป็นผู้บันทึกความเห็นและผลอนุมัติแทนลูกค้า)"
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}รีเฟรช
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchPill value={q} onChange={setQ} placeholder="ค้นหาชื่อโปรเจกต์ ลูกค้า" className="w-full sm:w-72" />
        <select className={`${selectCls} sm:w-56`} aria-label="กรองสถานะการตรวจ" value={filter} onChange={(e) => setFilter(e.target.value as OverviewFilter)}>
          {OVERVIEW_FILTERS.map((f) => <option key={f} value={f}>{OVERVIEW_FILTER_LABEL[f]}</option>)}
        </select>
      </div>

      {loading && rows === null ? (
        <Panel>
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...
          </div>
        </Panel>
      ) : error ? (
        <Panel>
          <EmptyState
            icon={<AlertTriangle className="h-6 w-6" />}
            title="โหลดข้อมูลไม่สำเร็จ"
            description={error}
            action={<Button onClick={() => void load()}>ลองอีกครั้ง</Button>}
          />
        </Panel>
      ) : visible.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<MessageSquareText className="h-6 w-6" />}
            title={(rows ?? []).length === 0 ? "ยังไม่มีโปรเจกต์ที่ส่งให้ลูกค้าตรวจ" : "ไม่พบโปรเจกต์ที่ตรงกับตัวกรอง"}
            description={(rows ?? []).length === 0 ? "เปิดโปรเจกต์แล้วสร้างลิงก์ให้ลูกค้าดูได้ที่หน้า ตรวจงานกับลูกค้า" : "ลองเปลี่ยนคำค้นหาหรือตัวกรอง"}
          />
        </Panel>
      ) : (
        <Panel padded={false}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>โปรเจกต์</TableHead>
                <TableHead>ลูกค้า</TableHead>
                <TableHead>สถานะ</TableHead>
                <TableHead>ลิงก์ที่ใช้งานอยู่</TableHead>
                <TableHead>ความเห็นค้าง</TableHead>
                <TableHead>ผลตรวจล่าสุด</TableHead>
                <TableHead>ความเคลื่อนไหวล่าสุด</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.projectId}>
                  <TableCell className="font-medium text-brand-navy">
                    <Link href={`/website-builder/projects/${r.projectId}/review`} className="hover:text-brand-blue">{r.projectName}</Link>
                  </TableCell>
                  <TableCell>{r.customerName || "-"}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ProjectStatusChip status={r.status as ProjectStatus} />
                      {r.locked ? <Chip tone="warn"><Lock className="h-3 w-3" />ล็อกแล้ว</Chip> : null}
                    </div>
                  </TableCell>
                  <TableCell className="text-[13px]">
                    {r.activePreview ? (
                      <div className="grid gap-0.5">
                        <span className="font-medium">{r.activePreview.label || "ลิงก์พรีวิว"}</span>
                        <span className="text-gray-500">หมดอายุ {fmtDate(r.activePreview.expiresAt)}</span>
                        <span className="text-gray-500">
                          เปิดดู {r.activePreview.viewCount} ครั้ง
                          {r.activePreview.lastViewedAt ? ` · ล่าสุด ${fmtDateTime(r.activePreview.lastViewedAt)}` : ""}
                        </span>
                      </div>
                    ) : (
                      <span className="text-gray-500">ยังไม่มีลิงก์</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.openComments > 0 ? <Chip tone="warn">{r.openComments}</Chip> : <span className="text-gray-500">0</span>}
                  </TableCell>
                  <TableCell className="text-[13px]">
                    {r.lastDecision ? (
                      <div className="grid gap-0.5">
                        <span>
                          <Chip tone={r.lastDecision.decision === "APPROVED" ? "ok" : r.lastDecision.decision === "CHANGES_REQUESTED" ? "warn" : "muted"}>
                            {decisionLabel(r.lastDecision.decision)}
                          </Chip>
                        </span>
                        <span className="text-gray-500">{r.lastDecision.approverName} · {fmtDate(r.lastDecision.createdAt)}</span>
                      </div>
                    ) : (
                      <span className="text-gray-500">-</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-[13px] text-gray-500">{fmtDateTime(r.lastActivityAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}
    </div>
  );
}
