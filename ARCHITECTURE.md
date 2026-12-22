# โครงสร้างระบบ MarsOS

เอกสารนี้อธิบายว่าระบบประกอบด้วยอะไร โค้ดวางอยู่ตรงไหน แต่ละ module แยกจากกันอย่างไร แก้อย่างไรไม่ให้ส่วนอื่นพัง และย้อนกลับอย่างไรเมื่อพัง

รายละเอียดราย module (ไฟล์ หน้า API ตาราง environment variable package และการพึ่งพา) อยู่ที่ [docs/modules/README.md](docs/modules/README.md) ซึ่งสร้างจากโค้ดจริง

## ระบบนี้คืออะไร

MarsOS เป็น Next.js แอปเดียว (App Router) ที่รวมเครื่องมือ SEO หลายตัวไว้หลัง login เดียว แต่ละเมนูใน sidebar คือ 1 module ทุก module ใช้ login ฐานข้อมูล ทางเรียก AI และ UI กลางชุดเดียวกัน

| ส่วน | ใช้อะไร |
| --- | --- |
| Framework | Next.js 14 (App Router), React 18, TypeScript |
| หน้าตา | Tailwind CSS, Radix UI, ชุด component ใน `src/components/ui` และ `src/components/ds` |
| ฐานข้อมูล | PostgreSQL บน Supabase ผ่าน Prisma (`prisma/schema.prisma`) |
| Login | Supabase Auth (Google) สำหรับทีม และรหัสผ่านสำหรับลูกค้า |
| AI | OpenRouter ผ่าน `src/lib/openrouter.ts` ทุกครั้งที่เรียกต้องจดต้นทุนด้วย `logAIJob` |
| Hosting | Vercel โปรเจกต์เดียว push ขึ้น `main` = build และขึ้น production 1 ครั้ง |
| งานตามเวลา | cron ใน `vercel.json` |

`README.md` เขียนไว้ตั้งแต่รุ่นแรก ส่วน Tech Stack ในนั้น (SQLite, NextAuth) ไม่ตรงกับระบบปัจจุบัน ให้ยึดเอกสารนี้

## ชั้นของระบบ

```mermaid
flowchart TD
  subgraph M["Module (1 เมนู = 1 module)"]
    A["SEO SME"]
    B["Upload Article"]
    C["Brand Radar"]
    D["module อื่น ๆ"]
  end
  subgraph S["ของกลางเฉพาะเรื่อง"]
    E["article-engine<br/>เครื่องมือบทความ"]
    F["seo-data<br/>Google และ DataForSEO"]
  end
  subgraph K["Core"]
    G["core-shell<br/>layout, sidebar, UI"]
    H["core-auth<br/>login, สิทธิ์, middleware"]
    I["core-ai<br/>OpenRouter, logAIJob"]
    J["core-data<br/>Prisma client"]
  end
  M --> S
  M --> K
  S --> K
  K --> DB[("PostgreSQL")]
```

ลูกศรคือทิศที่ควร import: module เรียกของกลางได้ ของกลางไม่ควรเรียก module ในโค้ดจริงยังมีบางจุดที่ไม่เป็นไปตามนี้ (ของกลางเรียกไฟล์ของ module และ module เรียกกันเอง) หน้าเอกสารของแต่ละ module แสดงจุดเหล่านี้ไว้ในหัวข้อ "พึ่ง module อื่น" และ "ใครพึ่ง module นี้"

## โค้ดวางอยู่ตรงไหน

module หนึ่งมีไฟล์อยู่ 4 ที่ ใช้ชื่อโฟลเดอร์เดียวกัน:

| ที่อยู่ | เก็บอะไร |
| --- | --- |
| `src/app/(app)/<module>` | หน้าที่เปิดหลัง login |
| `src/app/api/<module>` | API ของ module |
| `src/components/<module>` | component ของ module |
| `src/lib/<module>` | logic ฝั่ง server และ client, unit test (`*.test.ts`) |

โฟลเดอร์อื่นที่ควรรู้:

| ที่อยู่ | เก็บอะไร |
| --- | --- |
| `src/app/(auth)`, `src/app/auth` | หน้า login และ callback |
| `src/app/go`, `s`, `t`, `share`, `liff`, `line`, `embed.js` | หน้าสาธารณะที่ไม่ต้อง login |
| `src/middleware.ts` | ด่านตรวจ login ของทุก request route สาธารณะต้องอยู่ในรายการยกเว้น |
| `src/components/layout` | โครงหน้าและ sidebar (`AppSidebar.tsx`) |
| `prisma/schema.prisma` | schema ของทั้งระบบ |
| `scripts/sql/add-*.sql` | ไฟล์สร้างตารางของแต่ละ module รันครั้งเดียวต่อฐานข้อมูล |
| `scripts/modules` | ตัวสร้างแผนผัง module และตัว export |
| `docs/modules` | แผนผัง module (สร้างอัตโนมัติ) |

