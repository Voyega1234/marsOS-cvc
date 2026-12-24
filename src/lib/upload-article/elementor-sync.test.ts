/**
 * Regression: ติ๊ก Elementor แล้วต้องเป็นเอกสาร Elementor จริง และหน้าเว็บต้องแสดงเวอร์ชันที่เพิ่ง push (mfactors 2026-10-26)
 * Elementor แสดงผลจาก cache ของตัวเอง ซึ่งการเขียน meta ผ่าน REST ไม่ล้าง — ต้องตรวจหน้าเว็บจริง ล้าง cache หรือถอยกลับโหมดปกติ
 * Run: npx tsx src/lib/upload-article/elementor-sync.test.ts
 */
import {
  syncElementorDocument, applyElementorMode, buildElementorData,
  ELEMENTOR_STUCK_WARNING, ELEMENTOR_WRITE_WARNING, ELEMENTOR_NOT_APPLIED_WARNING,
  ELEMENTOR_STALE_WARNING, ELEMENTOR_UNSUPPORTED_WARNING, ELEMENTOR_PLUGIN_STALE_WARNING,
} from './wp-push';

let passed = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`FAILED: ${msg}`);
  passed++;
  console.log(`  ✓ ${msg}`);
}

const OLD_DATA = buildElementorData('<p>เก่า</p>', 'old0000');

/**
 * WordPress ปลอม — เก็บ meta ของโพสต์เดียว, จด request ทุกตัว
 * หน้าเว็บจริง: โหมด builder = แสดง widget จาก cache ของ Elementor (ค้างที่ data เก่าจนกว่าจะล้าง cache)
 */
function fakeWp(opts: {
  meta: Record<string, unknown> | null
  rejectMeta?: string[]
  readFails?: boolean
  /** อ่าน meta ได้แค่ n ครั้งแรก — จำลอง REST ล้มกลางทาง */
  readFailAfter?: number
  /** cache ของ Elementor ค้างที่ data ตอนเริ่ม */
  staleCache?: boolean
  /** cache ค้างที่ data ชุดนี้ (เว็บที่ REST ไม่เปิด meta ของ Elementor) */
  staleCacheData?: string
  /** Elementor ใส่แค่ class elementor-element-<id> ไม่มี data-id */
  classOnly?: boolean
  /** <style> ของหน้ามี selector ของ data ชุดล่าสุด ทั้งที่ HTML ยังเป็น cache เก่า */
  styleHasCurrentIds?: boolean
  /** DELETE /elementor/v1/cache — ok = ล้างได้ */
  cacheClear?: 'ok' | 'denied' | 'no-effect'
  pageUnreachable?: boolean
  plugin?: boolean
}) {
  const meta = opts.meta ? { ...opts.meta } : null;
  let cachedData: unknown = opts.staleCacheData ?? (opts.staleCache ? meta?._elementor_data : null);
  let reads = 0;
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
  const pageUrls: string[] = [];
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url.endsWith('/wp-json/elementor/v1/cache')) {
      if (opts.cacheClear === 'denied' || !opts.cacheClear) return new Response('{}', { status: 403 });
      if (opts.cacheClear === 'ok') cachedData = null;
      return new Response('true', { status: 200 });
    }
    if (url.includes('/convert-cake/')) {
      if (!opts.plugin) return new Response('{}', { status: 404 });
      // ปลั๊กอินจริงเขียนผ่าน update_post_meta — ไม่ติดสิทธิ์ meta ของ REST
      if (meta && body) {
        meta._elementor_edit_mode = body.edit_mode;
        meta._elementor_template_type = body.template_type;
        meta._elementor_data = Buffer.from(String(body.elementor_data_b64), 'base64').toString();
      }
      return new Response('{}', { status: 200 });
    }
    if (method === 'GET') {
      reads++;
      if (opts.readFails || (opts.readFailAfter != null && reads > opts.readFailAfter)) return new Response('{}', { status: 401 });
      return new Response(JSON.stringify(meta ? { meta } : {}), { status: 200 });
    }
    const patch = (body?.meta ?? {}) as Record<string, unknown>;
    if (Object.keys(patch).some((k) => opts.rejectMeta?.includes(k))) return new Response('{}', { status: 403 });
    if (meta) Object.assign(meta, patch);
    return new Response('{}', { status: 200 });
  };
  const pageFetcher = async (url: string): Promise<string | null> => {
    pageUrls.push(url);
    if (opts.pageUnreachable) return null;
    if (meta?._elementor_edit_mode !== 'builder') return '<article><p>post_content</p></article>';
    const idsOf = (data: unknown) => {
      const ids: string[] = [];
      const walk = (els: { id?: string; elements?: unknown[] }[]) => els.forEach((e) => {
        if (e.id) ids.push(e.id);
        walk((e.elements ?? []) as { id?: string; elements?: unknown[] }[]);
      });
      walk(JSON.parse(String(data ?? '[]')));
      return ids;
    };
    const ids = idsOf(cachedData ?? meta._elementor_data);
    const style = opts.styleHasCurrentIds
      ? `<style>${idsOf(meta._elementor_data).map((id) => `.elementor-element.elementor-element-${id}{}`).join('')}</style>`
      : '';
    const el = (id: string) => opts.classOnly
      ? `<div class="elementor-element elementor-element-${id} elementor-widget"></div>`
      : `<div class="elementor-element elementor-element-${id}" data-id="${id}"></div>`;
    return `${style}<div class="elementor">${ids.map(el).join('')}</div>`;
  };
  return { fetcher, pageFetcher, calls, meta, pageUrls };
}

