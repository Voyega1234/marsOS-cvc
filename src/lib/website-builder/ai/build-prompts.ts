/**
 * Prompts for the site build: the site plan, one page blueprint, and the re-design of an existing page.
 * Pure text builders. The same rules as prompts.ts apply: all outside text goes inside a data block, every
 * input is capped, and no connection data or credentials reach a prompt.
 *
 * The model answers with a plan or a blueprint (plain JSON). It never writes tree nodes, patch ops or HTML;
 * the blueprint compiler builds the document.
 */
import { humanVoiceRules } from "../humanizer";
import type { ChannelKind } from "../sources/types";
import type { ProjectLanguage } from "../types";
import { BLUEPRINT_LIMITS, PLAN_LIMITS } from "./blueprint/types";
import type { PlanPage } from "./blueprint/types";
import { dataBlock, languageName, LIMITS, profileText, system } from "./prompts";
import type { ProfileLite, Prompt } from "./prompts";

export const BUILD_PROMPT_LIMITS = { sources: 60_000, pageSources: 30_000, figma: 24_000, note: 4_000, contact: 1_500, assets: 40, guidance: 1_500, outline: 20_000, styleNotes: 600 } as const;

export interface BuildAssetLine {
  id: string;
  name: string;
  alt: string;
  width: number | null;
  height: number | null;
  kind: "IMAGE" | "LOGO";
}

export interface SitePlanPromptInput {
  language: ProjectLanguage;
  projectName: string;
  siteType: string;
  brief: string;
  profile: ProfileLite;
  /** Numbered source sections (`## [S<n>] heading`). */
  sourcesText: string;
  sourcesTruncated: boolean;
  /** Figma outlines, already joined. */
  figma: string;
  note: string;
  assets: BuildAssetLine[];
  channelKinds: ChannelKind[];
  videoCount: number;
  contact: string;
  /** One label per attached image, in the order they are attached. */
  imageLabels: string[];
  /** "menu": one page per item of the design menu (the page design is the home page). Absent or "single": as few pages as the material supports. */
  pageMode?: PageMode;
  /** The menu items read from the page design by the sample scan. Used only with pageMode "menu". */
  menu?: string[];
}

export type PageMode = "single" | "menu";
/** "rebuild": this page rebuilds the attached page design band by band. "style": the design belongs to another page; borrow its look only. */
export type DesignRole = "rebuild" | "style";

export interface PageBuildPromptInput {
  language: ProjectLanguage;
  projectName: string;
  profile: ProfileLite;
  /** The planned page. When the page is built in parts, only the sections of this part. */
  page: PlanPage;
  chunk?: { index: number; total: number };
  pages: Array<{ key: string; title: string }>;
  nav: string[];
  styleNotes: string;
  sourcesText: string;
  figma: string;
  note: string;
  assets: BuildAssetLine[];
  channelKinds: ChannelKind[];
  /** YouTube links a video block may use, word for word. */
  videos: string[];
  contact: string;
  imageLabels: string[];
  /** Absent means "rebuild". */
  designRole?: DesignRole;
}

export interface RedesignPromptInput {
  language: ProjectLanguage;
  profile: ProfileLite;
  pageTitle: string;
  /** Outline from extractContent: sections and their widgets with a reference each. */
  outline: string;
  refs: string[];
  guidance: string;
  pages: Array<{ key: string; title: string }>;
  channelKinds: ChannelKind[];
}

// ---------- shared text ----------

const L = BLUEPRINT_LIMITS;

const SECTION_SHAPE =
  '{"role":"header|hero|features|products|table|steps|faq|gallery|video|contact|cta|text|footer","variant":"centered|split-left|split-right|grid|alternating|stacked","width":"boxed|full","bg":"color.background|color.surface|color.primary|color.text" or null,"bgAssetId":"optional image id","columns":[{"blocks":[BLOCK]}]}';

