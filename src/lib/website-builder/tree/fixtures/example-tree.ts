/**
 * COMPONENT_SCHEMA §8 worked example: hero + 3-card feature row.
 *
 * EXAMPLE_TREE_INPUT   the tree as a client would send it (derived fields absent).
 * EXAMPLE_TREE         the same tree after validateDocument (el, compat, validation, h, treeHash filled).
 * EXAMPLE_ELEMENTOR_JSON_TEXT  the compiled _elementor_data, copied verbatim from the document (CS-1).
 * EXAMPLE_ELEMENTOR_JSON       the same text parsed.
 */
import { validateDocument } from "../validate-tree";
import type { WbDocument, WbDocumentInput, WbNodeInput } from "../types";

const box = (top: number, right: number, bottom: number, left: number) => ({ top, right, bottom, left });

const card = (id: string, childId: string, icon: string, title: string, description: string): [WbNodeInput, WbNodeInput] => [
  {
    id, type: "container", parentId: "c4a8e21", children: [childId],
    content: {},
    style: {
      contentWidth: "full", direction: "column", padding: box(32, 32, 32, 32), radius: box(16, 16, 16, 16),
      border: { style: "solid", width: 1 },
    },
    advanced: {}, responsive: {},
    tokens: { "style.background": "color.surface", "style.borderColor": "color.border" },
    assets: {},
  },
  {
    id: childId, type: "icon-box", parentId: id, children: [],
    content: { icon: { value: icon, library: "fa-solid" }, title, description, titleTag: "h3" },
    style: { position: "block-start", textAlign: "start", iconSize: { value: 32, unit: "px" } },
    advanced: {}, responsive: {},
    tokens: {
      "style.iconColor": "color.accent", "style.titleColor": "color.primary", "style.titleTypography": "type.h3",
      "style.descriptionColor": "color.text", "style.descriptionTypography": "type.body",
    },
    assets: {},
  },
];

const [card1, iconBox1] = card("3d0c1a4", "6a9e2b0", "fas fa-bolt", "เร็ว", "หน้าเว็บโหลดไวบนมือถือ");
const [card2, iconBox2] = card("7f13c55", "b28d4e1", "fas fa-pen", "แก้เองได้", "แก้ใน Elementor ได้ทุกส่วน");
const [card3, iconBox3] = card("0c6e9d2", "f47a3b8", "fas fa-shield-alt", "ปลอดภัย", "ไม่มีโค้ดแปลกปลอมบนเว็บ");

export const EXAMPLE_TREE_INPUT: WbDocumentInput = {
  schemaVersion: 1,
  pageId: "cm4home0001",
  kind: "page",
  revision: 7,
  roots: ["a1c3e50", "c4a8e21"],
  settings: { title: "หน้าแรก", slug: "home", template: "elementor_header_footer", hideTitle: true },
  nodes: {
    a1c3e50: {
      id: "a1c3e50", type: "container", parentId: null, children: ["2b7d4f1", "5e09a3c", "9f2b6d8"],
      content: { htmlTag: "section" },
      style: {
        contentWidth: "boxed", direction: "column", alignItems: "center",
        gap: { row: 24, column: 24 }, minHeight: { value: 70, unit: "vh" },
        padding: box(96, 24, 96, 24),
      },
      advanced: {},
      responsive: { mobile: { style: { padding: box(64, 16, 64, 16) } } },
      tokens: { "style.background": "color.background" },
      assets: {},
    },
    "2b7d4f1": {
      id: "2b7d4f1", type: "heading", parentId: "a1c3e50", children: [],
      content: { text: "เว็บไซต์ที่ลูกค้าแก้เองได้", tag: "h1" }, style: { align: "center" },
      advanced: {}, responsive: {},
      tokens: { "style.color": "color.primary", "style.typography": "type.h1" },
      assets: {},
    },
    "5e09a3c": {
      id: "5e09a3c", type: "text", parentId: "a1c3e50", children: [],
      content: { html: "<p>ออกแบบ สร้าง และส่งมอบบน Elementor ในขั้นตอนเดียว</p>" }, style: { align: "center" },
      advanced: {}, responsive: {},
      tokens: { "style.color": "color.text", "style.typography": "type.lead" },
      assets: {},
    },
    "9f2b6d8": {
      id: "9f2b6d8", type: "button", parentId: "a1c3e50", children: [],
      content: { text: "ติดต่อเรา", link: { pageId: "cm4contact01" } },
      style: { align: "center", size: "md", radius: box(8, 8, 8, 8), padding: box(14, 28, 14, 28) },
      advanced: {}, responsive: {},
      tokens: { "style.background": "color.accent", "style.textColor": "color.accentText", "style.typography": "type.button" },
      assets: {},
    },
    c4a8e21: {
      id: "c4a8e21", type: "container", parentId: null, children: ["3d0c1a4", "7f13c55", "0c6e9d2"],
      content: { htmlTag: "section" },
      style: {
        contentWidth: "boxed", direction: "row", alignItems: "stretch", gap: { row: 24, column: 24 },
        padding: box(80, 24, 80, 24),
      },
      advanced: {},
      responsive: { mobile: { style: { direction: "column", padding: box(56, 16, 56, 16) } } },
      tokens: {},
      assets: {},
    },
    "3d0c1a4": card1,
    "6a9e2b0": iconBox1,
    "7f13c55": card2,
    b28d4e1: iconBox2,
    "0c6e9d2": card3,
    f47a3b8: iconBox3,
  },
};

