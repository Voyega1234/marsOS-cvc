"use client";

/**
 * Seeding: Lemon8 posts of one project, and the runner for their paid work (writing posts, drawing pictures).
 * Paid work starts only from a call that a click made (the "ดึงอันดับ" form with Lemon8 ticked, or a button in the
 * Lemon8 panel). Loading and polling never start it. One draft draws one picture at a time (the server holds a claim
 * per draft); different drafts draw side by side, at most MAX_PARALLEL at once.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DEFAULT_LEMON8_SETUP, type DraftDTO, type Lemon8Setup, type WorkStatus } from "@/lib/seeding/types";
import { SD_API, api, errMsg, useApiData } from "./shared";

const MAX_PARALLEL = 3;
const POLL_MS = 5000;

export interface DraftPatch {
  title?: string;
  body?: string;
  /** Space or comma separated; the server adds the # and drops repeats. */
  hashtags?: string;
  selected?: boolean;
  workStatus?: WorkStatus;
  assignee?: string;
  note?: string;
}

export interface DrawRequest {
  /** Picture n of the AI's plan for the post. Left out with idea/text = the next planned one, or a fresh idea. */
  index?: number;
  idea?: string;
  text?: string;
  withText: boolean;
}

export interface Lemon8Jobs {
  drafts: DraftDTO[];
  /** The Lemon8 table is not in the database yet (the owner has not run the SQL). */
  storageMissing: boolean;
  loadError: string | null;
  /** Search ids whose posts are being written. */
  busyKeywords: ReadonlySet<string>;
  /** Draft ids with a picture queued or being drawn. */
  busyImages: ReadonlySet<string>;
  busy: boolean;
  /** Writes posts for each pulled keyword, then draws the planned pictures when the setup asks for them. Click only. */
  generate: (searchIds: string[], setup: Lemon8Setup) => void;
  /** Draws pictures for one draft, one after another. Click only. */
  draw: (draftId: string, requests: DrawRequest[]) => void;
  upload: (draftId: string, dataUrl: string, cover: boolean) => Promise<boolean>;
  setCover: (draftId: string, imageId: string) => Promise<void>;
  removeImage: (draftId: string, imageId: string) => Promise<void>;
  /** Saves at once on screen; rolls back and tells the user if the server refuses. */
  patch: (draftId: string, patch: DraftPatch) => Promise<boolean>;
  remove: (draftId: string) => Promise<boolean>;
  reload: () => void;
}

/** A 409 "not_runnable" means the draft is already busy elsewhere: reported as null so nobody is told off. */
async function postJson<T>(url: string, body: unknown): Promise<T | null> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (res.ok) return data;
  if (res.status === 409 && data.code === "not_runnable") return null;
  throw new Error(data.error ?? `เกิดข้อผิดพลาด (${res.status})`);
}

