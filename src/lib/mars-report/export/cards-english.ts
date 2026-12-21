/**
 * Mars Report: English for the text inside the cards. The cards are the real screens of each module, which are Thai only,
 * so a file in another language gets its card text from here. The Thai text is the key.
 * `{}` = any text, `{n}` = a number. Names, questions and queries of the customer are never translated.
 * `cards.test.ts` reads the source of the cards and fails when a text of theirs is missing here.
 * No server imports: safe in the browser.
 */
import { EN } from "../english";

const CARDS: Record<string, string> = {
  // shared words
  "ทั้งหมด": "All", "รวม": "Total", "รายการ": "items", "แถว": "rows", "{n} แถว": "{n} rows", "{n} รายการ": "{n} items", "{n} คำตอบ": "{n} answers", "{n} ครั้ง": "{n} times", "จาก": "of", "และ": "and", "แสดง": "Showing",
  "จุด": "points", "{n} จุด": "{n} pts", "ประเทศ": "Country", "อุปกรณ์": "Device", "สัดส่วน": "Share", "รวมในกราฟ": "Total in the chart", "ไม่": "No", "เรา": "Us", "(เรา)": "(us)", "ไม่ทราบ": "Unknown",
  "ยังไม่มีข้อมูล": "No data yet", "ยังไม่มีข้อมูลในช่วงเวลานี้": "No data for this period", "ไม่มีรายละเอียด": "No details", "ช่วงก่อน {}": "Previous period {}", "ก่อนหน้า": "Previous", "(ก่อนหน้า {})": "(previous {})", "vs ก่อนหน้า": "vs previous",
  "ช่วงก่อนหน้า": "Previous period", "ช่วงปัจจุบัน": "Current period", "เทียบกับช่วงก่อนหน้า": "Compared with the previous period", "ไม่มีช่วงก่อนหน้าให้เทียบ": "No previous period to compare with", "ไม่เทียบ": "No comparison",
  "เกิดข้อผิดพลาด": "Something went wrong", "เกิดข้อผิดพลาด ({})": "Something went wrong ({})", "กำลังโหลด…": "Loading…",
  "วันนี้": "Today", "เมื่อวาน": "Yesterday", "{n} วัน": "{n} days", "เดือนก่อน (วันเดียวกัน)": "Last month (same days)", "ตั้งแต่ {}": "From {}", "ถึง {}": "Until {}", "ช่วงที่เลือก": "Selected period",

  // articles
  "บทความในช่วงนี้": "Articles in this period", "ยังไม่ขึ้นเว็บ": "Not on the website yet", "ยังไม่กำหนดวันเผยแพร่": "No publish date yet", "ไม่นับในช่วงนี้": "Not counted in this period", "ขึ้นเว็บแล้ว {}": "On the website {}",
  "จำนวนบทความรายวัน": "Articles by day", "สัดส่วนสถานะบทความ": "Articles by status", "บทความ ({n} รายการล่าสุด)": "Articles (latest {n})",

  // backlinks
  "คำขอทั้งหมด": "All requests", "ลิงก์ปกติ (ตรวจแล้ว)": "Live links (checked)", "หาย {} · nofollow {}": "Lost {} · nofollow {}", "ใช้จริง": "Spent", "ต้นทุนต่อลิงก์ปกติ {}": "Cost per live link {}",
  "ค่าใช้จ่ายรายเดือน": "Spend by month", "สัดส่วนสถานะ": "Requests by status", "ปกติ": "Live", "% ลิงก์ยังอยู่": "% links still live", "เปิดหน้าไม่ได้": "Page does not open", "ถูกบล็อก": "Blocked",

  // Search Console
  "ใหม่": "New", "หาย": "Lost", "เปลี่ยนแปลง (คลิก)": "Change (clicks)", "เผยแพร่เมื่อ": "Published on", "CTR เฉลี่ยของช่วงอันดับ": "Average CTR of the position range", "จำนวนหน้าที่แข่งกัน": "Competing pages",
  "การแสดงผลรวม": "Total impressions", "คลิกรวม": "Total clicks", "{} ({n} อันดับแรก)": "{} (top {n})", "เลือกตัวชี้วัด": "Choose a metric",
  "รวมช่วงปัจจุบัน": "current period total",
  "{}รวมช่วงปัจจุบัน": "{}, current period total", "{} (ช่วงปัจจุบัน)": "{} (current period)", "{} (ช่วงเทียบ)": "{} (comparison period)", "เส้นทึบ = ช่วงปัจจุบัน, เส้นประ = ช่วงเทียบ": "Solid line = current period, dashed line = comparison period",
  "อันดับ {} ({n} คำ)": "Position {} ({n} queries)", "อันดับ {n}–{n}": "Position {n}–{n}", "อันดับ {n}-{n}": "Position {n}-{n}", "แถบเข้ม = คลิกช่วงปัจจุบัน, แถบเทา = คลิกช่วงก่อนหน้า": "Dark bar = clicks in the current period, grey bar = clicks in the previous period",
  "หน้า {n} / {n}": "Page {n} / {n}",

  // LINE Tracking
  "ปิดการขายแล้ว": "Closed", "Leads ใหม่": "New leads", "ยอดเฉลี่ยต่อบิล": "Average sale", "ยอดขาย ÷ จำนวนที่ปิดการขาย": "Sales ÷ closed sales", "ผลงานช่วงนี้": "Results in this period", "ยอดขาย · {}": "Sales · {}",
  "อัตราปิดการขาย": "Close rate", "ปิดการขาย {} จาก {} leads": "Closed {} of {} leads", "ยังไม่มี lead ในช่วงนี้": "No leads in this period", "อัตราปิดการขาย {}% บนหน้าปัด 0 ถึง {}%": "Close rate {}% on a scale from 0 to {}%",
  "อัตราปิดการขาย: ยังไม่มี lead": "Close rate: no leads yet", "{} (ขีดดำ)": "{} (black mark)", "สเกลหน้าปัด": "Dial scale", "กราฟแสดงไม่เกิน {} วันล่าสุดของช่วงเวลาที่เลือก": "The chart shows the last {} days of the period at most",
  "วันแรกในกราฟนับไม่เต็มวัน เพราะช่วงเวลาเริ่มกลางวัน": "The first day of the chart is not a full day, because the period starts during it", "วันนี้ยังไม่จบวัน": "Today is not over yet",
  "Leads รายวัน (แอด LINE)": "Leads by day (LINE friends)", "เฉลี่ยต่อวัน": "Average per day", "วันที่มากที่สุด": "Highest day", "ช่วงเวลานี้มีวันเดียว จึงไม่มีเส้นรายวัน — เลือก 7 วันขึ้นไปเพื่อดูแนวโน้ม": "The period is one day, so there is no daily line",
  "Leads และ ปิดการขาย แยกตามช่องทาง": "Leads and closed sales by channel", "แถบเทียบกับช่องทางที่มากที่สุดในคอลัมน์เดียวกัน — Leads และ ปิดการขาย ใช้สเกลคนละชุด": "Each bar is compared with the highest channel of its column. Leads and closed sales have their own scales",
  "ปิดการขาย (Closed)": "Closed sales", "งบโฆษณา": "Ad spend", "งบโฆษณาที่ใส่ไว้ต่อเดือน เฉลี่ยตามจำนวนวันของช่วงที่เลือก": "Monthly ad spend, spread over the days of the period", "CPA (ต้นทุนต่อ Lead)": "CPA (cost per lead)",
  "งบโฆษณา ÷ จำนวน Leads": "Ad spend ÷ leads", "Leads เฉลี่ยต่อวัน": "Average leads per day", "Leads (แอด LINE) · {}": "Leads (LINE friends) · {}", "Leads (แอด LINE)": "Leads (LINE friends)", "คุณภาพผ่าน {} จาก {} leads": "{} of {} leads qualified",
  "Lead คุณภาพผ่าน": "Qualified leads", "Lead คุณภาพผ่าน {}%": "Qualified leads {}%", "Lead คุณภาพผ่าน: ยังไม่มี lead": "Qualified leads: no leads yet", "Leads แยกตามช่องทาง": "Leads by channel",
  "ยังไม่ได้ใส่งบโฆษณาเดือน {}": "No ad spend entered for {}", "ร่าง": "Draft", "กำลังตั้งค่า": "Setting up", "ใช้งานจริง": "Live", "หยุดชั่วคราว": "Paused",

  // Local SEO
  "ติด": "Ranked", "ติด {} จาก {} จุด": "Ranked at {} of {} points", "ติด {}/{} จุด": "Ranked at {}/{} points", "สแกน {n}×{n} จุด รัศมี {} กม. · เลขน้อยดีกว่า": "Scan of {n}×{n} points, radius {} km · lower is better", "แสดง {} จาก {} คำค้น ดูครบในตารางแนบท้าย": "Showing {} of {} keywords. The table at the end has all of them",
  "คำค้น ดูครบในตารางแนบท้าย": "keywords. The table at the end has all of them", "ยังไม่มีข้อมูลเทียบ": "Nothing to compare yet", "นำอยู่": "Ahead", "ตามอยู่": "Behind", "{} ของเรา": "{}, ours", "ผู้นำ 3 อันดับ": "Top 3 businesses", "{} เฉลี่ยของผู้นำ": "{}, average of the leaders",
  "ผู้นำมี": "Leaders have it:", "ผู้นำมี {}/{} ร้าน": "{}/{} leaders have it", "เรามี": "We have it", "เราไม่มี": "We do not have it", "เทียบกับผู้นำ 3 อันดับแรก": "Compared with the top 3", "เทียบกับค่าเฉลี่ยของผู้นำ {} อันดับแรก": "Compared with the average of the top {}",
  "จำนวนรูปภาพ": "Photos", "ยืนยันความเป็นเจ้าของโปรไฟล์": "Verified owner of the profile", "มีเว็บไซต์": "Has a website", "ใส่เวลาเปิด-ปิด": "Opening hours filled in", "หมวดหมู่ที่ผู้นำมี แต่เราไม่มี": "Categories the leaders have and we do not", "ไม่มีหมวดหมู่ที่ขาด": "No missing categories",
  "ดีขึ้นจากครั้งก่อน": "Better than last time", "แย่ลงจากครั้งก่อน": "Worse than last time", "ไม่ติด 20 อันดับ": "Outside the top 20",

  // Website Monitor
  "แสดง 200 รายการล่าสุดเท่านั้น": "Only the latest 200 are shown", "เว็บตอบกลับ แต่บล็อกตัวตรวจของ Mars จึงยืนยันได้แค่ว่าเว็บยังตอบ ไม่ได้ยืนยันว่าหน้าเว็บใช้งานได้": "The website answers but blocks the Mars checker, so we only know that it answers, not that the page works",

  // Brand Radar: overview
  "วิเคราะห์ {} คำตอบ จาก {} AI platform": "{} answers from {} AI platforms", "ช่วง {}": "Period {}", "{} (เรา)": "{} (us)", "สัดส่วนคำตอบที่ AI พูดถึงแบรนด์หรืออ้างอิงเว็บ ในแต่ละวัน": "Share of answers that mention the brand or cite the website, by day",
  "เลือกเส้นที่แสดง": "Choose the lines", "เรา + คู่แข่ง": "Us + competitors", "เฉพาะเรา": "Only us", "Visibility (AI พูดถึงแบรนด์หรืออ้างอิงเว็บเรา)": "Visibility (AI mentions the brand or cites our website)", "เทียบวันแรกของช่วง": "Against the first day of the period",
  "AI พูดถึงหรืออ้างอิงเรา": "AI mentions or cites us in", "Visibility รายวัน": "Visibility by day", "จำนวนคำตอบ": "Answers", "ต้องมีผลสแกนอย่างน้อย 2 วันจึงจะเห็นแนวโน้ม": "A trend needs at least 2 days of scans",
  "สัดส่วนคำตอบที่ AI พูดถึงแบรนด์หรืออ้างอิงเว็บเรา": "Share of answers that mention the brand or cite our website", "พูดถึงหรืออ้างอิง": "Mentioned or cited", "{n} จาก {n} คำตอบ": "{n} of {n} answers", "สัดส่วนคำตอบที่อ้างอิงเว็บเรา": "Share of answers that cite our website",
  "AI Citation (อ้างอิงเว็บเรา)": "AI Citation (our website)", "แถบ = อ้างอิงเว็บเรา · เส้นขีด = Visibility ({}) ใช้สเกล 0–100% เดียวกัน": "Bar = cites our website · mark = Visibility ({}), both on a 0–100% scale", "ทั้งพูดถึงและอ้างอิง": "Both mentioned and cited", "พูดถึงแต่ไม่อ้างอิง": "Mentioned, not cited",
  "ยังไม่มีคำตอบที่วิเคราะห์แล้ว": "No analysed answers yet", "วิเคราะห์แล้ว": "Analysed", "แนะนำ": "Recommended", "เปรียบเทียบ": "Compared", "เอ่ยถึงเฉย ๆ": "Only named", "ชื่อแบรนด์ปรากฏ {} ครั้ง": "The brand name appears {} times",
  "Brand Mention (พูดถึงแบรนด์เรา)": "Brand Mention (our brand)", "พูดถึงแบรนด์เรา": "Mentions our brand", "ถูกเอ่ยเป็นชื่อแรก": "Named first", "ประวัติการสแกน": "Scan history", "{} วันล่าสุด · สีตาม Visibility ของวันนั้น": "Latest {} days · colour shows that day's Visibility", "ตั้งแต่ 50%": "50% or more", "มากกว่า 0%": "Above 0%",
  "วันที่สแกน": "Days scanned", "วันที่ดีที่สุด": "Best day", "วันที่ Visibility 0%": "Days with 0% Visibility", "มีแต่คู่แข่ง": "Competitors only", "คำถาม × AI": "Question × AI",
  // Brand Radar: tables
  "เลือกมุมมอง": "Choose a view", "ประเภทคำตอบ": "Type of answer", "แบรนด์เราเทียบกับคู่แข่งที่ติดตาม เรียงจาก Visibility มากไปน้อย": "Our brand against the tracked competitors, highest Visibility first", "แบรนด์เรา": "Our brand", "แบรนด์": "Brand", "ลำดับเฉลี่ย {}": "Average order {}",
  "เว็บที่ AI อ้างอิงในคำตอบ เรียงจากถูกอ้างอิงบ่อยที่สุด": "Websites AI cites in its answers, most cited first", "เว็บเรา": "Our website", "คู่แข่ง: {}": "Competitor: {}", "แสดง {n} เว็บแรก": "Showing the first {n} websites", "ไม่มีคำตอบให้แสดง": "No answers to show",
  "คำถาม": "Question", "คำถาม: {}": "Question: {}", "คำถาม:": "Question:", "พูดถึงเรา": "Mentions us", "แบรนด์ที่ถูกพูดถึง": "Brands mentioned",
  // Brand Radar: sentiment
  "บวก": "Positive", "ลบ": "Negative", "เชิงบวก": "Positive", "เป็นกลาง": "Neutral", "มีทั้งบวกและลบ": "Mixed", "เชิงลบ": "Negative", "แสดง {} คำตอบล่าสุด จาก {}": "Latest {} answers of {}", "ไม่มีรายละเอียดของคำตอบกลุ่มนี้": "No details for this group of answers",
  "ข้อความรอบชื่อแบรนด์ในคำตอบนี้ (คำตอบรอบเก่า ระบบยังไม่ได้เก็บประโยคที่ตรงกับหัวข้อ)": "Text around the brand name in this answer (older scan: the exact sentence was not kept)", "ยังไม่มีตัวอย่างข้อความ จะมีหลังสแกนรอบถัดไป": "No sample text yet. It comes with the next scan", "ตัวอย่างข้อความจากคำตอบของ AI": "Sample text from AI answers",
  "ระบบอ่านคำตอบทีละคำตอบ แล้วนับคำตอบที่ AI ใช้เรื่องนี้เป็นเกณฑ์ตัดสินหรือแนะนำ: {}": "Each answer is read, and counted when AI uses this topic to judge or recommend: {}", "นับคำตอบที่ AI พูดถึงแบรนด์เราในเรื่องนี้: {}": "Answers where AI talks about our brand on this topic: {}",
  "ข้อความหลัง “AI ตอบ” คือบรรทัดในคำตอบที่พูดเรื่องนี้ ระบบหยิบมาให้ดูเป็นตัวอย่าง": "The text after “AI answered” is the line of the answer about this topic, shown as an example", "ตัวอย่างคำตอบที่นับ": "Examples of counted answers", "(ไม่พบข้อความคำถาม)": "(question text not found)", "ต้นคำตอบ": "Start of the answer", "AI ตอบ": "AI answered",
  "AI มองแบรนด์เราเป็นแบบไหน (ป้ายสั้น ๆ ที่ AI ใช้เรียกแบรนด์)": "How AI describes our brand (short labels AI uses for it)", "ปัจจัยที่ AI พูดถึงแบรนด์": "What AI talks about when it mentions the brand", "ยังไม่มีข้อมูล Brand Sentiment ในช่วงเวลานี้": "No Brand Sentiment data for this period",
  "ยังไม่มีข้อมูล Brand Sentiment — ระบบจะเริ่มวิเคราะห์อัตโนมัติในการสแกนรอบถัดไป": "No Brand Sentiment data yet. The analysis starts with the next scan", "ยังไม่เปิดใช้ (รอสร้างตารางในฐานข้อมูล)": "Not in use yet", "วิเคราะห์จาก {} คำตอบ": "Based on {} answers", "สัดส่วนคำตอบที่พูดถึงปัจจัยนั้น": "Share of answers about that topic",
  "AI ให้น้ำหนักกับอะไร": "What AI gives weight to", "AI ยังไม่ได้พูดถึงแบรนด์เราในคำตอบที่วิเคราะห์": "AI does not mention our brand in the analysed answers", "ยังไม่มีคู่แข่งที่ AI พูดถึงในคำตอบที่วิเคราะห์": "AI does not mention any competitor in the analysed answers", "โทนโดยรวมทุกแบรนด์": "Overall tone, all brands",
  "ผู้นำตลาด": "Market leader", "พรีเมียม": "Premium", "คุ้มค่า / ราคาประหยัด": "Good value / low price", "เชี่ยวชาญเฉพาะทาง": "Specialist", "น่าเชื่อถือ / มีชื่อเสียงมานาน": "Trusted / long established", "ทันสมัย / มีนวัตกรรม": "Modern / innovative", "สะดวก ใช้งานง่าย": "Easy to use", "เป็นที่นิยม": "Popular",
  "ทางเลือกรอง": "Second choice", "เฉพาะกลุ่ม": "Niche", "ทั่วไป ไม่มีจุดเด่นชัด": "General, nothing special",
  "ราคา ค่าใช้จ่าย หรือความคุ้มค่า": "Price, cost or value for money", "คุณภาพของสินค้า บริการ หรือผลงาน": "Quality of the product, service or work", "การดูแลลูกค้าและการให้บริการ": "Customer care and service", "ชื่อเสียง ประสบการณ์ ความโปร่งใส หรือความน่าไว้วางใจ": "Reputation, experience, openness or trust",
  "ความรู้ ความชำนาญ หรือความเชี่ยวชาญเฉพาะด้าน": "Knowledge, skill or special expertise", "รีวิว คะแนน หรือเสียงจากผู้ใช้จริง": "Reviews, ratings or real user voices", "ความสะดวก ใช้ง่าย เข้าถึงง่าย": "Easy to use and to reach", "ตัวเลือกหรือบริการที่หลากหลาย": "A wide choice of options or services",
  "เทคโนโลยี เครื่องมือ หรือสิ่งใหม่": "Technology, tools or new things", "ความปลอดภัย ใบรับรอง หรือมาตรฐาน": "Safety, certificates or standards", "ความเร็วในการทำงานหรือการส่งมอบ": "Speed of work or delivery", "การดูแลหลังซื้อ การรับประกัน หรือการซัพพอร์ต": "After-sales care, warranty or support",
  "ส่วนลด โปรโมชัน หรือข้อเสนอพิเศษ": "Discounts, promotions or special offers", "ที่ตั้ง สาขา หรือพื้นที่ให้บริการ": "Location, branches or service area", "เรื่องอื่นที่ไม่เข้ากลุ่มข้างต้น": "Anything outside the groups above",
  // Brand Radar: searches
  "{} ส่งคำค้นกลับมาให้": "{} returned the queries it used", "{} ใช้คำถามเป็นคำค้นโดยตรง": "{} searched with the question itself", "บาง platform ไม่เปิดเผยคำค้น": "Some platforms do not show their queries", "คำถามที่ทำให้ AI ค้นหา": "Questions that made AI search", "คำค้นจริง": "Actual queries",
  "AI เอาอะไรไป search ก่อนตอบ": "What AI searched before it answered", "ยังไม่มีข้อมูลคำค้น — จะเริ่มเก็บในการสแกนรอบถัดไป": "No query data yet. It is collected from the next scan", "{} คำตอบมีข้อมูลคำค้น": "{} answers have query data",
  // Brand Radar: scans
  "ไม่มีรอบก่อนหน้าให้เทียบ": "No earlier scan to compare with", "ดีขึ้น": "Better", "แย่ลง": "Worse", "{} จากรอบก่อนหน้า": "{} from the previous scan", "ดีขึ้น {}": "Better by {}", "แย่ลง {}": "Worse by {}", "พัฒนาการของแบรนด์ในแต่ละรอบสแกน เทียบกับรอบก่อนหน้า": "The brand in each scan, against the scan before it",
  "มีรอบสแกนรอบเดียว ต้องมีอย่างน้อย 2 รอบจึงจะเทียบพัฒนาการได้": "There is one scan only. It takes 2 to compare", "กราฟ Visibility, AI Citation และ Brand Mention rate ในแต่ละรอบสแกน": "Visibility, AI Citation and Brand Mention rate in each scan", "Avg. Position (ยิ่งน้อยยิ่งดี)": "Avg. Position (lower is better)",
  "กราฟ Avg. Position ในแต่ละรอบสแกน ยิ่งน้อยยิ่งดี": "Avg. Position in each scan, lower is better", "เทียบตรงไม่ได้": "Not comparable", "ตัวเลขสีเขียว/แดง = เทียบกับรอบสแกนก่อนหน้า": "Green/red numbers = against the previous scan",
  "กำลังติดตาม": "Tracking", "กำลังสแกน": "Scanning", "ยังไม่มีผล": "No results yet", "ตั้งค่าไม่ครบ": "Setup not finished",
  // Brand Radar: how an answer treats the brand
  "Brand Mention อย่างเดียว": "Brand Mention only", "AI Citation อย่างเดียว": "AI Citation only", "ไม่พูดถึงเรา": "Does not mention us", "คำตอบล่าสุด": "Latest answers",
  // Titles of the cards of the other modules
  "สถานะบทความ": "Article status", "สถานะคำขอ": "Request status", "เว็บที่ใช้จ่ายสูงสุด {} อันดับ": "Top {} websites by spend", "Lead แยกตามช่องทาง": "Leads by channel", "สถานะ Lead": "Lead status", "เราขาดอะไร": "What we are missing",
  "Striking Distance — อันดับ 4-20 ที่ผลักขึ้นหน้าแรกได้ (เรียงตามการแสดงผล)": "Striking Distance — positions 4-20 that can reach the first page (by impressions)", "Cannibalization — คำค้นหาที่มีหลายหน้าแข่งกันเอง": "Cannibalization — queries where several of our pages compete",
  "CTR ต่ำกว่าที่ควร — การแสดงผล ≥ 100 และ CTR ต่ำกว่าครึ่งของค่าเฉลี่ยช่วงอันดับเดียวกัน": "CTR below expected — 100 impressions or more and a CTR under half the average for the same positions", "สัดส่วนอันดับคำค้นหา (ปัจจุบันเทียบก่อนหน้า)": "Query positions (current against previous)",
  "รอบนี้ใช้ชุดคำถามหรือแอป AI ไม่เหมือนรอบก่อนหน้า ตัวเลขส่วนต่างจึงเทียบกันตรง ๆ ไม่ได้": "This scan used other questions or AI apps than the one before, so the differences are not directly comparable",
  "โหลดข้อมูลไม่สำเร็จ": "The data could not be loaded", "ยังไม่ได้สร้างตารางของ Local SEO": "Local SEO is not set up yet", "ยังไม่ได้สร้างตารางของ Website Monitor": "Website Monitor is not set up yet",
  // Brand Radar: scorecard
  "ต้องแก้": "Needs work", "ยังไม่มีคู่แข่งให้เทียบ": "No competitor to compare with", "อันดับ {} จาก {} แบรนด์": "Number {} of {} brands", "ดีที่สุดในกลุ่มคู่แข่ง: {}": "Best competitor: {}", "ดีที่สุดในกลุ่มคู่แข่ง:": "Best competitor:",
  "เกรดของตัวเลขหลักเทียบกับคู่แข่ง (เกรดคิดตามตัวกรองของหน้านี้) และเทียบรายเดือน": "Grades of the main numbers against competitors, and month by month", "เกรดเทียบคู่แข่ง": "Grades against competitors", "ทุกแพลตฟอร์ม ทุกคำถาม ไม่ขึ้นกับตัวกรองด้านบน": "All platforms, all questions", "ยังไม่มีข้อมูลรายเดือน": "No monthly data yet",
  "ตัวชี้วัด": "Metric", "เดือนก่อน": "Last month", "เดือนก่อนหน้า": "previous month", "เทียบเดือนก่อน": "Against last month", "เดือนแรกที่มีข้อมูล": "first month with data", "เทียบเดือนแรก": "Against the first month", "ยังไม่มีเดือนก่อนให้เทียบ": "No earlier month to compare with", "จำนวนรอบสแกน": "Scans",
  // Brand Radar: where in the answer
  "ช่วงต้น": "Start", "ช่วงกลาง": "Middle", "ช่วงท้าย": "End", "ช่วงต้น = 0–33% แรกของคำตอบ · ช่วงกลาง = 34–66% · ช่วงท้าย = 67–100%": "Start = first 0–33% of the answer · middle = 34–66% · end = 67–100%", "ช่วงต้น {}% · ช่วงกลาง {}% · ช่วงท้าย {}%": "Start {}% · middle {}% · end {}%",
  "AI เอ่ยชื่อแบรนด์ช่วงไหนของคำตอบ": "Where in the answer AI names the brand", "ต้นคำตอบ {}% · กลางคำตอบ {}% · ท้ายคำตอบ {}%": "Start {}% · middle {}% · end {}%",
  "วิธีคิด: ดูว่าชื่อแบรนด์ปรากฏครั้งแรกตรงไหนของคำตอบ · ต้น = 0–33% แรก · กลาง = 34–66% · ท้าย = 67–100% · นับจาก {} คำตอบที่เอ่ยชื่อแบรนด์": "How it is counted: where the brand name first appears · start = first 0–33% · middle = 34–66% · end = 67–100% · from {} answers that name the brand",
  "จันทร์": "Monday", "อังคาร": "Tuesday", "พุธ": "Wednesday", "พฤหัสบดี": "Thursday", "ศุกร์": "Friday", "เสาร์": "Saturday", "อาทิตย์": "Sunday", "รายวัน": "Daily", "รายสัปดาห์": "Weekly", "รายเดือน": "Monthly", "ทุก {n} วัน": "Every {n} days", "ทุกวัน{}": "Every {}",
};

