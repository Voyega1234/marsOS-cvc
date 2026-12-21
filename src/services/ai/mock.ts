/**
 * Mock AI output generators — one per job type.
 * Replace callAIProvider() in runner.ts to switch to real APIs.
 * Each function must return data that matches the corresponding *Output type.
 */

import type {
  KeywordOutput, ContentMapOutput, ContentMapEntry,
  OutlineOutput, SeoCheckOutput, ImagePromptOutput, WordPressOutput,
} from "./types";

// ── Helpers ───────────────────────────────────────────────────────────────────

function rand(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ── 1. Keyword Research ───────────────────────────────────────────────────────

export function mockKeywordResearch(seedKeyword: string, language = "th"): KeywordOutput {
  const kw = seedKeyword.trim();
  const prefix = language === "th" ? "" : "";
  return {
    mainKeyword: kw,
    relatedKeywords: [
      `${kw} คืออะไร`,
      `${kw} วิธีสมัคร`,
      `ยื่น${kw}ด้วยตัวเอง`,
      `เอกสารสมัคร${kw}`,
      `ค่าธรรมเนียม${kw}`,
      `${kw} 2567`,
      `${kw} ใช้เวลานานแค่ไหน`,
      `${kw} ถูกปฏิเสธ ทำยังไง`,
    ],
    longTailKeywords: [
      `${kw} สำหรับคนไทย 2567 ฉบับสมบูรณ์`,
      `วิธีสมัคร${kw}ด้วยตัวเองแบบ step by step`,
      `${kw} ต้องใช้เอกสารอะไรบ้าง 2567`,
      `${kw} แตกต่างจาก${kw}ประเภทอื่นยังไง`,
      `ศูนย์ยื่น${kw}ที่ไหนบ้างในกรุงเทพ`,
    ],
    intent: "INFORMATIONAL",
    funnelStage: "TOFU",
    estimatedVolume: rand(800, 12000),
    difficulty: rand(20, 65),
    contentIdeas: [
      `${kw} คืออะไร ครบทุกข้อมูลที่ต้องรู้ก่อนยื่น`,
      `ขั้นตอนยื่น${kw} ด้วยตัวเองแบบละเอียด 2567`,
      `เอกสารที่ต้องใช้ในการยื่น${kw} รายการครบถ้วน`,
      `${kw} ใช้เวลานานแค่ไหน อัปเดตล่าสุด`,
      `ค่าธรรมเนียม${kw} อยู่ที่เท่าไหร่ มีค่าใช้จ่ายอะไรบ้าง`,
    ],
  };
}

// ── 2. Content Map ────────────────────────────────────────────────────────────

export function mockContentMap(keywords: string[], projectName = ""): ContentMapOutput {
  const intents = ["INFORMATIONAL", "COMMERCIAL", "TRANSACTIONAL"] as const;
  const contentTypes = ["blog", "guide", "landing", "faq", "comparison"] as const;

  function makeEntry(kw: string, idx: number): ContentMapEntry {
    const stage = idx % 3 === 0 ? "TOFU" : idx % 3 === 1 ? "MOFU" : "BOFU";
    const intent = intents[idx % 3];
    const type = contentTypes[idx % contentTypes.length];
    return {
      funnelStage: stage,
      intent,
      keyword: kw,
      proposedTitle:
        stage === "TOFU" ? `${kw} คืออะไร? คู่มือฉบับสมบูรณ์ 2567` :
        stage === "MOFU" ? `วิธีเลือก${kw} ที่เหมาะกับคุณ — เปรียบเทียบข้อดีข้อเสีย` :
        `สมัคร${kw} กับ${projectName} — บริการครบจบในที่เดียว`,
      contentType: type,
      wordCountTarget: stage === "TOFU" ? rand(1500, 2500) : stage === "MOFU" ? rand(2000, 3500) : rand(1000, 2000),
      priority: idx + 1,
      notes: stage === "BOFU" ? "High conversion potential — include CTA above the fold" : undefined,
    };
  }

  const all = keywords.map((kw, i) => makeEntry(kw, i));
  return {
    totalArticles: all.length,
    tofu:  all.filter((e) => e.funnelStage === "TOFU"),
    mofu:  all.filter((e) => e.funnelStage === "MOFU"),
    bofu:  all.filter((e) => e.funnelStage === "BOFU"),
  };
}

// ── 3. Outline ────────────────────────────────────────────────────────────────

export function mockOutline(title: string, keyword: string): OutlineOutput {
  const kw = keyword || title;
  return {
    title,
    seoTitle: `${title} | คู่มือครบถ้วน 2567`,
    metaDescription: `อ่าน${title}ฉบับสมบูรณ์ — ครอบคลุมเอกสาร ขั้นตอน ค่าธรรมเนียม และเคล็ดลับจากผู้เชี่ยวชาญ อัปเดตปี 2567`,
    estimatedWordCount: 2800,
    sections: [
      {
        h2: `${kw} คืออะไร`,
        h3s: ["คำนิยามและที่มา", "ประเภทของ" + kw, "ข้อแตกต่างจากประเภทอื่น"],
        keyPoints: ["อธิบายพื้นฐานให้เข้าใจง่าย", "ใส่ตารางเปรียบเทียบ", "ตอบคำถาม 'เหมาะกับใคร'"],
        estimatedWords: 500,
      },
      {
        h2: "เอกสารที่ต้องใช้",
        h3s: ["เอกสารบังคับ (ขาดไม่ได้)", "เอกสารเสริมที่แนะนำ", "เคล็ดลับการจัดเตรียม"],
        keyPoints: ["รายการ checklist", "ตัวอย่างเอกสารที่ถูกปฏิเสธ", "ลิงก์แบบฟอร์มดาวน์โหลด"],
        estimatedWords: 700,
      },
      {
        h2: "ขั้นตอนการยื่น step by step",
        h3s: ["ขั้นตอนที่ 1 — นัดหมาย", "ขั้นตอนที่ 2 — ยื่นเอกสาร", "ขั้นตอนที่ 3 — ชำระค่าธรรมเนียม", "ขั้นตอนที่ 4 — รอผล"],
        keyPoints: ["ภาพ timeline", "เวลาที่ใช้แต่ละขั้นตอน", "จุดที่ผิดพลาดบ่อย"],
        estimatedWords: 800,
      },
      {
        h2: "ค่าธรรมเนียมและระยะเวลา",
        h3s: ["ค่าธรรมเนียมทางการ", "ค่าใช้จ่ายแฝงที่ต้องรู้", "ระยะเวลาพิจารณา"],
        keyPoints: ["ตารางค่าธรรมเนียม", "เปรียบเทียบช่องทาง", "ข้อมูลล่าสุดปี 2567"],
        estimatedWords: 400,
      },
      {
        h2: `FAQ — คำถามที่พบบ่อยเกี่ยวกับ${kw}`,
        h3s: [],
        keyPoints: ["ตอบ 5-7 คำถามยอดนิยม", "ใส่ Schema Markup FAQPage"],
        estimatedWords: 400,
      },
    ],
    faqItems: [
      { question: `${kw} ต้องใช้เอกสารอะไรบ้าง?`, answer: "เอกสารหลักที่ต้องใช้ประกอบด้วย หนังสือเดินทาง (มีอายุ 6 เดือนขึ้นไป) รูปถ่ายตามขนาดที่กำหนด หลักฐานการเงิน และแบบฟอร์มใบสมัคร" },
      { question: `${kw} ใช้เวลานานแค่ไหน?`, answer: "โดยทั่วไปใช้เวลา 15-30 วันทำการ ขึ้นอยู่กับช่วงเวลาและความสมบูรณ์ของเอกสาร" },
      { question: `ยื่น${kw}ด้วยตัวเองได้ไหม?`, answer: "ได้ครับ สามารถยื่นด้วยตัวเองหรือใช้บริการตัวแทนก็ได้ ตัวแทนช่วยประหยัดเวลาและลดความเสี่ยงเอกสารผิดพลาด" },
      { question: `${kw} ถูกปฏิเสธควรทำยังไง?`, answer: "หากถูกปฏิเสธ ควรอ่านหนังสือปฏิเสธให้ละเอียด แก้ไขจุดบกพร่อง และยื่นใหม่พร้อมเอกสารที่ครบถ้วนกว่าเดิม" },
      { question: `ค่าธรรมเนียม${kw} เท่าไหร่ 2567?`, answer: "ค่าธรรมเนียมขึ้นอยู่กับประเภทและช่องทางที่ยื่น กรุณาตรวจสอบอัตราล่าสุดจากเว็บไซต์ทางการ" },
    ],
  };
}

// ── 4. Article HTML (Elementor-ready) ─────────────────────────────────────────

// ── 5. SEO Check ──────────────────────────────────────────────────────────────

export function mockSeoCheck(title: string, keyword: string): SeoCheckOutput {
  const seoScore   = rand(70, 92);
  const aeoScore   = rand(65, 88);
  const convScore  = rand(60, 85);
  const riskLevel: "LOW" | "MEDIUM" | "HIGH" = seoScore >= 80 ? "LOW" : seoScore >= 65 ? "MEDIUM" : "HIGH";

  return {
    seoScore,
    aeoScore,
    conversionScore: convScore,
    riskLevel,
    issues: [
      { severity: "warning",  message: `Meta description ควรอยู่ระหว่าง 150–160 ตัวอักษร (ปัจจุบัน ${rand(90, 145)} ตัวอักษร)` },
      { severity: "info",     message: `Keyword density ของ "${keyword}" อยู่ที่ ${(rand(8, 18) / 10).toFixed(1)}% (เป้าหมาย 1.5–2.5%)` },
      ...(seoScore < 80 ? [{ severity: "warning" as const, message: "ขาด internal links ไปยังบทความที่เกี่ยวข้อง — ควรมีอย่างน้อย 2–3 จุด" }] : []),
      ...(aeoScore < 75 ? [{ severity: "info" as const, message: "เพิ่ม FAQ Section พร้อม Schema Markup เพื่อเพิ่ม AEO score" }] : []),
    ],
    suggestions: [
      "เพิ่ม heading H2 ที่มี keyword หลักอย่างน้อย 1 ตำแหน่ง",
      "ใส่ alt text ของรูปภาพทุกรูปให้มี keyword",
      "เชื่อม internal link ไปยังบทความ MOFU/BOFU ที่เกี่ยวข้อง",
      "ตรวจสอบ Core Web Vitals — LCP ควรน้อยกว่า 2.5 วินาที",
      ...(convScore < 70 ? ["เพิ่ม CTA ที่ชัดเจนและมองเห็นได้ง่ายในครึ่งบนของหน้า"] : []),
    ],
    passed: seoScore >= 70,
  };
}

// ── 6. SEO Metadata ───────────────────────────────────────────────────────────

export function mockSeoMetadata(title: string, keyword: string, brandName = "") {
  const brand = brandName || "Convert Cake";
  return {
    seoTitle: `${title} | ${brand}`,
    metaDescription: `อ่าน${title}ฉบับสมบูรณ์ — เอกสาร ขั้นตอน ค่าธรรมเนียม ครบในที่เดียว อัปเดตปี 2567 โดยผู้เชี่ยวชาญจาก${brand}`,
    faqSchema: JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: `${title} คืออะไร?`,
          acceptedAnswer: { "@type": "Answer", text: "เนื้อหาจะถูกสร้างโดย AI เมื่อเชื่อมต่อ API จริง" },
        },
        {
          "@type": "Question",
          name: `ต้องใช้เอกสารอะไรสำหรับ${keyword}?`,
          acceptedAnswer: { "@type": "Answer", text: "หนังสือเดินทาง รูปถ่าย หลักฐานการเงิน และแบบฟอร์มใบสมัคร" },
        },
      ],
    }),
  };
}

