"use client";

import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Square, X } from "lucide-react";
import { SOURCES, searchSources } from "@/lib/mars-report/sources";
import type { LanguageId } from "@/lib/mars-report/language";
import type { OutputId } from "@/lib/mars-report/skills";
import type { ReportProvider, SourceId, SourceTargets } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { ModelPicker } from "./ModelPicker";
import { ReportPicker } from "./ReportPicker";
import { SourceIcon } from "./SourceIcon";
import { SourcePicker, SourceRow, sourceState } from "./SourcePicker";

export interface ComposerHandle { focus: () => void }

/** The "@..." being typed at the caret, if any */
function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start < 0) return null;
  // An "@" inside a word is an e-mail address, not a source. Thai is written without spaces, so it may come before.
  if (start > 0 && /[A-Za-z0-9._-]/.test(before[start - 1])) return null;
  const query = before.slice(start + 1);
  return query.length > 24 || query.includes("\n") ? null : { start, query };
}

interface Props {
  text: string;
  onText: (t: string) => void;
  sources: SourceId[];
  onSources: (ids: SourceId[]) => void;
  outputs: OutputId[];
  onOutputs: (ids: OutputId[]) => void;
  language: LanguageId | null;
  onLanguage: (id: LanguageId | null) => void;
  /** language of the report or the plan above */
  current?: LanguageId;
  onMake: (() => void) | null;
  lists: SourceTargets[] | null;
  providers: ReportProvider[] | null;
  modelsLoading: boolean;
  model: string;
  onModel: (id: string) => void;
  busy: boolean;
  onSend: () => void;
  onStop: () => void;
  placeholder: string;
  /** the list opens downwards when the box is in the middle of the page */
  menuBelow?: boolean;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(p, ref) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }), []);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [p.text]);

  const options = mention ? searchSources(mention.query).filter((s) => sourceState(s.id, p.lists).usable) : [];
  const menu = mention !== null && options.length > 0;
  const index = Math.min(active, options.length - 1);

  function track() {
    const el = area.current;
    if (!el) return;
    const next = mentionAt(el.value, el.selectionStart);
    if (next?.start !== mention?.start || next?.query !== mention?.query) setActive(0);
    setMention(next);
  }
  function choose(id: SourceId) {
    if (!mention) return;
    const end = mention.start + 1 + mention.query.length;
    const left = p.text.slice(0, mention.start);
    p.onText(left + p.text.slice(end).replace(/^\s+/, left && !/\s$/.test(left) ? " " : ""));
    if (!p.sources.includes(id)) p.onSources([...p.sources, id]);
    setMention(null);
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(left.length, left.length); });
  }
  const canSend = !p.busy && p.text.trim().length > 0 && p.lists !== null;

  return (
    <div className="relative">
      {menu && (
        <div className={cn("absolute inset-x-0 z-40 rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-lg sm:right-auto sm:w-[26rem]", p.menuBelow ? "top-full mt-2" : "bottom-full mb-2")}>
          <div id="mars-report-mention" role="listbox" aria-label="เลือกแหล่งข้อมูล" className="max-h-72 overflow-y-auto">
            {options.map((s, i) => (
              <SourceRow key={s.id} id={`mars-report-mention-${i}`} meta={s} lists={p.lists} selected={p.sources.includes(s.id)} active={i === index} onHover={() => setActive(i)} onClick={() => choose(s.id)} />
            ))}
          </div>
        </div>
      )}
      <div className="glass-strong rounded-3xl p-2 transition-shadow focus-within:ring-2 focus-within:ring-brand-blue/20" onClick={(e) => { if (e.target === e.currentTarget) area.current?.focus(); }}>
        {p.sources.length > 0 && (
          <ul aria-label="แหล่งข้อมูลที่เลือก" className="flex flex-wrap gap-1.5 px-2 pb-1 pt-1.5">
            {p.sources.map((id) => (
              <li key={id} className="flex items-center gap-1.5 rounded-full bg-accent py-1 pl-2.5 pr-1 text-xs font-medium text-accent-foreground">
                <SourceIcon source={id} className="size-3.5" />
                {SOURCES[id].label}
                <button type="button" aria-label={`เอา ${SOURCES[id].label} ออก`} onClick={() => p.onSources(p.sources.filter((x) => x !== id))} className="grid size-5 place-items-center rounded-full hover:bg-background/60"><X aria-hidden className="size-3" /></button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={area}
          rows={1}
          autoFocus
          value={p.text}
          maxLength={4000}
          placeholder={p.placeholder}
          aria-label="ข้อความถึง Mars Report"
          aria-controls={menu ? "mars-report-mention" : undefined}
          aria-activedescendant={menu ? `mars-report-mention-${index}` : undefined}
          onChange={(e) => { p.onText(e.target.value); track(); }}
          onSelect={track}
          onBlur={() => setMention(null)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (menu) {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((index + 1) % options.length); return; }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((index - 1 + options.length) % options.length); return; }
              if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(options[index].id); return; }
              if (e.key === "Escape") { e.preventDefault(); setMention(null); return; }
            }
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (canSend) p.onSend(); }
            if (e.key === "Backspace" && !p.text && p.sources.length) p.onSources(p.sources.slice(0, -1));
          }}
          className="block w-full resize-none bg-transparent px-3 py-2.5 text-base leading-relaxed text-brand-navy outline-none focus:shadow-none placeholder:text-gray-500"
        />
        <div className="flex items-center gap-1.5">
          <SourcePicker lists={p.lists} value={p.sources} onChange={p.onSources} />
          <ReportPicker value={p.outputs} onChange={p.onOutputs} language={p.language} onLanguage={p.onLanguage} current={p.current} onMake={p.busy ? null : p.onMake} />
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            <ModelPicker providers={p.providers} loading={p.modelsLoading} value={p.model} onChange={p.onModel} />
            {p.busy ? (
              <button type="button" onClick={p.onStop} aria-label="หยุด" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><Square aria-hidden className="size-3.5 fill-current" /></button>
            ) : (
              <button type="button" onClick={p.onSend} disabled={!canSend} aria-label="ส่ง" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:opacity-40"><ArrowUp aria-hidden className="size-5" /></button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