/** The names Search Console rows carry (COUNTRY_NAMES in upload-article/gsc-report.ts) */
export const COUNTRIES: Record<string, string> = {
  "ไทย": "Thailand", "สหรัฐอเมริกา": "United States", "สหราชอาณาจักร": "United Kingdom", "สิงคโปร์": "Singapore", "ญี่ปุ่น": "Japan", "จีน": "China", "เกาหลีใต้": "South Korea", "ออสเตรเลีย": "Australia", "เยอรมนี": "Germany", "ฝรั่งเศส": "France",
  "อินเดีย": "India", "อินโดนีเซีย": "Indonesia", "มาเลเซีย": "Malaysia", "เวียดนาม": "Vietnam", "ฟิลิปปินส์": "Philippines", "ไต้หวัน": "Taiwan", "ฮ่องกง": "Hong Kong", "แคนาดา": "Canada", "สหรัฐอาหรับเอมิเรตส์": "United Arab Emirates", "เนเธอร์แลนด์": "Netherlands",
  "สวิตเซอร์แลนด์": "Switzerland", "สเปน": "Spain", "อิตาลี": "Italy", "รัสเซีย": "Russia", "บราซิล": "Brazil", "เมียนมา": "Myanmar", "กัมพูชา": "Cambodia", "ลาว": "Laos", "นิวซีแลนด์": "New Zealand", "สวีเดน": "Sweden", "เบลเยียม": "Belgium", "เดนมาร์ก": "Denmark",
  "ฟินแลนด์": "Finland", "นอร์เวย์": "Norway", "โปแลนด์": "Poland", "เม็กซิโก": "Mexico", "อาร์เจนตินา": "Argentina", "แอฟริกาใต้": "South Africa", "ซาอุดีอาระเบีย": "Saudi Arabia", "อิสราเอล": "Israel", "ปากีสถาน": "Pakistan", "บังกลาเทศ": "Bangladesh", "เนปาล": "Nepal",
};

