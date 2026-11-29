/*
 * MarsOS Website Bridge for Figma: pure core (no reference to the `figma` global).
 *
 * This file is loaded two ways: concatenated in front of main.js into code.js (Figma plugin sandbox), and with
 * require() in the Node tests. Plain ES5-style JavaScript on purpose: no build step, no modules.
 *
 *   MarsosCore.planImport(exchange)           marsos.figma-exchange v1  ->  plan of Figma nodes (plain data)
 *   MarsosCore.buildEdits(pageSnapshots)      snapshot of the created nodes  ->  marsos.figma-edits v1 + report
 *
 * Spec: docs/REA_RESEARCH/FIGMA/INTEROP_SPEC.md sections 3.2 and 3.3. Types: interop/figma/exchange-types.ts.
 * The hash functions below are copies of interop/figma/hash.ts and MUST stay identical (the tests check it).
 */
var MarsosCore = (function () {
  "use strict";

  var NS = "marsos";
  var PAGE_ID = "$page";
  var EXCHANGE_FORMAT = "marsos.figma-exchange";
  var EDITS_FORMAT = "marsos.figma-edits";
  var BPS = ["desktop", "tablet", "mobile"];
  var PAGE_GAP = 200;
  var ADD_ALL = {}; // sentinel "baseline": every readable prop is included (nodes added in Figma)

  function has(o, k) {
    return o !== null && o !== undefined && Object.prototype.hasOwnProperty.call(o, k);
  }

  // ---------------------------------------------------------------- hash (copy of hash.ts)

  var COLOR_KEYS = ["background", "borderColor", "color"];

  function normHex(value) {
    var v = String(value).trim().toLowerCase();
    var m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
    if (m3) return "#" + m3[1] + m3[1] + m3[2] + m3[2] + m3[3] + m3[3];
    var m8 = /^(#[0-9a-f]{6})ff$/.exec(v);
    if (m8) return m8[1];
    return v;
  }

  function roundNum(n) {
    var r = Math.round(n * 100) / 100;
    return r === 0 ? 0 : r;
  }

  function normalizeProps(props) {
    var out = {};
    Object.keys(props).sort().forEach(function (key) {
      var v = props[key];
      if (v === undefined || v === null || /Token$/.test(key)) return;
      if (typeof v === "number") {
        if (isFinite(v)) out[key] = roundNum(v);
      } else if (typeof v === "string") {
        out[key] = COLOR_KEYS.indexOf(key) >= 0 ? normHex(v) : v;
      } else if (typeof v === "boolean") out[key] = v;
    });
    return out;
  }

  function canonicalProps(props) {
    var n = normalizeProps(props);
    return "{" + Object.keys(n).map(function (k) { return JSON.stringify(k) + ":" + JSON.stringify(n[k]); }).join(",") + "}";
  }

  function fnv1a32(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ("00000000" + (h >>> 0).toString(16)).slice(-8);
  }

  function propsHash(props) {
    return fnv1a32(canonicalProps(props));
  }

  // ---------------------------------------------------------------- colours, fonts

  function hexToColor(hex) {
    var h = normHex(hex);
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/.exec(h);
    if (!m) return { r: 0, g: 0, b: 0, a: 1 };
    return {
      r: parseInt(m[1], 16) / 255,
      g: parseInt(m[2], 16) / 255,
      b: parseInt(m[3], 16) / 255,
      a: m[4] ? parseInt(m[4], 16) / 255 : 1,
    };
  }

  function byteHex(x) {
    var n = Math.max(0, Math.min(255, Math.round(x * 255)));
    return ("0" + n.toString(16)).slice(-2);
  }

  /** Figma colour {r,g,b} 0..1 plus paint opacity -> lower-case #rrggbb (or #rrggbbaa when translucent). */
  function colorToHex(c, opacity) {
    var s = "#" + byteHex(c.r) + byteHex(c.g) + byteHex(c.b);
    if (typeof opacity === "number" && opacity < 0.999) s += byteHex(opacity);
    return normHex(s);
  }

  var WEIGHT_STYLES = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };
  var STYLE_WEIGHTS = {
    thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
    medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, heavy: 800, black: 900,
  };

  function fontStyleFor(weight) {
    var w = typeof weight === "number" && isFinite(weight) ? Math.max(100, Math.min(900, Math.round(weight / 100) * 100)) : 400;
    return WEIGHT_STYLES[w];
  }

  /** "Semi Bold Italic" -> 600; unknown style names -> null. */
  function weightFromStyle(style) {
    var k = String(style || "").toLowerCase().replace(/italic|oblique/g, "").replace(/[^a-z]/g, "");
    return has(STYLE_WEIGHTS, k) ? STYLE_WEIGHTS[k] : null;
  }

  var ALIGN_TO_FIGMA = { start: "LEFT", center: "CENTER", end: "RIGHT", justify: "JUSTIFIED" };
  var ALIGN_FROM_FIGMA = { LEFT: "start", CENTER: "center", RIGHT: "end", JUSTIFIED: "justify" };
  var JUSTIFY_TO_FIGMA = { start: "MIN", center: "CENTER", end: "MAX", "space-between": "SPACE_BETWEEN" };
  var JUSTIFY_FROM_FIGMA = { MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between" };
  var CROSS_TO_FIGMA = { start: "MIN", center: "CENTER", end: "MAX", stretch: "MIN" };
  var SIZE_TO_FIGMA = { fixed: "FIXED", hug: "HUG", fill: "FILL" };
  var SIZE_FROM_FIGMA = { FIXED: "fixed", HUG: "hug", FILL: "fill" };

  // ================================================================ PLAN (export file -> Figma nodes)

  function px(v, d) {
    return typeof v === "number" && isFinite(v) ? v : d;
  }

  function textSpec(props, characters, colorToken) {
    var weight = px(props.fontWeight, 400);
    var fontSize = px(props.fontSize, 16);
    return {
      characters: typeof characters === "string" ? characters : "",
      fontFamily: typeof props.fontFamily === "string" && props.fontFamily ? props.fontFamily : "Inter",
      fontStyle: fontStyleFor(weight),
      fontSize: fontSize,
      lineHeight: typeof props.lineHeight === "number" ? props.lineHeight : null,
      letterSpacing: px(props.letterSpacing, 0),
      textAlignHorizontal: has(ALIGN_TO_FIGMA, props.textAlign) ? ALIGN_TO_FIGMA[props.textAlign] : "LEFT",
      color: typeof props.color === "string" ? normHex(props.color) : "#000000",
      colorToken: colorToken || null,
    };
  }

  /** Sizing of a node inside a parent: { h, v, width, height, minHeight } with FIXED / HUG / FILL. */
  function sizeSpec(props, kind, pctx) {
    var parentMode = pctx ? pctx.mode : null;
    var h = has(SIZE_TO_FIGMA, props.widthMode) ? SIZE_TO_FIGMA[props.widthMode] : parentMode === "HORIZONTAL" ? "HUG" : "FILL";
    var v = has(SIZE_TO_FIGMA, props.heightMode) ? SIZE_TO_FIGMA[props.heightMode] : "HUG";
    if (h === "FIXED" && typeof props.width !== "number") h = "HUG";
    if (v === "FIXED" && typeof props.height !== "number") v = "HUG";
    // cross-axis stretch of the parent: children that would hug stretch instead (remembered in `forced`)
    var forced = "";
    if (pctx && pctx.stretch) {
      if (parentMode === "VERTICAL" && h === "HUG") { h = "FILL"; forced = "h"; }
      if (parentMode === "HORIZONTAL" && v === "HUG") { v = "FILL"; forced = "v"; }
    }
    var width = px(props.width, null);
    var height = px(props.height, null);
    if (kind === "image") {
      // a rectangle cannot hug
      if (h === "HUG") { h = "FIXED"; width = width === null ? 240 : width; }
      if (v === "HUG") { v = "FIXED"; height = height === null ? 160 : height; }
    }
    return { h: h, v: v, width: width, height: height, minHeight: px(props.minHeight, null), forced: forced };
  }

  function paintSpec(props) {
    var fill = typeof props.background === "string" ? { hex: normHex(props.background), token: props.backgroundToken || null } : null;
    var stroke = null;
    if (typeof props.borderColor === "string" && px(props.borderWidth, 1) > 0) {
      stroke = { hex: normHex(props.borderColor), weight: px(props.borderWidth, 1), token: props.borderColorToken || null };
    }
    return { fill: fill, stroke: stroke, radius: px(props.radius, 0) };
  }

  function layoutSpec(props, mode) {
    var wrap = props.wrap === true && mode === "HORIZONTAL";
    return {
      mode: mode,
      gap: px(props.gap, 0),
      wrap: wrap,
      primary: has(JUSTIFY_TO_FIGMA, props.justify) ? JUSTIFY_TO_FIGMA[props.justify] : "MIN",
      counter: has(CROSS_TO_FIGMA, props.align) ? CROSS_TO_FIGMA[props.align] : "MIN",
      stretch: props.align === "stretch",
      pt: px(props.paddingTop, 0), pr: px(props.paddingRight, 0), pb: px(props.paddingBottom, 0), pl: px(props.paddingLeft, 0),
    };
  }

  function pageFrameData(exchange, bp, ids) {
    return { id: PAGE_ID, type: "page", bp: bp, doc: exchange.docId, exp: exchange.exportId, rev: String(exchange.baseRevision), v: "1", ids: JSON.stringify(ids) };
  }

  function nodeData(n, bp, parentId, extra) {
    var props = n.props || {};
    var d = { id: n.id, type: n.type, bp: bp, h: propsHash(props), par: parentId || "", p: JSON.stringify(props) };
    if (n.opaque) d.opq = "1";
    if (extra) for (var k in extra) if (has(extra, k)) d[k] = extra[k];
    return d;
  }

  function childData(role, ownerId, bp) {
    return { id: ownerId, role: role, bp: bp };
  }

  function emptyFrame(name, data) {
    return {
      kind: "frame", name: name, visible: true, pluginData: data,
      layout: { mode: "VERTICAL", gap: 0, wrap: false, primary: "MIN", counter: "MIN", stretch: false, pt: 0, pr: 0, pb: 0, pl: 0 },
      size: { h: "FILL", v: "HUG", width: null, height: null, minHeight: null },
      fill: null, stroke: null, radius: 0, clips: false, text: null, children: [],
    };
  }

  function textNodeSpec(name, data, props, characters, size, colorToken, visible) {
    return {
      kind: "text", name: name, visible: visible, pluginData: data, layout: null, size: size,
      fill: null, stroke: null, radius: 0, clips: false, text: textSpec(props, characters, colorToken), children: [],
    };
  }

  function buildNode(n, bp, parentId, pctx) {
    var spec = buildNodeInner(n, bp, parentId, pctx);
    if (spec.size && spec.size.forced) spec.pluginData.cf = spec.size.forced;
    return spec;
  }

  function buildNodeInner(n, bp, parentId, pctx) {
    var props = n.props || {};
    var visible = props.visible !== false;
    var type = n.type;
    var data = nodeData(n, bp, parentId);
    var paint = paintSpec(props);
    var spec;

    if (n.opaque || (type !== "container" && type !== "heading" && type !== "text" && type !== "image" && type !== "button" && type !== "icon-box" && type !== "spacer")) {
      // placeholder for a type without a Figma meaning: empty frame, round-trips untouched
      spec = emptyFrame(n.name, data);
      spec.size = { h: "FILL", v: "FIXED", width: null, height: 48, minHeight: null };
      spec.visible = visible;
      return spec;
    }

    if (type === "heading" || type === "text") {
      return textNodeSpec(n.name, data, props, props.text, sizeSpec(props, "text", pctx), props.colorToken, visible);
    }

    if (type === "image") {
      var img = emptyFrame(n.name, data);
      img.kind = "image";
      img.layout = null;
      img.size = sizeSpec(props, "image", pctx);
      img.radius = paint.radius;
      img.clips = paint.radius > 0;
      img.stroke = paint.stroke;
      img.visible = visible;
      img.meta = { assetId: n.meta && n.meta.assetId ? n.meta.assetId : "", alt: n.meta && n.meta.alt ? n.meta.alt : "" };
      return img;
    }

    if (type === "spacer") {
      spec = emptyFrame(n.name, data);
      spec.size = sizeSpec(props, "frame", pctx);
      if (spec.size.v === "HUG") { spec.size.v = "FIXED"; spec.size.height = px(props.height, px(props.minHeight, 24)); }
      spec.visible = visible;
      return spec;
    }

    spec = emptyFrame(n.name, data);
    spec.visible = visible;
    spec.size = sizeSpec(props, "frame", pctx);
    spec.fill = paint.fill;
    spec.stroke = paint.stroke;
    spec.radius = paint.radius;
    spec.clips = paint.radius > 0;

    if (type === "container") {
      var mode = props.direction === "row" ? "HORIZONTAL" : "VERTICAL";
      spec.layout = layoutSpec(props, mode);
      var cctx = { mode: mode, stretch: spec.layout.stretch };
      spec.children = (n.children || []).map(function (c) { return buildNode(c, bp, n.id, cctx); });
      return spec;
    }

    if (type === "button") {
      spec.layout = layoutSpec({ direction: "row", justify: "center", align: "center", paddingTop: props.paddingTop, paddingRight: props.paddingRight, paddingBottom: props.paddingBottom, paddingLeft: props.paddingLeft }, "HORIZONTAL");
      if (typeof props.widthMode !== "string") spec.size.h = "HUG";
      var lctx = { mode: "HORIZONTAL", stretch: false };
      var label = textNodeSpec(n.name + " label", childData("label", n.id, bp), props, props.text, { h: "HUG", v: "HUG", width: null, height: null, minHeight: null }, props.colorToken, true);
      label.size = sizeSpec({ widthMode: "hug", heightMode: "hug" }, "text", lctx);
      spec.children = [label];
      return spec;
    }

    // icon-box: title + description
    spec.layout = layoutSpec({ direction: "column", gap: 8, paddingTop: props.paddingTop, paddingRight: props.paddingRight, paddingBottom: props.paddingBottom, paddingLeft: props.paddingLeft }, "VERTICAL");
    var ictx = { mode: "VERTICAL", stretch: false };
    var fillW = { widthMode: "fill", heightMode: "hug" };
    spec.children = [
      textNodeSpec(n.name + " title", childData("title", n.id, bp), props, props.text, sizeSpec(fillW, "text", ictx), props.colorToken, true),
      textNodeSpec(n.name + " description", childData("description", n.id, bp), { fontFamily: props.fontFamily, fontWeight: 400, fontSize: Math.max(12, Math.round(px(props.fontSize, 16) * 0.75)), color: props.color }, props.description, sizeSpec(fillW, "text", ictx), null, true),
    ];
    return spec;
  }

  function collectIds(n, out) {
    out.push(n.id);
    (n.children || []).forEach(function (c) { collectIds(c, out); });
  }

  function collectFonts(spec, acc) {
    if (spec.text) acc[spec.text.fontFamily + "|" + spec.text.fontStyle] = { family: spec.text.fontFamily, style: spec.text.fontStyle };
    spec.children.forEach(function (c) { collectFonts(c, acc); });
  }

  function planTokens(tokens, fonts) {
    var out = [];
    Object.keys(tokens || {}).sort().forEach(function (id) {
      var v = tokens[id];
      var name = id.split(".").join("/");
      if (typeof v === "string" && v.charAt(0) === "#") out.push({ id: id, name: name, kind: "COLOR", hex: normHex(v) });
      else if (typeof v === "number") out.push({ id: id, name: name, kind: "FLOAT", value: v });
      else if (v && typeof v === "object") {
        var fam = typeof v.fontFamily === "string" && v.fontFamily ? v.fontFamily : "Inter";
        var style = fontStyleFor(typeof v.fontWeight === "number" ? v.fontWeight : 400);
        fonts[fam + "|" + style] = { family: fam, style: style };
        out.push({ id: id, name: name, kind: "TEXT_STYLE", fontFamily: fam, fontStyle: style, fontSize: px(v.fontSize, 16), lineHeight: px(v.lineHeight, null), letterSpacing: px(v.letterSpacing, 0) });
      }
    });
    return out;
  }

  /** Validates the exchange file and plans the Figma nodes. Returns { ok, error } or { ok, plan }. */
  function planImport(exchange) {
    if (!exchange || typeof exchange !== "object") return { ok: false, error: "The file is not a JSON object." };
    if (exchange.format !== EXCHANGE_FORMAT) return { ok: false, error: "Not a MarsOS export file (format must be " + EXCHANGE_FORMAT + ")." };
    if (exchange.version !== 1) return { ok: false, error: "Unsupported export version " + String(exchange.version) + " (this plugin reads version 1)." };
    if (!exchange.frames || typeof exchange.frames !== "object") return { ok: false, error: "The export file has no frames." };
    var pages = [];
    var fonts = {};
    var x = 0;
    var ids = [];
    if (exchange.frames.desktop) (exchange.frames.desktop.children || []).forEach(function (c) { collectIds(c, ids); });
    for (var i = 0; i < BPS.length; i++) {
      var bp = BPS[i];
      var f = exchange.frames[bp];
      if (!f) return { ok: false, error: "The export file has no " + bp + " frame." };
      var props = f.props || {};
      var width = px(props.width, 1000);
      var page = emptyFrame(f.name || "Page (" + bp + ")", pageFrameData(exchange, bp, ids));
      page.layout = layoutSpec({ direction: "column", gap: 0 }, "VERTICAL");
      page.size = { h: "FIXED", v: "HUG", width: width, height: null, minHeight: null };
      page.fill = { hex: "#ffffff", token: null };
      var pctx = { mode: "VERTICAL", stretch: false };
      page.children = (f.children || []).map(function (c) { return buildNode(c, bp, "", pctx); });
      collectFonts(page, fonts);
      pages.push({ bp: bp, x: x, y: 0, width: width, root: page });
      x += width + PAGE_GAP;
    }
    var tokens = planTokens(exchange.tokens, fonts);
    var fontList = Object.keys(fonts).sort().map(function (k) { return fonts[k]; });
    return {
      ok: true,
      plan: { docId: exchange.docId, exportId: exchange.exportId, baseRevision: exchange.baseRevision, tokens: tokens, fonts: fontList, pages: pages, ids: ids },
    };
  }

  // ================================================================ EDITS (snapshot -> edits file)

  var BLUR_TYPES = ["LAYER_BLUR", "BACKGROUND_BLUR"];
  var CONTAINER_LIKE = { container: true };

  function parseJson(s) {
    if (typeof s !== "string" || s === "") return null;
    try {
      var v = JSON.parse(s);
      return v && typeof v === "object" ? v : null;
    } catch (e) {
      return null;
    }
  }

  function baselineHas(base, key) {
    return base === ADD_ALL || has(base, key);
  }

  /** Writes value into out[key] when it is defined and either the baseline has the key or it differs from the default `def`. */
  function put(out, base, key, value, def) {
    if (value === undefined || value === null) return;
    if (baselineHas(base, key) || (def !== undefined && value !== def)) out[key] = value;
  }

  function sameValue(key, a, b) {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 0.05;
    if (typeof a === "string" && typeof b === "string") return COLOR_KEYS.indexOf(key) >= 0 ? normHex(a) === normHex(b) : a === b;
    return a === b;
  }

  var TOKEN_OWNERS = {
    backgroundToken: ["background"], borderColorToken: ["borderColor"], colorToken: ["color"],
    typographyToken: ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing"],
  };

  /** What Figma could not read back or normalised stays as exported; token hints survive only for unchanged values. */
  function settle(rb, base) {
    if (!base || base === ADD_ALL) return rb;
    var out = {};
    Object.keys(rb).forEach(function (k) { out[k] = rb[k]; });
    Object.keys(base).forEach(function (k) {
      if (/Token$/.test(k)) return;
      if (out[k] === undefined || sameValue(k, out[k], base[k])) out[k] = base[k];
    });
    Object.keys(base).forEach(function (k) {
      if (!/Token$/.test(k) || !has(TOKEN_OWNERS, k)) return;
      var unchanged = TOKEN_OWNERS[k].every(function (o) { return !has(base, o) || sameValue(o, out[o], base[o]); });
      if (unchanged) out[k] = base[k];
    });
    return out;
  }

  function addReject(list, code, value) {
    for (var i = 0; i < list.length; i++) if (list[i].code === code) return;
    list.push(value === undefined ? { code: code } : { code: code, value: value });
  }

  /** Things no Elementor container can express, reported instead of dropped. */
  function detectRejects(sn, list) {
    if (typeof sn.rotation === "number" && Math.abs(sn.rotation) > 0.01) addReject(list, "ROTATION", roundNum(sn.rotation));
    if (sn.layoutPositioning === "ABSOLUTE") addReject(list, "ABSOLUTE_POSITION", true);
    if (typeof sn.opacity === "number" && Math.abs(sn.opacity - 1) > 0.001) addReject(list, "OPACITY", roundNum(sn.opacity));
    if (sn.isMask) addReject(list, "MASK", true);
    var fx = (sn.effects || []).filter(function (e) { return e && e.visible !== false; });
    var blur = fx.filter(function (e) { return BLUR_TYPES.indexOf(e.type) >= 0; });
    var other = fx.filter(function (e) { return BLUR_TYPES.indexOf(e.type) < 0; });
    if (blur.length) addReject(list, "BLUR", blur.map(function (e) { return e.type; }));
    if (other.length) addReject(list, "EFFECTS", other.map(function (e) { return e.type; }));
  }

  function visiblePaints(list) {
    return (list || []).filter(function (p) { return p && p.visible !== false; });
  }

  function readPaint(sn, base, out, rej, imageOk) {
    var fills = visiblePaints(sn.fills);
    var solids = fills.filter(function (p) { return p.type === "SOLID" && p.color; });
    var others = fills.filter(function (p) { return p.type !== "SOLID" && !(imageOk && p.type === "IMAGE"); });
    if (others.length) addReject(rej, "GRADIENT_FILL", others.map(function (p) { return p.type; }));
    if (solids.length > 1) addReject(rej, "MULTI_FILL", solids.length);
    if (solids.length) {
      var top = solids[solids.length - 1];
      put(out, base, "background", colorToHex(top.color, top.opacity), null);
    } else if (!fills.length && has(base, "background")) addReject(rej, "FILL_REMOVED", true);

    var strokes = visiblePaints(sn.strokes);
    var solidStrokes = strokes.filter(function (p) { return p.type === "SOLID" && p.color; });
    if (strokes.length > solidStrokes.length) addReject(rej, "STROKE_UNSUPPORTED", strokes.map(function (p) { return p.type; }));
    if (solidStrokes.length) {
      var s = solidStrokes[solidStrokes.length - 1];
      put(out, base, "borderColor", colorToHex(s.color, s.opacity), null);
      if (typeof sn.strokeWeight === "number") put(out, base, "borderWidth", roundNum(sn.strokeWeight), 0);
      else addReject(rej, "STROKE_UNSUPPORTED", "mixed stroke weight");
    } else if (baselineHas(base, "borderWidth")) put(out, base, "borderWidth", 0, 0);

    if (typeof sn.cornerRadius === "number") put(out, base, "radius", roundNum(sn.cornerRadius), 0);
    else if (sn.cornerRadius === null) addReject(rej, "MIXED_CORNER_RADIUS", true);
  }

  function readSize(sn, base, out, type) {
    var h = has(SIZE_FROM_FIGMA, sn.layoutSizingHorizontal) ? SIZE_FROM_FIGMA[sn.layoutSizingHorizontal] : null;
    var v = has(SIZE_FROM_FIGMA, sn.layoutSizingVertical) ? SIZE_FROM_FIGMA[sn.layoutSizingVertical] : null;
    // a rectangle cannot hug: the plan made it fixed, so "fixed" next to a baseline "hug" is no edit
    var hugH = type === "image" && h === "fixed" && has(base, "widthMode") && base.widthMode === "hug";
    var hugV = type === "image" && v === "fixed" && has(base, "heightMode") && base.heightMode === "hug";
    // the parent's cross-axis stretch made a hugging node fill: that is no edit either
    var cf = sn.pluginData && sn.pluginData.cf;
    if (cf === "h" && h === "fill" && (!has(base, "widthMode") || base.widthMode === "hug")) hugH = true;
    if (cf === "v" && v === "fill" && (!has(base, "heightMode") || base.heightMode === "hug")) hugV = true;
    if (h !== null && !hugH) put(out, base, "widthMode", h);
    if (v !== null && !hugV) put(out, base, "heightMode", v);
    // a size is read when the exported node had one, or when the mode just became "fixed" (or the node is new)
    var wantW = base === ADD_ALL || has(base, "width") || (has(base, "widthMode") && base.widthMode !== "fixed");
    var wantH = base === ADD_ALL || has(base, "height") || (has(base, "heightMode") && base.heightMode !== "fixed");
    if (h === "fixed" && !hugH && wantW && typeof sn.width === "number") put(out, base, "width", roundNum(sn.width), null);
    if (v === "fixed" && !hugV && wantH && typeof sn.height === "number") put(out, base, "height", roundNum(sn.height), null);
  }

  /** Cross-axis stretch: every child that is not fixed on the cross axis fills it. */
  function crossFill(sn) {
    var key = sn.layoutMode === "VERTICAL" ? "layoutSizingHorizontal" : "layoutSizingVertical";
    var kids = (sn.children || []).filter(function (c) { return c.visible !== false && !(c.pluginData && c.pluginData.role) && c.layoutPositioning !== "ABSOLUTE"; });
    var flexible = kids.filter(function (c) { return c[key] !== "FIXED"; });
    return flexible.length > 0 && flexible.every(function (c) { return c[key] === "FILL"; });
  }

  function readLayout(sn, base, out, rej) {
    var lm = sn.layoutMode;
    if (lm === "HORIZONTAL") put(out, base, "direction", "row");
    else if (lm === "VERTICAL") put(out, base, "direction", "column");
    else if (lm === "GRID") addReject(rej, "GRID_LAYOUT", true);
    else addReject(rej, "NO_AUTO_LAYOUT", true);
    if (lm !== "HORIZONTAL" && lm !== "VERTICAL") return;
    if (typeof sn.itemSpacing === "number") put(out, base, "gap", roundNum(sn.itemSpacing), 0);
    put(out, base, "wrap", sn.layoutWrap === "WRAP", false);
    if (has(JUSTIFY_FROM_FIGMA, sn.primaryAxisAlignItems)) put(out, base, "justify", JUSTIFY_FROM_FIGMA[sn.primaryAxisAlignItems], "start");
    else if (sn.primaryAxisAlignItems) addReject(rej, "JUSTIFY_UNSUPPORTED", sn.primaryAxisAlignItems);
    var cai = sn.counterAxisAlignItems;
    if (cai === "MIN") put(out, base, "align", has(base, "align") && base.align === "stretch" && crossFill(sn) ? "stretch" : "start", "start");
    else if (cai === "CENTER") put(out, base, "align", "center", "start");
    else if (cai === "MAX") put(out, base, "align", "end", "start");
    else if (cai === "BASELINE") addReject(rej, "BASELINE_ALIGN", true);
    ["Top", "Right", "Bottom", "Left"].forEach(function (side) {
      var k = "padding" + side;
      if (typeof sn[k] === "number") put(out, base, k, roundNum(sn[k]), 0);
    });
    if (typeof sn.minHeight === "number") put(out, base, "minHeight", roundNum(sn.minHeight), 0);
  }

  function readPadding(sn, base, out) {
    ["Top", "Right", "Bottom", "Left"].forEach(function (side) {
      var k = "padding" + side;
      if (typeof sn[k] === "number") put(out, base, k, roundNum(sn[k]), 0);
    });
  }

  /** Text style of one text node into out[textKey] and the typography keys. */
  function readText(sn, base, out, rej, textKey, withTypography) {
    if (typeof sn.characters === "string") out[textKey] = sn.characters;
    if (!withTypography) return;
    var fs = sn.fontSize;
    if (fs === null || sn.fontName === null) addReject(rej, "MIXED_TEXT_STYLE", true);
    if (typeof fs === "number") put(out, base, "fontSize", roundNum(fs));
    var fn = sn.fontName;
    var pd = sn.pluginData || {};
    if (fn && typeof fn === "object") {
      var substituted = typeof pd.fontSub === "string" && pd.fontSub === fn.family + "|" + fn.style;
      if (!substituted) {
        put(out, base, "fontFamily", fn.family);
        var w = weightFromStyle(fn.style);
        if (w !== null) put(out, base, "fontWeight", w);
      }
    }
    var lh = sn.lineHeight;
    if (lh && lh.unit === "PIXELS" && typeof lh.value === "number") put(out, base, "lineHeight", roundNum(lh.value));
    else if (lh && lh.unit === "PERCENT" && typeof lh.value === "number" && typeof fs === "number") put(out, base, "lineHeight", roundNum((lh.value * fs) / 100));
    var ls = sn.letterSpacing;
    if (ls && ls.unit === "PIXELS" && typeof ls.value === "number") put(out, base, "letterSpacing", roundNum(ls.value));
    else if (ls && ls.unit === "PERCENT" && typeof ls.value === "number" && typeof fs === "number") put(out, base, "letterSpacing", roundNum((ls.value * fs) / 100));
    if (has(ALIGN_FROM_FIGMA, sn.textAlignHorizontal)) put(out, base, "textAlign", ALIGN_FROM_FIGMA[sn.textAlignHorizontal]);
    var solids = visiblePaints(sn.fills).filter(function (p) { return p.type === "SOLID" && p.color; });
    if (solids.length) {
      var top = solids[solids.length - 1];
      put(out, base, "color", colorToHex(top.color, top.opacity));
    } else if (visiblePaints(sn.fills).length) addReject(rej, "GRADIENT_FILL", "text");
  }

  function childByRole(sn, role) {
    var kids = sn.children || [];
    for (var i = 0; i < kids.length; i++) if (kids[i].pluginData && kids[i].pluginData.role === role) return kids[i];
    return null;
  }

  /** Reads the flat props of one MarsOS node from its snapshot. base = props at export (or ADD_ALL for new nodes). */
  function readProps(sn, type, base, rej) {
    var out = {};
    put(out, base, "visible", sn.visible !== false, true);
    detectRejects(sn, rej);
    if (sn.type === "INSTANCE" || sn.type === "COMPONENT") addReject(rej, "INSTANCE", sn.type);

    if (type === "container") {
      readLayout(sn, base, out, rej);
      readPaint(sn, base, out, rej, false);
      readSize(sn, base, out, type);
    } else if (type === "heading" || type === "text") {
      readText(sn, base, out, rej, "text", true);
      readSize(sn, base, out, type);
    } else if (type === "image") {
      readSize(sn, base, out, type);
      if (typeof sn.cornerRadius === "number") put(out, base, "radius", roundNum(sn.cornerRadius), 0);
    } else if (type === "button") {
      readPaint(sn, base, out, rej, false);
      readPadding(sn, base, out);
      readSize(sn, base, out, type);
      var label = childByRole(sn, "label");
      if (label) {
        detectRejects(label, rej);
        readText(label, base, out, rej, "text", true);
      }
    } else if (type === "icon-box") {
      readPaint(sn, base, out, rej, false);
      readPadding(sn, base, out);
      readSize(sn, base, out, type);
      var title = childByRole(sn, "title");
      var desc = childByRole(sn, "description");
      if (title) {
        detectRejects(title, rej);
        readText(title, base, out, rej, "text", true);
      }
      if (desc) {
        detectRejects(desc, rej);
        var d = {};
        readText(desc, base, d, rej, "description", false);
        if (d.description !== undefined) out.description = d.description;
      }
    } else if (type === "spacer") {
      readSize(sn, base, out, type);
    }
    return out;
  }

  function cleanProps(props) {
    var o = {};
    Object.keys(props).forEach(function (k) { if (props[k] !== undefined && props[k] !== null) o[k] = props[k]; });
    return o;
  }

  function addedKind(sn) {
    if (sn.type === "FRAME") return "container";
    if (sn.type === "TEXT") return /^\s*H[1-6]\s*:/i.test(sn.name || "") ? "heading" : "text";
    if (sn.type === "RECTANGLE" && visiblePaints(sn.fills).some(function (p) { return p.type === "IMAGE"; })) return "image";
    return null;
  }

  function unsupportedCode(sn) {
    var map = { VECTOR: "VECTOR", BOOLEAN_OPERATION: "BOOLEAN_OP", STAR: "VECTOR", LINE: "VECTOR", ELLIPSE: "VECTOR", POLYGON: "VECTOR", INSTANCE: "INSTANCE", COMPONENT: "INSTANCE" };
    return has(map, sn.type) ? map[sn.type] : "UNSUPPORTED_NODE";
  }

  function frameBp(sn) {
    var pd = sn.pluginData || {};
    return BPS.indexOf(pd.bp) >= 0 ? pd.bp : null;
  }

  /** Picks one keeper per MarsOS id inside a page frame: the node whose parent is the exported parent, else the first. */
  function chooseKeepers(frame) {
    var seen = {};
    var order = [];
    (function walk(sn, parentMid) {
      (sn.children || []).forEach(function (ch) {
        var pd = ch.pluginData || {};
        if (pd.role) return;
        if (pd.id && pd.id !== PAGE_ID) {
          if (!has(seen, pd.id)) { seen[pd.id] = []; order.push(pd.id); }
          seen[pd.id].push({ sn: ch, parentMid: parentMid });
          if (CONTAINER_LIKE[pd.type] && pd.opq !== "1") walk(ch, pd.id);
        }
      });
    })(frame, "");
    var keep = {};
    order.forEach(function (id) {
      var list = seen[id];
      var pick = list[0];
      for (var i = 0; i < list.length; i++) {
        var par = (list[i].sn.pluginData || {}).par || "";
        if (par === list[i].parentMid) { pick = list[i]; break; }
      }
      keep[pick.sn.figmaId] = true;
    });
    return { keep: keep, ids: order };
  }

  /**
   * Builds the marsos.figma-edits v1 file from snapshots of the three page frames.
   * `pages` are plain snapshots (see main.js snapshotNode); each page root carries the plugin data written by the import.
   * Returns { ok, error } or { ok, edits, report }.
   */
  function buildEdits(pages) {
    var roots = (pages || []).filter(function (p) { return p && p.pluginData && p.pluginData.id === PAGE_ID && frameBp(p); });
    if (!roots.length) return { ok: false, error: "No MarsOS page frame found on this Figma page. Run \"Import into Figma\" first, or select the page that holds the imported frames." };
    var warnings = [];
    var unsupported = [];
    var edits = { format: EDITS_FORMAT, version: 1, docId: "", exportId: "", nodes: [], added: [], removed: [] };
    var first = roots[0].pluginData;
    edits.docId = first.doc || "";
    edits.exportId = first.exp || "";
    roots.forEach(function (r) {
      if (r.pluginData.exp !== edits.exportId || r.pluginData.doc !== edits.docId) warnings.push("Page frame \"" + r.name + "\" belongs to another export (" + r.pluginData.exp + "); it was skipped.");
    });
    roots = roots.filter(function (r) { return r.pluginData.exp === edits.exportId && r.pluginData.doc === edits.docId; });
    roots.sort(function (a, b) { return BPS.indexOf(a.pluginData.bp) - BPS.indexOf(b.pluginData.bp); });
    var seenBp = {};
    var desktopKeepIds = null;
    var desktopRoot = null;
    var stats = { nodes: 0, changed: 0, added: 0, removed: 0 };

    function report(sn, mid, bp, rejects) {
      rejects.forEach(function (r) { unsupported.push({ figmaId: sn.figmaId, marsosId: mid, bp: bp, name: sn.name, code: r.code, value: r.value }); });
    }

    function processKnown(sn, bp, parentMid, index) {
      var pd = sn.pluginData;
      var type = pd.type || "";
      var base = pd.opq === "1" ? null : parseJson(pd.p);
      var rej = [];
      var props;
      if (pd.opq === "1" || !base) {
        props = base || {};
        detectRejects(sn, rej);
      } else {
        props = settle(cleanProps(readProps(sn, type, base, rej)), base);
      }
      var entry = {
        figmaId: sn.figmaId, marsosId: pd.id, bp: bp, hashAtExport: pd.h || "", hashNow: propsHash(props),
        parentMarsosId: parentMid === "" ? null : parentMid, index: index, type: type, props: props, rejects: rej,
      };
      edits.nodes.push(entry);
      stats.nodes++;
      if (entry.hashNow !== entry.hashAtExport) stats.changed++;
      report(sn, pd.id, bp, rej);
    }

    function processAdded(sn, parentMid, parentFigmaId, index) {
      var kind = addedKind(sn);
      if (!kind) {
        unsupported.push({ figmaId: sn.figmaId, marsosId: null, bp: "desktop", name: sn.name, code: unsupportedCode(sn), value: sn.type });
        return;
      }
      var rej = [];
      var props = cleanProps(readProps(sn, kind === "heading" ? "heading" : kind, ADD_ALL, rej));
      var node = { figmaId: sn.figmaId, parentMarsosId: parentMid === "" ? null : parentMid, index: index, kind: kind, props: props };
      if (parentFigmaId) { node.parentMarsosId = null; node.parentFigmaId = parentFigmaId; }
      edits.added.push(node);
      stats.added++;
      report(sn, null, "desktop", rej);
      if (kind === "container") {
        var i = 0;
        (sn.children || []).forEach(function (ch) {
          if (ch.pluginData && ch.pluginData.role) return;
          processAdded(ch, "", sn.figmaId, i);
          i++;
        });
      }
    }

    function walk(frame, bp, keep) {
      (function rec(sn, parentMid) {
        var knownIdx = 0;
        var allIdx = 0;
        (sn.children || []).forEach(function (ch) {
          var pd = ch.pluginData || {};
          if (pd.role) return;
          if (pd.id && pd.id !== PAGE_ID && keep[ch.figmaId]) {
            processKnown(ch, bp, parentMid, knownIdx);
            knownIdx++;
            allIdx++;
            if (CONTAINER_LIKE[pd.type] && pd.opq !== "1") rec(ch, pd.id);
          } else {
            if (bp === "desktop") processAdded(ch, parentMid, "", allIdx);
            else if (!seenBp[bp + ":added"]) {
              seenBp[bp + ":added"] = true;
              warnings.push("New or duplicated nodes in the " + bp + " frame were ignored (structure edits are read from the desktop frame only).");
            }
            allIdx++;
          }
        });
      })(frame, "");
    }

    roots.forEach(function (root) {
      var bp = root.pluginData.bp;
      if (seenBp[bp]) {
        warnings.push("More than one " + bp + " page frame found; only the first was read.");
        return;
      }
      seenBp[bp] = true;
      var k = chooseKeepers(root);
      if (bp === "desktop") { desktopKeepIds = k.ids; desktopRoot = root; }
      walk(root, bp, k.keep);
    });

    BPS.forEach(function (bp) { if (!seenBp[bp]) warnings.push("No " + bp + " page frame found; its values were not read."); });

    if (desktopRoot) {
      var exported = parseJson(desktopRoot.pluginData.ids);
      var ids = Array.isArray(exported) ? exported : null;
      if (!ids) warnings.push("The desktop frame has no id list; deleted nodes cannot be detected.");
      else {
        var present = {};
        (desktopKeepIds || []).forEach(function (id) { present[id] = true; });
        ids.forEach(function (id) { if (!has(present, id)) edits.removed.push(id); });
        stats.removed = edits.removed.length;
      }
    }

    return { ok: true, edits: edits, report: { unsupported: unsupported, warnings: warnings, stats: stats } };
  }

  return {
    NS: NS,
    PAGE_ID: PAGE_ID,
    EXCHANGE_FORMAT: EXCHANGE_FORMAT,
    EDITS_FORMAT: EDITS_FORMAT,
    BREAKPOINTS: BPS,
    normHex: normHex,
    roundNum: roundNum,
    canonicalProps: canonicalProps,
    fnv1a32: fnv1a32,
    propsHash: propsHash,
    hexToColor: hexToColor,
    colorToHex: colorToHex,
    fontStyleFor: fontStyleFor,
    weightFromStyle: weightFromStyle,
    planImport: planImport,
    buildEdits: buildEdits,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = MarsosCore;
