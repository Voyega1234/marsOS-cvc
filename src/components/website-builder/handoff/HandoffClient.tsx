"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader, UnderlineTabs } from "@/components/ds";
import type { PageWithDoc } from "@/lib/website-builder/pages-types";
import { errMsg } from "../shared";
import { getJson } from "./api";
import { FigmaPanel } from "./FigmaPanel";
import { HandoffHistory } from "./HandoffHistory";
import { StitchPanel } from "./StitchPanel";
import { rootSections } from "./handoff-logic";

type Tab = "figma" | "stitch";

export default function HandoffClient({ projectId, pageId, projectName, pageTitle }: {
  projectId: string;
  pageId: string;
  projectName: string;
  pageTitle: string;
}) {
  const [tab, setTab] = useState<Tab>("figma");
  const [roots, setRoots] = useState<{ id: string; label: string }[]>([]);
  const [revision, setRevision] = useState<number | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  const loadPage = useCallback(async (): Promise<{ revision: number; roots: { id: string; label: string }[] } | null> => {
    try {
      const data = await getJson<PageWithDoc>(`/api/website-builder/pages/${encodeURIComponent(pageId)}`);
      const sections = rootSections(data.doc);
      setRoots(sections);
      setRevision(data.page.revision);
      setPageError(null);
      return { revision: data.page.revision, roots: sections };
    } catch (e) {
      setPageError(errMsg(e, "โหลดข้อมูลหน้าไม่สำเร็จ"));
      return null;
    }
  }, [pageId]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const bumpHistory = useCallback(() => setHistoryKey((k) => k + 1), []);

  const editorHref = `/website-builder/projects/${projectId}/pages/${pageId}`;

  return (
    <div>
      <PageHeader
        eyebrow={<Link href={`/website-builder/projects/${projectId}`} className="hover:underline">← {projectName}</Link>}
        title="ส่งงานต่อ Figma / Google Stitch"
        subtitle={
          <>
            หน้า “{pageTitle}” ·{" "}
            <Link href={editorHref} className="text-brand-navy underline-offset-2 hover:underline">กลับไปแก้ไขหน้า</Link>
            {revision !== null ? <> · รุ่นปัจจุบัน {revision}</> : null}
          </>
        }
      />

      {pageError ? (
        <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          {pageError}
        </div>
      ) : null}

      <UnderlineTabs
        className="mb-4"
        tabs={[{ id: "figma" as Tab, label: "Figma" }, { id: "stitch" as Tab, label: "Google Stitch" }]}
        value={tab}
        onChange={setTab}
      />

      <div className="grid gap-5">
        {tab === "figma" ? (
          <FigmaPanel pageId={pageId} editorHref={editorHref} onChanged={() => { void loadPage(); bumpHistory(); }} onHistory={bumpHistory} />
        ) : (
          <StitchPanel
            pageId={pageId}
            editorHref={editorHref}
            roots={roots}
            reloadPage={loadPage}
            onChanged={() => { void loadPage(); bumpHistory(); }}
            onHistory={bumpHistory}
          />
        )}
        <HandoffHistory pageId={pageId} reloadKey={historyKey} />
      </div>
    </div>
  );
}
