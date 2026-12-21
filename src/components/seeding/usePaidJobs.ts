"use client";

/**
 * Seeding: the runner for paid jobs (reading comments, writing replies, drawing pictures).
 * Every job is started by a call that comes from a click handler. Nothing here starts on load, on a timer or on a retry.
 * Jobs wait in a queue and at most MAX_PARALLEL requests are in flight at once. A key that is already queued or
 * running is skipped, so a double click never pays twice.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { COMMENT_BATCH, type ImageStyle, type Platform } from "@/lib/seeding/types";
import { SD_API, errMsg } from "./shared";

const MAX_PARALLEL = 3;

type Kind = "comments" | "reply" | "image";

interface Outcome {
  ok: number;
  fail: number;
  /** First error text, shown when the whole run was one post. */
  error: string | null;
}

interface Task {
  run: number;
  keys: string[];
  exec: () => Promise<Outcome>;
}

interface RunRecord {
  kind: Kind;
  tasks: number;
  ok: number;
  fail: number;
  error: string | null;
  total: number;
}

/** A 409 "not_runnable" means someone else is already doing it: reported as null so nobody is told off. */
async function sendJson<T>(url: string, body: unknown): Promise<T | null> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (res.ok) return data;
  if (res.status === 409 && data.code === "not_runnable") return null;
  throw new Error(data.error ?? `เกิดข้อผิดพลาด (${res.status})`);
}

function summary(kind: Kind, ok: number, fail: number): string {
  if (kind === "comments") return `อ่าน comment เสร็จ ${ok} โพสต์${fail > 0 ? ` อ่านไม่ได้ ${fail} โพสต์` : ""}`;
  if (kind === "reply") return `แนะนำคำตอบเสร็จ ${ok} โพสต์${fail > 0 ? ` ทำไม่สำเร็จ ${fail} โพสต์` : ""}`;
  return `สร้างรูปเสร็จ ${ok} โพสต์${fail > 0 ? ` ทำไม่สำเร็จ ${fail} โพสต์` : ""}`;
}

export interface CommentRequest {
  platform: Platform;
  ids: string[];
}

export interface ImageRequest {
  /** What is in the picture. Empty = the idea in the recommended reply. */
  idea?: string;
  style: ImageStyle;
  /** Text on the picture, for the styles that have text. Empty = the AI writes a short one. */
  text?: string;
}

export interface PaidJobs {
  busyComments: ReadonlySet<string>;
  busyReplies: ReadonlySet<string>;
  busyImages: ReadonlySet<string>;
  /** True while anything is queued or running. */
  busy: boolean;
  readComments: (groups: CommentRequest[], perPost: number, reread: boolean) => void;
  writeReplies: (ids: string[]) => void;
  drawImages: (ids: string[], req: ImageRequest) => void;
}