const BLOCK_LINES = [
  '{"t":"heading","text":"...","level":1}   level 1 to 4; one level 1 per page, in the hero',
  `{"t":"text","paras":["..."],"bullets":["..."],"ordered":false}   up to ${L.paras} paragraphs and ${L.bullets} bullets`,
  '{"t":"image","assetId":"<image id>","alt":"...","aspect":"auto|1:1|4:3|16:9"}',
  '{"t":"button","label":"...","to":"<target>","style":"primary|secondary"}',
  `{"t":"cards","columns":3,"items":[{"title":"...","body":"...","price":"...","assetId":"<image id>","icon":"leaf","to":"<target>"}]}   columns 1 to 4, up to ${L.cardItems} items; price, assetId, icon and to are optional`,
  `{"t":"faq","items":[{"q":"...","a":"..."}]}   up to ${L.faqItems}`,
  `{"t":"table","header":["..."],"rows":[["..."]]}   up to ${L.tableCols} columns and ${L.tableRows} rows`,
  `{"t":"steps","items":[{"title":"...","body":"..."}]}   up to ${L.stepItems}`,
  '{"t":"video","url":"<one of the listed YouTube links>"}',
  '{"t":"channels","kinds":["facebook","line"]}   one row of contact icons, only kinds that are listed as available',
  '{"t":"spacer","size":"space.block|space.section"}',
];

const REF_LINE = '{"t":"ref","ref":"c3"}   places the existing widget with that reference, unchanged';

const LAYOUT_FACTS = [
  `A page has up to ${L.sections} sections, a section up to ${L.columns} columns, a column up to ${L.blocks} blocks.`,
  "Variant centered: one column with centred text. Variants split-left and split-right need exactly two columns, vertically centred; the first column is on the left for split-left and on the right for split-right.",
  "Any other variant with several columns gives equal columns side by side; they stack on a phone.",
  "A section with bg null gets the page background or the surface colour in turn, so leave bg null unless a section should stand out. color.primary and color.text are dark bands with light text.",
  "width full lets the section run edge to edge; boxed keeps it inside the content width.",
  "Image heights follow aspect: 1:1 is tall, 4:3 is medium, 16:9 is wide and short, auto keeps the natural shape.",
  "A cards item with assetId shows that image on top; with icon it shows an icon box. icon is a Font Awesome 5 name such as leaf, heart, shield-alt, truck, star.",
  "faq shows each question as a heading with its answer under it. steps are numbered cards.",
  "Buttons that follow each other sit in one row.",
  "A header section is plain blocks: the logo image when there is one, the site name as a heading otherwise, and buttons to the main pages. A footer section holds the contact text, a channels block and the page links.",
].join("\n");

function targetRules(channelKinds: readonly ChannelKind[]): string {
  const kinds = channelKinds.length > 0 ? channelKinds.join(", ") : "none";
  return [
    'A button or card target ("to") is one of:',
    '- "page:<key>" for a page of this site, using a key from the page list;',
    `- "channel:<kind>" for a stored contact channel. Available kinds: ${kinds};`,
    "- a URL that is written word for word in the source material. Never write or guess any other URL.",
    "When no target fits, leave the button out.",
  ].join("\n");
}

const FACT_RULES = [
  "Use only what the supplied material says. Never invent a fact, a price, a number, a name, a phone number, an address, a review or a promise.",
  "When the material does not cover something, leave it out. Never write placeholder text.",
  "Plain text only in every value: no HTML, no markdown marks.",
].join("\n");

function assetLines(assets: readonly BuildAssetLine[]): string {
  if (assets.length === 0) return "";
  return assets
    .slice(0, BUILD_PROMPT_LIMITS.assets)
    .map((a) => {
      const size = a.width && a.height ? ` ${a.width}x${a.height}` : "";
      const alt = a.alt ? ` alt: ${a.alt.slice(0, 120)}` : "";
      return `${a.id} ${a.kind === "LOGO" ? "[logo] " : ""}${a.name.slice(0, 80)}${size}${alt}`;
    })
    .join("\n");
}