module รุ่นแรก (SEO SME, Upload Article, Content Engine) มีไฟล์บางส่วนวางตรงใต้ `src/lib` และ `src/components` โดยไม่มีโฟลเดอร์ของตัวเอง ไฟล์เหล่านี้ถูกจับเข้า module ด้วยกฎใน `scripts/modules/registry.mjs`

## การแยก module ทำได้ 3 แบบ

| แบบ | ทำอย่างไร | ผลต่อระบบ |
| --- | --- | --- |
| 1. แผนผังใน repo เดิม | ไม่ย้ายโค้ด เขียนทะเบียนว่าไฟล์ไหนเป็นของ module ไหน แล้วให้เครื่องอ่าน import จริงมาสร้างเอกสาร | ไม่แตะโค้ดที่รัน จึงพังไม่ได้ |
| 2. ย้ายโค้ดเข้า `src/modules/<module>` | ย้ายไฟล์ทั้งหมดและแก้ import ทุกจุด | ต้องแก้ไฟล์เกือบทั้งระบบพร้อมกัน เสี่ยงพังและชนกับงานที่คนอื่นทำค้างอยู่ |
| 3. แยก repo ละ module | แตก repo และ deploy แยก | module รันเดี่ยวไม่ได้เพราะใช้ login ฐานข้อมูล และ UI กลางร่วมกัน ต้องแยกของกลางเป็น package ก่อน |

ระบบนี้ใช้แบบที่ 1 สิ่งที่ได้:

- ทีมเปิดหน้าเอกสารของ module แล้วรู้ทันทีว่าแก้ได้ที่ไฟล์ไหน และแก้แล้วกระทบใคร
- เอา module ออกไปใช้ที่อื่นได้ด้วยคำสั่งเดียว (`scripts/modules/export.mjs`) โดยไม่ต้องไล่หาไฟล์ที่พึ่งกันเอง
- ถ้าวันหนึ่งจะทำแบบที่ 2 หรือ 3 ทะเบียนนี้คือรายการไฟล์ที่ต้องย้าย และหัวข้อ "พึ่ง module อื่น" คือรายการที่ต้องตัดก่อน

## แก้อย่างไรไม่ให้ส่วนอื่นพัง

1. หา module ที่จะแก้ใน [docs/modules/README.md](docs/modules/README.md) แล้วเปิดหน้าของ module นั้น
2. แก้เฉพาะไฟล์ในหัวข้อ "ไฟล์ของ module นี้"
3. ถ้าต้องแก้ไฟล์ของกลาง (`core-*`, `article-engine`, `seo-data`, `shared-misc`) เปิดหน้าของกลุ่มนั้น ดูตาราง "module ที่ใช้" ของไฟล์นั้นก่อน ทุก module ในตารางได้รับผลจากการแก้
4. ดูหัวข้อ "ใครพึ่ง module นี้" แล้วเช็ค module เหล่านั้นหลังแก้
5. รัน `npx tsc --noEmit` และ unit test ของ module (คำสั่งอยู่ท้ายหน้าเอกสาร)
6. ถ้าเพิ่ม ลบ หรือย้ายไฟล์ รัน `node scripts/modules/build.mjs` แล้ว commit เอกสารไปพร้อมกัน ตรวจว่าเอกสารตรงกับโค้ดด้วย `node scripts/modules/build.mjs --check`

กฎที่ใช้กับทุก module:

- route ที่เรียก AI ต้องเรียก `logAIJob` เอง ไม่อย่างนั้นต้นทุนไม่ขึ้นในหน้า AI Cost
- route สาธารณะ (webhook, cron, embed) ต้องเพิ่มในรายการยกเว้นของ `src/middleware.ts` ไม่อย่างนั้นได้ 401
- ไฟล์ที่ใช้ `node:` หรือ Prisma ห้าม import จาก component ฝั่ง client
- ไฟล์ใน `scripts/sql` ที่รันบน production แล้วห้ามรันซ้ำ ตารางใหม่ให้เขียนไฟล์ใหม่
- ไฟล์ `.env*` และโฟลเดอร์ `credentials/` ห้าม commit เอกสารระบุได้เฉพาะชื่อ environment variable

## Deploy

