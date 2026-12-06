"use client";

/**
 * State of the visual editor.
 *
 * Two documents: `serverDocRef` is what the server confirmed last; the document on screen is always that plus every
 * queued entry (see editor-logic.ts). `emitOps` applies the ops to the screen document at once and queues them. One
 * request is in flight at a time; every request is built against the server document (hashes re-stamped, same
 * client-chosen ids for inserts) with baseRevision = the revision the server returned last. After an answer the
 * server document becomes truth, ids the server chose are translated in the rest of the queue, and the screen
 * document is rebuilt from the queue that is left (with an empty queue it is the server document itself).
 *
 * Undo and redo keep snapshots of the screen document (max 50) and always replace the whole tree through the tree
 * API, after the queue has been flushed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";
import type { WbDocument, WbNode } from "@/lib/website-builder/tree/types";
import type { ApplyPatchOutput, PageDto } from "@/lib/website-builder/pages-types";
import { EditorApiError, fetchPage, postPatch, putTree, restoreVersion } from "./editor-api";
import {
  applyEntry, coalesceKey, duplicateOps, foldEntries, idTranslation, issueText, moveSiblingOps, renameDocIds, translateOps, type QueueEntry,
} from "./editor-logic";
import type { Device, EmitOps } from "./editor-types";

const HISTORY_MAX = 50;
const COALESCE_MS = 1200;
const DROPPED_MSG = "การแก้ไขบางส่วนใช้ไม่ได้ ระบบโหลดข้อมูลล่าสุดให้แล้ว";
const CONFLICT_MSG = "มีคนแก้ไขหน้านี้ไปก่อน ระบบโหลดข้อมูลล่าสุดให้แล้ว";

export interface EditorStateApi {
  loading: boolean;
  loadError: string | null;
  page: PageDto | null;
  doc: WbDocument | null;
  serverRevision: number;
  selectedId: string | null;
  selectedNode: WbNode | null;
  hoverId: string | null;
  device: Device;
  saving: boolean;
  error: string | null;
  dirtyCount: number;
  canUndo: boolean;
  canRedo: boolean;
  select: (id: string | null) => void;
  setHoverId: (id: string | null) => void;
  setDevice: (d: Device) => void;
  emitOps: EmitOps;
  removeNode: (id: string) => void;
  undo: () => void;
  redo: () => void;
  retry: () => void;
  /** Resolves true when everything is saved (false when saving failed). */
  flush: () => Promise<boolean>;
  reload: () => Promise<void>;
  /** Flushes pending edits, restores a saved version on the server and shows the restored page. Throws on failure. */
  restoreTo: (versionId: string) => Promise<void>;
  onKeyDown: (e: KeyboardEvent) => void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as (HTMLElement | null);
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/** Focused controls that use Enter themselves. */
function isActivatable(t: EventTarget | null): boolean {
  const el = t as (HTMLElement | null);
  if (!el || typeof el.tagName !== "string") return false;
  return el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "treeitem";
}