function imageNote(labels: readonly string[]): string {
  if (labels.length === 0) return "No image is attached to this message.";
  return `Attached images, in order:\n${labels.map((l, i) => `${i + 1}. ${l}`).join("\n")}`;
}

const CROP_RULE =
  "An image named page-design-part<N>-photo<M> is a photo cut out of part N of the page design. Where the design is rebuilt, use it in the section for that band, in the place it has in the design.";

const MENU_MAX_CHARS = 1000;

function pageList(pages: ReadonlyArray<{ key: string; title: string }>): string {
  return pages.map((p) => `${p.key}: ${p.title.slice(0, 80)}`).join("\n");
}

// ---------- site plan ----------

const PLAN_SHAPE =
  '{"pages":[{"key":"home","title":"...","slug":"","purpose":"...","sections":[{"role":"header|hero|features|products|table|steps|faq|gallery|video|contact|cta|text|footer","brief":"what this section says and shows","sourceRefs":["S1"],"assetIds":["<image id>"]}]}],"nav":["home"],"styleNotes":"..."}';

export function buildSitePlanPrompt(input: SitePlanPromptInput): Prompt {
  const P = PLAN_LIMITS;
  const menuMode = input.pageMode === "menu";
  const cover = "- Cover the material: every important source section belongs to some section of some page. sourceRefs are the S numbers shown in the sources (up to 10 per section).";
  const assetRule = "- assetIds: ids from the image list that fit the section (up to 6). Use an image only where it belongs. Never use an id that is not in the list.";
  const figmaRule = "- A Figma outline is a structure reference: follow its order of frames and its text.";
  const pageRules = menuMode
    ? [
        `- Make one page for each item of the design menu (in the data block design-menu), in the menu order, up to ${P.pages} pages in all. The page title uses the wording of the menu item. Leave out an item that is not a page of this site, such as a link to another website, a language switch, log in or cart.`,
        "- The home page is the first page. When the menu has an item for the home page, that item is it; otherwise add the home page before the other pages.",
        "- A page whose topic the material says little about stays short: a header, one or two sections with what the material does say, and a footer. Never invent facts to fill a page.",
        cover,
        assetRule,
        "- When page screenshots are attached, they are the design of the home page. Follow their section order and layout as closely as the blocks allow, and read their text as source material.",
        "- With page screenshots, plan the home page with one section for each visible band of the design, top to bottom. Each brief then also names the layout of its band: how many columns, which side the image is on, whether the band is dark or brand-coloured, and the headline it shows. Plan the other pages from the source material, in the same visual style.",
        figmaRule,
        "- nav lists every page key, in the order of the design menu.",
      ]
    : [
        "- Make as few pages as the material supports. A single product or campaign is one landing page. Never add a page the material has nothing to say about.",
        cover,
        assetRule,
        "- When page screenshots are attached, they are the design to rebuild. Follow their section order and layout as closely as the blocks allow, and read their text as source material.",
        "- With page screenshots, plan one section for each visible band of the design, top to bottom, and keep one long design on one page. Each brief then also names the layout of its band: how many columns, which side the image is on, whether the band is dark or brand-coloured, and the headline it shows.",
        figmaRule,
        "- nav lists the page keys of the main menu, in order.",
      ];
  const task = [
    "You plan a complete website for a business from the material its owner supplied.",
    `Decide the pages (1 to ${P.pages}) and, for each page, its sections in order (up to ${P.sections}). A later step writes every page from your plan, so each section brief must say exactly what the section says and shows, and name the source sections it draws from.`,
    "",
    "Rules for the plan:",
    "- The first page is the home page: key \"home\", slug \"\".",
    "- key: lowercase letters, digits and hyphens. slug: the same characters. title: short, in the site language.",
    "- Every page starts with a header section and ends with a footer section.",
    ...pageRules,
    `- ${CROP_RULE}`,
    `- styleNotes (up to ${P.styleNotesChars} characters): the visual feel to keep on every page, for example which sections are dark bands, how image-heavy the pages are, how dense the text is.`,
    "",
    FACT_RULES,
    "",
    humanVoiceRules("copy", input.language),
  ].join("\n");

  const user = [
    `Site language: ${languageName(input.language)}.`,
    input.siteType ? `Site type: ${input.siteType.slice(0, 80)}.` : "",
    dataBlock("project", `Name: ${input.projectName}\n${input.brief ? `Brief: ${input.brief}` : ""}`, LIMITS.brief),
    dataBlock("company-profile", profileText(input.profile), LIMITS.profileField * 6),
    dataBlock("sources", input.sourcesText, BUILD_PROMPT_LIMITS.sources),
    input.sourcesTruncated ? "The sources were cut to fit; plan only from what is shown." : "",
    input.figma ? dataBlock("figma-outline", input.figma, BUILD_PROMPT_LIMITS.figma) : "",
    input.note ? dataBlock("owner-note", input.note, BUILD_PROMPT_LIMITS.note) : "",
    dataBlock("images", assetLines(input.assets), 8000),
    `Contact channels with a stored link: ${input.channelKinds.length > 0 ? input.channelKinds.join(", ") : "none"}.`,
    `YouTube videos available: ${input.videoCount}.`,
    input.contact ? dataBlock("contact", input.contact, BUILD_PROMPT_LIMITS.contact) : "",
    menuMode ? dataBlock("design-menu", (input.menu ?? []).join("\n"), MENU_MAX_CHARS) : "",
    imageNote(input.imageLabels),
  ]
    .filter((s) => s !== "")
    .join("\n\n");

  return { system: system(task, PLAN_SHAPE), user };
}

