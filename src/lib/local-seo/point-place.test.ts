/** Run: npx tsx --test src/lib/local-seo/point-place.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { coordinateText, formatDistance, googleMapsUrl, offsetText, placeNameFromAddress, pointOffset } from "./point-place";

// An arbitrary centre (northern hemisphere, east of Greenwich).
const LAT = 13.75;
const LNG = 100.5;
const STEP = 0.01; // about 1.1 km

test("direction from the shop, eight ways", () => {
  const cases: Array<[number, number, string]> = [
    [STEP, 0, "เหนือ"],
    [STEP, STEP, "ตะวันออกเฉียงเหนือ"],
    [0, STEP, "ตะวันออก"],
    [-STEP, STEP, "ตะวันออกเฉียงใต้"],
    [-STEP, 0, "ใต้"],
    [-STEP, -STEP, "ตะวันตกเฉียงใต้"],
    [0, -STEP, "ตะวันตก"],
    [STEP, -STEP, "ตะวันตกเฉียงเหนือ"],
  ];
  for (const [dLat, dLng, direction] of cases) {
    assert.equal(pointOffset(LAT, LNG, LAT + dLat, LNG + dLng)?.direction, direction);
  }
});

test("a point slightly off an axis still reads as that axis", () => {
  assert.equal(pointOffset(LAT, LNG, LAT + STEP, LNG + STEP * 0.2)?.direction, "เหนือ");
  assert.equal(pointOffset(LAT, LNG, LAT - STEP * 0.2, LNG - STEP)?.direction, "ตะวันตก");
});

test("distance is the great-circle distance", () => {
  const o = pointOffset(LAT, LNG, LAT + STEP, LNG);
  assert.ok(o && Math.abs(o.km - 1.112) < 0.005);
});

test("the centre point is the shop", () => {
  const o = pointOffset(LAT, LNG, LAT, LNG);
  assert.deepEqual(o, { km: 0, direction: null });
  assert.equal(offsetText(o!), "ตรงตำแหน่งร้าน");
});

test("bad coordinates give no offset", () => {
  assert.equal(pointOffset(LAT, LNG, Number.NaN, LNG), null);
});

test("formatDistance", () => {
  assert.equal(formatDistance(0.234), "230 ม.");
  assert.equal(formatDistance(0.996), "1.0 กม.");
  assert.equal(formatDistance(2.14), "2.1 กม.");
});

test("offsetText", () => {
  assert.equal(offsetText({ km: 2.14, direction: "ตะวันออก" }), "ห่างจากร้าน 2.1 กม. ทางทิศตะวันออก");
});

test("placeNameFromAddress: Bangkok shape", () => {
  const address = {
    road: "ซอยสุขุมวิท 49/11",
    quarter: "แขวงคลองตันเหนือ",
    suburb: "วัฒนา",
    city: "กรุงเทพมหานคร",
    postcode: "10110",
    country: "ประเทศไทย",
  };
  assert.equal(placeNameFromAddress(address), "ซอยสุขุมวิท 49/11, แขวงคลองตันเหนือ, วัฒนา, กรุงเทพมหานคร");
});

test("placeNameFromAddress: other key names, repeats and blanks", () => {
  assert.equal(placeNameFromAddress({ village: "บ้านใหม่", county: "อำเภอเมือง", state: "เชียงใหม่" }), "บ้านใหม่, อำเภอเมือง, เชียงใหม่");
  assert.equal(placeNameFromAddress({ town: "หัวหิน", city: "หัวหิน", road: " " }), "หัวหิน");
  assert.equal(placeNameFromAddress({ country: "ประเทศไทย" }), null);
  assert.equal(placeNameFromAddress(null), null);
  assert.equal(placeNameFromAddress("x"), null);
});

test("coordinateText and googleMapsUrl", () => {
  assert.equal(coordinateText(13.7370001, 100.575), "13.73700, 100.57500");
  assert.equal(googleMapsUrl(13.737, 100.575), "https://www.google.com/maps/search/?api=1&query=13.737,100.575");
});
