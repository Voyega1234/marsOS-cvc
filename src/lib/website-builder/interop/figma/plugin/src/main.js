/*
 * MarsOS Website Bridge for Figma: the part that touches the `figma` API.
 * Packed after core.js into code.js (scripts/wb-pack-bundles.ts), so `MarsosCore` is a global here.
 * NOT yet run inside the real Figma application: see README.md.
 */

var NAMESPACE = MarsosCore.NS;
var FALLBACK_FONTS = [{ family: "Noto Sans Thai", style: "Regular" }, { family: "Inter", style: "Regular" }];

figma.showUI(__html__, { width: 360, height: 440, themeColors: true });

function post(msg) {
  figma.ui.postMessage(msg);
}

function status(text, kind) {
  post({ type: "status", text: text, kind: kind || "info" });
}

figma.ui.onmessage = function (msg) {
  if (!msg || typeof msg.type !== "string") return;
  if (msg.type === "import") {
    importExchange(msg.exchange).catch(function (e) {
      status("Import failed: " + (e && e.message ? e.message : String(e)), "error");
    });
  } else if (msg.type === "export-edits") {
    exportEdits().catch(function (e) {
      status("Export failed: " + (e && e.message ? e.message : String(e)), "error");
    });
  } else if (msg.type === "close") {
    figma.closePlugin();
  }
};

// ---------------------------------------------------------------- import

var fontMap = {}; // "family|style" -> { family, style, substituted }
var warnings = [];

function warn(text) {
  if (warnings.indexOf(text) < 0) warnings.push(text);
}

async function tryLoad(font) {
  try {
    await figma.loadFontAsync(font);
    return true;
  } catch (e) {
    return false;
  }
}

/** Loads the wanted font, else the same family Regular, else a fallback; records what was used. */
async function resolveFont(family, style) {
  var key = family + "|" + style;
  if (fontMap[key]) return fontMap[key];
  var candidates = [{ family: family, style: style }, { family: family, style: "Regular" }].concat(FALLBACK_FONTS);
  var chosen = null;
  for (var i = 0; i < candidates.length; i++) {
    if (await tryLoad(candidates[i])) {
      chosen = candidates[i];
      break;
    }
  }
  if (!chosen) throw new Error("No usable font could be loaded (tried " + family + " " + style + " and the fallbacks).");
  var substituted = chosen.family !== family || chosen.style !== style;
  if (substituted) warn("Font " + family + " " + style + " is not available: used " + chosen.family + " " + chosen.style + ".");
  fontMap[key] = { family: chosen.family, style: chosen.style, substituted: substituted };
  return fontMap[key];
}

function solid(hex) {
  var c = MarsosCore.hexToColor(hex);
  var paint = { type: "SOLID", color: { r: c.r, g: c.g, b: c.b } };
  if (c.a < 1) paint.opacity = c.a;
  return paint;
}

function bindPaint(paint, variable) {
  if (!variable) return paint;
  try {
    return figma.variables.setBoundVariableForPaint(paint, "color", variable);
  } catch (e) {
    warn("Could not bind a colour variable: " + (e && e.message ? e.message : e));
    return paint;
  }
}

function writeData(node, data, fontInfo) {
  Object.keys(data).forEach(function (k) {
    node.setSharedPluginData(NAMESPACE, k, String(data[k]));
  });
  if (fontInfo && fontInfo.substituted) node.setSharedPluginData(NAMESPACE, "fontSub", fontInfo.family + "|" + fontInfo.style);
}

function trySet(label, fn) {
  try {
    fn();
  } catch (e) {
    warn(label + ": " + (e && e.message ? e.message : e));
  }
}

function applyFrameLook(node, spec, variables) {
  if (spec.fill) node.fills = [bindPaint(solid(spec.fill.hex), spec.fill.token ? variables[spec.fill.token] : null)];
  else node.fills = [];
  if (spec.stroke) {
    node.strokes = [bindPaint(solid(spec.stroke.hex), spec.stroke.token ? variables[spec.stroke.token] : null)];
    node.strokeWeight = spec.stroke.weight;
    node.strokeAlign = "INSIDE";
  }
  if (spec.radius > 0) node.cornerRadius = spec.radius;
  node.clipsContent = !!spec.clips;
}

function applyLayout(node, l) {
  node.layoutMode = l.mode;
  node.itemSpacing = l.gap;
  node.paddingTop = l.pt;
  node.paddingRight = l.pr;
  node.paddingBottom = l.pb;
  node.paddingLeft = l.pl;
  node.primaryAxisAlignItems = l.primary;
  node.counterAxisAlignItems = l.counter;
  if (l.wrap) trySet("layoutWrap", function () { node.layoutWrap = "WRAP"; });
}

