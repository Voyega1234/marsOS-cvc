/**
 * Edit bridge: the script the preview page embeds in "edit" mode.
 *
 * It runs inside a SAME-ORIGIN iframe and talks to the parent window with postMessage. Messages go out
 * with targetOrigin = location.origin, and the script only accepts incoming messages whose `source` is
 * `window.parent` AND whose `origin` is location.origin.
 *
 * Outgoing (iframe -> parent), every message has `source: "wb-canvas"`:
 *   { type: "ready" }                                  once, when the script has run
 *   { type: "select", id }                             click on a node (innermost [data-wb-id])
 *   { type: "hover", id | null }                       pointer moved onto a node / left the page
 *   { type: "text-edit", id, field, value }            after double-click on a heading, button or text
 *                                                      node, in-place edit (contenteditable, plain text
 *                                                      only) and leaving the field. `field` is the tree
 *                                                      content field: "text" (heading, button) or "html"
 *                                                      (text node: `value` is PLAIN text, the host wraps
 *                                                      and escapes it). Enter commits (heading, button),
 *                                                      Escape cancels and restores the old markup.
 *   { type: "rects", items: [{ id, x, y, width, height }] }
 *                                                      answer to "measure"; document coordinates (scroll
 *                                                      offset included), CSS pixels, DOM order
 *
 * Incoming (parent -> iframe), every message has `source: "wb-editor"`:
 *   { type: "highlight", id | null }                   outline one node (class "wb-highlight"), or clear
 *   { type: "scroll-to", id }                          scroll the node to the middle of the viewport
 *   { type: "measure" }                                reply with a "rects" message
 *   { type: "replace", html, css, links }              swap the document: innerHTML of the .wb-doc root
 *                                                      becomes `html`, the text of style#wb-css becomes
 *                                                      `css`, and every entry of `links` not yet present
 *                                                      is added as <link rel="stylesheet" data-wb-link>,
 *                                                      only when it starts with
 *                                                      https://fonts.googleapis.com/css2? or
 *                                                      https://cdnjs.cloudflare.com/ajax/libs/font-awesome/
 *                                                      (anything else is ignored). Afterwards an edit in
 *                                                      progress is cancelled, the highlight is re-applied
 *                                                      when its node still exists and "rects" is posted.
 *
 * In edit mode every link click is cancelled (capture phase), so navigation never happens.
 * Editable elements carry `data-wb-edit="<field>"`; that attribute exists in edit mode only.
 */
