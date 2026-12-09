/** Run: npx tsx --test src/lib/website-builder/sources/sample-scan-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  validateSampleScan,
  readSampleScan,
  sliceOffsets,
  planCrops,
  rectInOriginal,
  cropOutputSize,
  cropFileName,
  isCropName,
  type ScanPhoto,
} from "./sample-scan-logic";

function ok(r: ReturnType<typeof validateSampleScan>) {
  assert.equal(r.ok, true);
  if (!r.ok) throw new Error("not ok");
  return r;
}

test("validateSampleScan rejects non-object input", () => {
  for (const bad of [null, undefined, "text", 5, ["a"]]) {
    assert.deepEqual(validateSampleScan(bad, { sliceCount: 2 }), { ok: false, problems: ["the answer must be a JSON object"] });
  }
});

test("validateSampleScan fails when nothing usable was found", () => {
  const r = validateSampleScan({ menu: [], palette: {}, photos: [] }, { sliceCount: 2 });
  assert.deepEqual(r, { ok: false, problems: ["the answer has no menu item, no colour and no usable photo frame"] });
});

test("validateSampleScan cleans the menu", () => {
  const r = ok(
    validateSampleScan(
      { menu: ["  Home  ", "About   us", "home", "a".repeat(50), 42, null, "", "ติดต่อเรา"] },
      { sliceCount: 1 },
    ),
  );
  assert.deepEqual(r.value.menu, ["Home", "About us", "a".repeat(40), "ติดต่อเรา"]);
});

test("validateSampleScan caps the menu at 8 items", () => {
  const menu = Array.from({ length: 12 }, (_, i) => `Item${i + 1}`);
  const r = ok(validateSampleScan({ menu }, { sliceCount: 1 }));
  assert.equal(r.value.menu.length, 8);
  assert.equal(r.value.menu[7], "Item8");
});

test("validateSampleScan keeps only #RRGGBB colours, lower-cased", () => {
  const r = ok(
    validateSampleScan(
      {
        palette: {
          background: "#FFAA00",
          surface: "#fff",
          text: "red",
          mutedText: "rgb(1,2,3)",
          accent: " #A1B2C3 ",
          unknownKey: "#123456",
        },
      },
      { sliceCount: 1 },
    ),
  );
  assert.deepEqual(r.value.palette, { background: "#ffaa00", accent: "#a1b2c3" });
});

test("validateSampleScan reads part, falls back to slice, and rejects bad parts", () => {
  const box = [100, 100, 500, 500];
  const r = ok(
    validateSampleScan(
      {
        photos: [
          { part: 1, box, description: "one" },
          { slice: 2, box: [600, 100, 900, 500], description: "two" },
          { part: 0, box },
          { part: 3, box },
          { part: 1.5, box },
          { part: "1", box },
        ],
      },
      { sliceCount: 2 },
    ),
  );
  assert.deepEqual(r.value.photos.map((p) => p.slice), [1, 2]);
  assert.deepEqual(r.dropped, ["photo 3: unknown part", "photo 4: unknown part", "photo 5: unknown part", "photo 6: unknown part"]);
});

test("validateSampleScan rounds and clamps boxes", () => {
  const r = ok(
    validateSampleScan(
      { photos: [{ part: 1, box: [10.4, 20.6, 500, 600] }, { part: 1, box: [-5, -5, 400.4, 2000], description: "wide" }] },
      { sliceCount: 1 },
    ),
  );
  // the second box is clamped to [0,0,400,1000]; it does not match the first closely enough to be a duplicate
  assert.deepEqual(r.value.photos[0].box, [10, 21, 500, 600]);
  assert.deepEqual(r.value.photos[1].box, [0, 0, 400, 1000]);
});

test("validateSampleScan drops inverted or malformed boxes as unreadable", () => {
  const r = ok(
    validateSampleScan(
      {
        menu: ["Home"],
        photos: [
          { part: 1, box: [500, 100, 100, 500] },
          { part: 1, box: [100, 500, 500, 100] },
          { part: 1, box: [100, 100, 500] },
          { part: 1, box: ["a", 1, 2, 3] },
          { part: 1 },
        ],
      },
      { sliceCount: 1 },
    ),
  );
  assert.deepEqual(r.value.photos, []);
  assert.deepEqual(r.dropped, [1, 2, 3, 4, 5].map((n) => `photo ${n}: unreadable frame`));
});

test("validateSampleScan reports narrow, short, whole-part and duplicate frames", () => {
  const r = ok(
    validateSampleScan(
      {
        menu: ["Home"],
        photos: [
          { part: 1, box: [100, 100, 500, 150] },
          { part: 1, box: [100, 100, 130, 500] },
          { part: 1, box: [0, 0, 1000, 1000] },
          { part: 1, box: [100, 100, 500, 500] },
          { part: 1, box: [100, 100, 500, 500] },
        ],
      },
      { sliceCount: 1 },
    ),
  );
  assert.equal(r.value.photos.length, 1);
  assert.deepEqual(r.dropped, [
    "photo 1: frame too narrow",
    "photo 2: frame too short",
    "photo 3: frame covers the whole part",
    "photo 5: same frame as an earlier photo",
  ]);
});

test("validateSampleScan keeps short frames that touch the top or bottom edge", () => {
  const r = ok(
    validateSampleScan(
      { photos: [{ part: 1, box: [0, 100, 30, 500] }, { part: 1, box: [15, 100, 45, 500] }, { part: 2, box: [970, 100, 985, 500] }, { part: 2, box: [900, 100, 984, 500] }] },
      { sliceCount: 2 },
    ),
  );
  // [0..30] and [15..45] both touch the top (ymin <= 15); [970..985] touches the bottom (ymax >= 985); [900..984] is tall enough
  assert.equal(r.value.photos.length, 4);
  const short = ok(validateSampleScan({ photos: [{ part: 1, box: [16, 100, 46, 500] }, { part: 1, box: [900, 100, 984, 500] }] }, { sliceCount: 1 }));
  assert.deepEqual(short.dropped, ["photo 1: frame too short"]);
  assert.equal(short.value.photos.length, 1);
});

test("validateSampleScan keeps at most 10 photos", () => {
  const photos = Array.from({ length: 11 }, (_, i) => ({ part: 1, box: [i * 80, 0, i * 80 + 70, 100] }));
  const r = ok(validateSampleScan({ photos }, { sliceCount: 1 }));
  assert.equal(r.value.photos.length, 10);
  assert.deepEqual(r.dropped, ["photo 11: over the limit"]);
});

test("validateSampleScan cleans and caps the photo description", () => {
  const r = ok(
    validateSampleScan(
      { photos: [{ part: 1, box: [100, 100, 500, 500], description: `  Team   photo\n${"x".repeat(200)}` }, { part: 1, box: [600, 100, 900, 500], description: 7 }] },
      { sliceCount: 1 },
    ),
  );
  assert.ok(r.value.photos[0].description.startsWith("Team photo xxx"));
  assert.ok(r.value.photos[0].description.length <= 120);
  assert.equal(r.value.photos[1].description, "");
});

test("readSampleScan returns null for non-objects and a missing scannedAt", () => {
  assert.equal(readSampleScan(null), null);
  assert.equal(readSampleScan("x"), null);
  assert.equal(readSampleScan([]), null);
  assert.equal(readSampleScan({ menu: ["Home"] }), null);
  assert.equal(readSampleScan({ menu: ["Home"], scannedAt: 123 }), null);
  assert.equal(readSampleScan({ menu: ["Home"], scannedAt: "" }), null);
});

test("readSampleScan re-cleans stored data and reads slice or part", () => {
  const r = readSampleScan({
    scannedAt: "2026-01-01T00:00:00Z",
    menu: [" Home ", "home", "Contact"],
    palette: { background: "#ABCDEF", text: "blue" },
    photos: [
      { slice: 2, box: [100, 100, 500, 500], description: " Hero " },
      { part: 3, box: [100, 100, 500, 500] },
      { slice: 1, box: [500, 100, 100, 500] },
    ],
  });
  assert.ok(r);
  assert.equal(r.scannedAt, "2026-01-01T00:00:00Z");
  assert.deepEqual(r.menu, ["Home", "Contact"]);
  assert.deepEqual(r.palette, { background: "#abcdef" });
  assert.deepEqual(r.photos, [
    { slice: 2, box: [100, 100, 500, 500], description: "Hero" },
    { slice: 3, box: [100, 100, 500, 500], description: "" },
  ]);
});

test("sliceOffsets stacks slice heights", () => {
  assert.deepEqual(sliceOffsets([100, 200, 50]), [0, 100, 300]);
  assert.deepEqual(sliceOffsets([]), []);
});

const S1000 = { width: 1000, height: 1000 };
const photo = (slice: number, box: ScanPhoto["box"], description = ""): ScanPhoto => ({ slice, box, description });

test("planCrops maps a frame to stored-slice pixels with the slice offset", () => {
  const sizes = [{ width: 1000, height: 1300 }, { width: 1000, height: 1300 }];
  const crops = planCrops([photo(2, [100, 200, 500, 800], "Hero")], sizes);
  assert.deepEqual(crops, [{ x: 200, y: 1430, width: 600, height: 520, part: 2, index: 1, description: "Hero" }]);
});

test("planCrops numbers frames inside the same part", () => {
  const crops = planCrops([photo(1, [100, 100, 400, 400]), photo(1, [500, 500, 800, 900])], [S1000]);
  assert.deepEqual(crops.map((c) => [c.part, c.index]), [[1, 1], [1, 2]]);
});

test("planCrops joins a piece at the bottom of one part with a piece at the top of the next", () => {
  const crops = planCrops([photo(1, [800, 100, 1000, 500]), photo(2, [0, 100, 300, 500])], [S1000, S1000]);
  assert.equal(crops.length, 1);
  assert.deepEqual(crops[0], { x: 100, y: 800, width: 400, height: 500, part: 1, index: 1, description: "" });
});

test("planCrops does not join pieces that barely overlap sideways", () => {
  const crops = planCrops([photo(1, [800, 100, 1000, 500]), photo(2, [0, 600, 300, 900])], [S1000, S1000]);
  assert.equal(crops.length, 2);
  assert.deepEqual(crops.map((c) => [c.part, c.index]), [[1, 1], [2, 1]]);
});

test("planCrops joins a chain over three parts", () => {
  const crops = planCrops(
    [photo(1, [800, 100, 1000, 500]), photo(2, [0, 100, 1000, 500]), photo(3, [0, 100, 200, 500])],
    [S1000, S1000, S1000],
  );
  assert.equal(crops.length, 1);
  assert.deepEqual(crops[0], { x: 100, y: 800, width: 400, height: 1400, part: 1, index: 1, description: "" });
});

test("planCrops drops crops smaller than 40 px on a side", () => {
  const crops = planCrops([photo(1, [0, 0, 30, 500]), photo(1, [100, 0, 500, 30]), photo(1, [100, 100, 500, 500])], [S1000]);
  assert.equal(crops.length, 1);
  assert.equal(crops[0].width, 400);
});

test("planCrops ignores photos whose slice is outside the sizes", () => {
  assert.deepEqual(planCrops([photo(3, [100, 100, 500, 500]), photo(0, [100, 100, 500, 500])], [S1000, S1000]), []);
});

test("planCrops takes the joined description from the first piece, or the next when empty", () => {
  const sizes = [S1000, S1000];
  const a = planCrops([photo(1, [800, 100, 1000, 500], "First"), photo(2, [0, 100, 300, 500], "Second")], sizes);
  assert.equal(a[0].description, "First");
  const b = planCrops([photo(1, [800, 100, 1000, 500], ""), photo(2, [0, 100, 300, 500], "Second")], sizes);
  assert.equal(b[0].description, "Second");
});

test("rectInOriginal scales stored pixels up to the original", () => {
  assert.deepEqual(rectInOriginal({ x: 100, y: 50, width: 200, height: 80 }, 0.5, 0.5, { width: 2000, height: 2000 }), { x: 200, y: 100, width: 400, height: 160 });
});

test("rectInOriginal clamps the result inside the original", () => {
  const r = rectInOriginal({ x: 900, y: 900, width: 500, height: 500 }, 1, 1, { width: 1000, height: 1000 });
  assert.deepEqual(r, { x: 900, y: 900, width: 100, height: 100 });
  const far = rectInOriginal({ x: 5000, y: 5000, width: 10, height: 10 }, 1, 1, { width: 1000, height: 1000 });
  assert.deepEqual(far, { x: 999, y: 999, width: 1, height: 1 });
  const neg = rectInOriginal({ x: -20, y: -20, width: 100, height: 100 }, 1, 1, { width: 1000, height: 1000 });
  assert.equal(neg.x, 0);
  assert.equal(neg.y, 0);
});

test("rectInOriginal treats a non-positive scale as 1", () => {
  const rect = { x: 10, y: 20, width: 30, height: 40 };
  assert.deepEqual(rectInOriginal(rect, 0, -2, { width: 500, height: 500 }), rect);
});

test("cropOutputSize never enlarges and caps the longer edge", () => {
  assert.deepEqual(cropOutputSize(400, 300, 2000), { width: 400, height: 300 });
  assert.deepEqual(cropOutputSize(4000, 2000, 2000), { width: 2000, height: 1000 });
  assert.deepEqual(cropOutputSize(1000, 3000, 1500), { width: 500, height: 1500 });
});

test("cropOutputSize never goes below 1", () => {
  assert.deepEqual(cropOutputSize(1, 10000, 100), { width: 1, height: 100 });
  assert.deepEqual(cropOutputSize(0, 0, 100), { width: 1, height: 1 });
});

test("cropFileName and isCropName agree", () => {
  assert.equal(cropFileName(2, 3), "page-design-part2-photo3.jpg");
  assert.equal(isCropName("page-design-part2-photo3.jpg"), true);
  assert.equal(isCropName("PAGE-DESIGN-PART2-PHOTO3.JPG"), true);
  assert.equal(isCropName("hero.jpg"), false);
  assert.equal(isCropName("page-design-part2-photo3.png"), false);
});
