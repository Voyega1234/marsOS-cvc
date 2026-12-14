/**
 * Website Monitor, site audit: the usual cause of each rule, in plain Thai ("สาเหตุ").
 * One sentence per rule id of AUDIT_RULES: how a site normally gets into this state. The scan sees the symptom, not
 * the history of the site, so the wording says what usually causes it and never claims more.
 * No server imports, safe for client components. `fix` (audit-types.ts) and the guide (audit-guide.ts) say what to do.
 */

export const AUDIT_CAUSE: Record<string, string> = {
  // Errors.
  page_404: "หน้านี้ถูกลบหรือเปลี่ยน URL แล้วไม่ได้ทำ redirect แต่ยังมีลิงก์หรือ sitemap ชี้มาอยู่",
  page_4xx: "เซิร์ฟเวอร์ปฏิเสธคำขอ มักเกิดจากหน้าต้อง login ถูกจำกัดสิทธิ์ หรือถูกระบบป้องกันของเว็บบล็อก",
  page_5xx: "โค้ดของเว็บ ปลั๊กอิน หรือฐานข้อมูลทำงานผิดพลาดตอนสร้างหน้านี้ หรือเซิร์ฟเวอร์รับภาระไม่ไหว",
  page_timeout: "เซิร์ฟเวอร์ตอบช้าเกินเวลาที่รอ หรือเชื่อมต่อไม่ได้ในช่วงที่สแกน",
  links_to_broken: "ลิงก์ในหน้านี้ชี้ไป URL ที่ถูกลบ เปลี่ยนที่อยู่ หรือพิมพ์ผิด",
  broken_image: "ไฟล์รูปถูกลบหรือย้ายที่ แต่หน้านี้ยังเรียกที่อยู่เดิม",
  broken_css_js: "ธีมหรือปลั๊กอินเรียกไฟล์ CSS / JavaScript ที่ถูกลบ ย้ายที่ หรือเปลี่ยนชื่อหลังอัปเดต",
  file_broken: "ไฟล์นี้ถูกลบหรือย้ายที่จากเซิร์ฟเวอร์ แต่ยังมีหน้าที่เรียกใช้อยู่",
  title_missing: "แม่แบบของหน้านี้ไม่ได้ใส่แท็ก title หรือช่อง SEO title ถูกปล่อยว่าง",
  noindex_in_sitemap: "หน้าถูกตั้ง noindex แต่ปลั๊กอินที่สร้าง sitemap ยังใส่หน้านี้ไว้ สองค่านี้ขัดกัน",
  sitemap_3xx: "URL ของหน้าเปลี่ยนแล้ว แต่ sitemap ยังเก็บ URL เดิมที่ redirect ต่อ",
  sitemap_broken: "หน้าถูกลบหรือเปิดไม่ได้แล้ว แต่ sitemap ยังไม่ถูกสร้างใหม่ จึงยังมี URL นี้อยู่",
  canonical_broken: "แท็ก canonical ถูกตั้งไว้กับ URL ที่ถูกลบหรือพิมพ์ผิด",
  canonical_redirect: "URL ปลายทางของ canonical ถูกเปลี่ยนที่อยู่ไปแล้ว แต่ canonical ยังชี้ URL เดิม",
  redirect_broken: "กฎ redirect ส่งต่อไป URL ที่ถูกลบหรือไม่มีอยู่จริง",
  redirect_loop: "กฎ redirect หลายข้อส่งต่อกันเป็นวง หรือซ้อนกันหลายชั้นจากการย้าย URL หลายรอบ",
  hreflang_no_return: "หน้านี้ประกาศหน้าภาษาอื่นไว้ แต่หน้าภาษานั้นไม่ได้ใส่ hreflang ชี้กลับมา",
  // Warnings.
  links_to_redirect: "ลิงก์ในหน้านี้ยังใช้ URL เดิมของหน้าที่ย้ายที่อยู่ไปแล้ว",
  orphan_page: "หน้านี้ถูกสร้างและอยู่ใน sitemap แต่ไม่มีเมนูหรือหน้าไหนในเว็บลิงก์มาหา",
  description_missing: "ช่อง meta description ของหน้านี้ไม่ได้กรอก และธีมไม่ได้สร้างให้อัตโนมัติ",
  h1_missing: "แม่แบบของหน้าไม่ได้ใช้แท็ก H1 กับหัวข้อหลัก หรือหัวข้อถูกทำเป็นรูปภาพ",
  title_duplicate: "หลายหน้าใช้ title เดียวกัน มักเกิดจากแม่แบบ หน้าแบ่งหน้า (pagination) หรือการคัดลอกหน้า",
  description_duplicate: "หลายหน้าใช้ meta description เดียวกัน มักเกิดจากค่าเริ่มต้นของแม่แบบหรือการคัดลอกหน้า",
  title_too_long: "title ถูกเขียนยาว หรือระบบต่อชื่อเว็บและหมวดหมู่ท้าย title อัตโนมัติ",
  description_too_long: "meta description ถูกเขียนยาว หรือระบบดึงย่อหน้าแรกของเนื้อหามาใช้ทั้งก้อน",
  image_no_alt: "รูปถูกอัปโหลดโดยไม่ได้กรอกข้อความ alt",
  mixed_content: "ที่อยู่ไฟล์หรือลิงก์ในเนื้อหายังเป็น http มักค้างมาจากก่อนเว็บย้ายเป็น https",
  og_url_mismatch: "ค่า og:url กับ canonical ถูกตั้งจากคนละที่ (ธีมกับปลั๊กอิน SEO) จึงได้ URL ไม่ตรงกัน",
  hreflang_self_missing: "ชุด hreflang ของหน้านี้ใส่แต่ภาษาอื่น ไม่ได้ใส่ภาษาของหน้าตัวเอง",
  noindex_page: "หน้านี้ถูกตั้ง noindex ในปลั๊กอิน SEO ธีม หรือ header ของเซิร์ฟเวอร์",
  nofollow_page: "meta robots ของหน้านี้ถูกตั้ง nofollow ในปลั๊กอิน SEO หรือธีม",
  slow_page: "เซิร์ฟเวอร์ใช้เวลาสร้างหน้านาน มักเกิดจากไม่มี cache ปลั๊กอินหนัก หรือโฮสติ้งช้า",
  h1_duplicate: "หลายหน้าใช้หัวข้อ H1 เดียวกัน มักเกิดจากแม่แบบหรือการคัดลอกหน้า",
  thin_content: "หน้านี้มีข้อความน้อย มักเป็นหน้าหมวดหมู่ หน้าแท็ก หรือหน้าที่ยังเขียนไม่เสร็จ",
  // Notices.
  redirect_3xx: "URL นี้ถูกตั้งให้ส่งต่อไป URL อื่น จากการย้ายหน้าหรือกฎของเว็บ (เช่น http ไป https)",
  redirect_chain: "URL ถูกย้ายหลายรอบ แต่ละรอบเพิ่มกฎ redirect ซ้อนกันโดยไม่ได้รวมเป็นทอดเดียว",
  h1_multiple: "แม่แบบใช้แท็ก H1 กับหลายส่วนของหน้า เช่น โลโก้ ชื่อเว็บ และหัวข้อเนื้อหา",
  noindex_follow: "หน้านี้ถูกตั้งไม่ให้ติด Google แต่ยังให้ตามลิงก์ในหน้าได้ มักเป็นการตั้งใจ",
  noindex_nofollow: "หน้านี้ถูกตั้งทั้งไม่ให้ติด Google และไม่ให้ตามลิงก์ในหน้า มักเป็นการตั้งใจ",
  title_too_short: "title ใช้แค่ชื่อหน้าสั้น ๆ ไม่ได้ใส่คำอธิบายหรือคำค้นหลัก",
  description_too_short: "meta description ถูกเขียนสั้น หรือเป็นค่าเริ่มต้นที่ระบบสร้างให้",
  canonical_missing: "แม่แบบหรือปลั๊กอิน SEO ของหน้านี้ไม่ได้ใส่แท็ก canonical",
  og_tags_missing: "ธีมหรือปลั๊กอิน SEO ไม่ได้ใส่แท็ก Open Graph ให้หน้านี้",
};

/** The cause of a rule, or null for a rule this code does not know. */
export function auditCauseOf(rule: string): string | null {
  return Object.prototype.hasOwnProperty.call(AUDIT_CAUSE, rule) ? AUDIT_CAUSE[rule] : null;
}
