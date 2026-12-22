/**
 * Mars Report chat: the AI asks for a web search by itself. No network here, so it can be tested.
 *
 * A question is first answered from the report alone. When the report cannot answer it and the web can, the AI answers
 * with one line, `SEARCH: <query> | SITE: <domain>`, and the route asks again with the web search on. The web is
 * searched at most once for one question, and only when the AI or the user asks for it: every search costs money.
 */
import type { ChatTurn } from "./types";

export interface SearchCall {
  query: string;
  /** only pages of this website */
  site?: string;
}

const WORD = "SEARCH:";
const MAX_QUERY = 200;
/** What a model may put before the word: spaces, quotes, markdown */
const LEAD = /^[\s*_`"'“”‘’>#-]+/;

/** A website as the search filter takes it: the host without www. "" = not a website */
export function hostOf(v: unknown): string {
  if (typeof v !== "string") return "";
  const host = v.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.$/, "");
  return host.length <= 100 && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) ? host : "";
}

/** The answer so far can still turn out to be a search call, so nothing of it is shown yet. */
export function mayBeSearchCall(soFar: string): boolean {
  const t = soFar.replace(LEAD, "").toUpperCase();
  return t.length < WORD.length ? WORD.startsWith(t) : t.startsWith(WORD);
}

/** null = an answer for the user, not a search call */
export function readSearchCall(answer: string, question: string): SearchCall | null {
  const t = answer.replace(LEAD, "");
  if (!t.toUpperCase().startsWith(WORD)) return null;
  const line = t.slice(WORD.length).split("\n")[0];
  const [words, ...rest] = line.split("|");
  const site = rest.map((p) => /^\s*SITE:\s*(.+)$/i.exec(p)?.[1]).map(hostOf).find(Boolean);
  const clean = (s: string) => s.replace(/[*_`"“”]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY);
  // A call without words still means "search": the question itself is searched
  const query = clean(words) || clean(question);
  return query ? { query, ...(site ? { site } : {}) } : null;
}

/**
 * The search call of an answer that put other words first. Those words were already shown, so the browser clears
 * them when the search starts. null = no line of the answer asks for a search.
 */
export function lateSearchCall(answer: string, question: string): SearchCall | null {
  const line = answer.split("\n").find((l) => l.replace(LEAD, "").toUpperCase().startsWith(WORD));
  return line ? readSearchCall(line, question) : null;
}

/**
 * Holds the start of a streamed answer until it is clear that it is not a search call, then lets everything through.
 * `end()` gives the search call, or null when the answer was shown to the user.
 */
export function searchGate(show: (text: string) => void, question: string) {
  let held = "";
  let open = false;
  return {
    push(delta: string) {
      if (open) return show(delta);
      held += delta;
      if (mayBeSearchCall(held)) return;
      open = true;
      show(held);
    },
    end(): SearchCall | null {
      if (open) return null;
      const call = readSearchCall(held, question);
      if (!call && held) show(held);
      open = true;
      return call;
    },
  };
}

/** The same conversation with the last question carrying the search words: the web search reads that message. */
export function withSearch(turns: ChatTurn[], call: SearchCall): ChatTurn[] {
  const last = turns[turns.length - 1];
  if (!last || last.role !== "user") return turns;
  const about = call.site ? `ค้นเว็บ ${call.site}: ${call.query}` : `ค้นเว็บ: ${call.query}`;
  return [...turns.slice(0, -1), { role: "user", content: `${last.content}\n\n${about}` }];
}