// ── 7. Image Prompt ───────────────────────────────────────────────────────────

export function mockImagePrompt(title: string, brandVoice = ""): ImagePromptOutput {
  return {
    coverPrompt: `Professional Thai visa consultation scene, warm natural office lighting, muted green and white color palette, high resolution photography, relevant to "${title}", trustworthy and friendly atmosphere, no text overlays`,
    altText: `${title} — บริการจาก Convert Cake`,
    negativePrompt: "cartoon, anime, lowres, watermark, text, logo, unrealistic, blurry, dark, dramatic",
    style: "photorealistic, professional, warm, trustworthy",
    aspectRatio: "16:9",
    inlinePrompts: [
      {
        purpose: "step-diagram",
        prompt: `Clean infographic showing step-by-step process for "${title}", numbered steps 1-5, minimal flat design, green and white, Thai language labels, professional`,
      },
      {
        purpose: "document-checklist",
        prompt: `Document checklist illustration for "${title}", organized layout, green checkmarks, clean minimal style, professional business context`,
      },
    ],
  };
}

// ── 8. WordPress Draft ────────────────────────────────────────────────────────

export function mockWordPressDraft(
  title: string,
  slug: string,
  siteUrl: string,
  keyword: string
): WordPressOutput {
  const wpId = rand(1000, 99999);
  return {
    wordpressUrl: `${siteUrl.replace(/\/$/, "")}/?p=${wpId}`,
    wordpressId:  wpId,
    status: "draft",
    slug: slug || title.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""),
    categories: ["วีซ่า", "Travel"],
    tags: [keyword, "วีซ่า", "ท่องเที่ยว", "2567"],
  };
}