- push ขึ้น `main` = Vercel build และขึ้น production 1 ครั้ง ไม่มีขั้นตอนอื่น
- โควต้า build ของ Vercel ใช้ร่วมกับโปรเจกต์อื่นในทีม ให้รวมงานเป็นหลาย commit แล้ว push ครั้งเดียว
- build ไม่ผ่านให้หยุดและแก้ที่สาเหตุ ห้าม push ซ้ำเพื่อลองใหม่

## ย้อนกลับเมื่อพัง

ทุกการเปลี่ยนแปลงเป็น commit บน `main` การย้อนกลับคือการ revert commit นั้น ประวัติไม่หาย และย้อนซ้ำได้

```bash
# 1. หา commit ที่ทำให้พัง
git log --oneline -15

# 2. ดูว่า commit นั้นแก้ไฟล์ไหน
git show --stat <sha>

# 3. ย้อนเฉพาะ commit นั้น (สร้าง commit ใหม่ที่กลับค่าเดิม)
git revert <sha>

# 4. push เพื่อให้ production กลับไปใช้โค้ดเดิม
git push origin main
```

ทางที่เร็วกว่าเมื่อ production พังอยู่: ใน Vercel เปิด Deployments เลือก deployment ก่อนหน้าที่ยังดี แล้วกด Instant Rollback เว็บกลับไปใช้ build เดิมทันทีโดยไม่ต้อง build ใหม่ จากนั้นค่อย revert ใน git ให้ตรงกัน

หา module ที่ commit หนึ่งกระทบ: เทียบไฟล์จาก `git show --stat <sha>` กับ `owners` ใน `docs/modules/modules.json` ซึ่งบอกเจ้าของของทุกไฟล์

แผนผัง module ชุดนี้ (`scripts/modules`, `docs/modules`, `ARCHITECTURE.md`, `AGENTS.md`) เพิ่มเข้ามาโดยไม่แก้โค้ดที่รัน หา commit ที่เพิ่มได้ด้วย `git log --oneline --diff-filter=A -- scripts/modules/registry.mjs` การ revert commit นั้นลบเฉพาะเอกสารและ script ชุดนี้ ระบบทำงานเหมือนเดิมทั้งก่อนและหลัง

## เอา module ไปใช้ที่อื่น

```bash
node scripts/modules/export.mjs <รหัส module> <โฟลเดอร์ปลายทางที่ว่าง>
node scripts/modules/export.mjs <รหัส module> <โฟลเดอร์ปลายทางที่ว่าง> --with-shell
```

แบบแรกคัดลอกไฟล์ของ module และทุกไฟล์ที่ import ต่อ สำหรับวางในโปรเจกต์ Next.js ที่มีอยู่แล้ว แบบที่สองเพิ่มโครงแอป login ตัวต่อฐานข้อมูล ไฟล์ config และ Prisma schema สำหรับเริ่มโปรเจกต์ใหม่

ปลายทางได้ไฟล์ `EXPORT.md` ที่บอกว่าต้องติดตั้ง package อะไร ตั้ง environment variable อะไร รัน SQL ไฟล์ไหน และ API ของ module อื่นตัวไหนที่โค้ดเรียกแต่ไม่ได้คัดลอกไปด้วย

ข้อจำกัด: ตัว export ตามเฉพาะ `import` ไฟล์ที่ถูกอ่านด้วย path ตอนรัน และ API ของ module อื่นที่เรียกผ่าน `fetch` ไม่ถูกคัดลอก ปลายทางต้อง type-check และเปิดหน้าทดสอบเองก่อนใช้งาน คำสั่งนี้อ่านอย่างเดียว ไม่แตะโปรเจกต์นี้ และไม่คัดลอก `.env*` หรือ `credentials/`

## แผนผังถูกสร้างอย่างไร

| ไฟล์ | หน้าที่ |
| --- | --- |
| `scripts/modules/registry.mjs` | ทะเบียน module เขียนด้วยมือ เป็นไฟล์เดียวที่ต้องแก้เมื่อเพิ่ม module |
| `scripts/modules/graph.mjs` | อ่านทุกไฟล์ใน `src` หา import, package, environment variable, API ที่เรียก และ Prisma model ที่ใช้ |
| `scripts/modules/build.mjs` | เขียน `docs/modules` จากผลของ `graph.mjs` |
| `scripts/modules/export.mjs` | คัดลอก module ออกไปนอกโปรเจกต์ |

ไฟล์ที่ไม่มีกฎในทะเบียนถูกจัดตามผู้ใช้: มี module เดียว import ไฟล์นั้น ไฟล์เป็นของ module นั้น ถ้าหลาย module import ไฟล์ไปอยู่กลุ่ม `shared-misc` script ทั้ง 4 ไฟล์เป็น `.mjs` ที่ไม่ถูก import จากแอป จึงไม่อยู่ใน build ของ Next.js