export function usePaidJobs(opts: { projectId: string; onSettled: () => void }): PaidJobs {
  const { projectId, onSettled } = opts;
  const mounted = useRef(true);
  const inFlight = useRef(new Set<string>());
  const queue = useRef<Task[]>([]);
  const active = useRef(0);
  const runs = useRef(new Map<number, RunRecord>());
  const runSeq = useRef(0);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  const [busy, setBusy] = useState({ comments: new Set<string>(), replies: new Set<string>(), images: new Set<string>() });
  const [queued, setQueued] = useState(0);
  const [working, setWorking] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const sync = useCallback(() => {
    if (!mounted.current) return;
    const comments = new Set<string>();
    const replies = new Set<string>();
    const images = new Set<string>();
    inFlight.current.forEach((k) => {
      const cut = k.indexOf(":");
      const kind = k.slice(0, cut);
      const id = k.slice(cut + 1);
      if (kind === "comments") comments.add(id);
      else if (kind === "reply") replies.add(id);
      else if (kind === "image") images.add(id);
    });
    setBusy({ comments, replies, images });
    setQueued(queue.current.length);
    setWorking(active.current);
  }, []);

  const finishRun = useCallback((runId: number) => {
    const r = runs.current.get(runId);
    if (!r) return;
    r.tasks--;
    if (r.tasks > 0) return;
    runs.current.delete(runId);
    if (!mounted.current) return;
    if (r.ok === 0 && r.fail === 0) return;
    if (r.total === 1 && r.fail === 1 && r.error) toast.error(r.error);
    else if (r.fail > 0) toast.error(summary(r.kind, r.ok, r.fail));
    else toast.success(summary(r.kind, r.ok, 0));
  }, []);

  const pump = useCallback(() => {
    while (active.current < MAX_PARALLEL && queue.current.length > 0) {
      const task = queue.current.shift() as Task;
      active.current++;
      const rec = runs.current.get(task.run);
      void task.exec()
        .catch((e): Outcome => ({ ok: 0, fail: task.keys.length, error: errMsg(e) }))
        .then((o) => {
          if (rec) {
            rec.ok += o.ok;
            rec.fail += o.fail;
            if (!rec.error && o.error) rec.error = o.error;
          }
        })
        .finally(() => {
          active.current--;
          for (const k of task.keys) inFlight.current.delete(k);
          finishRun(task.run);
          sync();
          if (mounted.current) settledRef.current();
          pump();
        });
    }
    sync();
  }, [finishRun, sync]);

  /** Adds tasks of one click as one run. Keys already queued or running are dropped first. */
  const enqueue = useCallback((kind: Kind, specs: { keys: string[]; exec: () => Promise<Outcome> }[]) => {
    const runId = ++runSeq.current;
    const rec: RunRecord = { kind, tasks: 0, ok: 0, fail: 0, error: null, total: 0 };
    for (const s of specs) {
      if (s.keys.length === 0) continue;
      for (const k of s.keys) inFlight.current.add(k);
      queue.current.push({ run: runId, keys: s.keys, exec: s.exec });
      rec.tasks++;
      rec.total += s.keys.length;
    }
    if (rec.tasks === 0) return;
    runs.current.set(runId, rec);
    pump();
  }, [pump]);

  const fresh = useCallback((kind: Kind, ids: string[]): string[] => {
    return Array.from(new Set(ids)).filter((id) => !inFlight.current.has(`${kind}:${id}`));
  }, []);

  const readComments = useCallback((groups: CommentRequest[], perPost: number, reread: boolean) => {
    const specs: { keys: string[]; exec: () => Promise<Outcome> }[] = [];
    for (const g of groups) {
      const ids = fresh("comments", g.ids);
      for (let i = 0; i < ids.length; i += COMMENT_BATCH) {
        const chunk = ids.slice(i, i + COMMENT_BATCH);
        specs.push({
          keys: chunk.map((id) => `comments:${id}`),
          exec: async () => {
            const r = await sendJson<{ results: { id: string; status: string; error: string | null }[] }>(
              `${SD_API}/projects/${projectId}/comments`,
              { ids: chunk, perPost, reread },
            );
            if (!r) return { ok: 0, fail: 0, error: null };
            let ok = 0;
            let fail = 0;
            let error: string | null = null;
            for (const x of r.results) {
              if (x.status === "done") ok++;
              else { fail++; if (!error) error = x.error; }
            }
            return { ok, fail, error };
          },
        });
      }
    }
    enqueue("comments", specs);
  }, [enqueue, fresh, projectId]);

  const one = useCallback((kind: "reply" | "image", id: string, path: string, body: unknown) => ({
    keys: [`${kind}:${id}`],
    exec: async (): Promise<Outcome> => {
      const r = await sendJson<{ status: string; error: string | null }>(`${SD_API}/posts/${id}/${path}`, body);
      if (!r) return { ok: 0, fail: 0, error: null };
      return r.status === "done" ? { ok: 1, fail: 0, error: null } : { ok: 0, fail: 1, error: r.error };
    },
  }), []);

  const writeReplies = useCallback((ids: string[]) => {
    enqueue("reply", fresh("reply", ids).map((id) => one("reply", id, "reply", {})));
  }, [enqueue, fresh, one]);

  const drawImages = useCallback((ids: string[], req: ImageRequest) => {
    enqueue("image", fresh("image", ids).map((id) => one("image", id, "image", req)));
  }, [enqueue, fresh, one]);

  // Jobs that are still waiting are lost when the tab closes (the ones already sent keep running on the server).
  useEffect(() => {
    if (queued === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [queued]);

  return {
    busyComments: busy.comments,
    busyReplies: busy.replies,
    busyImages: busy.images,
    busy: queued > 0 || working > 0,
    readComments,
    writeReplies,
    drawImages,
  };
}
