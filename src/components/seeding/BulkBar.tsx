"use client";

import { useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WORK_STATUSES, WORK_STATUS_LABEL, type PostDTO, type WorkStatus } from "@/lib/seeding/types";
import AiJobDialog from "./AiJobDialog";
import ReadCommentsDialog from "./ReadCommentsDialog";
import { replyText } from "./filters";
import type { CommentRequest, ImageRequest } from "./usePaidJobs";

/**
 * Acts on the ticked posts. The buttons that cost money (read comments, replies, pictures) only open a dialog that
 * shows the price; the paid work starts when the dialog's confirm button is clicked.
 */
export default function BulkBar({ posts, apifyReady, aiReady, onAssignee, onStatus, onClear, onReadComments, onReplies, onImages }: {
  /** The ticked posts. */
  posts: PostDTO[];
  apifyReady: boolean;
  aiReady: boolean;
  onAssignee: (name: string) => void;
  onStatus: (s: WorkStatus) => void;
  onClear: () => void;
  onReadComments: (groups: CommentRequest[], perPost: number, reread: boolean) => void;
  onReplies: (ids: string[]) => void;
  onImages: (ids: string[], image: ImageRequest) => void;
}) {
  const [name, setName] = useState("");
  const [dialog, setDialog] = useState<"comments" | "reply" | "image" | null>(null);
  const count = posts.length;
  if (count === 0) return null;
  const canChoose = posts.some((p) => p.answerable && p.workStatus !== "ready" && p.workStatus !== "done" && replyText(p).trim());
  const aiTitle = aiReady ? undefined : "ยังไม่ได้ตั้งค่า OPENROUTER_API_KEY";
  return (
    <>
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-brand-blue/30 bg-brand-mist/60 p-3 text-sm">
      <span className="font-medium text-brand-navy">ติ๊กแล้ว {count} โพสต์</span>
      <div className="flex items-center gap-1.5">
        <Input
          value={name}
          maxLength={80}
          placeholder="ชื่อผู้รับผิดชอบ"
          aria-label="ชื่อผู้รับผิดชอบ"
          className="h-9 w-40"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onAssignee(name.trim()); } }}
        />
        <Button type="button" size="sm" variant="outline" onClick={() => onAssignee(name.trim())}>
          {name.trim() ? "ตั้งผู้รับผิดชอบ" : "ล้างผู้รับผิดชอบ"}
        </Button>
      </div>
      <select
        aria-label="ตั้งสถานะ"
        value=""
        className="h-9 rounded-full border border-input bg-white/90 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        onChange={(e) => { if (e.target.value) onStatus(e.target.value as WorkStatus); }}
      >
        <option value="">ตั้งสถานะ…</option>
        {WORK_STATUSES.map((w) => <option key={w} value={w}>{WORK_STATUS_LABEL[w]}</option>)}
      </select>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" variant="outline" onClick={() => setDialog("comments")}>อ่าน comment</Button>
        <Button type="button" size="sm" variant="outline" disabled={!aiReady} title={aiTitle} onClick={() => setDialog("reply")}>แนะนำคำตอบ</Button>
        <Button type="button" size="sm" variant="outline" disabled={!aiReady} title={aiTitle} onClick={() => setDialog("image")}>สร้างรูป</Button>
        <Button
          type="button"
          size="sm"
          className="bg-emerald-700 text-white hover:bg-emerald-800"
          disabled={!canChoose}
          title={canChoose ? "ใช้ข้อความและรูปที่มีอยู่ของโพสต์ที่ติ๊กไว้" : "โพสต์ที่ติ๊กยังไม่มีข้อความตอบให้เลือก หรือเลือกไปแล้ว"}
          onClick={() => onStatus("ready")}
        >
          <CheckCircle2 className="mr-1.5 h-4 w-4" />
          เลือกใช้ พร้อมตอบ
        </Button>
      </div>
      <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={onClear}>
        <X className="mr-1.5 h-4 w-4" />
        เอาติ๊กออก
      </Button>
    </div>
    {dialog === "comments" ? (
      <ReadCommentsDialog posts={posts} apifyReady={apifyReady} onClose={() => setDialog(null)} onConfirm={onReadComments} />
    ) : null}
    {dialog === "reply" ? <AiJobDialog kind="reply" posts={posts} onClose={() => setDialog(null)} onConfirm={onReplies} /> : null}
    {dialog === "image" ? <AiJobDialog kind="image" posts={posts} onClose={() => setDialog(null)} onConfirm={onImages} /> : null}
    </>
  );
}
