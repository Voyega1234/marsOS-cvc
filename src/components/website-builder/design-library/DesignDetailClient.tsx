"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Check, Copy, Download, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Chip, EmptyState, UnderlineTabs } from "@/components/ds";
import type { DesignLibraryDetail } from "@/lib/website-builder/design-library-types";
import { apiJson, DesignApiError, errorText, isAbort, isHttpsUrl } from "./api";
import { ColorSwatch, DesignCover, DesignLogo } from "./DesignPreviewMock";

// Downloaded only when "ใช้สไตล์นี้" is first pressed.
const ApplyDesignDialog = dynamic(() => import("./ApplyDesignDialog"), { ssr: false });

/** What the server already knows about this item when the page is rendered. */
export interface DesignDetailInitial {
  item: DesignLibraryDetail | null;
  notFound: boolean;
  storageMissing: boolean;
}

const RIGHTS_LABEL: Record<string, string> = {
  owned: "เป็นเจ้าของเอง",
  licensed: "มีสิทธิ์ใช้งาน",
  "reference-only": "ใช้อ้างอิงเท่านั้น",
  unknown: "ไม่ทราบสิทธิ์",
};

const THEME_LABEL: Record<string, string> = { "light": "Light", "dark": "Dark", "mixed": "Mixed" };

type RightTab = "md" | "tokens";

function slugify(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || "design";
}

