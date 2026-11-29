/**
 * Elementor compiler, P0: canonical tree -> native Elementor JSON. Spec: ENGINE §1 (steps 1 to 6, D1 to D6).
 * Pure and synchronous: no clock, no randomness, no environment, no network, no AI (D1, D6).
 */
import { canonicalJson, sha256Hex } from "../tree/canonical";
import { DEFAULT_FONTS } from "../tree/fields";
import { hasOwn, isRecord } from "../tree/guards";
import { globalsReference } from "../tree/tokens";
import type { TreeIssue, WbDocument, WbNode } from "../tree/types";
import { MIN_ELEMENTOR } from "../tree/types";
import { validateDocument } from "../tree/validate-tree";
import { allowedKeys, emitSettings, enforceContainerDefaults, enforceWidgetDefaults } from "./emitters";
import type { EmitEnv } from "./emitters";
import { compileKit, kitIdsOf } from "./kit";
import type {
  BridgeCapabilities, CompileInput, CompileResult, ElementorElement, PostFields, ResolvedDesignSystem, ValidationIssue,
} from "./types";
import { sortKeys, upperColor } from "./values";

class IssueList {
  readonly list: ValidationIssue[] = [];
  private readonly seen = new Set<string>();
  add(issue: TreeIssue): void {
    const key = `${issue.code}|${issue.path}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(issue);
  }
  report(code: string, path: string): void {
    this.add({ code, path, severity: code.startsWith("W-") ? "warning" : "error" });
  }
  get hasError(): boolean {
    return this.list.some((i) => i.severity === "error");
  }
}

function versionAtLeast(version: string | null, min: string): boolean {
  if (version === null) return false;
  const a = version.split(".").map((p) => Number.parseInt(p, 10));
  const b = min.split(".").map((p) => Number.parseInt(p, 10));
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (Number.isNaN(x)) return false;
    if (x !== y) return x > y;
  }
  return true;
}

/** V-081: capability gate. A node compiles only when the target reports what it needs. */
function checkCapabilities(doc: WbDocument, caps: BridgeCapabilities, issues: IssueList): void {
  if (!caps.elementor.active) issues.report("E-081", "caps.elementor.active");
  else if (!versionAtLeast(caps.elementor.version, MIN_ELEMENTOR)) issues.report("E-081", "caps.elementor.version");
  for (const id of Object.keys(doc.nodes).sort()) {
    const node = doc.nodes[id];
    if (!node) continue;
    for (const req of node.compat.requires) {
      let ok: boolean;
      if (req === "container" || req === "nested-elements") ok = caps.elementor.features[req] === true;
      else if (req === "pro") ok = caps.elementorPro.active && caps.elementorPro.licenseActive === true;
      else ok = caps.formPlugins[req.slice("plugin:".length)] === true;
      if (!ok) issues.report("E-081", `nodes.${id}.compat.requires`);
    }
    const widget = node.el.widgetType;
    if (widget !== undefined && !caps.elementor.widgets.includes(widget)) issues.report("E-081", `nodes.${id}.el.widgetType`);
  }
}

function emitElement(doc: WbDocument, id: string, isInner: boolean, env: EmitEnv): ElementorElement | undefined {
  const node: WbNode | undefined = doc.nodes[id];
  if (!node) return undefined;
  const raw = emitSettings(node, env);
  if (node.el.elType === "container") enforceContainerDefaults(raw);
  else enforceWidgetDefaults(node.type, raw);
  const settings = sortKeys(raw);
  const elements: ElementorElement[] = [];
  for (const childId of node.children) {
    const child = emitElement(doc, childId, true, env);
    if (child) elements.push(child);
  }
  if (node.el.elType === "container") {
    return { id: node.id, elType: "container", isInner, settings: isRecord(settings) ? settings : {}, elements };
  }
  return {
    id: node.id,
    elType: "widget",
    widgetType: node.el.widgetType ?? node.type,
    settings: isRecord(settings) ? settings : {},
    elements,
  };
}

const FORBIDDEN_SETTING_KEYS = new Set(["__dynamic__", "custom_css", "_attributes"]);
const GLOBAL_REF_RE = /^globals\/(colors|typography)\?id=([0-9a-z]+)$/;

function scanForbidden(value: unknown, path: string, issues: IssueList, depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanForbidden(v, `${path}[${i}]`, issues, depth + 1));
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      const here = `${path}.${key}`;
      if (FORBIDDEN_SETTING_KEYS.has(key) || (key === "custom_attributes" && value[key] !== "")) issues.report("E-050", here);
      scanForbidden(value[key], here, issues, depth + 1);
    }
  }
}

/**
 * ENGINE §1 step 5. Every emitted key is in the mapping allow-list (U-11); no `html` widget,
 * `__dynamic__`, `custom_css` or `_attributes` (V-050); every global refers to a system id or to an
 * item in the kit delta (V-043).
 */
export function assertElements(
  elements: readonly ElementorElement[],
  kitIds: { colors: ReadonlySet<string>; typography: ReadonlySet<string> },
  issues: { report(code: string, path: string): void },
): void {
  const walk = (el: ElementorElement): void => {
    const base = `nodes.${el.id}`;
    if (el.elType === "widget" && el.widgetType === "html") issues.report("E-050", `${base}.widgetType`);
    const type = el.elType === "container" ? "container" : (el.widgetType ?? "");
    const type2 = type === "text-editor" ? "text" : type;
    const allowed = allowedKeys(type2);
    for (const key of Object.keys(el.settings)) {
      if (FORBIDDEN_SETTING_KEYS.has(key)) issues.report("E-050", `${base}.settings.${key}`);
      else if (!allowed.has(key)) issues.report("E-020", `${base}.settings.${key}`);
    }
    const internal = new IssueList();
    scanForbidden(el.settings, `${base}.settings`, internal);
    for (const issue of internal.list) issues.report(issue.code, issue.path);
    const globals = el.settings.__globals__;
    if (isRecord(globals)) {
      for (const key of Object.keys(globals)) {
        if (!allowed.has(key)) issues.report("E-020", `${base}.settings.__globals__.${key}`);
        const value = globals[key];
        const m = typeof value === "string" ? GLOBAL_REF_RE.exec(value) : null;
        const idPart = m?.[2];
        const group = m?.[1];
        const known = group === "colors" ? kitIds.colors : kitIds.typography;
        if (!m || idPart === undefined || !known.has(idPart)) issues.report("E-043", `${base}.settings.__globals__.${key}`);
      }
    }
    el.elements.forEach(walk);
  };
  elements.forEach(walk);
}

function emptyResult(issues: IssueList): CompileResult {
  return {
    ok: false,
    issues: issues.list,
    elementorData: [],
    pageSettings: {},
    postFields: { post_title: "", post_name: "", post_status: "draft", page_template: "" },
    compiledHash: "",
  };
}

function designSystemSets(ds: ResolvedDesignSystem): { tokenIds: Set<string>; palette: Set<string> } {
  const tokenIds = new Set<string>([...Object.keys(ds.colors), ...Object.keys(ds.typography), ...Object.keys(ds.spacing)]);
  const palette = new Set<string>(Object.values(ds.colors).map(upperColor));
  return { tokenIds, palette };
}

/** Page settings (`_elementor_page_settings`, ENGINE §2). `post_title` and `template` travel in `postFields`. */
function compilePageSettings(doc: WbDocument, ds: ResolvedDesignSystem, issues: IssueList): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  if (doc.settings.hideTitle) settings.hide_title = "yes";
  const token = doc.settings.bodyBackgroundToken;
  if (token !== undefined) {
    const ref = globalsReference(token);
    if (ref && hasOwn(ds.colors, token)) {
      settings.background_background = "classic";
      settings.__globals__ = { background_color: ref };
    } else issues.report("E-043", "settings.bodyBackgroundToken");
  }
  const sorted = sortKeys(settings);
  return isRecord(sorted) ? sorted : {};
}

export function compileDocument(input: CompileInput): CompileResult {
  const issues = new IssueList();
  const { designSystem: ds, caps } = input;

  // Step 1: validate (COMPONENT_SCHEMA §6, compile text mode) and the capability gate (V-081).
  const { tokenIds, palette } = designSystemSets(ds);
  const validated = validateDocument(input.doc, {
    textMode: "compile",
    tokenIds,
    palette,
    fonts: DEFAULT_FONTS,
    checkDerived: true,
  });
  for (const issue of validated.issues) issues.add(issue);
  const doc = validated.doc;
  if (!doc || !validated.ok) return emptyResult(issues);
  checkCapabilities(doc, caps, issues);
  if (issues.hasError) return emptyResult(issues);

  // Steps 2 to 4: resolve, emit, enforce defaults.
  const env: EmitEnv = { ds, assets: input.assets, links: input.links, report: (code, path) => issues.report(code, path) };
  const elementorData: ElementorElement[] = [];
  for (const rootId of doc.roots) {
    const el = emitElement(doc, rootId, false, env);
    if (el) elementorData.push(el);
  }
  const pageSettings = compilePageSettings(doc, ds, issues);

  // Step 5: assert.
  assertElements(elementorData, kitIdsOf(compileKit(ds, null, caps)), issues);
  if (issues.hasError) return emptyResult(issues);

  // Step 6: hash.
  const postFields: PostFields = {
    post_title: doc.settings.title,
    post_name: doc.settings.slug,
    post_status: input.status ?? "publish",
    page_template: doc.settings.template,
  };
  const compiledHash = `sha256:${sha256Hex(canonicalJson({ elementorData, pageSettings, postFields }))}`;
  return { ok: true, issues: issues.list, elementorData, pageSettings, postFields, compiledHash };
}

export { compileKit } from "./kit";
