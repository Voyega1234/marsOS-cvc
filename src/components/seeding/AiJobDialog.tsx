"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IMAGE_EST_USD, REPLY_EST_USD, type PostDTO } from "@/lib/seeding/types";
import { planImage, planReply } from "./filters";
import { thb } from "./shared";

/** Asks before writing replies or drawing pictures for the ticked posts. Mounted only while open. */
export default function AiJobDialog({ kind, posts, onClose, onConfirm }: {
  kind: "reply" | "image";
  posts: PostDTO[];
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const [overwrite, setOverwrite] = useState(false);
  const isReply = kind === "reply";
  const plan = useMemo(() => (isReply ? planReply(posts, overwrite) : planImage(posts, overwrite)), [isReply, posts, overwrite]);
  const each = isReply ? REPLY_EST_USD : IMAGE_EST_USD;
  const count = plan.ids.length;

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="grid-cols-1">
        <DialogHeader>
          <DialogTitle>{isReply ? "แนะนำคำตอบ" : "สร้างรูป"}</DialogTitle>
          <DialogDescription>
            {count > 0
              ? `${isReply ? "จะเขียนคำตอบ" : "จะสร้างรูป"} ${count} โพสต์ ราคาโดยประมาณ ${thb(each * count)} (ประมาณ ${thb(each)} ต่อโพสต์)`
              : "ไม่มีโพสต์ที่ทำได้ในตอนนี้"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-3 text-sm">
          {plan.hadBefore > 0 ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              {isReply ? "เขียนใหม่ทับของเดิม" : "สร้างใหม่ทับรูปเดิม"}
            </label>
          ) : null}

          <ul className="grid grid-cols-1 gap-0.5 text-xs text-gray-600">
            {isReply && plan.unread > 0 ? <li>{plan.unread} โพสต์ยังไม่ได้อ่าน comment คำแนะนำจะดูจากหัวข้ออย่างเดียว</li> : null}
            {!isReply ? <li>รูปสร้างจากไอเดียรูปในคำแนะนำคำตอบของแต่ละโพสต์</li> : null}
            {plan.hasResult > 0 ? <li>ไม่รวม {plan.hasResult} โพสต์ {isReply ? "มีคำตอบแล้ว" : "มีรูปแล้ว"}</li> : null}
            {plan.needsReply > 0 ? <li>ไม่รวม {plan.needsReply} โพสต์ ต้องแนะนำคำตอบก่อน</li> : null}
            {plan.running > 0 ? <li>ไม่รวม {plan.running} โพสต์ กำลังทำอยู่</li> : null}
          </ul>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>ยกเลิก</Button>
          <Button
            type="button"
            disabled={count === 0}
            onClick={() => {
              onConfirm(plan.ids);
              onClose();
            }}
          >
            {isReply ? "แนะนำคำตอบ" : "สร้างรูป"} {count > 0 ? `${count} โพสต์` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
