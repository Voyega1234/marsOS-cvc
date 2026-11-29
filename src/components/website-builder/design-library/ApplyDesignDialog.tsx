"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Loader2, RotateCcw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { PROJECT_STATUS_LABEL } from "@/lib/website-builder/types";
import { applyOverrides, sanitizeCssColor } from "@/lib/website-builder/design-md";
import { DESIGN_FONT_CHOICES } from "@/lib/website-builder/design-library-types";
import type {
  ApplyDesignInput,
  DesignLibraryDetail,
  DesignOverrides,
  ProjectDesignSystemDto,
} from "@/lib/website-builder/design-library-types";
import { apiJson, errorText } from "./api";
import { rgbToHex, sameColor, toPickerHex } from "./color-utils";
import { DesignPreviewMock } from "./DesignPreviewMock";

type ColorRole = "background" | "surface" | "text" | "mutedText" | "accent" | "accentText" | "border";

const COLOR_ROLES: { role: ColorRole; label: string }[] = [
  { role: "background", label: "พื้นหลัง (background)" },
  { role: "surface", label: "พื้นการ์ด (surface)" },
  { role: "text", label: "ตัวอักษร (text)" },
  { role: "mutedText", label: "ตัวอักษรรอง (mutedText)" },
  { role: "accent", label: "สีเน้น (accent)" },
  { role: "accentText", label: "ตัวอักษรบนสีเน้น (accentText)" },
  { role: "border", label: "เส้นขอบ (border)" },
];

const SELECT_CLASS =
  "h-10 w-full rounded-xl border border-input bg-white/90 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface ProjectRow {
  id: string;
  name: string;
  customerName?: string;
  status: string;
  locked?: boolean;
}

function normalizeProjects(data: unknown): ProjectRow[] {
  const raw: unknown = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? ((data as { items?: unknown; projects?: unknown }).items ?? (data as { projects?: unknown }).projects)
      : [];
  if (!Array.isArray(raw)) return [];
  const out: ProjectRow[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string") continue;
    out.push({
      id: o.id,
      name: o.name,
      customerName: typeof o.customerName === "string" ? o.customerName : undefined,
      status: typeof o.status === "string" ? o.status : "",
      locked: o.locked === true,
    });
  }
  return out;
}

function statusLabel(status: string): string {
  return (PROJECT_STATUS_LABEL as Record<string, string>)[status] ?? status;
}

