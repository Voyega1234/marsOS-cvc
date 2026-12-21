"use client";

import { useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Panel, Segmented } from "@/components/ds";
import {
  DEPTHS,
  MAX_KEYWORDS_PER_REQUEST,
  MAX_KEYWORD_LENGTH,
  type Depth,
  type SearchDTO,
  type SearchLanguage,
} from "@/lib/seeding/types";
import { keywordLimitMessage, maxCostUsd, parseKeywordLines } from "./filters";
import { SD_API, Field, api, errMsg, thb } from "./shared";

/**
 * Creates queued searches, then hands their ids to onCreated, which starts the pull.
 * The pull only ever starts from the "ดึงอันดับ" button below.
 */
export default function KeywordForm({ projectId, providerReady, onCreated }: {
  projectId: string;
  providerReady: boolean;
  onCreated: (created: SearchDTO[]) => void;
}) {
  const [text, setText] = useState("");
  const [language, setLanguage] = useState<SearchLanguage>("th");
  const [depth, setDepth] = useState<Depth>(50);
  const [sending, setSending] = useState(false);

  const keywords = useMemo(() => parseKeywordLines(text), [text]);
  const tooMany = keywordLimitMessage(keywords.length);
  const tooLong = keywords.find((k) => k.length > MAX_KEYWORD_LENGTH);

  let blocked: string | null = null;
  if (!providerReady) blocked = "เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD) จึงดึงอันดับไม่ได้";
  else if (keywords.length === 0) blocked = "ใส่ keyword อย่างน้อย 1 คำ";
  else if (tooMany) blocked = tooMany;
  else if (tooLong) blocked = `keyword ยาวเกิน ${MAX_KEYWORD_LENGTH} ตัวอักษร`;

  async function submit() {
    if (blocked || sending) return;
    setSending(true);
    try {
      const r = await api<{ searches: SearchDTO[]; skipped: string[] }>(`${SD_API}/projects/${projectId}/searches`, {
        method: "POST",
        json: { keywords, language, depth },
      });
      if (r.skipped.length > 0) toast.info(`ข้าม ${r.skipped.length} คำที่กำลังรอหรือกำลังดึงอยู่แล้ว: ${r.skipped.join(", ")}`);
      setText("");
      onCreated(r.searches);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel title="ดึงอันดับ Google" subtitle={`ใส่ keyword บรรทัดละคำ (ครั้งละไม่เกิน ${MAX_KEYWORDS_PER_REQUEST} คำ) ระบบจะเก็บทุกผลที่ติดอันดับ แล้วเอาโพสต์ที่ตอบได้ขึ้นก่อน`}>
      <div className="grid grid-cols-1 gap-3">
        <Field label="Keyword" htmlFor="sd-keywords" hint={`${keywords.length} คำ`}>
          <Textarea id="sd-keywords" rows={4} value={text} placeholder={"keyword ที่ 1\nkeyword ที่ 2"} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="ภาษา">
            <Segmented<SearchLanguage>
              ariaLabel="ภาษา"
              value={language}
              onChange={setLanguage}
              options={[{ value: "th", label: "ไทย" }, { value: "en", label: "English" }]}
            />
          </Field>
          <Field label="ดูกี่อันดับ">
            <Segmented<`${Depth}`>
              ariaLabel="จำนวนอันดับ"
              value={`${depth}`}
              onChange={(v) => setDepth(DEPTHS.find((d) => `${d}` === v) ?? 50)}
              options={DEPTHS.map((d) => ({ value: `${d}` as `${Depth}`, label: `Top ${d}` }))}
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={blocked !== null || sending} onClick={() => void submit()}>
            {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Search className="mr-1.5 h-4 w-4" />}
            ดึงอันดับ
          </Button>
          <span className="text-sm text-gray-600">
            {keywords.length > 0 ? `ไม่เกิน ${thb(maxCostUsd(keywords.length))}` : "ราคาสูงสุดจะแสดงเมื่อใส่ keyword"}
          </span>
        </div>
        {blocked && (keywords.length > 0 || !providerReady) ? <p className="text-xs text-red-600 dark:text-red-300">{blocked}</p> : null}
        <p className="text-xs text-gray-500">การดึงแต่ละคำใช้เวลาประมาณ 1 ถึง 2 นาที เปิดหน้านี้ค้างไว้ได้ ระบบจะอัปเดตเอง</p>
      </div>
    </Panel>
  );
}
