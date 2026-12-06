"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Panel } from "@/components/ds";
import AiJobsList from "./AiJobsList";
import CompanyAnalysisPanel from "./CompanyAnalysisPanel";
import DesignDirectionPanel from "./DesignDirectionPanel";

type SectionId = "company" | "design" | "jobs";

function Section({ id, title, open, opened, onToggle, children }: {
  id: SectionId; title: string; open: boolean; opened: boolean; onToggle: (id: SectionId) => void; children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-input bg-white/50">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold text-brand-navy"
        aria-expanded={open}
        onClick={() => onToggle(id)}
      >
        {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
        {title}
      </button>
      {/* Mounted on first open (that is when its GET list loads), then only hidden so its state survives a collapse. */}
      {opened ? <div className={open ? "border-t border-input p-3" : "hidden"}>{children}</div> : null}
    </div>
  );
}

/** "ผู้ช่วย AI" on the design stage. Collapsed by default unless defaultOpen; nothing is fetched or called until a section is opened. */
export default function ProjectAiPanel({ projectId, customerId, defaultOpen = false }: { projectId: string; customerId: string; defaultOpen?: boolean }) {
  const start = { company: defaultOpen, design: defaultOpen, jobs: false };
  const [open, setOpen] = useState<Record<SectionId, boolean>>(start);
  const [opened, setOpened] = useState<Record<SectionId, boolean>>(start);

  const toggle = (id: SectionId) => {
    setOpen((o) => ({ ...o, [id]: !o[id] }));
    setOpened((o) => ({ ...o, [id]: true }));
  };

  return (
    <Panel title="ผู้ช่วย AI" subtitle="AI เสนอ คุณเป็นคนตัดสินใจ ไม่มีอะไรถูกบันทึกหรือเรียกเองโดยอัตโนมัติ">
      <div className="grid gap-3">
        <Section id="company" title="วิเคราะห์ธุรกิจลูกค้า" open={open.company} opened={opened.company} onToggle={toggle}>
          <CompanyAnalysisPanel projectId={projectId} customerId={customerId} disabled={false} />
        </Section>
        <Section id="design" title="แนวทางดีไซน์จาก AI" open={open.design} opened={opened.design} onToggle={toggle}>
          <DesignDirectionPanel projectId={projectId} disabled={false} />
        </Section>
        <Section id="jobs" title="ประวัติการเรียก AI" open={open.jobs} opened={opened.jobs} onToggle={toggle}>
          <AiJobsList projectId={projectId} />
        </Section>
      </div>
    </Panel>
  );
}
