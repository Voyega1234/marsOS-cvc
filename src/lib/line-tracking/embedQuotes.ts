/**
 * Detects an embed.js snippet whose src is wrapped in typographic ("smart") quotes
 * instead of straight ones: <script src=“https://…/embed.js?project=slug”>.
 *
 * Word processors, chat apps and some note tools swap " for “ ” on paste. The
 * browser does not treat “ as an attribute delimiter, so the whole value, quotes
 * included, becomes a relative URL on the client's own domain and the request ends
 * in a 404. The tag "fires" in GTM, the slug is visible in the container, and yet
 * embed.js never loads and no click is ever recorded.
 *
 * Works on raw page HTML and on a served GTM container, where the tag markup is
 * JSON-escaped (slashes appear as \/).
 */
const SMART_QUOTES = "“”„‟‘’‚‛″«»";

const SMART_QUOTED_EMBED = new RegExp(
  // opening smart quote right before the URL …
  `[${SMART_QUOTES}]\\s*https?:[^\\s"'<>]{0,300}?embed\\.js` +
    // … or a closing smart quote right after it
    `|embed\\.js[^\\s"'<>\\\\]{0,200}?[${SMART_QUOTES}]`
);

export function hasSmartQuotedEmbed(text: string): boolean {
  return SMART_QUOTED_EMBED.test(text);
}
