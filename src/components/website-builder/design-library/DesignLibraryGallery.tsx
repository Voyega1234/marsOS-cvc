"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUp, CornerDownRight, FileUp, Loader2, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ds";
import { cn } from "@/lib/utils";
import type {
  DesignLibraryCard,
  DesignLibraryListResult,
  DesignLibrarySort,
} from "@/lib/website-builder/design-library-types";
import { apiJson, DesignApiError, errorText, isAbort } from "./api";
import { DESIGN_SEARCH_SUGGESTIONS } from "./suggestions";
import { DesignCover, DesignLogo } from "./DesignPreviewMock";

// The two dialogs (and the ZIP reader behind one of them) are downloaded only when first opened.
const AddDesignDialog = dynamic(() => import("./AddDesignDialog"), { ssr: false });
const DesignZipImportDialog = dynamic(
  () => import("./DesignZipImportDialog").then((m) => m.DesignZipImportDialog),
  { ssr: false },
);

const SORTS: { id: DesignLibrarySort; label: string }[] = [
  { id: "trending", label: "Trending" },
  { id: "popular", label: "Popular" },
  { id: "newest", label: "Newest" },
];

function parseSort(v: string | undefined): DesignLibrarySort {
  return v === "popular" || v === "newest" || v === "trending" ? v : "trending";
}

/** First page fetched on the server for one exact search + sort. */
export interface DesignLibraryInitial {
  q: string;
  sort: DesignLibrarySort;
  result: DesignLibraryListResult | null;
  storageMissing: boolean;
}

