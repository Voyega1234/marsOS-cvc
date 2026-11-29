"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, MessageSquareText, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip, EmptyState, Panel } from "@/components/ds";
import {
  CLIENT_REVIEW_LIMITS, type CommentDto, type CommentStatusFilter, type PreviewDto,
} from "@/lib/website-builder/reviews-types";
import { Field, api, errMsg, fmtDateTime, selectCls } from "../shared";
import { Notice, ToggleRow } from "./review-ui";
import { buildThreads } from "./reviews-logic";

export interface PageOption { id: string; title: string }

const FILTERS: { value: CommentStatusFilter; label: string }[] = [
  { value: "OPEN", label: "ค้างอยู่" },
  { value: "RESOLVED", label: "แก้แล้ว" },
  { value: "ALL", label: "ทั้งหมด" },
];

function CommentRow({ c, reply, pageTitle }: { c: CommentDto; reply?: boolean; pageTitle: Record<string, string> }) {
  return (
    <div className={`grid gap-1 text-[13px] ${reply ? "ml-4 border-l-2 border-gray-100 pl-3" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={c.authorType === "CLIENT" ? "info" : "muted"}>{c.authorType === "CLIENT" ? "ลูกค้า" : "ทีมงาน"}</Chip>
        <span className="font-semibold text-brand-navy">{c.authorName}</span>
        <span className="text-xs text-gray-500">{fmtDateTime(c.createdAt)}</span>
        {c.status === "RESOLVED" ? <Chip tone="ok" dot>แก้แล้ว</Chip> : null}
      </div>
      {c.pageId ? <div className="text-xs text-gray-500">หน้า: {pageTitle[c.pageId] ?? "(หน้าที่ถูกลบหรือไม่พบ)"}</div> : null}
      {c.anchor.textPreview ? (
        <blockquote className="rounded-lg bg-brand-mist px-2.5 py-1.5 text-xs text-gray-600">“{c.anchor.textPreview}”</blockquote>
      ) : null}
      <p className="whitespace-pre-wrap break-words">{c.body}</p>
    </div>
  );
}

export default function CommentsPanel({ projectId, pages, activePreview, refreshKey }: {
  projectId: string;
  pages: PageOption[];
  activePreview: PreviewDto | null;
  /** Bumped by the parent when something else changed. */
  refreshKey: number;
}) {
  const L = CLIENT_REVIEW_LIMITS;
  const [filter, setFilter] = useState<CommentStatusFilter>("OPEN");
  const [comments, setComments] = useState<CommentDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);

  const [body, setBody] = useState("");
  const [pageId, setPageId] = useState("");
  const [onBehalf, setOnBehalf] = useState(false);
  const [clientName, setClientName] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const pageTitle = useMemo(() => {
    const m: Record<string, string> = {};
    pages.forEach((p) => { m[p.id] = p.title; });
    return m;
  }, [pages]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const d = await api<{ comments: CommentDto[] }>(`/api/website-builder/projects/${projectId}/comments?status=${filter}`);
      setComments(d.comments);
    } catch (e) {
      setLoadError(errMsg(e, "โหลดความคิดเห็นไม่สำเร็จ"));
    } finally {
      setLoading(false);
    }
  }, [projectId, filter]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  const threads = useMemo(() => buildThreads(comments ?? []), [comments]);

  async function setStatus(c: CommentDto, status: "RESOLVED" | "OPEN") {
    setBusyId(c.id);
    try {
      await api(`/api/website-builder/comments/${c.id}`, { method: "PATCH", json: { status } });
      toast.success(status === "RESOLVED" ? "ทำเครื่องหมายว่าแก้แล้ว" : "เปิดความคิดเห็นใหม่แล้ว");
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  async function sendReply(parent: CommentDto) {
    const text = replyBody.trim();
    if (!text) { toast.error("กรุณาพิมพ์ข้อความตอบกลับ"); return; }
    setReplyBusy(true);
    try {
      await api(`/api/website-builder/projects/${projectId}/comments`, {
        method: "POST",
        json: { body: text, parentId: parent.id, pageId: parent.pageId ?? undefined },
      });
      toast.success("ตอบกลับแล้ว");
      setReplyTo(null);
      setReplyBody("");
      await load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setReplyBusy(false);
    }
  }

  async function addComment() {
    const text = body.trim();
    const name = clientName.trim();
    if (!text) { setAddError("กรุณาพิมพ์ความคิดเห็น"); return; }
    if (onBehalf && !name) { setAddError("กรุณาระบุชื่อลูกค้า"); return; }
    setAdding(true);
    setAddError(null);
    try {
      await api(`/api/website-builder/projects/${projectId}/comments`, {
        method: "POST",
        json: {
          body: text,
          pageId: pageId || undefined,
          onBehalfOf: onBehalf ? name : undefined,
          previewId: onBehalf && activePreview ? activePreview.id : undefined,
        },
      });
      toast.success("เพิ่มความคิดเห็นแล้ว");
      setBody("");
      await load();
    } catch (e) {
      const m = errMsg(e);
      setAddError(m);
      toast.error(m);
    } finally {
      setAdding(false);
    }
  }

  return (
    <Panel
      title="ความคิดเห็น"
      subtitle="ความเห็นของลูกค้าและทีมงาน ลูกค้าเขียนเองบนลิงก์ยังไม่ได้ ทีมงานบันทึกแทนลูกค้าได้ที่ฟอร์มด้านล่าง"
      actions={
        <select className={`${selectCls} w-36`} aria-label="กรองความคิดเห็น" value={filter} onChange={(e) => setFilter(e.target.value as CommentStatusFilter)}>
          {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      }
    >
      <div className="mt-3 grid gap-4">
        {loading && comments === null ? (
          <div className="flex items-center gap-2 py-6 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />กำลังโหลด...</div>
        ) : loadError ? (
          <Notice tone="bad">{loadError} <button type="button" className="underline" onClick={() => void load()}>ลองอีกครั้ง</button></Notice>
        ) : threads.length === 0 ? (
          <EmptyState icon={<MessageSquareText className="h-6 w-6" />} title="ไม่มีความคิดเห็นในตัวกรองนี้" />
        ) : (
          <ul className="grid gap-3">
            {threads.map((t) => (
              <li key={t.root.id} className="grid gap-2 rounded-2xl border border-gray-100 p-3">
                <CommentRow c={t.root} pageTitle={pageTitle} />
                {t.replies.map((r) => <CommentRow key={r.id} c={r} reply pageTitle={pageTitle} />)}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => { setReplyTo(replyTo === t.root.id ? null : t.root.id); setReplyBody(""); }}>ตอบกลับ</Button>
                  {t.root.status === "OPEN" ? (
                    <Button type="button" size="sm" variant="outline" disabled={busyId === t.root.id} onClick={() => void setStatus(t.root, "RESOLVED")}>
                      {busyId === t.root.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}ทำเครื่องหมายว่าแก้แล้ว
                    </Button>
                  ) : (
                    <Button type="button" size="sm" variant="outline" disabled={busyId === t.root.id} onClick={() => void setStatus(t.root, "OPEN")}>
                      {busyId === t.root.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}เปิดใหม่
                    </Button>
                  )}
                </div>
                {replyTo === t.root.id ? (
                  <div className="grid gap-2">
                    <Textarea rows={3} value={replyBody} maxLength={L.commentBodyMax} placeholder="ตอบกลับในนามทีมงาน" aria-label="ข้อความตอบกลับ" onChange={(e) => setReplyBody(e.target.value)} />
                    <div className="flex gap-2">
                      <Button type="button" size="sm" disabled={replyBusy} onClick={() => void sendReply(t.root)}>
                        {replyBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}ส่งตอบกลับ
                      </Button>
                      <Button type="button" size="sm" variant="outline" disabled={replyBusy} onClick={() => setReplyTo(null)}>ยกเลิก</Button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-3 rounded-2xl border border-gray-100 p-3">
          <div className="text-[13px] font-semibold text-brand-navy">เพิ่มความคิดเห็น</div>
          <Field label="ความคิดเห็น" htmlFor="wb-cm-body">
            <Textarea id="wb-cm-body" rows={3} value={body} maxLength={L.commentBodyMax} disabled={adding} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <Field label="หน้าที่เกี่ยวข้อง (ไม่บังคับ)" htmlFor="wb-cm-page">
            <select id="wb-cm-page" className={selectCls} value={pageId} disabled={adding} onChange={(e) => setPageId(e.target.value)}>
              <option value="">ทั้งเว็บไซต์ / ไม่ระบุหน้า</option>
              {pages.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
          </Field>
          <ToggleRow
            id="wb-cm-behalf" checked={onBehalf} onChange={setOnBehalf} disabled={adding}
            label="บันทึกแทนลูกค้า"
            hint="ใช้เมื่อลูกค้าแจ้งความเห็นทางอื่น (แชต โทร อีเมล) ระบบจะบันทึกเป็นความเห็นของลูกค้าและจดว่าทีมงานคนไหนเป็นผู้พิมพ์"
          />
          {onBehalf ? (
            <Field label="ชื่อลูกค้า *" htmlFor="wb-cm-name" hint={activePreview ? `ผูกกับลิงก์ที่ใช้งานอยู่: ${activePreview.label || "ลิงก์พรีวิว"}` : "ยังไม่มีลิงก์ที่ใช้งานอยู่ ความเห็นจะไม่ผูกกับลิงก์ใด"}>
              <Input id="wb-cm-name" value={clientName} maxLength={L.nameMax} disabled={adding} onChange={(e) => setClientName(e.target.value)} />
            </Field>
          ) : null}
          {addError ? <Notice tone="bad">{addError}</Notice> : null}
          <div>
            <Button type="button" disabled={adding} onClick={() => void addComment()}>
              {adding ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}เพิ่มความคิดเห็น
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
