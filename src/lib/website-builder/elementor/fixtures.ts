/** Test fixtures: design system, asset map, link map and capabilities matching COMPONENT_SCHEMA §8. */
import type { AssetMap, BridgeCapabilities, LinkMap, ResolvedDesignSystem } from "./types";

const px = (value: number) => ({ value, unit: "px" as const });
const em = (value: number) => ({ value, unit: "em" as const });

export const EXAMPLE_DESIGN_SYSTEM: ResolvedDesignSystem = {
  colors: {
    "color.primary": "#1B2B3A",
    "color.text": "#3B4652",
    "color.accent": "#E4572E",
    "color.background": "#FFFFFF",
    "color.surface": "#F6F4EF",
    "color.accentText": "#FFFFFF",
    "color.border": "#E2DED6",
    "color.muted": "#6B7785",
  },
  typography: {
    "type.h1": {
      fontFamily: "Kanit", fontWeight: 700, fontSize: px(56), fontSizeTablet: px(44), fontSizeMobile: px(34),
      lineHeight: em(1.15),
    },
    "type.h3": { fontFamily: "Kanit", fontWeight: 600, fontSize: px(24), fontSizeMobile: px(20), lineHeight: em(1.3) },
    "type.lead": { fontFamily: "Sarabun", fontWeight: 400, fontSize: px(20), lineHeight: em(1.6) },
    "type.body": { fontFamily: "Sarabun", fontWeight: 400, fontSize: px(16), lineHeight: em(1.6) },
    "type.button": { fontFamily: "Kanit", fontWeight: 500, fontSize: px(16), lineHeight: em(1.2) },
  },
  spacing: {
    "space.section": { value: 96 },
    "space.card": { value: 32 },
  },
};

export const EXAMPLE_ASSETS: AssetMap = {
  asset0001: { attachmentId: 42, url: "https://example.test/wp-content/uploads/hero.jpg", alt: "ทีมงานกำลังประชุม" },
};

export const EXAMPLE_LINKS: LinkMap = { cm4contact01: "https://example.test/contact/" };

export const EXAMPLE_CAPS: BridgeCapabilities = {
  bridge: { version: "0.1.0", api: 1, supported: true },
  wp: { version: "7.0", multisite: false, https: true, environment: "production", locale: "th", blogPublic: true, permalinks: "/%postname%/" },
  php: { version: "8.2.10", maxExecutionTime: 30, memoryLimit: "256M", postMaxSize: "8M", uploadMaxFilesize: "8M" },
  elementor: {
    active: true,
    version: "4.4.2",
    tested: true,
    features: { container: true, "nested-elements": true },
    kitId: 7,
    cssPrintMethod: "external",
    widgets: [
      "heading", "text-editor", "image", "button", "icon", "icon-box", "image-box", "icon-list", "divider", "spacer",
      "nested-accordion", "testimonial", "counter", "video", "google_maps", "social-icons", "shortcode", "wp-widget-nav_menu",
    ],
  },
  elementorPro: { active: false, version: null, licenseActive: null },
  theme: { stylesheet: "hello-elementor", template: "hello-elementor", version: "3.5.2" },
  yoast: { active: true, version: "28.9" },
  formPlugins: { "contact-form-7": false, wpforms: false, fluentform: false },
  cachePlugins: [],
  user: { id: 3, manageOptions: true, unfilteredHtml: true },
  limits: { maxPartBytes: 1048576, maxParts: 200, maxPackageBytes: 50331648, maxPages: 100, stepBudgetMs: 15000, rateLimitPerMinute: 60 },
};
