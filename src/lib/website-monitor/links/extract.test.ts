import test from "node:test";
import assert from "node:assert/strict";
import { extractLinks } from "./extract";

const PAGE = "https://example.com/blog/post/";

test("extractLinks resolves links, drops fragments and non-http links, keeps nofollow", () => {
  const html = `<body>
    <a href="/about#team">About</a>
    <a href="mailto:a@b.com">mail</a><a href="tel:123">tel</a><a href="javascript:void(0)">js</a>
    <a href="#top">top</a><a href="">empty</a>
    <a href="https://other.com/x" rel="nofollow">Other</a>
    <a href="../sibling">Sibling</a>
  </body>`;
  const links = extractLinks(html, PAGE);
  assert.deepEqual(
    links.map((l) => l.url),
    ["https://example.com/about", "https://other.com/x", "https://example.com/blog/sibling"],
  );
});

test("extractLinks honours <base href>", () => {
  const html = `<head><base href="https://example.com/docs/"></head><body><a href="intro">Intro</a><a href="/root">Root</a></body>`;
  assert.deepEqual(extractLinks(html, PAGE).map((l) => l.url), ["https://example.com/docs/intro", "https://example.com/root"]);
});

test("extractLinks keeps the first anchor of a repeated URL, trimmed to 80 characters", () => {
  const long = "x".repeat(120);
  const html = `<a href="/a">  First \n  link </a><a href="/a">Second</a><a href="/b">${long}</a>`;
  const links = extractLinks(html, PAGE);
  assert.equal(links.length, 2);
  assert.equal(links[0].anchor, "First link");
  assert.equal(links[1].anchor.length, 80);
});

test("extractLinks uses the alt text of an image link", () => {
  const links = extractLinks(`<a href="/a"><img src="x.png" alt="Logo  image"></a>`, PAGE);
  assert.equal(links[0].anchor, "Logo image");
});

test("extractLinks leaves out traps", () => {
  const html = `<a href="/wp-admin/">a</a><a href="/feed/">f</a><a href="/cart">c</a><a href="/ok">ok</a>`;
  assert.deepEqual(extractLinks(html, PAGE).map((l) => l.url), ["https://example.com/ok"]);
});

test("area comes from the nearest nav/header/footer/main/article ancestor", () => {
  const html = `
    <header><nav><a href="/m1">m1</a></nav></header>
    <main><article><p><a href="/c1">c1</a></p></article><footer><a href="/f-in-main">f2</a></footer></main>
    <div><a href="/p1">p1</a></div>
    <footer><a href="/f1">f1</a></footer>
    <article><header><a href="/title">t</a></header></article>`;
  const by = Object.fromEntries(extractLinks(html, PAGE).map((l) => [l.url.split("/").pop(), l.area]));
  assert.equal(by.m1, "menu");
  assert.equal(by.c1, "content");
  assert.equal(by["f-in-main"], "footer");
  assert.equal(by.p1, "page");
  assert.equal(by.f1, "footer");
  assert.equal(by.title, "menu");
});