const base = { wpUrl: 'https://example.com', creds: 'x', postId: 5248, isPage: false, html: '<p>ใหม่</p>' };
const live = 'https://example.com/article/';
const widgetOf = (data: unknown) => JSON.parse(String(data))[0].elements[0].elements[0];
// เนื้อหาทุก widget ต่อกัน — บทความถูกแยกเป็น Text Editor หลายตัว
const contentOf = (data: unknown) => (JSON.parse(String(data))[0].elements[0].elements as { settings: { editor?: string; html?: string } }[]).map((w) => w.settings.editor ?? w.settings.html ?? '').join('');
const cacheCalls = (calls: { url: string }[]) => calls.filter((c) => c.url.endsWith('/elementor/v1/cache')).length;

async function main() {
  console.log('buildElementorData');
  {
    const data = JSON.parse(buildElementorData('<p>x</p>', 'abc1234'));
    assert(data[0].settings.layout === 'full_width' && data[0].settings.gap === 'no', 'section เต็มความกว้าง ไม่มีช่องไฟ — หน้าตาเท่าตอนไม่ใช้ Elementor');
    assert(data[0].elements[0].elements[0].id === 'abc1234', 'id ของ widget ใช้เป็นตัวตรวจหน้าเว็บ');
    assert(data[0].elements[0].elements[0].widgetType === 'html', 'widget แรกเป็น HTML widget ตัวตรวจหน้าเว็บเสมอ');
    const ws = data[0].elements[0].elements;
    assert(ws.length === 2 && ws[1].widgetType === 'text-editor' && ws[1].settings.editor === '<p>x</p>', 'ไม่มีตัวครอบ (โหมด clean) = แยกเป็น Text Editor แก้ได้');
    assert(data[0].settings.css_classes === 'mars-article', 'ไม่มีตัวครอบ = section ได้แค่ mars-article');
  }

  console.log('buildElementorData — โหมด clean / ของแปลก');
  {
    const types = (html: string) => (JSON.parse(buildElementorData(html, 'abc1234'))[0].elements[0].elements as { widgetType: string }[]).map((w) => w.widgetType).join(',');
    const editors = (html: string) => (JSON.parse(buildElementorData(html, 'abc1234'))[0].elements[0].elements as { settings: { editor?: string; html?: string } }[]).map((w) => w.settings.editor ?? w.settings.html ?? '');
    const clean = '<p>บทนำ</p><h2>หัวข้อ</h2><p>เนื้อหา <strong>หนา</strong> <a href="https://x.com">ลิงก์</a></p><details class="content-faq"><summary><span>ถาม?</span></summary><p>ตอบ</p></details>';
    assert(types(clean) === 'html,text-editor,text-editor,html', 'โหมด clean: ตัดตาม H2 + FAQ เป็น HTML widget');
    assert(editors(clean)[2].includes('<strong>หนา</strong>') && editors(clean)[2].includes('ลิงก์'), 'ตัวหนา/ลิงก์ยังอยู่ใน Text Editor');
    const stray = '<div class="content-article"><p>a</p></div><p>หลังตัวครอบ</p>';
    assert(editors(stray).join('').includes('หลังตัวครอบ'), 'ข้อความหลังตัวครอบไม่หาย');
    const tail = '<div class="content-article"><p>a</p></div><script type="application/ld+json">{"@type":"FAQPage"}</script>';
    const tailEd = editors(tail);
    assert(types(tail).endsWith(',html') && tailEd[tailEd.length - 1].includes('FAQPage'), 'schema ท้ายบทความอยู่ HTML widget ท้ายสุด ไม่ย้ายขึ้นหัว');
    const faqOpen = '<div class="content-article"><h2>FAQ</h2><div class="content-faq__item"><h3>ถาม?</h3><p>ตอบ</p></div></div>';
    assert(types(faqOpen) === 'html,text-editor', 'FAQ แบบเปิด (div.content-faq__item) = Text Editor แก้ได้');
    const inline = 'ข้อความเปล่า <strong>หนา</strong>';
    assert(editors(inline).join('').includes('ข้อความเปล่า'), 'ข้อความ/inline ที่ไม่มี <p> ไม่หาย');
  }

  console.log('buildElementorData — แยก Text Editor / HTML widget');
  {
    const article = [
      '<script type="application/ld+json">{"@type":"Article"}</script>',
      '<style>.content-article p{margin:0 0 1.2em}</style>',
      '<div class="content-article">',
      '<p>บทนำ\nสองบรรทัด</p>',
      '<div class="content-takeaways"><p class="content-takeaways__title">สรุป</p><ul><li>ก</li></ul></div>',
      '<h2 id="section-1">หัวข้อแรก</h2>',
      '<figure class="content-figure"><img src="https://example.com/a.jpg" alt="a"></figure>',
      '<p>เนื้อหา</p>',
      '<h2 id="section-2">คำถามที่พบบ่อย</h2>',
      '<details class="content-faq"><summary><span class="content-faq__q">ถาม?</span></summary><p>ตอบ</p></details>',
      '<details class="content-faq"><summary><span class="content-faq__q">ถาม 2?</span></summary><p>ตอบ 2</p></details>',
      '<div class="content-cta"><a href="https://example.com">ติดต่อ</a></div>',
      '<h2>สรุป</h2>',
      '<p>จบ</p>',
      '</div>',
    ].join('\n');
    const data = JSON.parse(buildElementorData(article, 'mark123'));
    const section = data[0];
    const ws = section.elements[0].elements as { id: string; widgetType: string; settings: Record<string, string> }[];
    assert(section.settings.css_classes === 'content-article mars-article', 'class ของตัวครอบย้ายไป section — CSS .content-article p ยังจับได้');
    assert(ws[0].id === 'mark123' && ws[0].widgetType === 'html', 'widget แรก = HTML widget id ที่ใช้ตรวจหน้าเว็บ');
    assert(ws[0].settings.html.includes('application/ld+json') && ws[0].settings.html.includes('.content-article p{') && ws[0].settings.html.includes('.mars-article .elementor-widget-wrap{display:block!important}'), 'widget แรกถือ schema + CSS บทความ + CSS กันช่องไฟ Elementor');
    assert(ws.map((w) => w.widgetType).join(',') === 'html,text-editor,text-editor,image,text-editor,text-editor,html,text-editor', 'Text Editor ตัดใหม่ทุก H2 + รูปเป็น Image widget + FAQ/CTA ติดกันเป็น HTML widget เดียว');
    assert(ws[1].settings.editor.startsWith('<p>บทนำ สองบรรทัด</p><div class="content-takeaways">'), 'บทนำ + กล่องสรุปอยู่ Text Editor เดียวกัน');
    assert(ws.filter((w) => w.widgetType === 'text-editor').every((w) => !w.settings.editor.includes('\n')), 'Text Editor ไม่มีขึ้นบรรทัด (wpautop จะแปลงเป็น <br>)');
    assert(ws[5].settings.editor === '<h2 id="section-2">คำถามที่พบบ่อย</h2>', 'หัวข้อ FAQ เป็นข้อความ แก้ได้');
    assert(ws[6].settings.html.includes('<summary>') && ws[6].settings.html.includes('content-cta'), 'details/summary + CTA อยู่ HTML widget — TinyMCE ไม่ตัด <summary>');
    const all = ws.map((w) => w.settings.html ?? w.settings.editor ?? JSON.stringify(w.settings)).join('');
    for (const piece of ['หัวข้อแรก', 'a.jpg', 'ถาม 2?', 'ติดต่อ', 'จบ']) assert(all.includes(piece), `เนื้อหาครบ: ${piece}`);

    const withId = JSON.parse(buildElementorData('<div class="content-article" id="x"><p>a</p></div>', 'abc1234'));
    assert(withId[0].elements[0].elements.length === 1 && withId[0].elements[0].elements[0].widgetType === 'html', 'ตัวครอบมี attribute อื่น = HTML widget ก้อนเดียว');
    const unclosed = JSON.parse(buildElementorData('<div class="content-article"><p>a<p>b</div><p>หลุด', 'abc1234'));
    assert(unclosed[0].elements[0].elements.length === 1, 'HTML ไม่ปิด tag = HTML widget ก้อนเดียว');
    const svg = JSON.parse(buildElementorData('<div class="content-article"><div class="content-highlight"><svg></svg><p>x</p></div></div>', 'abc1234'));
    assert(svg[0].elements[0].elements[1].widgetType === 'html', 'กล่องที่มี svg = HTML widget');
    const styleGt = JSON.parse(buildElementorData('<style>a[title="x>y"]{}</style><div class="content-article"><p>a</p></div>', 'abc1234'));
    assert(styleGt[0].elements[0].elements[1]?.settings.editor === '<p>a</p>', '> ใน <style> ไม่ทำให้แยกผิด');
  }

  console.log('buildElementorData — รูปเป็น Image widget (ทีมย่อ/ขยายได้)');
  {
    type W = { id: string; widgetType: string; settings: Record<string, any> };
    const widgets = (body: string): W[] => JSON.parse(buildElementorData(`<div class="content-article"><p>ก่อน</p>${body}<p>หลัง</p></div>`, 'abc1234'))[0].elements[0].elements;
    const image = (body: string) => widgets(body).find((w) => w.widgetType === 'image');
    const FIG = (img: string, attrs = '') => `<figure class="content-figure"${attrs}>${img}</figure>`;
    const IMG = '<img src="https://example.com/a.jpg?x=1&amp;y=2" alt="รูป &quot;เอ&quot; &amp; บี">';

    const ws = widgets(FIG(IMG));
    assert(ws.map((w) => w.widgetType).join(',') === 'html,text-editor,image,text-editor', 'รูปแยกเป็น Image widget ตรงตำแหน่งเดิม');
    const s = ws[2].settings;
    assert(s.image.url === 'https://example.com/a.jpg?x=1&y=2' && s.image.alt === 'รูป "เอ" & บี', 'URL + alt เป็นตัวอักษรจริง ไม่ใช่ entity');
    assert(s.image_size === 'full' && s.align === 'center' && !s.width, 'ขนาดเต็ม กึ่งกลาง ไม่บังคับความกว้าง');
    assert(s._css_classes === 'content-figure mars-image', 'class ของ figure ตามไปด้วย — CSS มุมโค้งยังจับได้');
    assert(ws[0].settings.html.includes('.mars-article .elementor-widget.mars-image'), 'CSS คืนช่องไฟรอบรูป');

    const half = widgets(FIG('<img src="https://example.com/a.jpg" alt="a" style="display: block; margin-left: auto; margin-right: 0; width: 50%; height: auto;">', ' style="text-align: right;"'));
    const h = half.find((w) => w.widgetType === 'image')!;
    assert(h.settings.width.size === 50 && h.settings.width.unit === '%' && h.settings.align === 'end', 'ขนาด 50% + ชิดขวาที่ตั้งใน editor ของเราตามไป');
    assert(half[0].settings.html.includes(`.mars-article .elementor-element-${h.id} img{width:50%}`), 'CSS สำรองเมื่อไฟล์ CSS ของ Elementor ยังเป็นชุดเก่า');
    assert(image(FIG('<img class="aligncenter" src="https://example.com/a.jpg" alt="a" width="640" height="400">'))?.settings.width?.size === 640, 'ความกว้าง px จาก attribute');

    const linked = image(FIG(`<a href="https://example.com/p?a=1&amp;b=2" target="_blank" rel="noopener nofollow">${IMG}</a><figcaption>คำบรรยาย <em>เอียง</em></figcaption>`))!.settings;
    assert(linked.link_to === 'custom' && linked.link.url === 'https://example.com/p?a=1&b=2' && linked.link.is_external === 'on' && linked.link.nofollow === 'on', 'ลิงก์บนรูปไม่หาย');
    assert(linked.caption_source === 'custom' && linked.caption === 'คำบรรยาย <em>เอียง</em>', 'คำบรรยายไม่หาย');
    assert(image(`<p>${IMG}</p>`)?.settings.image.alt === 'รูป "เอ" & บี', 'รูปเดี่ยวใน <p> (โหมดข้อความ)');
    assert(image(FIG(IMG, ' id="fig-1"'))?.settings._element_id === 'fig-1', 'id ของ figure คงไว้');

    const plain = widgets(`<p>${IMG}</p>`);
    const pid = plain.find((w) => w.widgetType === 'image')!;
    assert(pid.settings.align === 'start' && plain[0].settings.html.includes(`.elementor-element-${pid.id}{text-align:start}`), 'รูปที่ไม่ได้จัดวาง = ชิดซ้ายเหมือนเดิม ไม่กลายเป็นกึ่งกลาง');
    const wide = widgets(FIG('<a href="https://example.com/p"><img src="https://example.com/a.jpg" alt="a" style="width: 50%; height: auto;"></a>'));
    assert(wide[0].settings.html.includes(`.elementor-element-${wide.find((w) => w.widgetType === 'image')!.id} a{display:block}`), 'รูปมีลิงก์ + % คิดจากความกว้างบทความ');
    assert(!!image('<figure class="content-figure content-cover" data-ua-src-cover="1"><img class="aligncenter wp-image-12 size-full" src="https://example.com/a.jpg" alt="a" loading="lazy" srcset="https://example.com/a.jpg 1x"></figure>'), 'รูปปก + คลาสที่ WordPress ใส่เอง = แปลงได้');

    const stays = {
      'คำบรรยายอยู่เหนือรูป': `<figure class="content-figure"><figcaption>บน</figcaption>${IMG}</figure>`,
      'ลิงก์มี title': FIG(`<a href="https://example.com" title="t">${IMG}</a>`),
      'ลิงก์ noreferrer': FIG(`<a href="https://example.com" rel="noreferrer">${IMG}</a>`),
      'รูปมีคลาสเฉพาะของเว็บ': FIG('<img class="shadow-box" src="https://example.com/a.jpg" alt="a">'),
      'ข้อความข้างรูป': `<p>ข้อความ ${IMG}</p>`,
      '2 รูปในกล่องเดียว': FIG(IMG + IMG),
      'รูปลอยให้ข้อความล้อม': FIG('<img src="https://example.com/a.jpg" alt="a" style="float: left;">'),
      'ลิงก์ sponsored': FIG(`<a href="https://example.com" rel="sponsored">${IMG}</a>`),
      'รูป data:': FIG('<img src="data:image/png;base64,AAAA" alt="a">'),
      'style ที่ Image widget เก็บไม่ได้': FIG('<img src="https://example.com/a.jpg" alt="a" style="border: 3px solid red;">'),
    };
    for (const [name, html] of Object.entries(stays)) {
      const all = widgets(html);
      assert(!all.some((w) => w.widgetType === 'image') && all.some((w) => w.settings.editor?.includes(html)), `คงแบบเดิมใน Text Editor: ${name}`);
    }
    const only = JSON.parse(buildElementorData(FIG(IMG), 'abc1234'))[0].elements[0].elements as W[];
    assert(only.length === 2 && only[1].widgetType === 'image', 'บทความที่มีแต่รูป');
  }

  console.log('ไม่ใช้ Elementor + โพสต์ถูกเปิดใน Elementor');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA } });
    const r = await syncElementorDocument({ ...base, useElementor: false, fetcher: wp.fetcher });
    assert(r.supported && !r.warning, 'สลับกลับสำเร็จ ไม่มีคำเตือน');
    assert(wp.meta?._elementor_edit_mode === '', 'ออกจากโหมด builder');
    assert(contentOf(wp.meta?._elementor_data).includes(base.html), 'แทนข้อมูล Elementor เก่าด้วย HTML widget ชุดใหม่');
    assert(wp.calls.some((c) => c.method === 'POST' && c.body && Object.keys(c.body).length === 0), 'แตะโพสต์อีกรอบให้ cache ล้าง');
    assert(wp.calls.every((c) => c.url.startsWith('https://example.com/wp-json/wp/v2/posts/5248')), 'ยิงแค่ endpoint ของโพสต์นี้');
  }

  console.log('ไม่ใช้ Elementor + โพสต์ปกติ');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: '' } });
    const r = await syncElementorDocument({ ...base, useElementor: false, fetcher: wp.fetcher });
    assert(r.supported && !r.warning, 'ไม่มีคำเตือน');
    assert(wp.calls.every((c) => c.method === 'GET'), 'ไม่เขียนอะไรเลย');
  }

  console.log('ไม่ใช้ Elementor + เว็บไม่ยอมให้แก้ meta');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder' }, rejectMeta: ['_elementor_edit_mode', '_elementor_data'] });
    const r = await syncElementorDocument({ ...base, useElementor: false, fetcher: wp.fetcher });
    assert(r.warning === ELEMENTOR_STUCK_WARNING, 'เตือนให้กด "กลับไปใช้ตัวแก้ไข WordPress" เอง');
    const w = fakeWp({ meta: { _elementor_edit_mode: 'builder' }, rejectMeta: ['_elementor_data'] });
    const r2 = await syncElementorDocument({ ...base, useElementor: false, fetcher: w.fetcher });
    assert(r2.warning === ELEMENTOR_WRITE_WARNING && w.meta?._elementor_edit_mode === '', 'data ถูกปฏิเสธ แต่ยังออกจาก builder ได้');
  }

  console.log('เว็บไม่มี Elementor / อ่าน meta ไม่ได้');
  {
    const none = fakeWp({ meta: { footnotes: '' } });
    const r1 = await syncElementorDocument({ ...base, useElementor: false, fetcher: none.fetcher });
    assert(!r1.supported && !r1.warning, 'ไม่มี meta ของ Elementor = ข้าม');
    assert(none.calls.length === 1, 'ไม่เขียนอะไร');
    const denied = fakeWp({ meta: null, readFails: true });
    const r2 = await syncElementorDocument({ ...base, useElementor: true, fetcher: denied.fetcher });
    assert(!r2.supported, 'อ่านไม่ได้ = supported false (ให้ไปใช้ convert-cake plugin)');
  }

  console.log('ใช้ Elementor + โพสต์ใหม่ที่ publish แล้ว');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: '' }, cacheClear: 'ok' });
    const r = await syncElementorDocument({ ...base, useElementor: true, liveUrl: live, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.supported && r.builder === true && !r.warning, 'เป็นเอกสาร Elementor ไม่มีคำเตือน');
    assert(wp.meta?._elementor_edit_mode === 'builder', 'โหมด builder');
    assert(wp.meta?._elementor_template_type === 'wp-post', 'template type = wp-post');
    const widget = widgetOf(wp.meta?._elementor_data);
    assert(widget.widgetType === 'html' && contentOf(wp.meta?._elementor_data).includes(base.html), 'widget แรกเป็นตัวตรวจ + เนื้อหาชุดเดียวกับ content');
    assert(wp.pageUrls[0] === `${live}?mars_v=${widget.id}`, 'เปิดหน้าเว็บจริงพร้อม query กัน page cache');
    assert(cacheCalls(wp.calls) === 0, 'หน้าเว็บถูกแล้ว = ไม่ล้าง cache ทั้งเว็บ');
    const dataIdx = wp.calls.findIndex((c) => (c.body?.meta as Record<string, unknown> | undefined)?._elementor_data);
    const builderIdx = wp.calls.findIndex((c) => (c.body?.meta as Record<string, unknown> | undefined)?._elementor_edit_mode === 'builder');
    assert(dataIdx >= 0 && dataIdx < builderIdx, 'เขียน data ก่อนเปิด builder');
  }

  console.log('ใช้ Elementor + re-push โพสต์ Elementor เดิม (cache ค้าง)');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'ok' });
    const r = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, liveUrl: live, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.builder === true && !r.warning, 'ล้าง cache แล้วหน้าเว็บเป็นเวอร์ชันใหม่');
    assert(cacheCalls(wp.calls) === 1, 'ล้าง cache ของ Elementor 1 ครั้ง');
    assert(wp.pageUrls.length === 2, 'ตรวจหน้าเว็บซ้ำหลังล้าง cache');
    assert(wp.meta?._elementor_edit_mode === 'builder', 'ยังเป็นเอกสาร Elementor');
  }

  console.log('ใช้ Elementor + cache ค้าง ล้างไม่ได้');
  for (const cacheClear of ['denied', 'no-effect'] as const) {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear });
    const r = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, liveUrl: live, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.builder === false && r.warning === ELEMENTOR_STALE_WARNING, `${cacheClear}: เตือนว่าถอยกลับโหมดปกติ`);
    assert(wp.meta?._elementor_edit_mode === '', `${cacheClear}: ออกจาก builder — หน้าเว็บแสดงเวอร์ชันใหม่ ไม่ค้างของเก่า`);
    assert(contentOf(wp.meta?._elementor_data).includes(base.html), `${cacheClear}: data ใหม่ยังอยู่ กด Edit with Elementor ได้เวอร์ชันนี้`);
  }

  console.log('ใช้ Elementor + ถอยกลับไม่ได้');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'denied', rejectMeta: ['_elementor_edit_mode'] });
    const r = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, liveUrl: live, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.warning === ELEMENTOR_STUCK_WARNING, 'ค้าง builder + cache เก่า = เตือน STUCK (ไปลองปลั๊กอินต่อ)');
  }

  console.log('ใช้ Elementor + ตรวจหน้าเว็บไม่ได้');
  {
    const upd = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, cacheClear: 'ok', pageUnreachable: true });
    const r1 = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, liveUrl: live, fetcher: upd.fetcher, pageFetcher: upd.pageFetcher });
    assert(r1.builder === true && !r1.warning && cacheCalls(upd.calls) === 1, 're-push = ล้าง cache ไว้ก่อน');
    const draft = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, cacheClear: 'ok' });
    const r2 = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, fetcher: draft.fetcher, pageFetcher: draft.pageFetcher });
    assert(r2.builder === true && cacheCalls(draft.calls) === 1 && draft.pageUrls.length === 0, 'draft re-push = ไม่เปิดหน้าเว็บ แต่ล้าง cache');
    const fresh = fakeWp({ meta: { _elementor_edit_mode: '' }, cacheClear: 'ok' });
    const r3 = await syncElementorDocument({ ...base, useElementor: true, fetcher: fresh.fetcher, pageFetcher: fresh.pageFetcher });
    assert(r3.builder === true && cacheCalls(fresh.calls) === 0, 'โพสต์ใหม่ draft = ไม่ล้าง cache ทั้งเว็บ');
  }

  console.log('ใช้ Elementor + เว็บไม่ยอมให้เขียน');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: '' }, rejectMeta: ['_elementor_data'] });
    const r = await syncElementorDocument({ ...base, useElementor: true, liveUrl: live, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.warning === ELEMENTOR_NOT_APPLIED_WARNING && wp.meta?._elementor_edit_mode === '', 'data ไม่เข้า = ไม่เปิด builder (หน้าเว็บไม่ว่าง)');
    const was = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, rejectMeta: ['_elementor_data'] });
    const r2 = await syncElementorDocument({ ...base, useElementor: true, liveUrl: live, fetcher: was.fetcher, pageFetcher: was.pageFetcher });
    assert(r2.warning === ELEMENTOR_NOT_APPLIED_WARNING && was.meta?._elementor_edit_mode === '', 'โพสต์ Elementor เดิม + data ไม่เข้า = ออกจาก builder ไม่ค้างของเก่า');
    const noBuilder = fakeWp({ meta: { _elementor_edit_mode: '' }, rejectMeta: ['_elementor_edit_mode'] });
    const r3 = await syncElementorDocument({ ...base, useElementor: true, fetcher: noBuilder.fetcher, pageFetcher: noBuilder.pageFetcher });
    assert(r3.warning === ELEMENTOR_NOT_APPLIED_WARNING, 'เปิด builder ไม่ได้ = เตือน');
  }

  console.log('applyElementorMode — ปลั๊กอิน convert-cake');
  {
    const noRest = fakeWp({ meta: { footnotes: '' }, plugin: true });
    const w1 = await applyElementorMode({ ...base, useElementor: true, yoastMeta: {}, fetcher: noRest.fetcher, pageFetcher: noRest.pageFetcher });
    assert(w1 === undefined && noRest.calls.some((c) => c.url.includes('/convert-cake/v1/elementor-meta')), 'REST ไม่มี = ใช้ปลั๊กอิน');
    const nothing = fakeWp({ meta: { footnotes: '' } });
    const w2 = await applyElementorMode({ ...base, useElementor: true, yoastMeta: {}, fetcher: nothing.fetcher, pageFetcher: nothing.pageFetcher });
    assert(w2 === ELEMENTOR_UNSUPPORTED_WARNING, 'ไม่มีทั้ง REST และปลั๊กอิน = เตือน ไม่เงียบ');
    const ok = fakeWp({ meta: { _elementor_edit_mode: '' }, plugin: true });
    const w3 = await applyElementorMode({ ...base, useElementor: true, liveUrl: live, yoastMeta: {}, fetcher: ok.fetcher, pageFetcher: ok.pageFetcher });
    assert(w3 === undefined && !ok.calls.some((c) => c.url.includes('/convert-cake/')), 'REST สำเร็จ = ไม่เรียกปลั๊กอิน');
    const off = fakeWp({ meta: { footnotes: '' }, plugin: true });
    const w4 = await applyElementorMode({ ...base, useElementor: false, yoastMeta: {}, fetcher: off.fetcher, pageFetcher: off.pageFetcher });
    assert(w4 === undefined && !off.calls.some((c) => c.url.includes('/convert-cake/')), 'ไม่ติ๊ก Elementor = applyElementorMode ไม่เรียกปลั๊กอิน (ไม่ตั้ง builder ให้เอง)');
    const stale = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'denied', plugin: true });
    const w5 = await applyElementorMode({ ...base, useElementor: true, isUpdate: true, liveUrl: live, yoastMeta: {}, fetcher: stale.fetcher, pageFetcher: stale.pageFetcher });
    assert(w5 === ELEMENTOR_STALE_WARNING && !stale.calls.some((c) => c.url.includes('/convert-cake/')), 'ถอยกลับโหมดปกติแล้ว = ไม่ให้ปลั๊กอินเปิด builder ทับ');
  }

  console.log('ตรวจหน้าเว็บ: class แทน data-id / selector ใน <style> ไม่นับ');
  {
    const cls = fakeWp({ meta: { _elementor_edit_mode: '' }, classOnly: true });
    const r1 = await syncElementorDocument({ ...base, useElementor: true, liveUrl: live, fetcher: cls.fetcher, pageFetcher: cls.pageFetcher });
    assert(r1.builder === true && !r1.warning && cacheCalls(cls.calls) === 0, 'Elementor ไม่ใส่ data-id ก็ตรวจจาก class elementor-element-<id> ได้');
    const css = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'denied', styleHasCurrentIds: true });
    const r2 = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, liveUrl: live, fetcher: css.fetcher, pageFetcher: css.pageFetcher });
    assert(r2.warning === ELEMENTOR_STALE_WARNING && css.meta?._elementor_edit_mode === '', 'CSS ใหม่แต่ HTML ยังเก่า = ยังถือว่าค้าง');
  }

  console.log('ใช้ Elementor + re-push draft + ล้าง cache ไม่ได้');
  {
    const wp = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'denied' });
    const r = await syncElementorDocument({ ...base, useElementor: true, isUpdate: true, fetcher: wp.fetcher, pageFetcher: wp.pageFetcher });
    assert(r.warning === ELEMENTOR_STALE_WARNING && wp.meta?._elementor_edit_mode === '', 'ยืนยันไม่ได้ + ล้างไม่ได้ = กลับโหมดปกติ ไม่รอค้างตอน publish');
  }

  console.log('อ่าน meta ไม่ได้กลางทาง');
  {
    const on = fakeWp({ meta: { _elementor_edit_mode: '' }, readFailAfter: 2 });
    const r1 = await syncElementorDocument({ ...base, useElementor: true, liveUrl: live, fetcher: on.fetcher, pageFetcher: on.pageFetcher });
    assert(r1.warning === ELEMENTOR_STUCK_WARNING, 'เปิด builder แล้วอ่านสถานะไม่ได้ = ไม่ถือว่าสำเร็จ');
    const off = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, readFailAfter: 1 });
    const r2 = await syncElementorDocument({ ...base, useElementor: false, fetcher: off.fetcher });
    assert(r2.warning === ELEMENTOR_STUCK_WARNING, 'ไม่ติ๊ก + อ่านสถานะหลังสลับไม่ได้ = เตือน ไม่เงียบ');
  }

  console.log('applyElementorMode — ปลั๊กอินเป็นทางสำรอง');
  {
    const restRefused = fakeWp({ meta: { _elementor_edit_mode: '' }, rejectMeta: ['_elementor_data'], plugin: true });
    const w1 = await applyElementorMode({ ...base, useElementor: true, liveUrl: live, yoastMeta: {}, fetcher: restRefused.fetcher, pageFetcher: restRefused.pageFetcher });
    assert(w1 === undefined && restRefused.meta?._elementor_edit_mode === 'builder', 'REST ไม่รับ data = ปลั๊กอินเขียนแทน เป็นเอกสาร Elementor');
    assert(contentOf(restRefused.meta?._elementor_data).includes(base.html), 'data จากปลั๊กอินเป็น HTML ชุดเดียวกัน');
    const stuck = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'denied', rejectMeta: ['_elementor_edit_mode'], plugin: true });
    const w2 = await applyElementorMode({ ...base, useElementor: true, isUpdate: true, liveUrl: live, yoastMeta: {}, fetcher: stuck.fetcher, pageFetcher: stuck.pageFetcher });
    assert(w2 === ELEMENTOR_STUCK_WARNING, 'ค้าง builder + ปลั๊กอินก็ไม่ช่วย = ยังเตือน STUCK ไม่กลืนคำเตือน');
    const fixed = fakeWp({ meta: { _elementor_edit_mode: 'builder', _elementor_data: OLD_DATA }, staleCache: true, cacheClear: 'ok', rejectMeta: ['_elementor_edit_mode', '_elementor_data'], plugin: true });
    const w3 = await applyElementorMode({ ...base, useElementor: true, isUpdate: true, liveUrl: live, yoastMeta: {}, fetcher: fixed.fetcher, pageFetcher: fixed.pageFetcher });
    assert(w3 === undefined && fixed.meta?._elementor_edit_mode === 'builder', 'ค้าง builder + ปลั๊กอินเขียนชุดใหม่ + ล้าง cache ได้ = สำเร็จ');
    const noRest = fakeWp({ meta: { footnotes: '' }, staleCacheData: OLD_DATA, cacheClear: 'denied', plugin: true });
    const w4 = await applyElementorMode({ ...base, useElementor: true, isUpdate: true, liveUrl: live, yoastMeta: {}, fetcher: noRest.fetcher, pageFetcher: noRest.pageFetcher });
    assert(w4 === ELEMENTOR_PLUGIN_STALE_WARNING, 'REST ไม่มี + ปลั๊กอินเขียนแล้วแต่หน้าเว็บค้าง = เตือนให้ Regenerate');
    const noRestOk = fakeWp({ meta: { footnotes: '' }, plugin: true });
    const w5 = await applyElementorMode({ ...base, useElementor: true, liveUrl: live, yoastMeta: {}, fetcher: noRestOk.fetcher, pageFetcher: noRestOk.pageFetcher });
    assert(w5 === undefined && noRestOk.pageUrls.length === 1, 'REST ไม่มี + ปลั๊กอิน = ตรวจหน้าเว็บด้วย');
  }

  console.log(`\n${passed} passed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