// ---------- page build ----------

function blueprintShape(withRef: boolean): string {
  const blocks = withRef ? [...BLOCK_LINES, REF_LINE] : BLOCK_LINES;
  return `{"sections":[SECTION]}\nSECTION is ${SECTION_SHAPE}\nBLOCK is one of:\n${blocks.join("\n")}`;
}

function designLines(role: DesignRole): string[] {
  if (role === "style") {
    return [
      "Page screenshots attached to this message show the design of another page of this site. Use them only for the look: how dark and brand-coloured bands are used, how large images are, how dense the text is. Do not copy their sections, their order or their text; this page follows its own planned sections.",
      "Text that is readable in a page screenshot is source material: facts in it may be used where they belong on this page. Leave out any text you cannot read with certainty.",
    ];
  }
  return [
    "When page screenshots are attached, they are the design this page rebuilds. Each planned section is one band of that design, in the same order. Match the layout of its band: the order of the parts inside the section, which side the image is on, how many columns a row has.",
    "With page screenshots, set bg from the band instead of leaving it null: a dark band is color.text, a band in the brand colour is color.primary, a tinted band is color.surface, a white band is color.background.",
    "Text that is readable in a page screenshot is source material: headlines, body copy, prices, numbers and button labels may be used as shown. Leave out any text you cannot read with certainty.",
  ];
}

