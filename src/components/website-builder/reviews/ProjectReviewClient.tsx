"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, EmptyState, PageHeader, Panel } from "@/components/ds";
import type { PageDto } from "@/lib/website-builder/pages-types";
import type { ProjectStatus } from "@/lib/website-builder/types";
import type { ApprovalDto, PreviewDto } from "@/lib/website-builder/reviews-types";
import { ProjectStatusChip, api, errMsg } from "../shared";
import ApprovalPanel from "./ApprovalPanel";
import CommentsPanel from "./CommentsPanel";
import PreviewLinksPanel from "./PreviewLinksPanel";
import { pickActivePreview } from "./reviews-logic";

export default function ProjectReviewClient({ projectId, projectName, status, locked }: {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  locked: boolean;
}) {
  const router = useRouter();
  const [previews, setPreviews] = useState<PreviewDto[]>([]);
  const [approvals, setApprovals] = useState<ApprovalDto[]>([]);
  const [pages, setPages] = useState<PageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      const base = `/api/website-builder/projects/${projectId}`;
      const [p, a, g] = await Promise.all([
        api<{ previews: PreviewDto[] }>(`${base}/previews`),
        api<{ approvals: ApprovalDto[] }>(`${base}/approvals`),
        api<{ pages: PageDto[] }>(`${base}/pages`),
      ]);
      setPreviews(p.previews);
      setApprovals(a.approvals);
      setPages(g.pages);
    } catch (e) {
      setError(errMsg(e, "โหลดข้อมูลไม่สำเร็จ"));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  /** After a change that may affect the lock: refresh the server page (new `locked`) and reload every panel. */
  const changed = useCallback(() => {
    router.refresh();
    setVersion((v) => v + 1);
    void load();
  }, [router, load]);

  const activePreview = useMemo(() => pickActivePreview(previews, new Date()), [previews]);
  const pageOptions = useMemo(() => pages.map((p) => ({ id: p.id, title: p.title })), [pages]);

  return (
    <div>
      <PageHeader
        eyebrow={<Link href={`/website-builder/projects/${projectId}`} className="inline-flex items-center gap-1 hover:text-brand-blue"><ArrowLeft className="h-3.5 w-3.5" />กลับไปที่โปรเจกต์</Link>}
        title="ตรวจงานกับลูกค้า"
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{projectName}</span>
            <ProjectStatusChip status={status} />
            {locked ? <Chip tone="warn"><Lock className="h-3 w-3" />ล็อกแล้ว</Chip> : null}
          </span>
        }
      />

      {loading ? (
        <Panel>
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...</div>
        </Panel>
      ) : error ? (
        <Panel>
          <EmptyState
            icon={<AlertTriangle className="h-6 w-6" />}
            title="โหลดข้อมูลไม่สำเร็จ"
            description={error}
            action={<Button onClick={() => { setLoading(true); void load(); }}>ลองอีกครั้ง</Button>}
          />
        </Panel>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="grid gap-4">
            <PreviewLinksPanel projectId={projectId} locked={locked} previews={previews} onChanged={changed} />
            <ApprovalPanel
              projectId={projectId}
              projectName={projectName}
              locked={locked}
              activePreview={activePreview}
              approvals={approvals}
              onChanged={changed}
            />
          </div>
          <CommentsPanel projectId={projectId} pages={pageOptions} activePreview={activePreview} refreshKey={version} />
        </div>
      )}
    </div>
  );
}
