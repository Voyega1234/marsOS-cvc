"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Segmented } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { COMMENTS_PER_POST, DEFAULT_COMMENTS_PER_POST, canReadComments, commentQuoteUsd, type PostDTO } from "@/lib/seeding/types";
import { fmtDateTime, thb } from "./shared";
import type { PaidJobs } from "./usePaidJobs";

/** Reads the comments of one post. The paid work starts only from the button, next to its price. */
export default function ReadCommentsBox({ post: p, apifyReady, jobs }: { post: PostDTO; apifyReady: boolean; jobs: PaidJobs }) {
  const [perPost, setPerPost] = useState<number>(DEFAULT_COMMENTS_PER_POST);
  const readable = canReadComments(p.platform);
  const needsApify = p.platform !== "pantip" && !apifyReady;
  const busyC = jobs.busyComments.has(p.id) || p.commentStatus === "running";
  const quote = p.platform !== "pantip" && canReadComments(p.platform) ? commentQuoteUsd(p.platform, 1, perPost) : 0;
  return (
    <section className="grid grid-cols-1 gap-2 rounded-xl border border-gray-200 bg-white/70 p-3">
      {readable ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented<string>
              ariaLabel="จำนวน comment ที่จะอ่าน"
              size="sm"
              value={String(perPost)}
              onChange={(v) => setPerPost(Number(v))}
              options={COMMENTS_PER_POST.map((n) => ({ value: String(n), label: String(n) }))}
            />
            <Button
              type="button"
              size="sm"
              disabled={busyC || needsApify}
              title={needsApify ? "ยังไม่ได้ตั้งค่า APIFY_TOKEN" : undefined}
              onClick={() => jobs.readComments([{ platform: p.platform, ids: [p.id] }], perPost, !!p.commentReadAt)}
            >
              {busyC ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              {p.commentReadAt ? "อ่านใหม่" : "อ่าน comment"}
            </Button>
          </div>
          <p className="text-xs text-gray-500">
            ราคา {quote <= 0 ? "ฟรี" : `ไม่เกิน ${thb(quote)}`} (ราคาสูงสุด คิดเงินตามจำนวน comment ที่ได้จริง)
            {p.commentReadAt ? ` · อ่านล่าสุด ${fmtDateTime(p.commentReadAt)} ได้ ${p.commentReadCount} comment${p.commentTotal != null ? ` จาก ${p.commentTotal}` : ""}` : ""}
          </p>
          {p.commentStatus === "failed" ? <p className="text-xs text-red-600">อ่านไม่ได้ {p.commentError ?? ""}</p> : null}
        </>
      ) : (
        <p className="text-xs text-gray-500">ยังอ่าน comment ของแพลตฟอร์มนี้ไม่ได้</p>
      )}
    </section>
  );
}
