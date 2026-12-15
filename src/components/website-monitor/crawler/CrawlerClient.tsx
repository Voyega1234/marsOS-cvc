"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, PageHeader, Panel, UnderlineTabs } from "@/components/ds";
import {
  CRAWLER_FILTER_ALL,
  CRAWLER_TABS,
  CRAWLER_TAB_LABEL,
  crawlerFilterLabel,
  type CrawlerItemRow,
  type CrawlerResponse,
  type CrawlerTab,
} from "@/lib/website-monitor/links/crawler-types";
import type { AuditReportResponse } from "@/lib/website-monitor/links/audit-types";
import type { LinksOverviewResponse } from "@/lib/website-monitor/links/types";
import { AuditStorageNotice } from "../audit/audit-shared";
import ScanProgress from "../ScanProgress";
import { API, LoadError, fmtDateTime, useApiData } from "../shared";
import { CrawlerPager, CrawlerToolbar } from "./CrawlerToolbar";
import { CrawlerSkeleton, EmptyResult, MissingState, NoScanState, NoSitesState, PickSiteState, RescanState } from "./CrawlerStates";
import { FilterRail, FilterSelect } from "./FilterRail";
import ItemsTable from "./ItemsTable";
import PagesTable from "./PagesTable";
import SeoHealth from "./SeoHealth";
import SourcesDialog from "./SourcesDialog";
import {
  DEFAULT_QUERY,
  buildApiParams,
  buildExportParams,
  buildUrlSearch,
  defaultDir,
  itemRows,
  pageRows,
  parseQuery,
  type CrawlerQuery,
} from "./crawler-query";
import { fmtN } from "./crawler-shared";

const POLL_MS = 4000;
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Crawler: the SEO Health card of the latest Site Audit round of a site, then every page, link and image that scan
 * found. State lives in the URL.
 */
