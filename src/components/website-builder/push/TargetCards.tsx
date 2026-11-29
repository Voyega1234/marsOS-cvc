"use client";

import Link from "next/link";
import { Globe, Loader2, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ds";
import type { DeployTarget, DeployTargetOption } from "@/lib/website-builder/deploy-types";
import { selectCls } from "../shared";

export default function TargetCard({ title, target, options, kindLabel, buttonLabel, busy, disabled, choosing, onChoose, onPush }: {
  title: string;
  target: DeployTarget | null;
  /** Connections of the matching type this project may use. */
  options: DeployTargetOption[];
  /** The connection type this card needs, as the WordPress Connections screen names it. */
  kindLabel: string;
  buttonLabel: string;
  /** This card's push request is running. */
  busy: boolean;
  /** Extra reason to disable (another push is active, or a request is running). */
  disabled: boolean;
  /** This card's site choice is being saved. */
  choosing: boolean;
  /** null clears the choice. */
  onChoose: (connectionId: string | null) => void;
  onPush: () => void;
}) {
  const locked = disabled || busy || choosing;
  // The current site stays in the list even when it is no longer offered (revoked, or its type was changed).
  const listed = target && !options.some((o) => o.connectionId === target.connectionId)
    ? [{ connectionId: target.connectionId, name: target.name, siteUrl: target.siteUrl, status: target.status }].concat(options)
    : options;
  return (
    <Panel title={title}>
      <div className="grid gap-3">
        {listed.length === 0 ? (
          <div className="grid gap-2 text-[13px] text-gray-600">
            <p>ยังไม่มีการเชื่อมต่อ WordPress ประเภท “{kindLabel}” ที่ใช้กับโปรเจกต์นี้ได้</p>
            <Link href="/website-builder/wordpress" className="text-brand-blue hover:underline">ไปเพิ่มที่หน้า WordPress Connections</Link>
          </div>
        ) : (
          <label className="grid gap-1 text-[13px]">
            <span className="text-gray-600">เว็บปลายทาง</span>
            <select
              className={selectCls}
              value={target ? target.connectionId : ""}
              disabled={locked}
              onChange={(e) => onChoose(e.target.value === "" ? null : e.target.value)}
            >
              <option value="">— ยังไม่ได้เลือก —</option>
              {listed.map((o) => <option key={o.connectionId} value={o.connectionId}>{o.name} · {o.siteUrl}</option>)}
            </select>
          </label>
        )}
        {target ? (
          <>
            <div className="min-w-0 text-[13px]">
              <p className="flex items-center gap-1.5 font-medium text-brand-navy"><Globe className="h-4 w-4 shrink-0" /><span className="truncate">{target.name}</span></p>
              <p className="mt-0.5 break-all text-gray-600">{target.siteUrl}</p>
            </div>
            {target.blocked ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{target.blocked}</p> : null}
            <div>
              <Button type="button" disabled={locked || target.blocked !== null} onClick={onPush}>
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Rocket className="mr-1.5 h-4 w-4" />}
                {buttonLabel}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Panel>
  );
}
