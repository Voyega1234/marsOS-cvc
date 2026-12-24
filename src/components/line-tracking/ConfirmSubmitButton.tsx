"use client";

import type { ReactNode } from "react";

/**
 * A form's submit button that asks first. Cancelling stops the submit, so nothing happens.
 * Client-side only so that server components can use it (same idea as DuplicateProjectButton).
 */
export function ConfirmSubmitButton({
  message,
  className,
  title,
  children,
}: {
  message: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      className={className}
      title={title}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </button>
  );
}