export default function CrawlerClient() {
  const [query, setQuery] = useState<CrawlerQuery>(DEFAULT_QUERY);
  const [ready, setReady] = useState(false);
  const [search, setSearch] = useState("");
  const [sourcesRow, setSourcesRow] = useState<CrawlerItemRow | null>(null);
  const [polling, setPolling] = useState(false);

  const sites = useApiData<LinksOverviewResponse>(`${API}/links`);
  const siteList = useMemo(
    () => [...(sites.data?.monitors ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [sites.data],
  );

  const apiUrl = ready && query.site ? `${API}/crawler/${encodeURIComponent(query.site)}?${buildApiParams(query)}` : null;
  const res = useApiData<CrawlerResponse>(apiUrl, polling ? POLL_MS : undefined);

  // The response of the previous site / tab stays in the hook while a new one loads: only use it when it matches.
  const data = res.data && res.data.monitor.id === query.site && res.data.tab === query.tab ? res.data : null;
  const running = res.data && res.data.monitor.id === query.site ? res.data.running : null;
  const busy = res.loading && data !== null;

  // SEO Health card: the figures of the latest Site Audit round of the chosen site. The answer of the previous site
  // stays in the hook while the next one loads, so it is drawn only for the site it was asked for.
  const auditUrl = ready && query.site ? `${API}/links/${encodeURIComponent(query.site)}/audit` : null;
  const audit = useApiData<AuditReportResponse>(auditUrl);
  const [auditSite, setAuditSite] = useState("");
  useEffect(() => {
    if (!audit.loading) setAuditSite(query.site);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audit.loading, audit.data]);
  const auditData = !audit.loading && auditSite === query.site && query.site ? audit.data : null;

  // Read the URL once on mount.
  useEffect(() => {
    const q = parseQuery(window.location.search);
    setQuery(q);
    setSearch(q.q);
    setReady(true);
  }, []);

  // Write the state back to the URL (replace, so the back button leaves the page).
  useEffect(() => {
    if (!ready) return;
    const next = `${window.location.pathname}${buildUrlSearch(query)}`;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", next);
  }, [ready, query]);

  // One site only: pick it.
  useEffect(() => {
    if (!ready || query.site || siteList.length !== 1) return;
    const only = siteList[0].id;
    setQuery((p) => (p.site ? p : { ...p, site: only }));
  }, [ready, query.site, siteList]);

  // Poll only while a scan runs.
  useEffect(() => {
    setPolling(running !== null);
  }, [running]);

  // A scan that was running has ended: the SEO Health card takes the figures of the new round.
  const wasRunning = useRef(false);
  useEffect(() => {
    const now = running !== null;
    if (wasRunning.current && !now) void audit.reload();
    wasRunning.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  // Search box: the query changes 300 ms after the last key.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const v = search.trim();
      setQuery((p) => (p.q === v ? p : { ...p, q: v, page: 1 }));
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [search]);

  const changeSite = useCallback((site: string) => {
    setSearch("");
    setQuery((p) => (p.site === site ? p : { ...p, site, filter: CRAWLER_FILTER_ALL, q: "", page: 1, sort: "", dir: "desc" }));
  }, []);

  const changeTab = useCallback((tab: CrawlerTab) => {
    setSearch("");
    setQuery((p) => (p.tab === tab ? p : { ...p, tab, filter: CRAWLER_FILTER_ALL, q: "", page: 1, sort: "", dir: "desc" }));
  }, []);

  const changeFilter = useCallback((filter: string) => {
    setQuery((p) => (p.filter === filter ? p : { ...p, filter, page: 1 }));
  }, []);

  const changePage = useCallback((page: number) => {
    setQuery((p) => ({ ...p, page }));
  }, []);

  const clearFilters = useCallback(() => {
    setSearch("");
    setQuery((p) => ({ ...p, filter: CRAWLER_FILTER_ALL, q: "", page: 1 }));
  }, []);

  const changeSort = useCallback((column: string) => {
    setQuery((p) => ({
      ...p,
      sort: column,
      dir: p.sort === column ? (p.dir === "asc" ? "desc" : "asc") : defaultDir(column),
      page: 1,
    }));
  }, []);

  const header = (
    <PageHeader
      eyebrow="Website Monitor · Crawler"
      title="Crawler"
      subtitle="ดูทุกหน้า ทุกลิงก์ และทุกรูปที่การสแกน Site Audit รอบล่าสุดเจอ ทำงานในสแกนเดียวกับ Site Audit ไม่ต้องสแกนแยก"
    />
  );

  const siteBar = (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="w-full sm:w-80">
        <Select value={query.site} onValueChange={changeSite} disabled={!ready || (sites.loading && !sites.data)}>
          <SelectTrigger aria-label="เลือกเว็บ"><SelectValue placeholder="เลือกเว็บ" /></SelectTrigger>
          <SelectContent>
            {siteList.map((s) => (
              <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {query.site ? (
        <Link href={`/website-monitor/links/${query.site}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          ดูรายงาน Site Audit
        </Link>
      ) : null}
      {data?.scan ? (
        <div className="text-sm text-gray-600">
          ข้อมูลจากสแกนล่าสุด {fmtDateTime(data.scan.finishedAt ?? data.scan.startedAt)} · {fmtN(data.scan.pagesCrawled)} หน้า
          <span className="ml-2 text-xs text-gray-500">แสดงเฉพาะสแกนรอบล่าสุด</span>
        </div>
      ) : null}
    </div>
  );

  const tabs = (
    <UnderlineTabs<CrawlerTab>
      value={query.tab}
      onChange={changeTab}
      tabs={CRAWLER_TABS.map((t) => ({ id: t, label: CRAWLER_TAB_LABEL[t] }))}
      className="mb-4"
    />
  );

  let body: ReactNode;
  let showTabs = true;
  if (!query.site) {
    showTabs = false;
    body = ready && !sites.loading && !sites.error && siteList.length === 0 ? <NoSitesState /> : <PickSiteState />;
  } else if (res.storageMissing) {
    showTabs = false;
    body = <AuditStorageNotice title="Crawler" />;
  } else if (res.notFound) {
    showTabs = false;
    body = (
      <Panel>
        <EmptyState
          title="ไม่พบเว็บนี้"
          description="เว็บนี้อาจถูกลบไปแล้ว เลือกเว็บอื่นจากช่องด้านบน"
        />
      </Panel>
    );
  } else if (!data) {
    body = res.error && !res.loading
      ? <LoadError message={res.error} onRetry={() => void res.reload()} />
      : <Panel padded={false}><CrawlerSkeleton /></Panel>;
  } else if (data.state === "no_scan") {
    body = <NoScanState monitorId={query.site} running={running !== null} />;
  } else if (data.state === "missing") {
    body = <MissingState message={data.storageMessage} />;
  } else if (data.state === "rescan") {
    body = <RescanState monitorId={query.site} tabLabel={CRAWLER_TAB_LABEL[query.tab]} running={running !== null} />;
  } else {
    const filtered = query.filter !== CRAWLER_FILTER_ALL || query.q !== "";
    const pages = pageRows(data.tab, data.rows);
    const items = itemRows(data.tab, data.rows);
    const exportHref = `${API}/crawler/${encodeURIComponent(query.site)}/export?${buildExportParams(query)}`;
    const railProps = { tab: query.tab, value: query.filter, counts: data.counts, hasNewFacts: data.hasNewFacts, onChange: changeFilter };
    body = (
      <div className="lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-4">
        <div className="hidden lg:sticky lg:top-4 lg:block">
          <FilterRail {...railProps} />
        </div>
        <div className="min-w-0 space-y-3">
          <div className="lg:hidden"><FilterSelect {...railProps} /></div>
          {res.error && !res.loading ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-red-50 px-4 py-2.5 text-sm text-red-700">
              <span>โหลดข้อมูลใหม่ไม่สำเร็จ: {res.error}</span>
              <button type="button" className="font-medium underline" onClick={() => void res.reload()}>ลองอีกครั้ง</button>
            </div>
          ) : null}
          <Panel padded={false} className="overflow-hidden">
            <CrawlerToolbar
              search={search}
              onSearch={setSearch}
              filterLabel={crawlerFilterLabel(query.tab, query.filter)}
              total={data.total}
              exportHref={exportHref}
            />
            {data.rows.length === 0 ? (
              <EmptyResult filtered={filtered} onClear={clearFilters} />
            ) : query.tab === "pages" ? (
              <PagesTable rows={pages} query={query} busy={busy} onSort={changeSort} />
            ) : (
              <ItemsTable tab={query.tab} rows={items} query={query} busy={busy} onSort={changeSort} onShowSources={setSourcesRow} />
            )}
            <CrawlerPager page={query.page} pageSize={data.pageSize} total={data.total} busy={busy} onPage={changePage} />
          </Panel>
        </div>
      </div>
    );
  }

  return (
    <div>
      {header}
      {siteBar}
      {running ? <div className="mb-4"><ScanProgress scan={running} variant="full" /></div> : null}
      {query.site && auditData?.run && auditData.summary ? (
        <div className="mb-5">
          <SeoHealth
            monitorId={query.site}
            run={auditData.run}
            previous={auditData.previous}
            history={auditData.history}
            summary={auditData.summary}
          />
        </div>
      ) : null}
      {showTabs ? tabs : null}
      {body}
      <SourcesDialog row={sourcesRow} kind={query.tab === "images" ? "images" : "links"} onClose={() => setSourcesRow(null)} />
    </div>
  );
}
