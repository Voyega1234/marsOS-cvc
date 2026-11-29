/** Builds one document: nodes with deterministic ids, then the module's own validator fills the derived fields and hashes. */
import { validateDocument } from "../tree/validate-tree";
import type { AssetRef, JsonObject, Responsive, WbDocument, WbDocumentInput, WbNodeInput } from "../tree/types";
import { nextId } from "./ids";

export interface NodeSpec {
  content?: JsonObject;
  style?: JsonObject;
  advanced?: JsonObject;
  responsive?: Responsive;
  tokens?: Record<string, string>;
  assets?: Record<string, AssetRef>;
}

export class DocBuilder {
  readonly nodes: Record<string, WbNodeInput> = {};
  readonly roots: string[] = [];
  private counter = 0;

  /** `used` is shared by every page of the site, so an id is unique across the whole package. */
  constructor(private readonly seed: string, readonly pageKey: string, private readonly used: Set<string>) {}

  add(type: string, parent: string | null, spec: NodeSpec = {}): string {
    const id = nextId(this.seed, this.pageKey, this.counter++, this.used);
    this.nodes[id] = {
      id,
      type,
      parentId: parent,
      children: [],
      content: spec.content ?? {},
      style: spec.style ?? {},
      advanced: spec.advanced ?? {},
      responsive: spec.responsive ?? {},
      tokens: spec.tokens ?? {},
      assets: spec.assets ?? {},
    };
    if (parent === null) this.roots.push(id);
    else {
      const p = this.nodes[parent];
      if (!p) throw new Error(`generate: unknown parent ${parent}`);
      p.children.push(id);
    }
    return id;
  }

  finish(meta: { pageId: string; title: string; slug: string }): WbDocument {
    const input: WbDocumentInput = {
      schemaVersion: 1,
      pageId: meta.pageId,
      kind: "page",
      revision: 1,
      roots: this.roots,
      nodes: this.nodes,
      settings: { title: meta.title, slug: meta.slug, template: "elementor_canvas", hideTitle: true },
    };
    const result = validateDocument(input);
    if (!result.doc || result.errorCount > 0) {
      const codes = result.issues.filter((i) => i.severity === "error").map((i) => `${i.code}@${i.path}`).slice(0, 8).join(", ");
      throw new Error(`generate: page "${this.pageKey}" does not validate: ${codes}`);
    }
    return result.doc;
  }
}
