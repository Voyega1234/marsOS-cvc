/** npx tsx src/lib/mars-report/export/xlsx.test.ts */
import assert from "node:assert/strict";
import { tabName } from "./xlsx";

const used = new Set<string>();
const is = (title: string, want: string) => { const got = tabName(title, used); assert.equal(got, want); assert.ok(got.length <= 31); };

is("Brand Radar: แบรนด์เทียบคู่แข่ง", "Brand Radar แบรนด์เทียบคู่แข่ง");
is("Brand Radar: แบรนด์เทียบคู่แข่ง", "Brand Radar แบรนด์เทียบคู่แข่ 2");
is("LINE Tracking: Leads แยกตามช่องทาง", "Leads แยกตามช่องทาง");
is("Website Monitor: Example Company รายวัน", "Example Company รายวัน");
is("Website Monitor: Example Company incident", "Example Company incident");
is("Website Monitor: A very long website name for a test รายวัน", "A very long website name รายวัน");
is("Website Monitor: A very long website name for a test incident", "A very long website na incident");
is("[]*?", "ข้อมูล");
console.log("xlsx: ok");