export function buildPageBuildPrompt(input: PageBuildPromptInput): Prompt {
  const part = input.chunk && input.chunk.total > 1 ? `This message covers part ${input.chunk.index + 1} of ${input.chunk.total} of the page. Write only the sections listed below, in their order.` : "";
  const task = [
    "You write one page of a website as a blueprint: sections, columns and content blocks with the final text.",
    "Write every planned section, in the planned order, with complete finished copy taken from the source material. The page must be ready to publish: no gaps, no notes to the reader, no instructions.",
    "",
    "Layout facts:",
    LAYOUT_FACTS,
    "",
    targetRules(input.channelKinds),
    "",
    "Images: use only ids from the image list, each where it fits; prefer the ids the plan gives a section. A section may have no image. Never repeat one image on a page unless it is the logo.",
    "Videos: a video block may use only a link from the YouTube list, word for word.",
    "Contact: phone numbers, emails and the address may appear as visible text exactly as given in the contact data. Use a channels block for the stored channels.",
    ...designLines(input.designRole ?? "rebuild"),
    CROP_RULE,
    "",
    FACT_RULES,
    "",
    humanVoiceRules("copy", input.language),
  ].join("\n");

  const sections = input.page.sections
    .map((s, i) => {
      const refs = s.sourceRefs.length > 0 ? ` sources: ${s.sourceRefs.join(", ")}` : "";
      const imgs = s.assetIds.length > 0 ? ` images: ${s.assetIds.join(", ")}` : "";
      return `${i + 1}. [${s.role}] ${s.brief}${refs}${imgs}`;
    })
    .join("\n");

  const user = [
    `Site language: ${languageName(input.language)}.`,
    dataBlock("page", `Site: ${input.projectName}\nPage key: ${input.page.key}\nTitle: ${input.page.title}\nPurpose: ${input.page.purpose}`, 1200),
    part,
    dataBlock("planned-sections", sections, 8000),
    dataBlock("site-pages", pageList(input.pages), 2000),
    `Main menu, in order: ${input.nav.join(", ") || "(none)"}.`,
    input.styleNotes ? dataBlock("style-notes", input.styleNotes, BUILD_PROMPT_LIMITS.styleNotes) : "",
    dataBlock("company-profile", profileText(input.profile), LIMITS.profileField * 6),
    dataBlock("sources", input.sourcesText, BUILD_PROMPT_LIMITS.pageSources),
    input.figma ? dataBlock("figma-outline", input.figma, BUILD_PROMPT_LIMITS.figma) : "",
    input.note ? dataBlock("owner-note", input.note, BUILD_PROMPT_LIMITS.note) : "",
    dataBlock("images", assetLines(input.assets), 8000),
    dataBlock("youtube", input.videos.join("\n"), 3000),
    input.contact ? dataBlock("contact", input.contact, BUILD_PROMPT_LIMITS.contact) : "",
    imageNote(input.imageLabels),
  ]
    .filter((s) => s !== "")
    .join("\n\n");

  return { system: system(task, blueprintShape(false)), user };
}

// ---------- re-design ----------

export function buildPageRedesignPrompt(input: RedesignPromptInput): Prompt {
  const task = [
    "You re-design the layout of one existing web page. The content stays; the arrangement changes.",
    "The outline lists the page's sections and widgets. Every widget has a reference such as c3.",
    "Answer with a new blueprint that places the existing widgets with ref blocks, in a better arrangement: clearer order, stronger hero, columns where items belong side by side, dark bands where a section should stand out, spacing where it helps.",
    "",
    "Rules:",
    "- Place every existing widget exactly once with a ref block. Never drop content and never place a reference twice.",
    "- Never rewrite the text of an existing widget; a ref block carries it unchanged.",
    "- You may add heading, text and spacer blocks where a section needs an intro line or room. Keep added text short and true to the page.",
    "- Follow the guidance when one is given. With no guidance, improve the page as a senior web designer would, and make the result clearly different from the current layout.",
    "",
    "Layout facts:",
    LAYOUT_FACTS,
    "",
    targetRules(input.channelKinds),
    "",
    FACT_RULES,
    "",
    humanVoiceRules("copy", input.language),
  ].join("\n");

  const user = [
    `Page language: ${languageName(input.language)}.`,
    dataBlock("page-title", input.pageTitle, 200),
    dataBlock("current-page", input.outline, BUILD_PROMPT_LIMITS.outline),
    `References you must place: ${input.refs.join(", ")}.`,
    dataBlock("guidance", input.guidance, BUILD_PROMPT_LIMITS.guidance),
    dataBlock("site-pages", pageList(input.pages), 2000),
    dataBlock("company-profile", profileText(input.profile), LIMITS.profileField * 6),
  ].join("\n\n");

  return { system: system(task, blueprintShape(true)), user };
}
