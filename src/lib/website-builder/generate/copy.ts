/**
 * Fixed copy of the generated site, in Thai, English or both. It is generic wording (labels, section titles, calls to
 * action) and never states a fact about the company: anything that would be a fact is a bracketed placeholder.
 */
import type { ProjectLanguage } from "../types";
import type { PageKey } from "./types";

export type Lang = ProjectLanguage;

export function makeCopy(lang: Lang) {
  /** Short text: Thai, English, or "Thai / English". */
  const tt = (th: string, en: string): string => (lang === "th" ? th : lang === "en" ? en : `${th} / ${en}`);
  /** Text for places where only one language fits (SEO fields): Thai unless the site is English only. */
  const one = (th: string, en: string): string => (lang === "en" ? en : th);
  /** A bracketed placeholder the team replaces. */
  const ph = (th: string, en: string): string => `[${tt(th, en)}]`;
  const phOne = (th: string, en: string): string => `[${one(th, en)}]`;

  const pageTitles: Record<PageKey, string> = {
    home: tt("หน้าแรก", "Home"),
    about: tt("เกี่ยวกับเรา", "About us"),
    services: tt("บริการ", "Services"),
    products: tt("สินค้า", "Products"),
    portfolio: tt("ผลงาน", "Portfolio"),
    blog: tt("บทความ", "Blog"),
    faq: tt("คำถามที่พบบ่อย", "FAQ"),
    contact: tt("ติดต่อเรา", "Contact"),
  };
  const pageTitlesOne: Record<PageKey, string> = {
    home: one("หน้าแรก", "Home"),
    about: one("เกี่ยวกับเรา", "About us"),
    services: one("บริการ", "Services"),
    products: one("สินค้า", "Products"),
    portfolio: one("ผลงาน", "Portfolio"),
    blog: one("บทความ", "Blog"),
    faq: one("คำถามที่พบบ่อย", "FAQ"),
    contact: one("ติดต่อเรา", "Contact"),
  };
  const pageSubtitles: Record<PageKey, string> = {
    home: "",
    about: tt("เราเป็นใครและทำอะไร", "Who we are and what we do"),
    services: tt("บริการทั้งหมดของเรา", "All our services"),
    products: tt("เลือกดูสินค้าของเรา", "Browse what we offer"),
    portfolio: tt("ตัวอย่างงานที่ผ่านมา", "Selected work"),
    blog: tt("ข่าวและบทความ", "News and articles"),
    faq: tt("คำตอบสำหรับข้อสงสัยที่พบบ่อย", "Answers to common questions"),
    contact: tt("ติดต่อเราได้ตามช่องทางด้านล่าง", "Reach us through the channels below"),
  };

  return {
    lang,
    tt,
    one,
    ph,
    phOne,
    pageTitles,
    pageTitlesOne,
    pageSubtitles,
    companyName: ph("ชื่อบริษัท", "Company name"),
    heroSummary: ph("คำอธิบายธุรกิจสั้น ๆ 1-2 ประโยค", "A short description of the business, 1-2 sentences"),
    contactBtn: tt("ติดต่อเรา", "Contact us"),
    servicesBtn: tt("ดูบริการของเรา", "See our services"),
    productsBtn: tt("ดูสินค้าของเรา", "Browse our products"),
    inquireBtn: tt("สอบถามรายละเอียด", "Ask for details"),
    featuresHeading: tt("จุดเด่นของเรา", "What we do well"),
    servicesHeading: tt("บริการของเรา", "Our services"),
    productsHeading: tt("สินค้าของเรา", "Our products"),
    aboutHeading: tt("เกี่ยวกับเรา", "About us"),
    audienceLabel: tt("กลุ่มลูกค้า", "Who we serve"),
    aboutPlaceholder: ph("เล่าเรื่องราวของธุรกิจ จุดเริ่มต้น และสิ่งที่ลูกค้าจะได้รับ", "Tell the story of the business: how it started and what customers get"),
    ctaHeading: tt("คุยกับเรา", "Talk to us"),
    ctaBody: tt("มีคำถามหรืออยากรู้รายละเอียดเพิ่ม ส่งข้อความหาเราได้", "Send us a message if you have a question or need details."),
    faqHeading: tt("คำถามที่พบบ่อย", "Frequently asked questions"),
    contactHeading: tt("ช่องทางติดต่อ", "Get in touch"),
    portfolioHeading: tt("ผลงานของเรา", "Our work"),
    blogHeading: tt("บทความล่าสุด", "Latest articles"),
    footerMenu: tt("เมนู", "Menu"),
    contactLabels: {
      phone: tt("โทรศัพท์", "Phone"),
      email: tt("อีเมล", "Email"),
      address: tt("ที่อยู่", "Address"),
      hours: tt("เวลาทำการ", "Opening hours"),
    },
    contactPh: {
      phone: ph("เบอร์โทรศัพท์", "Phone number"),
      email: ph("อีเมล", "Email address"),
      address: ph("ที่อยู่", "Address"),
      hours: ph("วัน-เวลาทำการ", "Opening days and hours"),
    },
    itemPh: (n: number) => ph(`ชื่อรายการ ${n}`, `Item name ${n}`),
    servicePh: (n: number) => ph(`ชื่อบริการ ${n}`, `Service name ${n}`),
    productPh: (n: number) => ph(`ชื่อสินค้า ${n}`, `Product name ${n}`),
    pointPh: (n: number) => ph(`จุดเด่น ${n}`, `Selling point ${n}`),
    pointDescPh: ph("อธิบายจุดเด่นสั้น ๆ", "Describe this point briefly"),
    serviceDescPh: ph("อธิบายบริการนี้ 1-2 ประโยค", "Describe this service in 1-2 sentences"),
    productDescPh: ph("อธิบายสินค้านี้ 1-2 ประโยค", "Describe this product in 1-2 sentences"),
    workPh: (n: number) => ph(`ชื่อผลงาน ${n}`, `Project name ${n}`),
    workDescPh: ph("รายละเอียดผลงานสั้น ๆ", "A short description of the project"),
    postPh: (n: number) => ph(`หัวข้อบทความ ${n}`, `Article title ${n}`),
    postDescPh: ph("บทสรุปบทความสั้น ๆ", "A short summary of the article"),
    faqQuestionPh: (n: number) => ph(`คำถามที่ลูกค้าถามบ่อย ${n}`, `Frequently asked question ${n}`),
    faqAnswerPh: ph("คำตอบ", "Answer"),
    faqExtra: {
      ecommerce: [
        { q: tt("จัดส่งอย่างไร", "How do you ship?"), a: ph("รายละเอียดการจัดส่ง", "Shipping details") },
        { q: tt("คืนหรือเปลี่ยนสินค้าได้หรือไม่", "Can I return or exchange an item?"), a: ph("เงื่อนไขการคืนสินค้า", "Return policy") },
      ],
    },
    seoMissingDesc: phOne("คำอธิบายหน้าเว็บ 1-2 ประโยค ไม่เกิน 155 ตัวอักษร", "Page description, 1-2 sentences, up to 155 characters"),
    seoMissingKeyword: phOne("คีย์เวิร์ดหลัก", "Main keyword"),
    copyright: (name: string) => `© ${name}`,
  };
}

export type Copy = ReturnType<typeof makeCopy>;
