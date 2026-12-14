import { test } from "node:test";
import assert from "node:assert/strict";
import { hasSmartQuotedEmbed } from "./embedQuotes";

test("straight quotes in page HTML are fine", () => {
  assert.equal(
    hasSmartQuotedEmbed('<script src="https://hub.example.com/embed.js?project=your-project-slug"></script>'),
    false
  );
});

test("straight quotes inside a served GTM container are fine", () => {
  const container =
    '"vtp_html":"\\u003Cscript data-gtmsrc=\\"https:\\/\\/hub.example.com\\/embed.js?project=your-project-slug\\" type=\\"text\\/gtmscript\\"\\u003E\\u003C\\/script\\u003E"';
  assert.equal(hasSmartQuotedEmbed(container), false);
});

test("smart quotes inside a served GTM container are caught", () => {
  // Shape GTM serves when the tag was saved as <script src=“…”></script>
  const container =
    '"vtp_html":"\\u003Cscript data-gtmsrc=\\"\u201Chttps:\\/\\/hub.example.com\\/embed.js?project=your-project-slug\u201D\\" type=\\"text\\/gtmscript\\"\\u003E\\u003C\\/script\\u003E"';
  assert.equal(hasSmartQuotedEmbed(container), true);
});

test("smart quotes in page HTML are caught", () => {
  assert.equal(
    hasSmartQuotedEmbed("<script src=\u201Chttps://hub.example.com/embed.js?project=your-project-slug\u201D></script>"),
    true
  );
});

test("only a closing smart quote is caught", () => {
  assert.equal(
    hasSmartQuotedEmbed('<script src="https://hub.example.com/embed.js?project=your-project-slug\u201D></script>'),
    true
  );
});

test("smart quotes elsewhere on the page do not trip it", () => {
  assert.equal(
    hasSmartQuotedEmbed(
      '<p>\u201CHello\u201D</p><script src="https://hub.example.com/embed.js?project=your-project-slug"></script><p>\u201Cbye\u201D</p>'
    ),
    false
  );
});