/** Sizing goes last: FILL is only legal once the node sits in an auto layout parent. */
function applySize(node, spec, inAutoLayout) {
  var s = spec.size;
  if (s.minHeight !== null) trySet("minHeight", function () { node.minHeight = s.minHeight; });
  if (spec.kind === "text") {
    if (s.h === "HUG") node.textAutoResize = s.v === "HUG" ? "WIDTH_AND_HEIGHT" : "NONE";
    else node.textAutoResize = s.v === "HUG" ? "HEIGHT" : "NONE";
  }
  if (s.h === "FIXED" || s.v === "FIXED") {
    trySet("resize", function () {
      node.resize(s.h === "FIXED" ? Math.max(1, s.width) : node.width, s.v === "FIXED" ? Math.max(1, s.height) : node.height);
    });
  }
  if (!inAutoLayout) {
    // top-level page frame: width fixed, height hugs its content
    if (s.v === "HUG") trySet("layoutSizingVertical", function () { node.layoutSizingVertical = "HUG"; });
    return;
  }
  trySet("layoutSizingHorizontal", function () { node.layoutSizingHorizontal = s.h; });
  trySet("layoutSizingVertical", function () { node.layoutSizingVertical = s.v; });
}

async function createNode(spec, parent, variables, inAutoLayout) {
  var node;
  var fontInfo = null;
  if (spec.kind === "text") {
    node = figma.createText();
    parent.appendChild(node);
    fontInfo = await resolveFont(spec.text.fontFamily, spec.text.fontStyle);
    node.fontName = { family: fontInfo.family, style: fontInfo.style };
    node.fontSize = spec.text.fontSize;
    node.characters = spec.text.characters;
    if (spec.text.lineHeight !== null) node.lineHeight = { unit: "PIXELS", value: spec.text.lineHeight };
    node.letterSpacing = { unit: "PIXELS", value: spec.text.letterSpacing };
    node.textAlignHorizontal = spec.text.textAlignHorizontal;
    node.fills = [bindPaint(solid(spec.text.color), spec.text.colorToken ? variables[spec.text.colorToken] : null)];
  } else if (spec.kind === "image") {
    node = figma.createRectangle();
    parent.appendChild(node);
    // placeholder: the export file carries no image bytes (file-based hand-off, no network)
    node.fills = [solid("#e5e7eb")];
    if (spec.stroke) {
      node.strokes = [solid(spec.stroke.hex)];
      node.strokeWeight = spec.stroke.weight;
    }
    if (spec.radius > 0) node.cornerRadius = spec.radius;
    if (spec.meta && spec.meta.alt) node.name = spec.name + " (" + spec.meta.alt + ")";
  } else {
    node = figma.createFrame();
    parent.appendChild(node);
    if (spec.layout) applyLayout(node, spec.layout);
    applyFrameLook(node, spec, variables);
    for (var i = 0; i < spec.children.length; i++) {
      await createNode(spec.children[i], node, variables, !!spec.layout);
    }
  }
  if (spec.kind !== "image" || !spec.meta || !spec.meta.alt) node.name = spec.name;
  node.visible = spec.visible !== false;
  writeData(node, spec.pluginData, fontInfo);
  applySize(node, spec, inAutoLayout);
  return node;
}

function createTokens(planTokens) {
  var variables = {};
  var styles = 0;
  var colors = planTokens.filter(function (t) { return t.kind === "COLOR"; });
  var floats = planTokens.filter(function (t) { return t.kind === "FLOAT"; });
  if (colors.length || floats.length) {
    try {
      var collection = figma.variables.createVariableCollection("MarsOS Tokens");
      colors.forEach(function (t) {
        var v = figma.variables.createVariable(t.name, collection, "COLOR");
        var c = MarsosCore.hexToColor(t.hex);
        v.setValueForMode(collection.defaultModeId, { r: c.r, g: c.g, b: c.b, a: c.a });
        variables[t.id] = v;
      });
      floats.forEach(function (t) {
        var v = figma.variables.createVariable(t.name, collection, "FLOAT");
        v.setValueForMode(collection.defaultModeId, t.value);
      });
    } catch (e) {
      warn("Design tokens were not created as variables (" + (e && e.message ? e.message : e) + "). Raw values are used.");
    }
  }
  return { variables: variables, styles: styles };
}

async function createTextStyles(planTokens) {
  var made = 0;
  var list = planTokens.filter(function (t) { return t.kind === "TEXT_STYLE"; });
  for (var i = 0; i < list.length; i++) {
    var t = list[i];
    try {
      var f = await resolveFont(t.fontFamily, t.fontStyle);
      var st = figma.createTextStyle();
      st.name = t.name;
      st.fontName = { family: f.family, style: f.style };
      st.fontSize = t.fontSize;
      if (t.lineHeight !== null) st.lineHeight = { unit: "PIXELS", value: t.lineHeight };
      st.letterSpacing = { unit: "PIXELS", value: t.letterSpacing };
      made++;
    } catch (e) {
      warn("Text style " + t.name + " was not created: " + (e && e.message ? e.message : e));
    }
  }
  return made;
}

