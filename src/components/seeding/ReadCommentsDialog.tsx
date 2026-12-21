"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ds";
import { COMMENTS_PER_POST, DEFAULT_COMMENTS_PER_POST, PLATFORM_LABEL, type PostDTO } from "@/lib/seeding/types";
import { planCommentRead } from "./filters";
import { thb } from "./shared";
import type { CommentRequest } from "./usePaidJobs";

/** Comments read per post unless the user picks another number. The board quotes with the same number. */
export const DEFAULT_READ_PER_POST = DEFAULT_COMMENTS_PER_POST;

function price(usd: number): string {
  return usd <= 0 ? "ฟรี" : `ไม่เกิน ${thb(usd)}`;
}

/** Asks before reading the comments of the ticked posts. Mounted only while open, so every open starts fresh. */
export default function ReadCommentsDialog({ onClose, posts, apifyReady, onConfirm }: {
  onClose: () => void;
  posts: PostDTO[];
  apifyReady: boolean;
  onConfirm: (groups: CommentRequest[], perPost: number, reread: boolean) => void;
}) {
  const [perPost, setPerPost] = useState<number>(DEFAULT_READ_PER_POST);
  const [reread, setReread] = useState(false);
  const plan = useMemo(() => planCommentRead(posts, { perPost, reread, apifyReady }), [posts, perPost, reread, apifyReady]);

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="grid-cols-1">
        <DialogHeader>
          <DialogTitle>อ่าน comment</DialogTitle>
          <DialogDescription>
            {plan.readCount > 0 ? `จะอ่าน comment ของ ${plan.readCount} โพสต์` : "ไม่มีโพสต์ที่อ่านได้ในตอนนี้"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3 text-sm">
          <div className="grid grid-cols-1 gap-1.5">
            <span className="text-[13px] text-brand-navy">จำนวน comment ต่อโพสต์</span>
            <Segmented<string>
              ariaLabel="จำนวน comment ต่อโพสต์"
              size="sm"
              value={String(perPost)}
              onChange={(v) => setPerPost(Number(v))}
              options={COMMENTS_PER_POST.map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>

          {plan.readBefore > 0 ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={reread} onChange={(e) => setReread(e.target.checked)} />
              อ่านซ้ำโพสต์ที่อ่านแล้วด้วย
            </label>
          ) : null}

          {plan.groups.length > 0 ? (
            <ul className="grid grid-cols-1 gap-1 rounded-xl border border-gray-200 bg-white/70 p-3">
              {plan.groups.map((g) => (
                <li key={g.platform} className="flex items-center justify-between gap-3">
                  <span>{PLATFORM_LABEL[g.platform]} {g.ids.length} โพสต์</span>
                  <span className="tabular-nums text-gray-600">{price(g.maxUsd)}</span>
                </li>
              ))}
              <li className="mt-1 flex items-center justify-between gap-3 border-t border-gray-200 pt-1.5 font-medium text-brand-navy">
                <span>รวม</span>
                <span className="tabular-nums">{price(plan.totalUsd)}</span>
              </li>
            </ul>
          ) : null}

          <p className="text-xs text-gray-500">ราคาสูงสุด คิดเงินตามจำนวน comment ที่ได้จริง</p>

          {plan.unsupported + plan.noApify + plan.alreadyRead + plan.running > 0 ? (
            <ul className="grid grid-cols-1 gap-0.5 text-xs text-gray-600">
              {plan.unsupported > 0 ? <li>ไม่รวม {plan.unsupported} โพสต์ ยังอ่าน comment ไม่ได้ (X และ Threads)</li> : null}
              {plan.noApify > 0 ? <li>ไม่รวม {plan.noApify} โพสต์ ยังไม่ได้ตั้งค่า APIFY_TOKEN</li> : null}
              {plan.alreadyRead > 0 ? <li>ไม่รวม {plan.alreadyRead} โพสต์ อ่านแล้ว</li> : null}
              {plan.running > 0 ? <li>ไม่รวม {plan.running} โพสต์ กำลังอ่านอยู่</li> : null}
            </ul>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>ยกเลิก</Button>
          <Button
            type="button"
            disabled={plan.readCount === 0}
            onClick={() => {
              onConfirm(plan.groups.map((g) => ({ platform: g.platform, ids: g.ids })), perPost, reread);
              onClose();
            }}
          >
            อ่าน comment {plan.readCount > 0 ? `${plan.readCount} โพสต์` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
