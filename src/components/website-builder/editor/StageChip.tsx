"use client";

import Link from "next/link";

/** Where the editor sits in the project flow: stage 4 of 7, with a way on to the client review. */
export default function StageChip({ projectId }: { projectId: string }) {
  return (
    <div className="flex shrink-0 items-center gap-2 text-xs text-gray-500">
      <span>ขั้นที่ 4 จาก 7 แก้ไขหน้า</span>
      <Link href={`/website-builder/projects/${encodeURIComponent(projectId)}/review`} className="font-medium text-brand-blue hover:underline">
        ถัดไป: ลูกค้าตรวจ
      </Link>
    </div>
  );
}
