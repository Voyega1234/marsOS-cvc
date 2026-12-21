import { Chip } from "@/components/ds";
import { SEEDING_SIGNAL_LABEL, type MentionEntry, type MentionSummary } from "@/lib/seeding/types";

function MentionRow({ m, own }: { m: MentionEntry; own?: boolean }) {
  return (
    <li className="rounded-xl border border-gray-200 bg-white/70 p-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium text-brand-navy">{m.name}</span>
        {own ? <Chip tone="ok">แบรนด์เรา</Chip> : null}
        {m.inPost ? <Chip tone="muted">อยู่ในโพสต์</Chip> : null}
        <span className="text-xs tabular-nums text-gray-600">{m.count} comment จาก {m.people} คน</span>
        {m.signals.map((s) => <Chip key={s} tone="warn">{SEEDING_SIGNAL_LABEL[s]}</Chip>)}
      </div>
      {m.sample ? <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600">&ldquo;{m.sample}&rdquo;</p> : null}
    </li>
  );
}

/** Who is named in a post and its comments. */
export default function MentionBlock({ mentions, read }: { mentions: MentionSummary; read: boolean }) {
  const empty = mentions.competitors.length === 0 && !mentions.own;
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold text-brand-navy">ใครถูกพูดถึง</h3>
      {empty ? (
        <p className="text-xs text-gray-500">{read ? "ไม่พบชื่อแบรนด์หรือคู่แข่งใน comment" : "ยังไม่ได้อ่าน comment ตรวจจากหัวข้อและคำอธิบายแล้วไม่พบชื่อ"}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-1.5">
          {mentions.own ? <MentionRow m={mentions.own} own /> : null}
          {mentions.competitors.map((m) => <MentionRow key={m.name} m={m} />)}
        </ul>
      )}
    </section>
  );
}