export default function DesignLibraryGallery({ initial }: { initial: DesignLibraryInitial }) {
  // The address bar is the source of truth for the opening view. The server data is used only when it
  // was fetched for that same view; anything else (for example a restored history entry) loads in the browser.
  const params = useSearchParams();
  const [q, setQ] = useState(() => (params.get("q") ?? "").slice(0, 200));
  const [qInput, setQInput] = useState(q);
  const [sort, setSort] = useState<DesignLibrarySort>(() => parseSort(params.get("sort") ?? undefined));
  const [seed] = useState(() => (initial.q === q && initial.sort === sort ? initial : null));
  const [items, setItems] = useState<DesignLibraryCard[]>(seed?.result?.items ?? []);
  const [total, setTotal] = useState(seed?.result?.total ?? 0);
  const [page, setPage] = useState(seed?.result?.page ?? 1);
  const [hasMore, setHasMore] = useState(seed?.result?.hasMore ?? false);
  const [loading, setLoading] = useState(!(seed?.result || seed?.storageMissing));
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [storageMissing, setStorageMissing] = useState(seed?.storageMissing ?? false);
  const [reloadKey, setReloadKey] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [zipOpen, setZipOpen] = useState(false);
  const [addLoaded, setAddLoaded] = useState(false);
  const [zipLoaded, setZipLoaded] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const urlSyncedRef = useRef(false);
  // The view the server already delivered; the first-page effect skips exactly that one request.
  const seededRef = useRef<string | null>(seed && (seed.result || seed.storageMissing) ? `${q}\n${sort}\n0` : null);

  // Keep q and sort in the URL so a reload brings the same view back. The History API changes the
  // address without asking the server to render the page again.
  useEffect(() => {
    if (!urlSyncedRef.current) {
      urlSyncedRef.current = true;
      return;
    }
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (sort !== "trending") sp.set("sort", sort);
    const qs = sp.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [q, sort]);

  const fetchPage = useCallback(async (pageNo: number, signal: AbortSignal): Promise<DesignLibraryListResult> => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    sp.set("sort", sort);
    sp.set("page", String(pageNo));
    return apiJson<DesignLibraryListResult>(`/api/website-builder/design-library?${sp.toString()}`, { signal });
  }, [q, sort]);

  // First page: every change of search / sort / reload starts again from page 1.
  useEffect(() => {
    if (seededRef.current === `${q}\n${sort}\n${reloadKey}`) return;
    seededRef.current = null;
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
        setItems(res.items);
        setTotal(res.total);
        setPage(res.page);
        setHasMore(res.hasMore);
        setLoading(false);
      })
      .catch((e) => {
        if (isAbort(e) || ctrl.signal.aborted) return;
        setItems([]);
        setTotal(0);
        setHasMore(false);
        if (e instanceof DesignApiError && e.storageMissing) setStorageMissing(true);
        else setError(errorText(e));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [fetchPage, q, sort, reloadKey]);

  const loadMore = useCallback(async () => {
    const ctrl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctrl;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await fetchPage(page + 1, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...res.items.filter((i) => !seen.has(i.id))];
      });
      setTotal(res.total);
      setPage(res.page);
      setHasMore(res.hasMore);
      setLoadingMore(false);
    } catch (e) {
      if (isAbort(e) || ctrl.signal.aborted) return;
      setError(errorText(e));
      setLoadingMore(false);
    }
  }, [fetchPage, page]);

  const runSearch = (text: string) => {
    setQInput(text);
    setQ(text.trim());
  };

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-8 sm:px-6 lg:py-12">
      {/* search */}
      <div className="mx-auto w-full max-w-[750px]">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(qInput);
          }}
          className="relative"
        >
          <input
            type="text"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search DESIGN.md examples"
            aria-label="Search DESIGN.md examples"
            className="h-16 w-full rounded-full border border-gray-200 bg-gray-50 pl-7 pr-20 text-base text-brand-navy placeholder:text-gray-500 focus:border-gray-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-blue/20"
          />
          <button
            type="submit"
            aria-label="ค้นหา"
            className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-brand-navy text-white transition-colors hover:bg-gray-800"
          >
            <ArrowUp className="h-5 w-5" />
          </button>
        </form>

        <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          {DESIGN_SEARCH_SUGGESTIONS.map((label) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => runSearch(label)}
                className="flex w-full items-start gap-1.5 text-left text-sm text-gray-500 transition-colors hover:text-brand-navy"
              >
                <CornerDownRight className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
                <span>{label}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {/* tabs + actions */}
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex items-center gap-1">
          {SORTS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={sort === s.id}
              onClick={() => setSort(s.id)}
              className={cn(
                "rounded-full border px-4 py-1.5 text-sm font-medium transition-colors",
                sort === s.id
                  ? "border-gray-200 bg-gray-100 text-brand-navy"
                  : "border-transparent text-gray-500 hover:text-brand-navy",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-sm text-gray-500" aria-live="polite">
            {loading ? "กำลังโหลด..." : `${total.toLocaleString("en-US")} รายการ`}
          </span>
          <Button variant="outline" size="sm" onClick={() => { setZipLoaded(true); setZipOpen(true); }}>
            <FileUp className="mr-1.5 h-4 w-4" />
            นำเข้า ZIP
          </Button>
          <Button size="sm" onClick={() => { setAddLoaded(true); setAddOpen(true); }}>
            <Plus className="mr-1.5 h-4 w-4" />
            เพิ่ม DESIGN.md
          </Button>
        </div>
      </div>

      {/* grid */}
      <div className="mt-6">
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
                ลองอีกครั้ง
              </Button>
            }
          />
        ) : loading ? (
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i}>
                <Skeleton className="aspect-[16/12] w-full rounded-[32px]" />
                <div className="mt-4 flex items-center gap-3">
                  <Skeleton className="h-10 w-10 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-4/5" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={q ? "ไม่พบรายการที่ตรงกับคำค้น" : "ยังไม่มีรายการใน Design Library"}
            description={q ? "ลองเปลี่ยนคำค้น หรือเลือกจากคำแนะนำด้านบน" : "เริ่มจากนำเข้า ZIP หรือเพิ่ม DESIGN.md"}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <DesignCardLink key={item.id} item={item} />
              ))}
            </div>
            {error ? <p className="mt-6 text-center text-sm text-red-600">{error}</p> : null}
            {hasMore ? (
              <div className="mt-10 flex justify-center">
                <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  โหลดเพิ่ม
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {addLoaded ? <AddDesignDialog open={addOpen} onOpenChange={setAddOpen} /> : null}
      {zipLoaded ? (
        <DesignZipImportDialog
          open={zipOpen}
          onOpenChange={setZipOpen}
          onImported={() => setReloadKey((k) => k + 1)}
        />
      ) : null}
    </div>
  );
}

function DesignCardLink({ item }: { item: DesignLibraryCard }) {
  return (
    <Link href={`/website-builder/design-library/${encodeURIComponent(item.id)}`} className="group block">
      <div className="rounded-[32px] bg-gray-100 p-6 transition-colors group-hover:bg-gray-200/70 lg:p-8 xl:p-12">
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white" style={{ aspectRatio: "16 / 10" }}>
          <DesignCover
            name={item.name}
            thumbnailAssetId={item.thumbnailAssetId}
            preview={item.preview}
            className="h-full"
          />
        </div>
      </div>
      <div className="mt-4 flex items-center gap-3 px-1">
        <DesignLogo name={item.name} logoAssetId={item.logoAssetId} preview={item.preview} size={40} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold text-brand-navy">{item.name}</div>
          <div className="truncate text-sm text-gray-500">{item.description}</div>
        </div>
      </div>
    </Link>
  );
}