async function importExchange(exchange) {
  warnings = [];
  fontMap = {};
  var res = MarsosCore.planImport(exchange);
  if (!res.ok) {
    status(res.error, "error");
    return;
  }
  var plan = res.plan;
  status("Loading fonts...");
  for (var i = 0; i < plan.fonts.length; i++) await resolveFont(plan.fonts[i].family, plan.fonts[i].style);
  var tokens = createTokens(plan.tokens);
  var styles = await createTextStyles(plan.tokens);
  figma.commitUndo();
  status("Creating frames...");
  var created = [];
  for (var p = 0; p < plan.pages.length; p++) {
    var page = plan.pages[p];
    var node = await createNode(page.root, figma.currentPage, tokens.variables, false);
    node.x = page.x;
    node.y = page.y;
    created.push(node);
  }
  figma.currentPage.selection = created;
  figma.viewport.scrollAndZoomIntoView(created);
  var lines = ["Created " + created.length + " frames (desktop, tablet, mobile) for export " + plan.exportId + ".", plan.tokens.length + " design tokens, " + styles + " text styles."];
  warnings.forEach(function (w) { lines.push("Note: " + w); });
  lines.push("Images are grey placeholders: the export file carries no image bytes.");
  status(lines.join("\n"), warnings.length ? "warn" : "ok");
}

// ---------------------------------------------------------------- export edits

function nullIfMixed(v) {
  return v === figma.mixed ? null : v;
}

function readPaints(list) {
  var paints = nullIfMixed(list);
  if (!paints) return [];
  return paints.map(function (p) {
    var o = { type: p.type, visible: p.visible !== false, opacity: typeof p.opacity === "number" ? p.opacity : 1 };
    if (p.type === "SOLID") o.color = { r: p.color.r, g: p.color.g, b: p.color.b };
    return o;
  });
}

/** Plain-data copy of one node (and its children) for MarsosCore.buildEdits. */
function snapshotNode(node) {
  var o = { figmaId: node.id, name: node.name, type: node.type, pluginData: {}, visible: node.visible };
  node.getSharedPluginDataKeys(NAMESPACE).forEach(function (k) {
    o.pluginData[k] = node.getSharedPluginData(NAMESPACE, k);
  });
  ["opacity", "rotation", "layoutPositioning", "isMask", "width", "height", "x", "y"].forEach(function (k) {
    if (k in node) o[k] = node[k];
  });
  if ("effects" in node) o.effects = (node.effects || []).map(function (e) { return { type: e.type, visible: e.visible !== false }; });
  if ("fills" in node) o.fills = readPaints(node.fills);
  if ("strokes" in node) {
    o.strokes = readPaints(node.strokes);
    o.strokeWeight = "strokeWeight" in node ? nullIfMixed(node.strokeWeight) : null;
  }
  if ("cornerRadius" in node) o.cornerRadius = nullIfMixed(node.cornerRadius);
  if (node.type === "FRAME" || node.type === "COMPONENT" || node.type === "INSTANCE") {
    ["layoutMode", "itemSpacing", "layoutWrap", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "primaryAxisAlignItems", "counterAxisAlignItems", "minHeight"].forEach(function (k) {
      if (k in node) o[k] = node[k];
    });
  }
  if ("layoutSizingHorizontal" in node) {
    o.layoutSizingHorizontal = node.layoutSizingHorizontal;
    o.layoutSizingVertical = node.layoutSizingVertical;
  }
  if (node.type === "TEXT") {
    o.characters = node.characters;
    o.fontSize = nullIfMixed(node.fontSize);
    o.fontName = nullIfMixed(node.fontName);
    o.lineHeight = nullIfMixed(node.lineHeight);
    o.letterSpacing = nullIfMixed(node.letterSpacing);
    o.textAlignHorizontal = nullIfMixed(node.textAlignHorizontal);
  }
  if ("children" in node && node.type !== "TEXT") o.children = node.children.map(snapshotNode);
  return o;
}

async function exportEdits() {
  var frames = figma.currentPage.findAll(function (n) {
    return n.type === "FRAME" && n.getSharedPluginData(NAMESPACE, "id") === MarsosCore.PAGE_ID;
  });
  var res = MarsosCore.buildEdits(frames.map(snapshotNode));
  if (!res.ok) {
    status(res.error, "error");
    return;
  }
  var r = res.report;
  var lines = [
    "Edits for export " + res.edits.exportId + ": " + r.stats.changed + " of " + r.stats.nodes + " node entries changed, " + r.stats.added + " added, " + r.stats.removed + " removed.",
  ];
  if (r.unsupported.length) {
    lines.push("Cannot be expressed in Elementor (reported, not applied): " + r.unsupported.length);
    r.unsupported.slice(0, 12).forEach(function (u) {
      lines.push("  " + u.code + " on " + (u.name || u.figmaId) + (u.value !== undefined ? " (" + JSON.stringify(u.value) + ")" : ""));
    });
    if (r.unsupported.length > 12) lines.push("  ... and " + (r.unsupported.length - 12) + " more.");
  }
  r.warnings.forEach(function (w) { lines.push("Note: " + w); });
  post({ type: "edits", fileName: "marsos-figma-edits-" + res.edits.exportId + ".json", json: JSON.stringify(res.edits, null, 2) });
  status(lines.join("\n"), r.unsupported.length || r.warnings.length ? "warn" : "ok");
}
