/** Website Monitor layer 2: what an answer from a linked URL means. Pure. */

export type LinkVerdict = "ok" | "broken" | "blocked";

/** Errors the fetcher reports that say nothing about the target (the checker was refused or must not go there). */
const NOT_THE_TARGETS_FAULT = new Set(["challenge", "blocked_address"]);

/** Redirect loops and bad redirects are real faults of the target but a second try will not change them. */
const FINAL_ERRORS = new Set(["too_many_redirects", "bad_redirect"]);

/**
 * broken: 404, 410, any other 4xx except 401/403/406/429, any 5xx, or a network failure.
 * blocked: 401, 403, 406, 429, a bot challenge, a private address, or a non-standard status of 600 and up. Not reported.
 *   (406 is what a web application firewall answers to a client it does not like: the page works in a browser.)
 * ok: 2xx and 3xx (a redirect whose final answer is 200 is ok).
 */
export function classify(status: number | null, error: string | null): LinkVerdict {
  if (error && NOT_THE_TARGETS_FAULT.has(error)) return "blocked";
  if (error) return "broken";
  if (status === null || status === 0) return "broken";
  if (status === 401 || status === 403 || status === 406 || status === 429) return "blocked";
  if (status >= 600) return "blocked";
  if (status >= 400) return "broken";
  return "ok";
}

/** Statuses below 500 that say "try again": 408 Request Timeout and 425 Too Early. */
export const RETRY_CLIENT_STATUSES = [408, 425];

/** A 5xx, a 408 / 425 or a network failure: reported only when it fails again in the verify phase. */
export function isTransient(status: number | null, error: string | null): boolean {
  if (error) return !NOT_THE_TARGETS_FAULT.has(error) && !FINAL_ERRORS.has(error);
  if (status === null) return false;
  return (status >= 500 && status < 600) || RETRY_CLIENT_STATUSES.indexOf(status) >= 0;
}

/** The target answered 404 or 410: "ไม่พบหน้า". */
export function isNotFound(status: number | null): boolean {
  return status === 404 || status === 410;
}
