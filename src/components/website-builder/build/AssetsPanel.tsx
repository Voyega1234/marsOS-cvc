"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import { Field, ConfirmDialog, api, errMsg, selectCls } from "../shared";
import DropZone from "./DropZone";
import { checkAssetFile } from "./build-logic";

interface UploadedAsset {
  id: string;
  name: string;
  kind: string;
  url: string;
}

/**
 * Logo and photos the AI may place. They are saved with the project id, which is what lets the AI see them.
 * The grid lists every image saved for this project, so earlier uploads can be seen and removed too.
 */
export default function AssetsPanel({ projectId, disabled, refreshKey = 0 }: {
  projectId: string;
  disabled?: boolean;
  /** Bumped by the parent after it saved images here itself (photos cut from the page design). */
  refreshKey?: number;
}) {
  const [kind, setKind] = useState<"IMAGE" | "LOGO">("IMAGE");
  const [busy, setBusy] = useState(false);
  const [assets, setAssets] = useState<UploadedAsset[]>([]);
  const [deleting, setDeleting] = useState<UploadedAsset | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const d = await api<{ assets: UploadedAsset[] }>(`/api/website-builder/assets?projectId=${encodeURIComponent(projectId)}`);
      setAssets((d.assets ?? []).map((a) => ({ id: a.id, name: a.name, kind: a.kind, url: a.url })));
    } catch (e) {
      setLoadError(errMsg(e, "โหลดรายการรูปไม่สำเร็จ"));
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function upload(files: File[]) {
    setBusy(true);
    let ok = 0;
    for (const file of files) {
      const problem = checkAssetFile(file);
      if (problem) {
        toast.error(`${file.name}: ${problem}`);
        continue;
      }
      try {
        const form = new FormData();
        form.append("file", file);
        form.append("kind", kind);
        form.append("projectId", projectId);
        const res = await fetch("/api/website-builder/assets", { method: "POST", body: form, cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as { asset?: UploadedAsset; error?: string };
        if (!res.ok || !body.asset) throw new Error(body.error ?? `เกิดข้อผิดพลาด (${res.status})`);
        const a = body.asset;
        // The server returns the saved row again for a file uploaded twice, so the same id is not listed twice.
        setAssets((prev) => [{ id: a.id, name: a.name, kind: a.kind, url: a.url }, ...prev.filter((x) => x.id !== a.id)]);
        ok += 1;
      } catch (e) {
        toast.error(`${file.name}: ${errMsg(e)}`);
      }
    }
    setBusy(false);
    if (ok > 0) toast.success(`อัปโหลดรูปแล้ว ${ok} รูป`);
  }

  async function remove() {
    if (!deleting) return;
    setDelBusy(true);
    try {
      await api(`/api/website-builder/assets/${deleting.id}`, { method: "DELETE" });
      setAssets((prev) => prev.filter((a) => a.id !== deleting.id));
      toast.success("ลบรูปแล้ว");
      setDeleting(null);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setDelBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <Field label="ประเภทรูปที่จะอัปโหลด" htmlFor="wb-asset-kind" className="max-w-xs">
        <select id="wb-asset-kind" className={selectCls} value={kind} disabled={disabled || busy} onChange={(e) => setKind(e.target.value === "LOGO" ? "LOGO" : "IMAGE")}>
          <option value="IMAGE">รูปทั่วไป</option>
          <option value="LOGO">โลโก้</option>
        </select>
      </Field>
      <DropZone
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        disabled={disabled}
        busy={busy}
        buttonLabel="เพิ่มรูป"
        hint="PNG, JPEG, WebP หรือ GIF ไม่เกิน 4 MB ต่อรูป ลากมาวางได้หลายรูป"
        onFiles={upload}
      />
      {busy ? <p className="flex items-center gap-2 text-xs text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />กำลังอัปโหลด...</p> : null}

      {loadError ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-red-600">
          {loadError}
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>ลองอีกครั้ง</Button>
        </p>
      ) : null}

      {assets.length > 0 ? (
        <>
          <p className="text-xs text-gray-500">รูปของโปรเจกต์นี้ {assets.length} รูป AI จะเลือกใช้จากรายการนี้</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {assets.map((a) => (
              <li key={a.id} className="relative overflow-hidden rounded-2xl border border-gray-200 bg-white/70">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.url} alt={a.name} className="h-24 w-full object-cover" />
                <div className="flex items-center justify-between gap-1 p-1.5">
                  <span className="min-w-0 truncate text-xs text-gray-600" title={a.name}>{a.name}</span>
                  {a.kind === "LOGO" ? <Chip tone="info">โลโก้</Chip> : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="absolute right-1 top-1 h-7 w-7 bg-white/90"
                  disabled={disabled}
                  aria-label={`ลบรูป ${a.name}`}
                  onClick={() => setDeleting(a)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(v) => { if (!v) setDeleting(null); }}
        title="ลบรูปนี้หรือไม่"
        description={deleting ? `รูป ${deleting.name} จะถูกลบถาวร` : ""}
        confirmLabel="ลบรูป"
        busy={delBusy}
        onConfirm={remove}
      />
    </div>
  );
}
