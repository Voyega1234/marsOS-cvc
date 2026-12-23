"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Panel, EmptyState } from "@/components/ds";
import type { Lemon8Setup, PostDTO, ProjectDetail, SearchDTO } from "@/lib/seeding/types";
import KeywordForm from "./KeywordForm";
import KeywordList from "./KeywordList";
import { useLemon8Setup } from "./Lemon8SetupFields";
import PostsPanel from "./PostsPanel";
import type { PostPatch } from "./PostRow";
import { replyText } from "./filters";
import ProjectHeader from "./ProjectHeader";
import { usePaidJobs } from "./usePaidJobs";
import { useLemon8 } from "./useLemon8";
import { SD_API, LoadError, LoadingBlock, StorageMissingNotice, api, errMsg, useApiData } from "./shared";

/** At most this many pulls are in flight from one page at a time. */
const MAX_PARALLEL_RUNS = 3;
const POLL_MS = 5000;

/** Sends one pull. A 409 "not_runnable" means another click or tab got there first, which is fine. */
async function postRun(id: string): Promise<void> {
  const res = await fetch(`${SD_API}/searches/${id}/run`, { method: "POST", cache: "no-store" });
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (res.status === 409 && data.code === "not_runnable") return;
  throw new Error(data.error ?? `เกิดข้อผิดพลาด (${res.status})`);
}

