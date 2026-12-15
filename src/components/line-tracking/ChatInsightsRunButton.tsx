"use client";

import { useState, useTransition } from "react";
import { runChatInsightsAction } from "@/lib/line-tracking/actions";

/**
 * Starts the AI analysis on the Chat Insights page (staff only). The analysis reads many
 * chats and can take a minute or two, so the button says so and stays disabled meanwhile.
 * On success the page re-renders with the new result; on failure the reason shows here.
 */
export function ChatInsightsRunButton({
  projectId,
  range,
  hasResult,
  disabled = false,
}: {
  projectId: string;
  range: string;
  hasResult: boolean;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const off = pending || disabled;

  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <button
        type="button"
        disabled={off}
        className={`btn-primary text-sm ${off ? "opacity-50" : ""}`}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const outcome = await runChatInsightsAction(projectId, range);
            if (!outcome.ok) setError(outcome.error);
          })
        }
      >
        {pending ? "กำลังวิเคราะห์… (ราว 1-2 นาที)" : hasResult ? "วิเคราะห์ใหม่ด้วย AI" : "วิเคราะห์ด้วย AI"}
      </button>
      {error && (
        <p role="alert" className="max-w-md break-words text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