export function useEditorState(opts: { pageId: string; projectId: string; locked: boolean }): EditorStateApi {
  const { pageId, projectId, locked } = opts;

  const [page, setPage] = useState<PageDto | null>(null);
  const [doc, setDoc] = useState<WbDocument | null>(null);
  const [serverRevision, setServerRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [device, setDevice] = useState<Device>("desktop");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dirtyCount, setDirtyCount] = useState(0);
  const [, setHistoryTick] = useState(0);

  const serverDocRef = useRef<WbDocument | null>(null);
  const docRef = useRef<WbDocument | null>(null);
  const queueRef = useRef<QueueEntry[]>([]);
  const pastRef = useRef<WbDocument[]>([]);
  const futureRef = useRef<WbDocument[]>([]);
  const inflightRef = useRef(false);
  const replacingRef = useRef(false);
  const waitersRef = useRef<Array<() => void>>([]);
  const lastEmitRef = useRef<{ key: string | null; t: number } | null>(null);
  const selectedRef = useRef<string | null>(null);
  const lockedRef = useRef(locked);
  const aliveRef = useRef(true);
  lockedRef.current = locked;
  selectedRef.current = selectedId;

  const showDoc = useCallback((d: WbDocument) => {
    docRef.current = d;
    setDoc(d);
  }, []);

  const syncQueue = useCallback((q: QueueEntry[]) => {
    queueRef.current = q;
    setDirtyCount(q.length);
  }, []);

  const bumpHistory = useCallback(() => setHistoryTick((n) => n + 1), []);

  const notifyIdle = useCallback(() => {
    const ws = waitersRef.current;
    waitersRef.current = [];
    ws.forEach((w) => w());
  }, []);

  /** Screen document = server document + queue. */
  const refold = useCallback(() => {
    const server = serverDocRef.current;
    if (!server) return;
    const out = foldEntries(server, queueRef.current);
    syncQueue(out.entries);
    showDoc(out.doc);
    if (out.dropped > 0) toast.error(DROPPED_MSG);
  }, [showDoc, syncQueue]);

  const adoptServerPage = useCallback((p: PageDto, d: WbDocument) => {
    serverDocRef.current = d;
    setPage(p);
    setServerRevision(d.revision);
  }, []);

  /** Loads the page from the server. `keepQueue` re-bases what is still queued on the fresh document. */
  const reloadFromServer = useCallback(async (keepQueue: boolean) => {
    const fresh = await fetchPage(pageId);
    if (!aliveRef.current) return;
    adoptServerPage(fresh.page, fresh.doc);
    if (keepQueue) {
      refold();
    } else {
      syncQueue([]);
      showDoc(fresh.doc);
      pastRef.current = [];
      futureRef.current = [];
      lastEmitRef.current = null;
      bumpHistory();
    }
  }, [pageId, adoptServerPage, refold, syncQueue, showDoc, bumpHistory]);

  const confirmEntry = useCallback((entry: QueueEntry, res: ApplyPatchOutput) => {
    const map = idTranslation(entry, res.idMap);
    const changedIds = Object.keys(map).length > 0;
    serverDocRef.current = res.doc;
    setServerRevision(res.revision);
    const rest = queueRef.current.slice(1);
    queueRef.current = changedIds ? rest.map((e) => ({ ...e, ops: translateOps(e.ops, map) })) : rest;
    if (changedIds) {
      pastRef.current = pastRef.current.map((d) => renameDocIds(d, map));
      futureRef.current = futureRef.current.map((d) => renameDocIds(d, map));
      const sel = selectedRef.current;
      if (sel && Object.prototype.hasOwnProperty.call(map, sel)) setSelectedId(map[sel] as string);
    }
    refold();
  }, [refold]);

  const pump = useCallback(async () => {
    if (inflightRef.current || replacingRef.current) return;
    inflightRef.current = true;
    try {
      for (;;) {
        const entry = queueRef.current[0];
        const server = serverDocRef.current;
        if (!entry || !server) break;
        const r = applyEntry(server, entry);
        if (!r.ok) {
          syncQueue(queueRef.current.slice(1));
          refold();
          toast.error(DROPPED_MSG);
          continue;
        }
        setSaving(true);
        setError(null);
        try {
          const res = await postPatch(pageId, server.revision, r.patch);
          if (!aliveRef.current) return;
          confirmEntry(entry, res);
        } catch (e) {
          if (!aliveRef.current) return;
          if (e instanceof EditorApiError && e.status === 409) {
            toast.error(CONFLICT_MSG);
            await reloadFromServer(false);
            break;
          }
          if (e instanceof EditorApiError && e.status === 422) {
            const issues = Array.isArray(e.body.issues) ? (e.body.issues as Array<{ code: string; path: string; severity: "error" | "warning" }>) : [];
            toast.error(issues.length > 0 ? issueText(issues[0]) : e.message);
            syncQueue(queueRef.current.slice(1));
            await reloadFromServer(true);
            continue;
          }
          const msg = e instanceof Error ? e.message : "เกิดข้อผิดพลาด";
          setError(msg);
          toast.error(`บันทึกไม่สำเร็จ: ${msg}`);
          break;
        }
      }
    } catch (e) {
      // reloading after a conflict failed: keep the queue, show the error
      const msg = e instanceof Error ? e.message : "เกิดข้อผิดพลาด";
      setError(msg);
      toast.error(`โหลดข้อมูลล่าสุดไม่สำเร็จ: ${msg}`);
    } finally {
      inflightRef.current = false;
      setSaving(false);
      notifyIdle();
    }
  }, [pageId, syncQueue, refold, confirmEntry, reloadFromServer, notifyIdle]);

  const emitOps = useCallback<EmitOps>((ops: PatchOp[], reason?: string) => {
    if (lockedRef.current || replacingRef.current || ops.length === 0) return;
    const cur = docRef.current;
    if (!cur) return;
    const entry: QueueEntry = { ops, ids: {}, ...(reason ? { reason } : {}) };
    const r = applyEntry(cur, entry);
    if (!r.ok) {
      toast.error(issueText(r.issue));
      return;
    }
    const key = coalesceKey(ops);
    const now = Date.now();
    const last = lastEmitRef.current;
    const coalesce = key !== null && last !== null && last.key === key && now - last.t < COALESCE_MS;
    lastEmitRef.current = { key, t: now };
    if (!coalesce) pastRef.current = pastRef.current.concat([cur]).slice(-HISTORY_MAX);
    futureRef.current = [];
    bumpHistory();
    syncQueue(queueRef.current.concat([{ ...entry, ids: r.idMap }]));
    showDoc(r.doc);
    for (const op of ops) {
      if (op.op === "insert") {
        const created = r.idMap[op.tempId];
        if (created) setSelectedId(created);
        break;
      }
    }
    void pump();
  }, [pump, syncQueue, showDoc, bumpHistory]);

  const removeNode = useCallback((id: string) => {
    const node = docRef.current ? docRef.current.nodes[id] : undefined;
    if (!node) return;
    emitOps([{ op: "remove", id, expectHash: node.h }], "ลบส่วนของหน้า");
  }, [emitOps]);

  const flush = useCallback((): Promise<boolean> => {
    const idle = () => !inflightRef.current && !replacingRef.current && queueRef.current.length === 0;
    return new Promise<boolean>((resolve) => {
      if (idle()) {
        resolve(true);
        return;
      }
      waitersRef.current.push(() => resolve(idle()));
      void pump();
    });
  }, [pump]);

  const travel = useCallback(async (dir: "undo" | "redo") => {
    if (lockedRef.current || replacingRef.current) return;
    const from = dir === "undo" ? pastRef : futureRef;
    const to = dir === "undo" ? futureRef : pastRef;
    if (from.current.length === 0) return;
    const saved = await flush();
    if (!aliveRef.current) return;
    const server = serverDocRef.current;
    if (!saved || !server || inflightRef.current || replacingRef.current || queueRef.current.length > 0) {
      toast.error("ยังบันทึกการแก้ไขล่าสุดไม่เสร็จ ลองอีกครั้ง");
      return;
    }
    const target = from.current[from.current.length - 1] as WbDocument;
    replacingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await putTree(pageId, server.revision, target);
      if (!aliveRef.current) return;
      from.current = from.current.slice(0, -1);
      to.current = to.current.concat([server]).slice(-HISTORY_MAX);
      serverDocRef.current = res.doc;
      setServerRevision(res.revision);
      showDoc(res.doc);
      lastEmitRef.current = null;
      bumpHistory();
    } catch (e) {
      if (!aliveRef.current) return;
      if (e instanceof EditorApiError && e.status === 409) {
        toast.error(CONFLICT_MSG);
        try {
          await reloadFromServer(false);
        } catch (e2) {
          setError(e2 instanceof Error ? e2.message : "เกิดข้อผิดพลาด");
        }
      } else {
        const msg = e instanceof Error ? e.message : "เกิดข้อผิดพลาด";
        setError(msg);
        toast.error(`${dir === "undo" ? "ย้อนกลับ" : "ทำซ้ำ"}ไม่สำเร็จ: ${msg}`);
      }
    } finally {
      replacingRef.current = false;
      setSaving(false);
      notifyIdle();
      if (queueRef.current.length > 0) void pump();
    }
  }, [pageId, flush, showDoc, bumpHistory, reloadFromServer, notifyIdle, pump]);

  const undo = useCallback(() => { void travel("undo"); }, [travel]);
  const redo = useCallback(() => { void travel("redo"); }, [travel]);
  const retry = useCallback(() => { void pump(); }, [pump]);

  const reload = useCallback(async () => {
    try {
      await reloadFromServer(false);
      setError(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "โหลดข้อมูลไม่สำเร็จ");
    }
  }, [reloadFromServer]);

  const restoreTo = useCallback(async (versionId: string) => {
    if (lockedRef.current) throw new Error("โปรเจกต์นี้ถูกล็อก กู้คืนเวอร์ชันไม่ได้");
    if (replacingRef.current) throw new Error("กำลังบันทึกอยู่ ลองอีกครั้ง");
    const saved = await flush();
    if (!saved || inflightRef.current || replacingRef.current || queueRef.current.length > 0) {
      throw new Error("บันทึกการแก้ไขล่าสุดไม่สำเร็จ จึงยังกู้คืนเวอร์ชันไม่ได้");
    }
    replacingRef.current = true;
    setSaving(true);
    try {
      const res = await restoreVersion(pageId, versionId);
      if (!aliveRef.current) return;
      // Same as a fresh load: the server document is truth, undo history starts over.
      adoptServerPage(res.page, res.doc);
      syncQueue([]);
      showDoc(res.doc);
      pastRef.current = [];
      futureRef.current = [];
      lastEmitRef.current = null;
      setError(null);
      bumpHistory();
    } finally {
      replacingRef.current = false;
      setSaving(false);
      notifyIdle();
    }
  }, [pageId, flush, adoptServerPage, syncQueue, showDoc, bumpHistory, notifyIdle]);

  const select = useCallback((id: string | null) => setSelectedId(id), []);

  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const typing = isTypingTarget(e.target);
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === "z" || e.key === "Z")) {
      if (typing) return;
      e.preventDefault();
      void travel(e.shiftKey ? "redo" : "undo");
      return;
    }
    if (mod && (e.key === "y" || e.key === "Y")) {
      if (typing) return;
      e.preventDefault();
      void travel("redo");
      return;
    }
    if (mod && !e.altKey && (e.key === "d" || e.key === "D")) {
      if (typing) return;
      e.preventDefault();
      const cur = docRef.current;
      const sel = selectedRef.current;
      if (cur && sel) emitOps(duplicateOps(cur, sel), "ทำสำเนาส่วนของหน้า");
      return;
    }
    if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (typing) return;
      const cur = docRef.current;
      const sel = selectedRef.current;
      if (!cur || !sel) return;
      e.preventDefault();
      emitOps(moveSiblingOps(cur, sel, e.key === "ArrowUp" ? -1 : 1), "ย้ายลำดับ");
      return;
    }
    if (typing || mod || e.altKey) return;
    if (e.key === "Escape") {
      // Escape climbs one level; at the top level it clears the selection.
      const cur = docRef.current;
      const sel = selectedRef.current;
      const node = cur && sel && Object.prototype.hasOwnProperty.call(cur.nodes, sel) ? cur.nodes[sel] : undefined;
      setSelectedId(node ? node.parentId : null);
      return;
    }
    if (e.key === "Enter" && !isActivatable(e.target)) {
      const cur = docRef.current;
      const sel = selectedRef.current;
      const node = cur && sel && Object.prototype.hasOwnProperty.call(cur.nodes, sel) ? cur.nodes[sel] : undefined;
      const first = node ? node.children[0] : undefined;
      if (first) {
        e.preventDefault();
        setSelectedId(first);
      }
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current) {
      e.preventDefault();
      removeNode(selectedRef.current);
    }
  }, [travel, removeNode, emitOps]);

  // Initial load (and again when the page changes).
  useEffect(() => {
    aliveRef.current = true;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    fetchPage(pageId)
      .then((res) => {
        if (cancelled) return;
        if (res.page.projectId !== projectId) {
          setLoadError("ไม่พบหน้านี้ในโปรเจกต์");
          return;
        }
        adoptServerPage(res.page, res.doc);
        queueRef.current = [];
        setDirtyCount(0);
        pastRef.current = [];
        futureRef.current = [];
        showDoc(res.doc);
        setSelectedId(null);
        bumpHistory();
      })
      .catch((e) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : "โหลดหน้าไม่สำเร็จ");
      })
      .then(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      aliveRef.current = false;
    };
  }, [pageId, projectId, adoptServerPage, showDoc, bumpHistory]);

  // A removed node cannot stay selected.
  useEffect(() => {
    if (selectedId && doc && !Object.prototype.hasOwnProperty.call(doc.nodes, selectedId)) setSelectedId(null);
  }, [doc, selectedId]);

  // Keyboard shortcuts of the editor window (the canvas forwards its own, see Canvas.tsx).
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onKeyDown]);

  // Warn before leaving with unsaved edits.
  const unsaved = dirtyCount > 0 || saving;
  useEffect(() => {
    if (!unsaved) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [unsaved]);

  const selectedNode = selectedId && doc && Object.prototype.hasOwnProperty.call(doc.nodes, selectedId) ? (doc.nodes[selectedId] as WbNode) : null;

  return {
    loading, loadError, page, doc, serverRevision, selectedId, selectedNode, hoverId, device, saving, error, dirtyCount,
    canUndo: pastRef.current.length > 0, canRedo: futureRef.current.length > 0,
    select, setHoverId, setDevice, emitOps, removeNode, undo, redo, retry, flush, reload, restoreTo, onKeyDown,
  };
}
