"use client";

import { useMemo, useState } from "react";
import { Chip, EmptyState, Panel, Segmented } from "@/components/ds";
import { Input } from "@/components/ui/input";
import {
  ALERT_KINDS,
  ALERT_KIND_LABEL,
  ALERT_SOURCE_LABEL,
  type AlertItemDTO,
  type AlertKind,
  type AlertSource,
} from "@/lib/seeding/alerts/types";
import { PLATFORM_LABEL, type Platform } from "@/lib/seeding/types";
import { fmtDate } from "../shared";
import { ALERT_KIND_TONE } from "./alertUi";

type KindFilter = "all" | AlertKind;
type SourceFilter = "all" | AlertSource;

const SOURCE_OPTIONS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "ทั้งหมด" },
  { value: "news", label: "Google News" },
  { value: "web", label: "Google Search" },
  { value: "rss", label: "RSS" },
];

function isToday(iso: string): boolean {
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d.toDateString() === new Date().toDateString();
}

export default function AlertItemsPanel({ items, itemTotal }: { items: AlertItemDTO[]; itemTotal: number }) {
  const [kind, setKind] = useState<KindFilter>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [onlyBrand, setOnlyBrand] = useState(false);
  const [onlyToday, setOnlyToday] = useState(false);
  const [q, setQ] = useState("");

  // Newest first, then cut into one group per day of first sight.
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = items
      .filter((i) => (kind === "all" || i.kind === kind) && (source === "all" || i.source === source))
      .filter((i) => !onlyBrand || i.brandHit)
      .filter((i) => !onlyToday || isToday(i.firstSeenAt))
      .filter((i) => !needle || `${i.title} ${i.domain} ${i.term}`.toLowerCase().includes(needle))
      .sort((a, b) => new Date(b.firstSeenAt).getTime() - new Date(a.firstSeenAt).getTime());
    const out: { day: string; items: AlertItemDTO[] }[] = [];
    for (const i of shown) {
      const day = fmtDate(i.firstSeenAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(i);
      else out.push({ day, items: [i] });
    }
    return { out, count: shown.length };
  }, [items, kind, source, onlyBrand, onlyToday, q]);

  return (
    <Panel title="Content ที่เจอ" subtitle={`แสดง ${items.length} จาก ${itemTotal} รายการ`}>
      {items.length === 0 ? (
        <EmptyState title="ยังไม่มีรายการ" description="เพิ่มคำที่ติดตามพร้อมลิงก์ RSS ของ Google Alerts แล้วเปิดรอบวันทำงาน หรือกด Scan ใหม่" />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          <div className="grid grid-cols-1 gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented<KindFilter>
                ariaLabel="กรองตามประเภทของคำ"
                size="sm"
                value={kind}
                onChange={setKind}
                options={[{ value: "all", label: "ทั้งหมด" }, ...ALERT_KINDS.map((k) => ({ value: k, label: ALERT_KIND_LABEL[k] }))]}
              />
              <Segmented<SourceFilter> ariaLabel="กรองตามแหล่ง" size="sm" value={source} onChange={setSource} options={SOURCE_OPTIONS} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" className="h-4 w-4" checked={onlyBrand} onChange={(e) => setOnlyBrand(e.target.checked)} />
                เฉพาะที่เอ่ยถึงแบรนด์
              </label>
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                <input type="checkbox" className="h-4 w-4" checked={onlyToday} onChange={(e) => setOnlyToday(e.target.checked)} />
                เฉพาะวันนี้
              </label>
            </div>
            <Input value={q} placeholder="ค้นหาจากหัวข้อ โดเมน หรือคำที่ติดตาม" aria-label="ค้นหารายการ" onChange={(e) => setQ(e.target.value)} />
          </div>

          {groups.count === 0 ? (
            <EmptyState title="ไม่มีรายการที่ตรงกับตัวกรอง" description="ลองเปลี่ยนหรือล้างตัวกรอง" />
          ) : (
            groups.out.map((g) => (
              <section key={g.day} className="grid grid-cols-1 gap-2">
                <h3 className="text-xs font-semibold text-gray-500">{g.day} ({g.items.length})</h3>
                <ul className="grid grid-cols-1 gap-2">
                  {g.items.map((i) => (
                    <li key={i.id} className="grid grid-cols-1 gap-1 rounded-2xl border border-gray-100 bg-white/60 p-3">
                      <a href={i.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-brand-blue hover:underline [overflow-wrap:anywhere]">
                        {i.title || i.url}
                      </a>
                      {i.snippet ? <p className="line-clamp-2 text-xs text-gray-600 [overflow-wrap:anywhere]">{i.snippet}</p> : null}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                        <span className="[overflow-wrap:anywhere]">{i.domain}</span>
                        {i.platform !== "web" ? <span>{PLATFORM_LABEL[i.platform as Platform] ?? i.platform}</span> : null}
                        <span>{ALERT_SOURCE_LABEL[i.source] ?? i.source}</span>
                        {i.publishedAt ? <span>เผยแพร่ {fmtDate(i.publishedAt)}</span> : null}
                        <span className="[overflow-wrap:anywhere]">คำ: {i.term}</span>
                        <Chip tone={ALERT_KIND_TONE[i.kind]}>{ALERT_KIND_LABEL[i.kind]}</Chip>
                        {i.brandHit ? <Chip tone="ok">เอ่ยถึงแบรนด์</Chip> : null}
                        {i.names.map((n) => (
                          <Chip key={n} tone="muted">{n}</Chip>
                        ))}
                        {i.sent ? <span className="text-gray-400">ส่ง Slack แล้ว</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      )}
    </Panel>
  );
}
