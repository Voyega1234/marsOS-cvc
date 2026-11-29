"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ds";
import type { AiJobRow, AiJobsResponse } from "@/lib/website-builder/ai/api-types";
import { fmtDateTime } from "../shared";
import { fetchAiJobs } from "./ai-api";
import { aiErrorMessage, jobCostText, jobStatusLabel, jobStatusTone, operationLabel, type AiErrorLike } from "./ai-logic";

export default function AiJobsList({ projectId }: { projectId: string }) {
  const [jobs, setJobs] = useState<AiJobRow[] | null>(null);
  const [totals, setTotals] = useState<AiJobsResponse["totals"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await fetchAiJobs(projectId);
      setJobs(d.jobs);
      setTotals(d.totals);
      setError(null);
    } catch (e) {
      setError(aiErrorMessage(e as AiErrorLike));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] text-gray-600">
          การเรียก AI ล่าสุดของโปรเจกต์นี้
          {totals && totals.jobs > 0 ? (
            <span className="ml-1 text-brand-navy">
              · รวมทั้งโปรเจกต์ {totals.jobs.toLocaleString("en-US")} ครั้ง · {jobCostText(totals.tokens, totals.costUsd)}
            </span>
          ) : null}
        </p>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          {loading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}รีเฟรช
        </Button>
      </div>
      {error ? <p className="text-[13px] text-red-600">{error}</p> : null}
      {jobs !== null && jobs.length === 0 ? <p className="text-[13px] text-gray-500">ยังไม่เคยเรียก AI ในโปรเจกต์นี้</p> : null}
      {jobs !== null && jobs.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-input text-xs text-gray-500">
                <th className="py-1.5 pr-3 font-medium">งาน</th>
                <th className="py-1.5 pr-3 font-medium">สถานะ</th>
                <th className="py-1.5 pr-3 font-medium">เวลา</th>
                <th className="py-1.5 font-medium">{totals && totals.costUsd !== null ? "โทเคน / ค่าใช้จ่าย (บาท)" : "โทเคน"}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id} className="border-b border-input/60 align-top">
                  <td className="py-1.5 pr-3 text-brand-navy">{operationLabel(j.operation)}</td>
                  <td className="py-1.5 pr-3">
                    <Chip tone={jobStatusTone(j.status)} title={j.error ?? undefined}>{jobStatusLabel(j.status)}</Chip>
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-gray-600">{fmtDateTime(j.createdAt)}</td>
                  <td className="whitespace-nowrap py-1.5 text-gray-600">{jobCostText(j.tokens, j.costUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