export default function ApplyDesignDialog({ open, onOpenChange, item }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  item: DesignLibraryDetail;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>ใช้สไตล์นี้</DialogTitle>
          <DialogDescription>เลือกโปรเจกต์เว็บไซต์ แล้วปรับ Font และสีก่อนบันทึก</DialogDescription>
        </DialogHeader>
        {open ? <ApplyBody item={item} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ApplyBody({ item, onClose }: { item: DesignLibraryDetail; onClose: () => void }) {
  const original = item.preview;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState<ProjectRow | null>(null);
  const [headingFont, setHeadingFont] = useState("");
  const [bodyFont, setBodyFont] = useState("");
  const [colors, setColors] = useState<Record<ColorRole, string>>(() => ({
    background: original.background,
    surface: original.surface,
    text: original.text,
    mutedText: original.mutedText,
    accent: original.accent,
    accentText: original.accentText,
    border: original.border,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setLoadError(null);
    apiJson<unknown>("/api/website-builder/projects", { signal: ctrl.signal })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        setProjects(normalizeProjects(data));
        setLoading(false);
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setLoadError(errorText(e));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((p) => `${p.name} ${p.customerName ?? ""}`.toLowerCase().includes(needle));
  }, [projects, query]);

  // Only valid values that differ from the original are overrides.
  const overrides = useMemo<DesignOverrides>(() => {
    const o: DesignOverrides = {};
    if (headingFont) o.headingFont = headingFont;
    if (bodyFont) o.bodyFont = bodyFont;
    const changed: NonNullable<DesignOverrides["colors"]> = {};
    for (const { role } of COLOR_ROLES) {
      const v = colors[role].trim();
      if (!v || sameColor(v, original[role])) continue;
      const clean = sanitizeCssColor(v);
      if (clean) changed[role] = clean;
    }
    if (Object.keys(changed).length > 0) o.colors = changed;
    return o;
  }, [headingFont, bodyFont, colors, original]);

  const livePreview = useMemo(() => applyOverrides(original, overrides), [original, overrides]);
  const invalidRoles = COLOR_ROLES.filter(({ role }) => colors[role].trim() !== "" && !sanitizeCssColor(colors[role].trim()));

  async function submit() {
    if (!project) return;
    setBusy(true);
    setError(null);
    try {
      const body: ApplyDesignInput = { libraryId: item.id, overrides };
      await apiJson<ProjectDesignSystemDto>(
        `/api/website-builder/projects/${encodeURIComponent(project.id)}/design-system`,
        { method: "PUT", json: body },
      );
      setStep(3);
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError(status === 409 ? `${errorText(e)} (โปรเจกต์นี้ถูกล็อก)` : errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (step === 3 && project) {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <CheckCircle2 className="h-10 w-10 text-brand-blue" />
        <p className="font-semibold text-brand-navy">ใช้สไตล์ “{item.name}” กับโปรเจกต์ “{project.name}” แล้ว</p>
        <div className="flex gap-2">
          <Button asChild>
            <Link href={`/website-builder/projects/${encodeURIComponent(project.id)}`}>ไปที่โปรเจกต์</Link>
          </Button>
          <Button variant="outline" onClick={onClose}>ปิด</Button>
        </div>
      </div>
    );
  }

  if (step === 1) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-brand-navy">1. เลือกโปรเจกต์เว็บไซต์</p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหาชื่อโปรเจกต์หรือลูกค้า" className="pl-9" />
        </div>
        <div className="max-h-72 overflow-y-auto rounded-xl border border-gray-200">
          {loading ? (
            <div className="flex items-center gap-2 p-4 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" /> กำลังโหลดโปรเจกต์...
            </div>
          ) : loadError ? (
            <p className="p-4 text-sm text-red-600">{loadError}</p>
          ) : projects.length === 0 ? (
            <div className="p-4 text-sm text-gray-600">
              ยังไม่มีโปรเจกต์เว็บไซต์{" "}
              <Link href="/website-builder/projects" className="text-brand-blue hover:underline">ไปสร้างที่หน้าโปรเจกต์</Link>
            </div>
          ) : filtered.length === 0 ? (
            <p className="p-4 text-sm text-gray-500">ไม่พบโปรเจกต์ที่ตรงกับคำค้น</p>
          ) : (
            <ul>
              {filtered.map((p) => (
                <li key={p.id} className="border-b border-gray-100 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => {
                      setProject(p);
                      setStep(2);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50",
                      project?.id === p.id && "bg-gray-50",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-brand-navy">{p.name}</span>
                      {p.customerName ? <span className="block truncate text-xs text-gray-500">{p.customerName}</span> : null}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">
                      {statusLabel(p.status)}{p.locked ? " · ล็อก" : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>ยกเลิก</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-brand-navy">2. ปรับ Font + สี</p>
        <button
          type="button"
          onClick={() => setStep(1)}
          className="flex items-center gap-1 text-xs text-gray-500 hover:text-brand-navy"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {project?.name}
        </button>
      </div>

      <div className="grid gap-6 md:grid-cols-[1fr_minmax(0,1fr)]">
        <div className="space-y-4">
          <FontSelect
            id="ap-heading"
            label="Font หัวข้อ"
            value={headingFont}
            onChange={setHeadingFont}
            originalFamily={original.headingFont}
          />
          <FontSelect
            id="ap-body"
            label="Font เนื้อหา"
            value={bodyFont}
            onChange={setBodyFont}
            originalFamily={original.bodyFont}
          />
          <div className="space-y-2">
            {COLOR_ROLES.map(({ role, label }) => {
              const value = colors[role];
              const invalid = value.trim() !== "" && !sanitizeCssColor(value.trim());
              const picker = toPickerHex(value) ?? toPickerHex(original[role]) ?? rgbToHex(0, 0, 0);
              return (
                <div key={role} className="flex items-center gap-2">
                  <input
                    type="color"
                    value={picker}
                    onChange={(e) => setColors((c) => ({ ...c, [role]: e.target.value.toLowerCase() }))}
                    aria-label={label}
                    className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-gray-200 bg-white p-0.5"
                  />
                  <span className="w-40 shrink-0 text-xs text-gray-600">{label}</span>
                  <Input
                    value={value}
                    onChange={(e) => setColors((c) => ({ ...c, [role]: e.target.value }))}
                    aria-invalid={invalid}
                    spellCheck={false}
                    className={cn("h-9 min-w-0 flex-1 font-mono text-xs", invalid && "border-red-400")}
                  />
                  <button
                    type="button"
                    title="คืนค่าตามต้นแบบ"
                    aria-label={`คืนค่าตามต้นแบบ ${label}`}
                    disabled={sameColor(value, original[role])}
                    onClick={() => setColors((c) => ({ ...c, [role]: original[role] }))}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 disabled:opacity-30"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
            {invalidRoles.length > 0 ? (
              <p className="text-xs text-red-600">ค่าสีที่ไม่ถูกต้องจะไม่ถูกส่ง (ใช้ค่าตามต้นแบบ)</p>
            ) : null}
          </div>
        </div>

        <div className="space-y-2 md:sticky md:top-0 md:self-start">
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <DesignPreviewMock preview={livePreview} name={item.name} />
          </div>
          <p className="text-xs text-gray-500">ตัวอย่างนี้ยังไม่โหลดไฟล์ฟอนต์จริง</p>
        </div>
      </div>

      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setStep(1)} disabled={busy}>ย้อนกลับ</Button>
        <Button onClick={submit} disabled={busy || !project}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          ใช้สไตล์นี้
        </Button>
      </div>
    </div>
  );
}

function FontSelect({ id, label, value, onChange, originalFamily }: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  originalFamily: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-xs font-medium text-gray-700">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        <option value="">ตามต้นแบบ ({originalFamily || "ไม่ระบุ"})</option>
        {DESIGN_FONT_CHOICES.map((f) => (
          <option key={f} value={f}>{f}</option>
        ))}
      </select>
    </div>
  );
}