/** The §8 tree with derived fields filled by the validator. Throws if the example stops validating. */
function buildExampleTree(): WbDocument {
  const { doc } = validateDocument(EXAMPLE_TREE_INPUT);
  if (!doc) throw new Error("example tree failed to normalise");
  return doc;
}

export const EXAMPLE_TREE: WbDocument = buildExampleTree();

export interface ElementorElement {
  id: string;
  elType: "container" | "widget";
  isInner?: boolean;
  widgetType?: string;
  settings: Record<string, unknown>;
  elements: ElementorElement[];
}

/** Compiled _elementor_data for EXAMPLE_TREE, verbatim from COMPONENT_SCHEMA §8 (page text, not re-serialised). */
export const EXAMPLE_ELEMENTOR_JSON_TEXT = String.raw`[
 {"id":"a1c3e50","elType":"container","isInner":false,"settings":{
   "__globals__":{"background_color":"globals/colors?id=04efd9a"},
   "background_background":"classic","content_width":"boxed",
   "flex_align_items":"center","flex_direction":"column",
   "flex_gap":{"column":"24","isLinked":true,"row":"24","unit":"px"},
   "html_tag":"section",
   "min_height":{"size":70,"sizes":[],"unit":"vh"},
   "padding":{"bottom":"96","isLinked":false,"left":"24","right":"24","top":"96","unit":"px"},
   "padding_mobile":{"bottom":"64","isLinked":false,"left":"16","right":"16","top":"64","unit":"px"}},
  "elements":[
   {"id":"2b7d4f1","elType":"widget","widgetType":"heading","settings":{
     "__globals__":{"title_color":"globals/colors?id=primary","typography_typography":"globals/typography?id=08d8bd9"},
     "align":"center","header_size":"h1","title":"เว็บไซต์ที่ลูกค้าแก้เองได้"},"elements":[]},
   {"id":"5e09a3c","elType":"widget","widgetType":"text-editor","settings":{
     "__globals__":{"text_color":"globals/colors?id=text","typography_typography":"globals/typography?id=secondary"},
     "align":"center","editor":"<p>ออกแบบ สร้าง และส่งมอบบน Elementor ในขั้นตอนเดียว</p>"},"elements":[]},
   {"id":"9f2b6d8","elType":"widget","widgetType":"button","settings":{
     "__globals__":{"background_color":"globals/colors?id=accent","button_text_color":"globals/colors?id=ed95316","typography_typography":"globals/typography?id=accent"},
     "align":"center","background_background":"classic",
     "border_radius":{"bottom":"8","isLinked":true,"left":"8","right":"8","top":"8","unit":"px"},
     "link":{"custom_attributes":"","is_external":"","nofollow":"","url":"https://example.test/contact/"},
     "size":"md","text":"ติดต่อเรา",
     "text_padding":{"bottom":"14","isLinked":false,"left":"28","right":"28","top":"14","unit":"px"}},"elements":[]}
  ]},
 {"id":"c4a8e21","elType":"container","isInner":false,"settings":{
   "content_width":"boxed","flex_align_items":"stretch","flex_direction":"row","flex_direction_mobile":"column",
   "flex_gap":{"column":"24","isLinked":true,"row":"24","unit":"px"},"html_tag":"section",
   "padding":{"bottom":"80","isLinked":false,"left":"24","right":"24","top":"80","unit":"px"},
   "padding_mobile":{"bottom":"56","isLinked":false,"left":"16","right":"16","top":"56","unit":"px"}},
  "elements":[
   {"id":"3d0c1a4","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"6a9e2b0","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"หน้าเว็บโหลดไวบนมือถือ","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-bolt"},
       "text_align":"start","title_size":"h3","title_text":"เร็ว"},"elements":[]}]},
   {"id":"7f13c55","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"b28d4e1","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"แก้ใน Elementor ได้ทุกส่วน","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-pen"},
       "text_align":"start","title_size":"h3","title_text":"แก้เองได้"},"elements":[]}]},
   {"id":"0c6e9d2","elType":"container","isInner":true,"settings":{
     "__globals__":{"background_color":"globals/colors?id=7dd9cf2","border_color":"globals/colors?id=84800b3"},
     "background_background":"classic","border_border":"solid",
     "border_radius":{"bottom":"16","isLinked":true,"left":"16","right":"16","top":"16","unit":"px"},
     "border_width":{"bottom":"1","isLinked":true,"left":"1","right":"1","top":"1","unit":"px"},
     "content_width":"full","flex_direction":"column","flex_gap":{"column":"0","isLinked":true,"row":"0","unit":"px"},
     "padding":{"bottom":"32","isLinked":true,"left":"32","right":"32","top":"32","unit":"px"}},
    "elements":[
     {"id":"f47a3b8","elType":"widget","widgetType":"icon-box","settings":{
       "__globals__":{"description_color":"globals/colors?id=text","description_typography_typography":"globals/typography?id=text","primary_color":"globals/colors?id=accent","title_color":"globals/colors?id=primary","title_typography_typography":"globals/typography?id=5459653"},
       "description_text":"ไม่มีโค้ดแปลกปลอมบนเว็บ","icon_size":{"size":32,"sizes":[],"unit":"px"},
       "position":"block-start","selected_icon":{"library":"fa-solid","value":"fas fa-shield-alt"},
       "text_align":"start","title_size":"h3","title_text":"ปลอดภัย"},"elements":[]}]}
  ]}
]`;

export const EXAMPLE_ELEMENTOR_JSON: ElementorElement[] = JSON.parse(EXAMPLE_ELEMENTOR_JSON_TEXT);
