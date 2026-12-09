"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ProjectDesignSystemDto } from "@/lib/website-builder/design-library-types";
import { apiJson, isAbort } from "../design-library/api";
import { ColorSwatch } from "../design-library/DesignPreviewMock";

/** One compact row on the build step: which library design the project uses. Renders nothing when it cannot be read. */
export default function DesignInUse({ projectId }: { projectId: string }) {
  const [dto, setDto] = useState<ProjectDesignSystemDto | null>(null);
  const designHref = `/website-builder/projects/${encodeURIComponent(projectId)}/design`;

  useEffect(() => {
    const ctrl = new AbortController();
    apiJson<ProjectDesignSystemDto>(`/api/website-builder/projects/${encodeURIComponent(projectId)}/design-system`, { signal: ctrl.signal })
      .then((d) => { if (!ctrl.signal.aborted) setDto(d); })
      .catch((e) => { if (!isAbort(e)) setDto(null); });
    return () => ctrl.abort();
  }, [projectId]);

  if (!dto) return null;
  const linkCls = "text-sm font-medium text-brand-blue hover:underline";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-brand-mist/60 px-4 py-2.5 text-sm">
      {dto.libraryId ? (
        <>
          <span className="text-brand-navy">ดีไซน์ที่ใช้: <span className="font-semibold">{dto.libraryName ?? "ดีไซน์จากคลัง"}</span></span>
          <span className="flex items-center gap-1">
            {dto.preview.palette.slice(0, 6).map((c, i) => <ColorSwatch key={`${c}-${i}`} value={c} className="h-4 w-4" />)}
          </span>
          <Link href={designHref} className={linkCls}>เปลี่ยน</Link>
        </>
      ) : (
        <>
          <span className="text-gray-500">ยังไม่ได้เลือกดีไซน์ ระบบจะใช้ดีไซน์เริ่มต้น</span>
          <Link href={designHref} className={linkCls}>เลือกดีไซน์</Link>
        </>
      )}
    </div>
  );
}