/** Columns that hold names and words of the customer: only the badges of the app are translated there */
export const OWN_WORDS = new Set(["คำค้นหา", "คำค้น", "คำค้นจริง", "บทความ", "ชื่อบทความ", "คำถาม", "ชื่อ", "แบรนด์", "ร้าน", "ชื่อธุรกิจ", "แบรนด์ที่ถูกพูดถึง", "หน้าเว็บ", "Keyword"]);
const BADGES = new Set(["แบรนด์เรา", "แบรนด์ของเรา", "เว็บเรา", "เรา", "(เรา)", "ร้านเรา", "ใหม่", "หาย", "ทุกคำค้นรวมกัน", "ไม่มีข้อมูล", "คู่แข่ง"]);

const THAI = /[฀-๿]/;
const LABELS: Record<string, string> = { ...EN, ...CARDS };

const MONTHS: [string, string, string][] = [
  ["ม.ค.", "มกราคม", "Jan"], ["ก.พ.", "กุมภาพันธ์", "Feb"], ["มี.ค.", "มีนาคม", "Mar"], ["เม.ย.", "เมษายน", "Apr"], ["พ.ค.", "พฤษภาคม", "May"], ["มิ.ย.", "มิถุนายน", "Jun"],
  ["ก.ค.", "กรกฎาคม", "Jul"], ["ส.ค.", "สิงหาคม", "Aug"], ["ก.ย.", "กันยายน", "Sep"], ["ต.ค.", "ตุลาคม", "Oct"], ["พ.ย.", "พฤศจิกายน", "Nov"], ["ธ.ค.", "ธันวาคม", "Dec"],
];
const MONTH_RE = new RegExp(`(${MONTHS.flatMap(([a, b]) => [a, b]).join("|").replace(/\./g, "\\.")})(\\s*)(\\d{4}|\\d{2}(?![\\d:.,]))?`, "g");
const UNITS: [RegExp, string][] = [[/(\d)\s*ชม\./g, "$1 h"], [/(\d)\s*ชั่วโมง/g, "$1 h"], [/(\d)\s*นาที/g, "$1 min"], [/(\d)\s*วินาที/g, "$1 s"], [/(\d)\s*วัน(?![ก-๙])/g, "$1 d"], [/(\d)\s*บาท/g, "$1 THB"], [/(\d)\s*กม\./g, "$1 km"], [/(\d{1,2}[:.]\d{2})\s*น\./g, "$1"]];