export const EDIT_BRIDGE_SCRIPT: string = String.raw`(function () {
  "use strict";
  if (window.__wbBridge) { return; }
  window.__wbBridge = true;
  var parentWin = window.parent;
  var hovered = null;
  var highlighted = null;
  var highlightedId = null;
  var ALLOWED_LINKS = ["https://fonts.googleapis.com/css2?", "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/"];
  var editing = null;

  function post(msg) {
    msg.source = "wb-canvas";
    try { parentWin.postMessage(msg, location.origin); } catch (err) { /* parent gone */ }
  }

  function nodeOf(target) {
    var t = target;
    while (t && t.nodeType !== 1) { t = t.parentNode; }
    return t && t.closest ? t.closest("[data-wb-id]") : null;
  }

  function byId(id) {
    if (typeof id !== "string") { return null; }
    var all = document.querySelectorAll("[data-wb-id]");
    for (var i = 0; i < all.length; i++) {
      if (all[i].getAttribute("data-wb-id") === id) { return all[i]; }
    }
    return null;
  }

  function cancelLink(e) {
    var a = e.target && e.target.closest ? e.target.closest("a") : null;
    if (a) { e.preventDefault(); }
  }

  document.addEventListener("click", function (e) {
    cancelLink(e);
    if (editing && editing.el.contains(e.target)) { return; }
    var n = nodeOf(e.target);
    if (n) { post({ type: "select", id: n.getAttribute("data-wb-id") }); }
  }, true);
  document.addEventListener("auxclick", cancelLink, true);
  document.addEventListener("submit", function (e) { e.preventDefault(); }, true);

  document.addEventListener("mouseover", function (e) {
    var n = nodeOf(e.target);
    var id = n ? n.getAttribute("data-wb-id") : null;
    if (id !== hovered) { hovered = id; post({ type: "hover", id: id }); }
  }, true);
  document.documentElement.addEventListener("mouseleave", function () {
    if (hovered !== null) { hovered = null; post({ type: "hover", id: null }); }
  });

  function selectAll(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var sel = window.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(range); }
  }

  function finish(cancel) {
    if (!editing) { return; }
    var s = editing;
    editing = null;
    s.el.removeEventListener("blur", s.onBlur);
    s.el.removeEventListener("keydown", s.onKey);
    s.el.removeEventListener("paste", s.onPaste);
    s.el.removeAttribute("contenteditable");
    var value = s.el.textContent || "";
    if (cancel) {
      s.el.innerHTML = s.originalHtml;
      return;
    }
    if (value !== s.originalText) {
      post({ type: "text-edit", id: s.id, field: s.field, value: value });
    }
  }

  function startEdit(el) {
    var host = nodeOf(el);
    if (!host) { return; }
    var field = el.getAttribute("data-wb-edit");
    var s = {
      el: el,
      id: host.getAttribute("data-wb-id"),
      field: field,
      originalHtml: el.innerHTML,
      originalText: el.textContent || ""
    };
    s.onBlur = function () { finish(false); };
    s.onKey = function (e) {
      if (e.key === "Escape") { e.preventDefault(); finish(true); return; }
      if (e.key === "Enter" && field !== "html") { e.preventDefault(); finish(false); }
    };
    s.onPaste = function (e) {
      e.preventDefault();
      var data = e.clipboardData || window.clipboardData;
      var text = data ? data.getData("text") : "";
      document.execCommand("insertText", false, text);
    };
    editing = s;
    el.setAttribute("contenteditable", "plaintext-only");
    if (el.contentEditable !== "plaintext-only") { el.setAttribute("contenteditable", "true"); }
    el.addEventListener("blur", s.onBlur);
    el.addEventListener("keydown", s.onKey);
    el.addEventListener("paste", s.onPaste);
    el.focus();
    selectAll(el);
  }

  document.addEventListener("dblclick", function (e) {
    if (editing) { return; }
    var el = e.target && e.target.closest ? e.target.closest("[data-wb-edit]") : null;
    if (!el) { return; }
    e.preventDefault();
    startEdit(el);
  }, true);

  function postRects() {
    var all = document.querySelectorAll("[data-wb-id]");
    var sx = window.pageXOffset || 0;
    var sy = window.pageYOffset || 0;
    var items = [];
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      items.push({
        id: all[i].getAttribute("data-wb-id"),
        x: Math.round((r.left + sx) * 100) / 100,
        y: Math.round((r.top + sy) * 100) / 100,
        width: Math.round(r.width * 100) / 100,
        height: Math.round(r.height * 100) / 100
      });
    }
    post({ type: "rects", items: items });
  }

  function setHighlight(id) {
    if (highlighted) { highlighted.classList.remove("wb-highlight"); highlighted = null; }
    highlightedId = id === null || id === undefined ? null : id;
    var h = highlightedId === null ? null : byId(highlightedId);
    if (h) { h.classList.add("wb-highlight"); highlighted = h; }
  }

  function linkAllowed(href) {
    if (typeof href !== "string") { return false; }
    for (var i = 0; i < ALLOWED_LINKS.length; i++) {
      if (href.indexOf(ALLOWED_LINKS[i]) === 0) { return true; }
    }
    return false;
  }

  function hasLink(href) {
    var existing = document.querySelectorAll("link[data-wb-link]");
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].getAttribute("href") === href) { return true; }
    }
    return false;
  }

  function replaceDoc(d) {
    if (typeof d.html !== "string" || typeof d.css !== "string") { return; }
    var root = document.querySelector(".wb-doc");
    if (!root) { return; }
    finish(true);
    root.innerHTML = d.html;
    var styleEl = document.getElementById("wb-css");
    if (styleEl) { styleEl.textContent = d.css; }
    var links = Array.isArray(d.links) ? d.links : [];
    for (var i = 0; i < links.length; i++) {
      var href = links[i];
      if (!linkAllowed(href) || hasLink(href)) { continue; }
      var l = document.createElement("link");
      l.setAttribute("rel", "stylesheet");
      l.setAttribute("data-wb-link", "");
      l.setAttribute("href", href);
      document.head.appendChild(l);
    }
    highlighted = null;
    setHighlight(highlightedId);
    postRects();
  }

  window.addEventListener("message", function (e) {
    if (e.source !== parentWin || e.origin !== location.origin) { return; }
    var d = e.data;
    if (!d || typeof d !== "object" || d.source !== "wb-editor") { return; }
    if (d.type === "highlight") {
      setHighlight(d.id);
    } else if (d.type === "scroll-to") {
      var t = byId(d.id);
      if (t && t.scrollIntoView) { t.scrollIntoView({ block: "center", behavior: "smooth" }); }
    } else if (d.type === "measure") {
      postRects();
    } else if (d.type === "replace") {
      replaceDoc(d);
    }
  });

  post({ type: "ready" });
})();`;

/** Edit-mode only styles: selection outline, empty-container drop target, editable cursor. */
export const EDIT_STYLE: string =
  ".wb-highlight{outline:2px solid #2563EB;outline-offset:-2px}" +
  "[data-wb-edit]{cursor:text}" +
  "[data-wb-edit][contenteditable]{outline:2px dashed #2563EB;outline-offset:2px;min-width:1ch}" +
  ".e-con-inner:empty,.e-con-full:empty{min-height:48px}";