export default function DesignDetailClient({ id, initial }: { id: string; initial?: DesignDetailInitial }) {
  const settled = Boolean(initial && (initial.item || initial.notFound || initial.storageMissing));
  const [item, setItem] = useState<DesignLibraryDetail | null>(initial?.item ?? null);
  const [loading, setLoading] = useState(!settled);
  const [error, setError] = useState<string | null>(null);
  const [storageMissing, setStorageMissing] = useState(initial?.storageMissing ?? false);
  const [notFound, setNotFound] = useState(initial?.notFound ?? false);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<RightTab>("md");
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyLoaded, setApplyLoaded] = useState(false);
  const [copied, setCopied] = useState(false);
  const viewSentRef = useRef(false);
  // The request the server already answered; only that one is skipped.
  const seededRef = useRef<string | null>(settled ? `${id}\n0` : null);

  useEffect(() => {
    if (seededRef.current === `${id}\n${reloadKey}`) return;
    seededRef.current = null;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setStorageMissing(false);
    setNotFound(false);
    apiJson<DesignLibraryDetail>(`/api/website-builder/design-library/${encodeURIComponent(id)}`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setItem(res);
        setLoading(false);
      })
      .catch((e) => {
        if (isAbort(e) || ctrl.signal.aborted) return;
        if (e instanceof DesignApiError && e.storageMissing) setStorageMissing(true);
        else if (e instanceof DesignApiError && e.status === 404) setNotFound(true);
        else setError(errorText(e));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [id, reloadKey]);

  // Count one view per visit.
  useEffect(() => {
    if (viewSentRef.current) return;
    viewSentRef.current = true;
    fetch(`/api/website-builder/design-library/${encodeURIComponent(id)}/view`, { method: "POST" }).catch(() => undefined);
  }, [id]);

  const copyMd = useCallback(async () => {
    if (!item) return;
    try {
      await navigator.clipboard.writeText(item.designMd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }, [item]);

  const downloadMd = useCallback(() => {
    if (!item) return;
    const blob = new Blob([item.designMd], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slugify(item.name)}-DESIGN.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [item]);

  const crumb = (
    <div className="mb-6 flex items-center justify-between gap-3">
      <nav className="flex min-w-0 items-center gap-1.5 text-sm text-gray-500" aria-label="breadcrumb">
        <Link href="/website-builder/design-library" className="shrink-0 hover:text-brand-navy">Design Library</Link>
        <span>/</span>
        <span className="truncate text-brand-navy">{item?.name ?? "..."}</span>
      </nav>
      {item ? <Button className="shrink-0" onClick={() => { setApplyLoaded(true); setApplyOpen(true); }}>ใช้สไตล์นี้</Button> : null}
    </div>
  );

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-4 py-8 sm:px-6">
        {crumb}
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="space-y-4">
            <Skeleton className="aspect-[16/10] w-full rounded-2xl" />
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
          <Skeleton className="h-[480px] w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-4 py-8 sm:px-6">
        {crumb}
        {storageMissing ? (
          <EmptyState
            title="ยังไม่ได้สร้างตารางของ Design Library"
            description="ต้องรัน SQL ของโมดูล Website Builder ก่อน ติดต่อผู้ดูแลระบบ"
          />
        ) : notFound ? (
          <EmptyState
            title="ไม่พบรายการนี้"
            action={<Button asChild variant="outline" size="sm"><Link href="/website-builder/design-library">กลับไปที่ Design Library</Link></Button>}
          />
        ) : (
          <EmptyState
            title="โหลดรายการไม่สำเร็จ"
            description={error ?? undefined}
            action={
              <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
                <RefreshCw className="mr-1.5 h-4 w-4" />
                ลองอีกครั้ง
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const t = item.tokens;
  const theme = t.theme ?? item.theme;
  const tokensJson = JSON.stringify(item.tokens, null, 2);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-8 sm:px-6">
      {crumb}
      <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
        {/* left column */}
        <div className="min-w-0 space-y-8">
          <div className="rounded-[28px] bg-gray-100 p-5 sm:p-8">
            <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <DesignCover name={item.name} thumbnailAssetId={item.thumbnailAssetId} preview={item.preview} />
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <DesignLogo name={item.name} logoAssetId={item.logoAssetId} preview={item.preview} size={56} />
              <div className="min-w-0 flex-1">
                <h1 className="break-words text-3xl font-bold tracking-tight text-brand-navy">{item.name}</h1>
                {t.tagline ? <p className="mt-1 text-base text-gray-500">{t.tagline}</p> : null}
              </div>
            </div>

            {t.overview ? <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700">{t.overview}</p> : null}

            <div className="flex flex-wrap gap-2">
              {theme ? <Chip tone="muted">Theme: {THEME_LABEL[theme] ?? theme}</Chip> : null}
              {item.category ? <Chip tone="muted">{item.category}</Chip> : null}
              <Chip tone={item.usageRights === "reference-only" || item.usageRights === "unknown" ? "warn" : "ok"}>
                {RIGHTS_LABEL[item.usageRights] ?? item.usageRights}
              </Chip>
              {item.tokenStatus !== "PARSED" ? (
                <Chip tone="warn">{item.tokenStatus === "PARTIAL" ? "อ่านโทเคนได้บางส่วน" : "ยังไม่ได้อ่านโทเคน"}</Chip>
              ) : null}
            </div>
            {item.usageNotes ? <p className="text-sm text-gray-600">หมายเหตุสิทธิ์: {item.usageNotes}</p> : null}

            <div className="flex flex-col gap-1.5 text-sm">
              <LinkRow label="เว็บต้นทาง" url={item.sourceUrl} />
              <LinkRow label="อ้างอิง" url={item.referenceUrl} />
            </div>
          </div>

          <Section title="Color Palette" empty={t.colors.length === 0}>
            <div className="grid gap-3 sm:grid-cols-2">
              {t.colors.map((c, i) => (
                <div key={`${c.name}-${i}`} className="flex items-center gap-3 rounded-xl border border-gray-200 p-2.5">
                  <ColorSwatch value={c.value} className="h-12 w-12 shrink-0" />
                  <div className="min-w-0 text-sm">
                    <div className="truncate font-medium text-brand-navy">{c.name}</div>
                    <div className="truncate font-mono text-xs text-gray-600">
                      {c.value}{c.token ? ` · ${c.token}` : ""}
                    </div>
                    {c.role ? <div className="truncate text-xs text-gray-500">{c.role}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Typography" empty={t.fonts.length === 0 && t.typeScale.length === 0}>
            {t.fonts.length > 0 ? (
              <div className="space-y-2">
                {t.fonts.map((f, i) => (
                  <div key={`${f.family}-${i}`} className="rounded-xl border border-gray-200 p-3 text-sm">
                    <div className="font-medium text-brand-navy">{f.family}</div>
                    <div className="mt-0.5 text-xs text-gray-500">
                      {f.role ? `${f.role} · ` : ""}
                      {f.substitute ? `ใช้แทน: ${f.substitute} · ` : ""}
                      {f.weights.length > 0 ? `น้ำหนัก ${f.weights.join(", ")}` : ""}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {t.typeScale.length > 0 ? (
              <DataTable
                head={["Role", "Family", "Weight", "Size", "Line height", "Letter spacing", "Token"]}
                rows={t.typeScale.map((r) => [r.role, r.family, r.weight, r.size, r.lineHeight, r.letterSpacing, r.token])}
              />
            ) : null}
          </Section>

          <Section
            title="Spacing & Shape"
            empty={t.spacing.length === 0 && t.radius.length === 0 && !t.density && !t.sectionGap && !t.elementGap}
          >
            {t.spacing.length > 0 ? (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Spacing</h4>
                <DataTable head={["Name", "Value", "Token"]} rows={t.spacing.map((r) => [r.name, r.value, r.token])} />
              </div>
            ) : null}
            {t.radius.length > 0 ? (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Radius</h4>
                <DataTable head={["Name", "Value", "Token"]} rows={t.radius.map((r) => [r.name, r.value, r.token])} />
              </div>
            ) : null}
            {t.density || t.sectionGap || t.elementGap ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                {t.density ? <><dt className="text-gray-500">Density</dt><dd className="text-brand-navy">{t.density}</dd></> : null}
                {t.sectionGap ? <><dt className="text-gray-500">Section gap</dt><dd className="text-brand-navy">{t.sectionGap}</dd></> : null}
                {t.elementGap ? <><dt className="text-gray-500">Element gap</dt><dd className="text-brand-navy">{t.elementGap}</dd></> : null}
              </dl>
            ) : null}
          </Section>
        </div>

        {/* right column */}
        <div className="min-w-0 lg:sticky lg:top-6">
          <div className="rounded-2xl border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <UnderlineTabs
                tabs={[
                  { id: "md" as const, label: "DESIGN.md" },
                  { id: "tokens" as const, label: "Design Tokens" },
                ]}
                value={tab}
                onChange={setTab}
              />
              {tab === "md" ? (
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={copyMd}>
                    {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}
                    {copied ? "คัดลอกแล้ว" : "Copy"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={downloadMd}>
                    <Download className="mr-1.5 h-3.5 w-3.5" />
                    .md
                  </Button>
                </div>
              ) : null}
            </div>
            <pre className="mt-3 max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-4 font-mono text-xs leading-relaxed text-gray-800">
              {tab === "md" ? item.designMd : tokensJson}
            </pre>
          </div>
        </div>
      </div>

      {applyLoaded ? <ApplyDesignDialog open={applyOpen} onOpenChange={setApplyOpen} item={item} /> : null}
    </div>
  );
}

function LinkRow({ label, url }: { label: string; url: string | null }) {
  if (!url) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-gray-500">{label}:</span>
      {isHttpsUrl(url) ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-w-0 items-center gap-1 break-all text-brand-blue hover:underline"
        >
          {url}
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        </a>
      ) : (
        <span className="break-all text-gray-700">{url}</span>
      )}
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty: boolean; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-brand-navy">{title}</h2>
      {empty ? <p className="text-sm text-gray-500">ไม่มีข้อมูลในเอกสารนี้</p> : <div className="space-y-4">{children}</div>}
    </section>
  );
}

function DataTable({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200">
      <table className="w-full min-w-[420px] text-left text-xs">
        <thead className="bg-gray-50 text-gray-500">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-gray-100 text-gray-700">
              {r.map((c, j) => (
                <td key={j} className="px-3 py-1.5 align-top">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