export function useLemon8(projectId: string): Lemon8Jobs {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [pollMs, setPollMs] = useState<number | undefined>(undefined);
  const { data, error, storageMissing, reload } = useApiData<{ drafts: DraftDTO[] }>(`${SD_API}/projects/${projectId}/drafts`, pollMs);

  // Kept locally so an edit shows at once; a reload never replaces them while a save is in flight.
  const [drafts, setDrafts] = useState<DraftDTO[]>([]);
  const pending = useRef(0);
  useEffect(() => {
    if (data && pending.current === 0) setDrafts(data.drafts);
  }, [data]);
  const put = useCallback((d: DraftDTO | null | undefined) => {
    if (d && mounted.current) setDrafts((cur) => (cur.some((x) => x.id === d.id) ? cur.map((x) => (x.id === d.id ? d : x)) : [d, ...cur]));
  }, []);

  const [busyKeywords, setBusyKeywords] = useState<ReadonlySet<string>>(new Set());
  const [busyImages, setBusyImages] = useState<ReadonlySet<string>>(new Set());
  const keywordsRef = useRef(new Set<string>());
  // Per draft: the pictures still to draw. A draft is "busy" while it has an entry here.
  const drawQueue = useRef(new Map<string, DrawRequest[]>());
  const drawing = useRef(new Set<string>());
  const sync = useCallback(() => {
    if (!mounted.current) return;
    setBusyKeywords(new Set(keywordsRef.current));
    setBusyImages(new Set(drawQueue.current.keys()));
  }, []);

  const pump = useCallback(() => {
    for (const [draftId, list] of Array.from(drawQueue.current.entries())) {
      if (drawing.current.size >= MAX_PARALLEL) return;
      if (drawing.current.has(draftId)) continue;
      const next = list.shift();
      if (!next) {
        drawQueue.current.delete(draftId);
        continue;
      }
      drawing.current.add(draftId);
      void postJson<{ status: string; error: string | null; draft: DraftDTO | null }>(`${SD_API}/drafts/${draftId}/image`, next)
        .then((r) => {
          if (!r) return;
          put(r.draft);
          if (r.status === "failed" && mounted.current) toast.error(r.error ?? "สร้างรูปไม่สำเร็จ");
        })
        .catch((e) => { if (mounted.current) toast.error(`สร้างรูปไม่สำเร็จ ${errMsg(e)}`); })
        .finally(() => {
          drawing.current.delete(draftId);
          if ((drawQueue.current.get(draftId)?.length ?? 0) === 0) drawQueue.current.delete(draftId);
          sync();
          pump();
        });
    }
    sync();
  }, [put, sync]);

  const draw = useCallback((draftId: string, requests: DrawRequest[]) => {
    if (requests.length === 0) return;
    drawQueue.current.set(draftId, [...(drawQueue.current.get(draftId) ?? []), ...requests]);
    pump();
  }, [pump]);

  const generate = useCallback((searchIds: string[], setup: Lemon8Setup) => {
    const s = { ...DEFAULT_LEMON8_SETUP, ...setup };
    const images = s.images ? s.imageCount : 0;
    for (const searchId of searchIds) {
      if (keywordsRef.current.has(searchId)) continue;
      keywordsRef.current.add(searchId);
      void postJson<{ drafts: DraftDTO[] }>(`${SD_API}/projects/${projectId}/drafts`, { searchId, mode: s.mode, value: s.value, images })
        .then((r) => {
          if (!r || !mounted.current) return;
          r.drafts.forEach(put);
          toast.success(`เขียนโพสต์ Lemon8 แล้ว ${r.drafts.length} โพสต์`);
          if (images > 0) {
            for (const d of r.drafts) draw(d.id, d.imagePlan.map((_, index) => ({ index, withText: s.imageText })));
          }
        })
        .catch((e) => { if (mounted.current) toast.error(`เขียนโพสต์ Lemon8 ไม่สำเร็จ ${errMsg(e)}`); })
        .finally(() => {
          keywordsRef.current.delete(searchId);
          sync();
          void reload();
        });
    }
    sync();
  }, [draw, projectId, put, reload, sync]);

  async function edit<T>(fn: () => Promise<T>, failText: string): Promise<T | null> {
    pending.current++;
    try {
      return await fn();
    } catch (e) {
      if (mounted.current) toast.error(`${failText} ${errMsg(e)}`);
      return null;
    } finally {
      pending.current--;
    }
  }

  const patch = useCallback(async (draftId: string, p: DraftPatch) => {
    const before = drafts.find((d) => d.id === draftId);
    if (before) {
      // Hashtags are cleaned on the server; the rest shows at once.
      const { hashtags: _h, ...plain } = p;
      void _h;
      put({ ...before, ...plain, assignee: p.assignee !== undefined ? p.assignee || null : before.assignee, note: p.note !== undefined ? p.note || null : before.note });
    }
    const r = await edit(() => api<{ draft: DraftDTO }>(`${SD_API}/drafts/${draftId}`, { method: "PATCH", json: p }), "บันทึกไม่สำเร็จ");
    if (r) put(r.draft);
    else if (before) put(before);
    return r !== null;
  }, [drafts, put]);

  const upload = useCallback(async (draftId: string, dataUrl: string, cover: boolean) => {
    const r = await edit(() => api<{ draft: DraftDTO }>(`${SD_API}/drafts/${draftId}/image`, { method: "PUT", json: { image: dataUrl, cover } }), "อัปโหลดรูปไม่สำเร็จ");
    if (r) put(r.draft);
    return r !== null;
  }, [put]);

  const setCover = useCallback(async (draftId: string, imageId: string) => {
    const r = await edit(() => api<{ draft: DraftDTO }>(`${SD_API}/drafts/${draftId}/image`, { method: "PATCH", json: { imageId } }), "ตั้งเป็นปกไม่สำเร็จ");
    if (r) put(r.draft);
  }, [put]);

  const removeImage = useCallback(async (draftId: string, imageId: string) => {
    const r = await edit(() => api<{ draft: DraftDTO }>(`${SD_API}/drafts/${draftId}/image?imageId=${encodeURIComponent(imageId)}`, { method: "DELETE" }), "ลบรูปไม่สำเร็จ");
    if (r) put(r.draft);
  }, [put]);

  const remove = useCallback(async (draftId: string) => {
    const r = await edit(() => api(`${SD_API}/drafts/${draftId}`, { method: "DELETE" }), "ลบโพสต์ไม่สำเร็จ");
    if (r !== null && mounted.current) setDrafts((cur) => cur.filter((d) => d.id !== draftId));
    return r !== null;
  }, []);

  const busy = busyKeywords.size > 0 || busyImages.size > 0;
  // Reload every 5 s only while something runs here or on the server (another tab, a long draw).
  const serverRunning = drafts.some((d) => d.imageStatus === "running");
  useEffect(() => setPollMs(busy || serverRunning ? POLL_MS : undefined), [busy, serverRunning]);

  return {
    drafts,
    storageMissing,
    loadError: error,
    busyKeywords,
    busyImages,
    busy,
    generate,
    draw,
    upload,
    setCover,
    removeImage,
    patch,
    remove,
    reload: () => void reload(),
  };
}