export default function ProjectClient({ id }: { id: string }) {
  const [pollMs, setPollMs] = useState<number | undefined>(undefined);
  const { data, error, storageMissing, notFound, loading, reload } = useApiData<ProjectDetail>(`${SD_API}/projects/${id}`, pollMs);

  // Searches this page has sent (or queued to send) to the server. A pull is only ever sent from onRun, which is
  // called by a click or by the create form. Loading and polling never reach it.
  const inFlight = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  const active = useRef(0);
  const mounted = useRef(true);
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const syncBusy = useCallback(() => {
    if (mounted.current) setBusyIds(new Set(inFlight.current));
  }, []);

  const pump = useCallback(() => {
    while (active.current < MAX_PARALLEL_RUNS && queue.current.length > 0) {
      const sid = queue.current.shift() as string;
      active.current++;
      void postRun(sid)
        .catch((e) => { if (mounted.current) toast.error(errMsg(e)); })
        .finally(() => {
          active.current--;
          inFlight.current.delete(sid);
          syncBusy();
          void reload();
          pump();
        });
    }
  }, [reload, syncBusy]);

  const onRun = useCallback((ids: string[]) => {
    let added = false;
    for (const sid of ids) {
      if (inFlight.current.has(sid)) continue;
      inFlight.current.add(sid);
      queue.current.push(sid);
      added = true;
    }
    if (!added) return;
    syncBusy();
    pump();
  }, [pump, syncBusy]);

  // Paid work (comments, replies, pictures) is only ever sent from a click, through the hook below.
  const jobs = usePaidJobs({ projectId: id, onSettled: () => void reload() });
  // Lemon8 posts: written from a click in the Lemon8 panel, or once a pull started from the keyword form with the
  // Lemon8 box ticked is done. That second case is the map below, filled only by the form's onCreated.
  const lemon8 = useLemon8(id);
  const [lemon8Setup, setLemon8Setup] = useLemon8Setup(id);
  const autoLemon8 = useRef(new Map<string, { setup: Lemon8Setup; seen: boolean }>());
  // Reload every 5 s only while something is running.
  const anyRunning =
    (data?.searches.some((s) => s.status === "running") ?? false) ||
    (data?.posts.some((p) => p.commentStatus === "running" || p.replyStatus === "running" || p.imageStatus === "running") ?? false) ||
    busyIds.size > 0 ||
    jobs.busy;
  useEffect(() => setPollMs(anyRunning ? POLL_MS : undefined), [anyRunning]);

  // Posts are kept in local state so a tick or a status shows at once. A reload never replaces them while a save is in flight.
  const [posts, setPosts] = useState<PostDTO[]>([]);
  const postsRef = useRef<PostDTO[]>([]);
  postsRef.current = posts;
  const pending = useRef(0);
  useEffect(() => {
    if (data && pending.current === 0) setPosts(data.posts);
  }, [data]);

  const onPatch = useCallback((allIds: string[], patch: PostPatch) => {
    if (allIds.length === 0) return;
    // "ready" means the text is chosen, so a post without any text cannot become ready.
    const choosing = patch.workStatus === "ready";
    const textOf = new Map(choosing ? postsRef.current.map((p) => [p.id, replyText(p).trim()] as const) : []);
    const ids = choosing ? allIds.filter((pid) => textOf.get(pid)) : allIds;
    if (ids.length === 0) {
      toast.error("ยังไม่มีข้อความตอบ กดแนะนำคำตอบ หรือพิมพ์ข้อความเองก่อน");
      return;
    }
    if (ids.length < allIds.length) toast.info(`${allIds.length - ids.length} โพสต์ยังไม่มีข้อความตอบ จึงยังไม่เปลี่ยนเป็นพร้อมตอบ`);
    const idSet = new Set(ids);
    const before = new Map<string, PostDTO>();
    setPosts((cur) => cur.map((p) => {
      if (!idSet.has(p.id)) return p;
      // A post that cannot be answered is never ticked.
      if (patch.selected === true && !p.answerable) return p;
      before.set(p.id, p);
      return {
        ...p,
        ...(patch.selected !== undefined ? { selected: patch.selected } : {}),
        ...(patch.workStatus !== undefined ? { workStatus: patch.workStatus } : {}),
        ...(choosing && !p.finalReply?.trim() ? { finalReply: textOf.get(p.id) } : {}),
        ...(patch.assignee !== undefined ? { assignee: patch.assignee || null } : {}),
        ...(patch.note !== undefined ? { note: patch.note || null } : {}),
      };
    }));
    const sendIds = patch.selected === true ? ids.filter((pid) => postsRef.current.find((p) => p.id === pid)?.answerable) : ids;
    if (sendIds.length === 0) return;
    pending.current++;
    // Batches of 500 (the route's limit).
    const chunks: string[][] = [];
    for (let i = 0; i < sendIds.length; i += 500) chunks.push(sendIds.slice(i, i + 500));
    void (async () => {
      try {
        for (const c of chunks) await api(`${SD_API}/projects/${id}/posts`, { method: "PATCH", json: { ids: c, ...patch } });
      } catch (e) {
        if (mounted.current) {
          setPosts((cur) => cur.map((p) => before.get(p.id) ?? p));
          toast.error(`บันทึกไม่สำเร็จ ${errMsg(e)}`);
        }
      } finally {
        pending.current--;
        if (mounted.current) void reload();
      }
    })();
  }, [id, reload]);

  const onCreated = useCallback((created: SearchDTO[], lemon8For?: Lemon8Setup) => {
    if (lemon8For) for (const s of created) autoLemon8.current.set(s.id, { setup: lemon8For, seen: false });
    void reload();
    onRun(created.map((s) => s.id));
  }, [onRun, reload]);

  const searches = useMemo(() => data?.searches ?? [], [data]);

  // A pull the form asked Lemon8 posts for: write them once it is done; forget it if it failed or was deleted.
  const generateLemon8 = lemon8.generate;
  useEffect(() => {
    if (autoLemon8.current.size === 0 || !data) return;
    const byId = new Map(searches.map((s) => [s.id, s] as const));
    for (const [sid, entry] of Array.from(autoLemon8.current)) {
      const s = byId.get(sid);
      // A load that started before the search was created does not have it yet: only a search seen once can be gone.
      if (!s) {
        if (entry.seen) autoLemon8.current.delete(sid);
        continue;
      }
      entry.seen = true;
      if (s.status === "failed") {
        autoLemon8.current.delete(sid);
      } else if (s.status === "done") {
        autoLemon8.current.delete(sid);
        generateLemon8([sid], entry.setup);
      }
    }
  }, [data, searches, generateLemon8]);

  if (storageMissing) return <StorageMissingNotice title="โปรเจกต์" />;
  if (notFound && !data) {
    return (
      <Panel>
        <EmptyState title="ไม่พบโปรเจกต์นี้" description="โปรเจกต์อาจถูกเก็บไปแล้ว หรือคุณไม่มีสิทธิ์เข้าถึง" />
      </Panel>
    );
  }

  return (
    <div>
      {loading && !data ? <LoadingBlock /> : null}
      {error && !data ? <LoadError message={error} onRetry={() => void reload()} /> : null}
      {data ? (
        <div className="grid grid-cols-1 gap-4">
          <ProjectHeader project={data.project} onSaved={() => void reload()} />
          <KeywordForm
            projectId={id}
            providerReady={data.providerReady}
            aiReady={data.aiReady}
            lemon8Setup={lemon8Setup}
            onLemon8Setup={setLemon8Setup}
            onCreated={onCreated}
          />
          <KeywordList projectId={id} searches={searches} busyIds={busyIds} providerReady={data.providerReady} onRun={onRun} onCreated={onCreated} onChanged={() => void reload()} />
          <PostsPanel
            projectId={id}
            project={data.project}
            posts={posts}
            searches={searches}
            apifyReady={data.apifyReady}
            aiReady={data.aiReady}
            jobs={jobs}
            lemon8={lemon8}
            lemon8Setup={lemon8Setup}
            onLemon8Setup={setLemon8Setup}
            onPatch={onPatch}
            onChanged={() => void reload()}
          />
        </div>
      ) : null}
    </div>
  );
}
