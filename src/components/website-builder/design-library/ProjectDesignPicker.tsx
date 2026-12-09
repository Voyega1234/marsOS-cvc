"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Chip, EmptyState } from "@/components/ds";
import type {
  DesignLibraryCard,
  DesignLibraryListResult,
  ProjectDesignSystemDto,
} from "@/lib/website-builder/design-library-types";
import { notifyProgress } from "../ProjectFlowFrame";
import { ConfirmDialog } from "../shared";
import { apiJson, DesignApiError, errorText, isAbort } from "./api";
import { ColorSwatch, DesignCover, DesignLogo } from "./DesignPreviewMock";
import { mergeCards, needsConfirm, orderWithInUseFirst } from "./project-design-picker-logic";

/**
 * Choose a DESIGN.md from the Design Library for one project, with no AI cost.
 * `pageCount` is optional: when it is not given the picker reads the project progress itself (the progress route only
 * says whether the project has any page, which is all the confirm question needs).
 */
export default function ProjectDesignPicker({ projectId, pageCount }: { projectId: string; pageCount?: number }) {
  const base = `/api/website-builder/projects/${encodeURIComponent(projectId)}`;
  const returnTo = encodeURIComponent(`/website-builder/projects/${encodeURIComponent(projectId)}/design`);

  const [current, setCurrent] = useState<ProjectDesignSystemDto | null>(null);
  const [currentFailed, setCurrentFailed] = useState(false);
  const [pages, setPages] = useState<number | null>(pageCount ?? null);

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<DesignLibraryCard[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageMissing, setStorageMissing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<DesignLibraryCard | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // The design in use, and (when needed) whether the project has pages.
  useEffect(() => {
    const ctrl = new AbortController();
    apiJson<ProjectDesignSystemDto>(`${base}/design-system`, { signal: ctrl.signal })
      .then((d) => { if (!ctrl.signal.aborted) setCurrent(d); })
      .catch((e) => { if (!isAbort(e) && !ctrl.signal.aborted) setCurrentFailed(true); });
    if (pageCount === undefined) {
      apiJson<{ firstPageId?: string | null }>(`${base}/progress`, { signal: ctrl.signal })
        .then((d) => { if (!ctrl.signal.aborted) setPages(d.firstPageId ? 1 : 0); })
        .catch((e) => { if (!isAbort(e) && !ctrl.signal.aborted) setPages(null); });
    }
    return () => ctrl.abort();
  }, [base, pageCount]);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const fetchPage = useCallback((pageNo: number, signal: AbortSignal) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    sp.set("sort", "trending");
    sp.set("page", String(pageNo));
    return apiJson<DesignLibraryListResult>(`/api/website-builder/design-library?${sp.toString()}`, { signal });
  }, [q]);

  useEffect(() => {
    const ctrl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctrl;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setStorageMissing(false);
    fetchPage(1, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setItems(mergeCards([], res.items));
        setPage(res.page);
        setHasMore(res.hasMore);
        setLoading(false);
      })
      .catch((e) => {
        if (isAbort(e) || ctrl.signal.aborted) return;
        setItems([]);
        setHasMore(false);
        if (e instanceof DesignApiError && e.storageMissing) setStorageMissing(true);
        else setError(errorText(e));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [fetchPage, reloadKey]);

  async function loadMore() {
    const ctrl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctrl;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await fetchPage(page + 1, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setItems((prev) => mergeCards(prev, res.items));
      setPage(res.page);
      setHasMore(res.hasMore);
      setLoadingMore(false);
    } catch (e) {
      if (isAbort(e) || ctrl.signal.aborted) return;
      setError(errorText(e));
      setLoadingMore(false);
    }
  }

  const inUseId = current?.libraryId ?? null;
  // When the current design could not be read, ask first rather than risk replacing one silently.
  const hasDesign = currentFailed || inUseId !== null;
  const pagesKnown = pages ?? 1;

  function choose(card: DesignLibraryCard) {
    if (busyId) return;
    if (needsConfirm({ libraryId: inUseId, hasDesign }, pagesKnown)) setPending(card);
    else void apply(card);
  }

  async function apply(card: DesignLibraryCard) {
    setBusyId(card.id);
    try {
      const dto = await apiJson<ProjectDesignSystemDto>(`${base}/design-system`, {
        method: "PUT",
        json: { libraryId: card.id, overrides: {} },
      });
      setCurrent(dto);
      setCurrentFailed(false);
      toast.success(`ใช้ดีไซน์ "${card.name}" แล้ว`);
      notifyProgress();
    } catch (e) {
      const status = e instanceof DesignApiError ? e.status : 0;
      toast.error(status === 409 ? "โปรเจกต์นี้ถูกล็อก เปลี่ยนดีไซน์ไม่ได้" : errorText(e));
    } finally {
      setBusyId(null);
      setPending(null);
    }
  }

  const ordered = orderWithInUseFirst(items, inUseId);
  const palette = current?.libraryId ? current.preview.palette.slice(0, 6) : [];

  return (
    <div className="grid gap-5">
      <div className="rounded-2xl bg-brand-mist/60 px-4 py-3">
        <div className="text-xs font-medium text-gray-500">ดีไซน์ที่ใช้อยู่</div>
        {current?.libraryId ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="font-semibold text-brand-navy">{current.libraryName ?? "ดีไซน์จากคลัง"}</span>
            <span className="flex items-center gap-1">
              {palette.map((c, i) => <ColorSwatch key={`${c}-${i}`} value={c} className="h-5 w-5" />)}
            </span>
            <span className="text-[13px] text-gray-500">
              หัวข้อ {current.preview.headingFont || "-"} · เนื้อหา {current.preview.bodyFont || "-"}
            </span>
          </div>
        ) : (
          <p className="mt-1 text-sm text-gray-500">{currentFailed ? "อ่านดีไซน์ปัจจุบันไม่สำเร็จ" : "ยังไม่ได้เลือกดีไซน์"}</p>
        )}
      </div>

      <label className="relative block max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden />
        <input
          type="text"
          value={qInput}
          onChange={(e) => setQInput(e.target.value.slice(0, 200))}
          placeholder="ค้นหาดีไซน์ในคลัง"
          aria-label="ค้นหาดีไซน์ในคลัง"
          className="h-10 w-full rounded-full border border-gray-200 bg-white pl-9 pr-4 text-sm text-brand-navy placeholder:text-gray-500 focus:border-gray-300 focus:outline-none focus:ring-2 focus:ring-brand-blue/20"
        />
      </label>

      {storageMissing ? (
        <EmptyState
          title="ยังไม่ได้สร้างตารางของ Design Library"
          description="ต้องรัน SQL ของโมดูล Website Builder ก่อน จึงจะใช้ Design Library ได้ ติดต่อผู้ดูแลระบบ"
        />
      ) : error && items.length === 0 ? (
        <EmptyState
          title="โหลดรายการไม่สำเร็จ"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              ลองใหม่
            </Button>
          }
        />
      ) : loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-56 w-full rounded-2xl" />)}
        </div>
      ) : items.length === 0 ? (
        q ? (
          <EmptyState title="ไม่พบดีไซน์ที่ตรงกับคำค้น" description="ลองเปลี่ยนคำค้น" />
        ) : (
          <EmptyState
            title="คลังดีไซน์ยังว่าง"
            description="คลังดีไซน์ยังว่าง เพิ่ม DESIGN.md ได้ที่เมนู Design Library"
            action={<Link href="/website-builder/design-library" className="text-sm font-medium text-brand-blue hover:underline">เปิด Design Library</Link>}
          />
        )
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {ordered.map((card) => {
              const used = card.id === inUseId;
              const busy = busyId === card.id;
              return (
                <div key={card.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-gray-200 bg-white p-3">
                  <div className="overflow-hidden rounded-xl border border-gray-200 bg-white" style={{ aspectRatio: "16 / 10" }}>
                    <DesignCover name={card.name} thumbnailAssetId={card.thumbnailAssetId} preview={card.preview} className="h-full" />
                  </div>
                  <div className="flex items-center gap-3">
                    <DesignLogo name={card.name} logoAssetId={card.logoAssetId} preview={card.preview} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-bold text-brand-navy">{card.name}</span>
                        {used ? <Chip tone="ok">ใช้อยู่</Chip> : null}
                      </div>
                      <div className="truncate text-sm text-gray-500">{card.description}</div>
                    </div>
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-3">
                    <Button size="sm" disabled={used || busyId !== null} onClick={() => choose(card)}>
                      {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                      {used ? "ใช้อยู่" : "ใช้ดีไซน์นี้"}
                    </Button>
                    <Link
                      href={`/website-builder/design-library/${encodeURIComponent(card.id)}?returnTo=${returnTo}`}
                      className="text-sm font-medium text-brand-blue hover:underline"
                    >
                      ดูรายละเอียด
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
          {error ? <p className="text-center text-sm text-red-600">{error}</p> : null}
          {hasMore ? (
            <div className="flex justify-center">
              <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                โหลดเพิ่ม
              </Button>
            </div>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(v) => { if (!v) setPending(null); }}
        title="เปลี่ยนดีไซน์ของโปรเจกต์?"
        description={`ดีไซน์ "${pending?.name ?? ""}" จะแทนที่ดีไซน์เดิมของโปรเจกต์นี้ หน้าที่สร้างไว้แล้วจะใช้สีและฟอนต์ชุดใหม่`}
        confirmLabel="เปลี่ยนดีไซน์"
        busy={busyId !== null}
        onConfirm={() => { if (pending) void apply(pending); }}
      />
    </div>
  );
}
