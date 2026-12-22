// Module registry: the one hand-written file of the module map.
//
// Every tracked file under src/ belongs to exactly one entry below. The rest of the map
// (what each module imports, which tables, env keys and packages it needs, who depends on it)
// is read from the code by build.mjs, so it cannot drift from what the code does.
//
// Path rules:
//   "src/lib/seeding"          the folder and everything in it (or that exact file)
//   "src/lib/ce-*"             every path that starts with src/lib/ce-
// When two rules match a file, the longer rule wins. A file that no rule matches is placed by
// its importers: one importing module -> that module, several -> shared-misc, none -> unreferenced.
//
// After editing this file run:  node scripts/modules/build.mjs

const A = 'src/app/(app)/'
const API = 'src/app/api/'
const C = 'src/components/'
const L = 'src/lib/'

export const KINDS = {
  sidebar: 'เมนูหลักใน sidebar',
  studio: 'กลุ่ม Studio ใน sidebar',
  admin: 'เมนูผู้ดูแลระบบ',
  other: 'ไม่อยู่ใน sidebar',
  shared: 'ของกลางที่หลาย module ใช้ร่วม',
}

export const MODULES = [
  // ── Sidebar ────────────────────────────────────────────────────────────────
  {
    slug: 'news-update',
    title: 'News & Update',
    kind: 'sidebar',
    route: '/morning-brief',
    about: 'หน้าแรกหลัง login: ข่าว SEO และสรุปงานประจำวัน หน้า / และ /dashboard เด้งมาที่นี่',
    paths: [A + 'morning-brief', API + 'morning-brief', API + 'mars', L + 'marsNews*', L + 'mock-data/morning-brief.ts'],
  },
  {
    slug: 'seo-sme',
    title: 'SEO SME',
    kind: 'sidebar',
    route: '/projects',
    about:
      'งานบทความ SEO ต่อโปรเจกต์: keyword, content map, เขียนบทความด้วย AI, รีวิว, push ขึ้นเว็บ รวมหน้าภาพรวมบทความ /articles /calendar /review',
    paths: [
      A + 'projects', A + 'articles', A + 'calendar', A + 'review', 'src/app/share/[id]',
      API + 'projects', API + 'articles', API + 'article', API + 'ai', API + 'keywords', API + 'push',
      API + 'scheduler', API + 'seo-tasks', API + 'competitor-gap', API + 'dataforseo', API + 'refresh',
      API + 'rank', API + 'wordpress', API + 'reviews', API + 'keyword-guard',
      C + 'projects', C + 'articles', C + 'calendar', C + 'review', C + 'refresh', C + 'simple',
      L + 'sme-articles', L + 'competitor-gap', L + 'project-*', L + 'seo-*', L + 'article-overview*',
      L + 'legacy-writer*', 'src/services/ai',
    ],
    notes: [
      'หน้า /articles /calendar /review รวมบทความของ SEO SME, Upload Article และ PBN ไว้ด้วยกัน จึงเรียกโค้ดของ module เหล่านั้น',
      'ตารางหลัก (Project, Article, Keyword ...) อยู่ใน prisma/schema.prisma ไม่มีไฟล์ SQL แยก',
    ],
  },
  {
    slug: 'mars-report',
    title: 'Mars Report',
    kind: 'sidebar',
    route: '/mars-report',
    about: 'แชตทำรายงานจากข้อมูลของ module อื่น (@แหล่งข้อมูล) แล้วส่งออกเป็น PDF, PPTX, DOCX และอื่น ๆ',
    paths: [A + 'mars-report', API + 'mars-report', C + 'mars-report', L + 'mars-report'],
    notes: ['อ่านข้อมูลจากหลาย module จึงพึ่ง module อื่นมากที่สุด เอาไปใช้เดี่ยว ๆ ไม่ได้ถ้าไม่มี module ต้นทาง'],
  },
  {
    slug: 'upload-article',
    title: 'Upload Article',
    kind: 'sidebar',
    route: '/upload-article',
    about: 'นำบทความเข้า (ไฟล์, outline, แปลภาษา) จัดสไตล์ตามเว็บลูกค้า แล้ว push ไป WordPress, Wix, Webflow, Shopify พร้อมรายงาน GSC',
    paths: [A + 'upload-article', API + 'upload-article', API + 'font-proxy', C + 'upload-article', L + 'upload-article'],
    notes: ['ใช้ตาราง UploadClient / UploadArticle ใน prisma/schema.prisma'],
  },
  {
    slug: 'pbn-backlinks',
    title: 'PBN Backlinks',
    kind: 'sidebar',
    route: '/pbn-backlinks',
    about: 'เขียนและ push บทความ backlink ไปเครือข่ายเว็บ PBN ผ่าน GitHub พร้อมแท็บ Monitor',
    paths: [A + 'pbn-backlinks', API + 'pbn-backlinks', C + 'upload-article/pbn', L + 'upload-article/pbn*'],
    notes: ['สร้างบนโค้ดของ Upload Article: ไฟล์ของ PBN อยู่ใต้โฟลเดอร์ upload-article และใช้ editor กับ push ร่วมกัน'],
  },
  {
    slug: 'backlink-management',
    title: 'Backlink Management',
    kind: 'sidebar',
    route: '/backlink-management',
    about: 'คำขอซื้อ backlink, คลัง vendor, โควต้าและงบจาก Google Sheet, ส่งงานเข้า Asana',
    paths: [A + 'backlink-management', API + 'backlink-management', C + 'backlink-management', L + 'backlink-management'],
    sql: ['add-blm-'],
    notes: ['ไฟล์ add-blm-compliance-tables.sql สร้างตารางของ Compliance Checker ด้วย'],
  },
  {
    slug: 'compliance',
    title: 'Compliance Checker',
    kind: 'sidebar',
    route: '/compliance',
    about: 'ตรวจบทความกับกฎหมาย/กฎแบรนด์/คำสะกด ให้คะแนน และส่งออก .docx แบบ tracked changes',
    paths: [A + 'compliance', API + 'compliance', C + 'compliance', L + 'compliance'],
    sql: ['add-compliance-', 'add-blm-compliance-'],
  },
  {
    slug: 'brand-radar',
    title: 'Brand Radar',
    kind: 'sidebar',
    route: '/brand-radar',
    about: 'ถาม AI หลายเจ้าตาม prompt ที่ตั้งไว้ แล้ววัดว่าแบรนด์ถูกพูดถึงและถูกอ้างอิงแค่ไหน',
    paths: [A + 'brand-radar', API + 'brand-radar', C + 'brand-radar', L + 'brand-radar'],
    sql: ['add-brand-radar-'],
    notes: ['เปิดหน้านี้ในเครื่องอาจเริ่มสแกนจริงและเสียเงิน ถ้า schedule ของโปรไฟล์ไม่ใช่ manual'],
  },
  {
    slug: 'seeding',
    title: 'Seeding',
    kind: 'sidebar',
    route: '/seeding',
    about: 'หากระทู้และโพสต์ที่ควรไปตอบ แล้วให้ AI ร่างคำตอบและรูปสำหรับงาน seeding',
    paths: [A + 'seeding', API + 'seeding', C + 'seeding', L + 'seeding'],
    sql: ['add-seeding-'],
    scripts: ['scripts/sd-'],
  },
  {
    slug: 'line-tracking',
    title: 'LINE Tracking',
    kind: 'sidebar',
    route: '/line-tracking',
    about: 'ติดตามคลิกโฆษณาไปจนถึงการแอด LINE และสถานะ lead ส่ง conversion กลับแพลตฟอร์มโฆษณา มี embed.js สำหรับเว็บลูกค้า',
    paths: [
      A + 'line-tracking', 'src/app/line', 'src/app/liff', 'src/app/go', 'src/app/t', 'src/app/s', 'src/app/embed.js',
      API + 'line-tracking', API + 'liff', API + 'track', API + 'conversions', API + 'webhooks/line',
      C + 'line-tracking', L + 'line-tracking',
    ],
    sql: ['add-line-tracking-'],
    notes: [
      'ใช้ schema ของตัวเองใน Postgres ชื่อ line_tracking แยกจาก plans_seo_pipeline',
      '/embed.js, /go, /t, /s, /line, /liff เป็นทางเข้าสาธารณะที่เว็บลูกค้าเรียก เปลี่ยน URL แล้วของที่ติดตั้งไปแล้วจะหยุดทำงาน',
    ],
  },
  {
    slug: 'keyword-research',
    title: 'Keyword Research',
    kind: 'sidebar',
    route: '/keyword-research',
    about: 'หา keyword แบบ standalone ด้วยตัวขยายคำ (wordgod), DataForSEO, Google Keyword Planner และ intent skill',
    paths: [A + 'keyword-research', API + 'wordgod', API + 'wordgod-v2', C + 'keyword-research', L + 'wordgod', L + 'skills', L + 'keyword-guard'],
    notes: ['SEO SME ใช้ตัวขยายคำชุดเดียวกัน แก้ lib/wordgod ต้องเช็คทั้งสอง module'],
  },
  {
    slug: 'local-seo',
    title: 'Local SEO',
    kind: 'sidebar',
    route: '/local-seo',
    about: 'วัดอันดับบน Google Maps แบบ geo-grid ต่อสาขา พร้อมคู่แข่ง',
    paths: [A + 'local-seo', API + 'local-seo', C + 'local-seo', L + 'local-seo'],
    sql: ['add-local-seo-'],
    scripts: ['scripts/ls-'],
  },
  {
    slug: 'website-monitor',
    title: 'Website Monitor',
    kind: 'sidebar',
    route: '/website-monitor',
    about: 'ตรวจ uptime, ลิงก์เสีย, Site Audit และ Crawler แจ้งเตือนผ่าน Slack',
    paths: [A + 'website-monitor', API + 'website-monitor', C + 'website-monitor', L + 'website-monitor'],
    sql: ['add-website-monitor-'],
    scripts: ['scripts/wm-'],
  },
  {
    slug: 'website-builder',
    title: 'Website Builder',
    kind: 'sidebar',
    route: '/website-builder',
    about: 'สร้างเว็บด้วย AI จาก brief หรือรูปตัวอย่าง มีคลัง design, รีวิวกับลูกค้าผ่านลิงก์แชร์ และส่งมอบไป WordPress',
    paths: [A + 'website-builder', API + 'website-builder', 'src/app/share/wb', C + 'website-builder', L + 'website-builder'],
    sql: ['add-website-builder-', 'add-wb-'],
    scripts: ['scripts/wb-'],
  },

  // ── Studio ─────────────────────────────────────────────────────────────────
  {
    slug: 'content-engine',
    title: 'Content Engine',
    kind: 'studio',
    route: '/content-engine',
    about: 'ที่เก็บ prompt, Business Skill, ข้อจำกัด, Validator Pack และ AI model ต่อ scope ทุกจุดที่เขียนบทความอ่านค่าจากที่นี่',
    paths: [
      A + 'content-engine', A + 'settings/content-engine', A + 'prompts', API + 'prompts', API + 'content-engine',
      C + 'settings/content-engine', C + 'prompts', C + 'professional/PromptLibraryClient.tsx',
      L + 'ce-*', L + 'content-engine-resolve*', L + 'context-business-skill*', L + 'business-skill-scan*',
      L + 'restriction-*', L + 'article-human-voice-skill*', L + 'article-intent-skill*', L + 'intent-classify*',
      L + 'default-prompts*', 'src/services/prompts',
    ],
    notes: ['prompt มาจากฐานข้อมูลเท่านั้น ไม่มี fallback ในโค้ด และ scope ไม่ใช้ค่าร่วมกัน'],
  },
  {
    slug: 'content-studio',
    title: 'Content Studio',
    kind: 'studio',
    route: '/content-studio',
    about: 'ตั้งค่าหน้าตาบทความ (ธีม, รูป, CTA, Author) ที่ SEO SME ใช้ตอนเขียนและ push',
    paths: [A + 'content-studio', API + 'content-studio', API + 'studio', C + 'content-studio', L + 'article-settings*'],
  },
  {
    slug: 'image-studio',
    title: 'Image Studio',
    kind: 'studio',
    route: '/image-studio',
    about: 'สร้างรูปปกและรูปประกอบด้วย AI',
    paths: [A + 'image-studio', API + 'image-studio', C + 'image-studio'],
  },

  // ── Admin ──────────────────────────────────────────────────────────────────
  {
    slug: 'ai-cost',
    title: 'AI Cost',
    kind: 'admin',
    route: '/settings/ai-cost',
    about: 'ต้นทุน AI ของทั้งระบบ แยกตาม module และผู้ใช้ อ่านจากบันทึกที่ logAIJob เขียน',
    paths: [A + 'settings/ai-cost', A + 'ai-jobs', C + 'ai-cost', C + 'professional/AIJobsClient.tsx', L + 'ai-cost-*', L + 'ai-jobs-view*'],
    notes: ['route ใดเรียก AI ต้องเรียก logAIJob เอง ไม่อย่างนั้นต้นทุนจะไม่ขึ้นหน้านี้'],
  },
  {
    slug: 'activity-logs',
    title: 'Activity Logs',
    kind: 'admin',
    route: '/activity-logs',
    about: 'บันทึกการใช้งานของผู้ใช้ทุกคน (เรียก API, เปิดหน้า, login/logout)',
    paths: [A + 'activity-logs', API + 'activity-logs', C + 'professional/ActivityLogsClient.tsx', L + 'activity-describe*'],
  },
  {
    slug: 'users',
    title: 'Users',
    kind: 'admin',
    route: '/admin/users',
    about: 'จัดการผู้ใช้ บทบาท รายชื่ออีเมลที่เข้าได้ และบัญชีลูกค้า',
    paths: [A + 'admin', A + 'users', API + 'admin', API + 'users', C + 'admin', C + 'professional/UsersClient.tsx'],
  },

  // ── Not in the sidebar ─────────────────────────────────────────────────────
  {
    slug: 'settings',
    title: 'Settings',
    kind: 'other',
    route: '/settings',
    about: 'ตั้งค่าระบบจากไอคอนเฟือง: การเชื่อมต่อเว็บ (WordPress ฯลฯ) และผู้ให้บริการ AI',
    paths: [A + 'settings', A + 'ai-connect', API + 'settings', API + 'site-connections', C + 'settings', C + 'ai-connect'],
  },
  {
    slug: 'client-portal',
    title: 'Client Portal',
    kind: 'other',
    route: '/client-portal',
    about: 'หน้าของผู้ใช้บทบาท CLIENT: ดูบทความและเสนอแก้ไข ข้อเสนอเก็บเป็นเวอร์ชันแยก ไม่ทับบทความ',
    paths: [A + 'client-portal', C + 'client-portal', L + 'client-proposal'],
  },
  {
    slug: 'other-pages',
    title: 'หน้าที่ไม่อยู่ใน sidebar',
    kind: 'other',
    route: null,
    about: 'หน้ารุ่นเก่าที่ยังอยู่ในโค้ด เข้าได้ทาง Command Menu, แถบบน หรือพิมพ์ URL ตรง ตรวจการใช้งานจริงก่อนแก้หรือลบ',
    paths: [
      A + 'setup', A + 'chat', A + 'todos', A + 'data-sources', A + 'ai-seo-report', A + 'backlink-assistant',
      A + 'seo-intelligence-lab', A + 'my-tasks', A + 'templates', A + 'batch',
      API + 'backlinks', API + 'data-brain', API + 'data-sources', API + 'seo-lab', API + 'seo-report', API + 'todos',
      API + 'templates', API + 'batch', API + 'webhooks/asana', API + 'webhooks/slack',
      C + 'backlink', C + 'data-sources', C + 'seo-report', C + 'mars', C + 'tasks', C + 'templates', C + 'batch',
      'src/data', L + 'mock-data/todos.ts',
    ],
  },

  // ── Shared ─────────────────────────────────────────────────────────────────
  {
    slug: 'core-shell',
    title: 'Core: โครงหน้าและ UI',
    kind: 'shared',
    route: null,
    about: 'layout, sidebar, ชุด UI (components/ui, components/ds), hooks, utils และการแจ้งเตือน ทุกหน้าใช้',
    paths: [
      'src/app/layout.tsx', 'src/app/page.tsx', 'src/app/not-found.tsx', 'src/app/globals.css',
      A + 'layout.tsx', A + 'error.tsx', A + 'loading.tsx', A + 'dashboard', A + 'notifications', API + 'notifications',
      C + 'layout', C + 'ui', C + 'ds', C + 'shared', 'src/hooks', 'src/contexts', 'src/types',
      L + 'utils.ts', L + 'theme-script.ts', L + 'url-state*', L + 'client', L + 'context',
    ],
    notes: [
      'เพิ่มเมนู sidebar ที่ src/components/layout/AppSidebar.tsx',
      'โลโก้และชื่อ MarsOS ห้ามเปลี่ยน',
    ],
  },
  {
    slug: 'core-auth',
    title: 'Core: Login และสิทธิ์',
    kind: 'shared',
    route: null,
    about: 'middleware, Supabase Auth (Google), login ของลูกค้า, session, สิทธิ์ตามบทบาท และการจด Activity Log',
    paths: [
      'src/middleware.ts', 'src/app/auth', 'src/app/(auth)', C + 'auth',
      L + 'auth.ts', L + 'supabase', L + 'login-paths*', L + 'login-policy*', L + 'client-login*', L + 'client-access*',
      L + 'idle-session*', L + 'safe-redirect*', L + 'session-types*', L + 'logActivity*',
    ],
    notes: ['route สาธารณะ (webhook, cron, embed) ต้องอยู่ในรายการยกเว้นของ src/middleware.ts ไม่อย่างนั้นได้ 401'],
  },
  {
    slug: 'core-data',
    title: 'Core: ฐานข้อมูล',
    kind: 'shared',
    route: null,
    about: 'Prisma client ตัวเดียวของทั้งระบบ และตัวเข้ารหัส/ซ่อนค่าลับ',
    paths: [L + 'prisma.ts', L + 'crypto*', L + 'secret-mask*'],
    notes: ['schema หลักอยู่ที่ prisma/schema.prisma ตารางของ module ใหม่สร้างด้วยไฟล์ใน scripts/sql'],
  },
  {
    slug: 'core-ai',
    title: 'Core: AI',
    kind: 'shared',
    route: null,
    about: 'ทางเรียก AI ทั้งระบบผ่าน OpenRouter, ตัวสร้างรูป และตัวจดต้นทุน (logAIJob)',
    paths: [
      L + 'openrouter*', L + 'orClient*', L + 'logAIJob*', L + 'ai-usage*', L + 'geminiImage*', L + 'coverOverlay*',
      L + 'cover-extras*',
    ],
  },
  {
    slug: 'article-engine',
    title: 'Shared: เครื่องมือบทความ',
    kind: 'shared',
    route: null,
    about: 'โครงสร้าง, component, ธีม, schema และตัว push บทความ ที่ SEO SME, Upload Article และ PBN ใช้ร่วมกัน',
    paths: [L + 'article*', L + 'sitePublishers*', L + 'wp-media*', L + 'google-docs-export*', L + 'keyword-language*'],
    notes: ['แก้ที่นี่เปลี่ยน HTML/CSS ของบทความที่ push ขึ้นเว็บลูกค้าทุก module'],
  },
  {
    slug: 'seo-data',
    title: 'Shared: ข้อมูล Google และ DataForSEO',
    kind: 'shared',
    route: null,
    about: 'เชื่อม Google (GSC, GA4, Sheets) ด้วย service account/OAuth, รายงาน GSC/GA4 และ client ของ DataForSEO',
    paths: [API + 'report', API + 'google-connect', C + 'report', L + 'report', L + 'google-auth*', L + 'googleOauthConfig*', L + 'dfsClient*'],
  },
  {
    slug: 'shared-misc',
    title: 'Shared: ไฟล์ร่วมอื่น ๆ',
    kind: 'shared',
    route: null,
    about: 'ไฟล์ที่ไม่มีกฎใน registry และมีมากกว่าหนึ่ง module เรียกใช้ จัดเข้ากลุ่มนี้อัตโนมัติ',
    paths: [],
  },
  {
    slug: 'unreferenced',
    title: 'ไฟล์ที่ไม่พบผู้เรียก',
    kind: 'shared',
    route: null,
    about: 'ไฟล์ที่ไม่มีกฎใน registry และไม่พบ import จากไฟล์อื่น อาจเป็นโค้ดเก่าหรือถูกเรียกแบบที่ตรวจจาก import ไม่ได้ ตรวจก่อนลบ',
    paths: [],
  },
]