/** Thai years in both ways the app writes them: 2569 and 69. A year of our calendar is kept. */
const year = (y: string) => (y.length === 2 ? (Number(y) >= 60 ? String(Number(y) + 1957) : `20${y}`) : Number(y) >= 2400 ? String(Number(y) - 543) : y);

function datesAndUnits(text: string): string {
  let out = text.replace(MONTH_RE, (_, name: string, _gap: string, y?: string) => `${MONTHS.find((m) => m[0] === name || m[1] === name)![2]}${y ? ` ${year(y)}` : _gap}`);
  for (const [re, to] of UNITS) out = out.replace(re, to);
  return out;
}

const NUMBER = "([+\\-−–]?[\\d.,]+%?|—)";
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TEMPLATES = Object.keys(LABELS)
  .filter((k) => k.includes("{"))
  .map((k) => ({ size: k.replace(/\{n?\}/g, "").length, to: LABELS[k], re: new RegExp(`^${k.split(/(\{n?\})/).map((p) => (p === "{}" ? "(.*?)" : p === "{n}" ? NUMBER : literal(p))).join("")}$`) }))
  .sort((a, b) => b.size - a.size);

/** The English of one text of a card. Text without an English version, like a name, comes back as it is. */
export function cardEnglish(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!THAI.test(t)) return t;
  // " · Period …": the mark stands at the edge when the rest is in another element
  const edge = t.match(/^(· )?(.*?)( ·)?$/)!;
  if (edge[1] || edge[3]) return (edge[1] ?? "") + cardEnglish(edge[2]) + (edge[3] ?? "");
  if (LABELS[t] && !t.includes("{")) return LABELS[t];
  // "Premium 28": a label and how often it was counted
  const counted = t.match(/^(.+) ([\d,.]+%?)$/);
  if (counted && LABELS[counted[1]] && !counted[1].includes("{")) return `${LABELS[counted[1]]} ${counted[2]}`;
  const plain = datesAndUnits(t);
  if (!THAI.test(plain)) return plain;
  for (const { re, to } of TEMPLATES) {
    const m = t.match(re);
    if (!m) continue;
    let i = 0;
    return to.replace(/\{n?\}/g, () => cardEnglish(m[++i] ?? ""));
  }
  for (const mark of [" · ", " — ", ", "]) {
    if (!t.includes(mark)) continue;
    const parts = t.split(mark).map(cardEnglish);
    if (parts.some((p) => !THAI.test(p))) return parts.join(mark);
  }
  return t;
}

/** Text in a column of the customer's own words */
export const badgeEnglish = (text: string): string => {
  const t = text.replace(/\s+/g, " ").trim();
  return BADGES.has(t) || /^(ลำดับเฉลี่ย|คู่แข่ง:) /.test(t) ? cardEnglish(t) : t;
};
