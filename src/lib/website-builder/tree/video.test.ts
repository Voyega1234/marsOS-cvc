import assert from "node:assert/strict";
import { test } from "node:test";
import { youtubeId } from "./video";

test("youtubeId accepts the supported URL shapes", () => {
  const id = "dQw4w9WgXcQ";
  assert.equal(youtubeId(`https://www.youtube.com/watch?v=${id}`), id);
  assert.equal(youtubeId(`https://youtube.com/watch?feature=share&v=${id}&t=10`), id);
  assert.equal(youtubeId(`https://youtu.be/${id}?t=5`), id);
  assert.equal(youtubeId(`https://www.youtube.com/embed/${id}`), id);
  assert.equal(youtubeId(`https://www.youtube.com/shorts/${id}`), id);
  assert.equal(youtubeId(`https://m.youtube.com/watch?v=${id}`), id);
});

test("youtubeId rejects anything else", () => {
  assert.equal(youtubeId(""), null);
  assert.equal(youtubeId("not a url"), null);
  assert.equal(youtubeId("https://www.youtube.com/watch?v=short"), null);
  assert.equal(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQtoolong"), null);
  assert.equal(youtubeId("https://www.youtube.com/watch"), null);
  assert.equal(youtubeId("https://vimeo.com/dQw4w9WgXcQ"), null);
  assert.equal(youtubeId("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(youtubeId("https://youtube.com.evil.com/embed/dQw4w9WgXcQ"), null);
  assert.equal(youtubeId("javascript:alert(1)"), null);
  assert.equal(youtubeId("https://youtu.be/"), null);
  assert.equal(youtubeId("https://www.youtube.com/channel/dQw4w9WgXcQ"), null);
});
