/** Simple FAQ: a heading and a text for each question. Answers are placeholders. */
import type { Ctx } from "../context";
import type { Bg } from "../layout";
import { toneFor } from "../layout";
import { body, col, heading, section } from "../nodes";

export function faq(c: Ctx, bg: Bg, extra: Array<{ q: string; a: string }> = []): void {
  const tone = toneFor(bg);
  const root = section(c, bg);
  heading(c, root, c.copy.faqHeading, { color: tone.heading });
  const pairs = extra.concat([1, 2, 3].map((n) => ({ q: c.copy.faqQuestionPh(n), a: c.copy.faqAnswerPh })));
  for (const pair of pairs) {
    const item = col(c, root);
    heading(c, item, pair.q, { tag: "h3", color: tone.heading, align: "start" });
    body(c, item, pair.a, { color: tone.body, align: "start" });
  }
}
