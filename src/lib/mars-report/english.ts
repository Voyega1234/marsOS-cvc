/**
 * Mars Report: the English of every fixed Thai label on a report. The Thai text is the key, so a label that is missing
 * here is shown in Thai and never lost. Chinese, Japanese and Korean reports use the English labels.
 * No server imports: safe in the browser.
 */
export const EN: Record<string, string> = {
  // report frame
  "ช่วงเวลา": "Period", "เทียบกับ": "Compared with", "สร้างเมื่อ": "Created", "จัดทำเมื่อ": "Prepared", "แหล่งข้อมูล": "Data sources", "หัวข้อในรายงาน": "In this report",
  "รายงาน": "Report", "สรุป": "Summary", "บทสรุปผู้บริหาร": "Executive summary", "ประเด็นสำคัญ": "Key findings", "สิ่งที่ควรทำต่อ": "Recommended actions",
  "สิ่งที่ต้องติดตาม": "What to watch", "ความสำคัญ": "Priority", "สิ่งที่ต้องทำ": "Action", "เหตุผล": "Why", "ข้อมูลจาก": "Based on", "หมายเหตุ": "Notes",
  "ภาคผนวก": "Appendix", "ภาคผนวก: ตารางข้อมูล": "Appendix: data tables", "ข้อมูล": "Data", "(ต่อ)": "(continued)", "ตัวเลขสำคัญ": "Key numbers",
  "ตัวอย่างคำตอบจริงที่ AI ตอบในรอบสแกนล่าสุด": "Examples of what AI answered in the latest scan",
  "ข้อมูลภายนอกที่เกี่ยวข้อง": "Related outside information", "ข้อมูลภายนอก": "Outside information",
  "ค้นจากเว็บโดย AI ไม่ได้มาจากระบบ MarsOS กรุณาเปิดแหล่งที่มาก่อนนำไปอ้างอิง": "Found on the web by AI, not from MarsOS. Open the source before you quote it.",
  "ข้อมูลและข้อสังเกต": "Data and remarks", "ไม่มีข้อมูล": "No data", "สูง": "High", "กลาง": "Medium", "ต่ำ": "Low", "ช่วงนี้": "This period", "ช่วงก่อน": "Previous period",
  // slides
  "ภาพรวม Brand Radar": "Brand Radar overview", "Brand Sentiment และการกล่าวถึง": "Brand sentiment and mentions", "Scan Progress รอบสแกน": "Scan progress",
  "คำตอบเป็นแบบไหน": "How AI answers mention the brand", "Search Query Groups": "Search query groups", "Top Competitors": "Top competitors", "เว็บที่ AI อ้างอิง": "Websites AI cites",
  "Brand Sentiment: AI มองแบรนด์ยังไง": "Brand sentiment: how AI sees the brand", "คำตอบล่าสุดของ AI": "Latest AI answers", "Scorecard เทียบคู่แข่ง": "Scorecard against competitors",
  "ผลรวมและแนวโน้ม Search Console": "Search Console totals and trend", "คำค้นหาแยกตามช่วงอันดับ": "Queries by ranking position", "คำค้นหา": "Queries", "หน้าเว็บ": "Pages",
  "บทความที่อัปโหลด": "Uploaded articles", "Striking Distance": "Striking distance", "CTR ต่ำกว่าที่ควร": "CTR below expectation", "Cannibalization": "Cannibalization", "อุปกรณ์และประเทศ": "Devices and countries",
  "จำนวนบทความ": "Number of articles", "บทความรายวันและสถานะ": "Articles by day and status", "รายการบทความ": "Article list",
  "ภาพรวม Backlink": "Backlink overview", "ค่าใช้จ่ายและสถานะคำขอ": "Spend and request status", "เว็บที่ใช้จ่ายสูงสุด": "Websites with the highest spend",
  "สถานะและ Uptime": "Status and uptime", "Response time": "Response time", "Incidents": "Incidents",
  "สรุปผลสแกน Local SEO": "Local SEO scan summary", "ตารางอันดับบน Google Maps": "Google Maps ranking grid", "เทียบคู่แข่งใน Maps": "Competitors in Google Maps",
  "ผลงานช่วงนี้เทียบช่วงก่อน": "Results against the previous period", "Lead รายวัน": "Leads by day", "Lead แยกตามช่องทางและสถานะ": "Leads by channel and status", "ตารางช่องทาง": "Channels",
  // headline numbers
  "คลิกจาก Google": "Clicks from Google", "การแสดงผล": "Impressions", "CTR": "CTR", "อันดับเฉลี่ย": "Average position", "AI พูดถึงแบรนด์": "AI mentions the brand", "AI อ้างอิงเว็บ": "AI cites the website", "Visibility": "Visibility",
  "Lead จาก LINE": "Leads from LINE", "ยอดปิดการขาย": "Closed sales", "รายได้": "Revenue", "บทความที่ทำ": "Articles made", "ขึ้นเว็บแล้ว": "On the website", "Backlink ที่ขึ้นแล้ว": "Backlinks published", "งบที่ใช้": "Budget used",
  "Uptime": "Uptime", "เวลาตอบกลับ": "Response time", "อันดับเฉลี่ยบน Maps": "Average Maps rank", "คะแนนรีวิว": "Review rating", " จุด": " pts", " บาท": " THB", "เท่าเดิม": "No change",
  // table titles
  "บทความในช่วงรายงาน": "Articles in the period", "Search Console: รายวัน": "Search Console: by day", "Search Console: คำค้นหา": "Search Console: queries", "Search Console: หน้าเว็บ": "Search Console: pages",
  "Search Console: คำใกล้หน้าแรก": "Search Console: queries near page one", "Search Console: บทความที่อัปโหลด": "Search Console: uploaded articles",
  "Backlink: รายเดือน": "Backlinks: by month", "Backlink: เว็บที่ใช้จ่ายสูงสุด": "Backlinks: websites with the highest spend", "Backlink: สถานะคำขอ": "Backlinks: request status",
  "LINE Tracking: Leads รายวัน": "LINE Tracking: leads by day", "LINE Tracking: Leads แยกตามช่องทาง": "LINE Tracking: leads by channel",
  "Brand Radar: แบรนด์เทียบคู่แข่ง": "Brand Radar: brand against competitors", "Brand Radar: แยกตาม AI": "Brand Radar: by AI", "Brand Radar: เว็บที่ AI อ้างอิง": "Brand Radar: websites AI cites", "Brand Radar: ผลแต่ละรอบสแกน": "Brand Radar: results by scan",
  "อันดับ Google Maps รายคำค้น": "Google Maps rank by keyword", "คู่แข่งใน Google Maps": "Competitors in Google Maps",
  // columns
  "วันเผยแพร่": "Publish date", "ชื่อบทความ": "Article", "Keyword": "Keyword", "ระบบ": "System", "สถานะ": "Status", "ชื่อ": "Name", "ประเภท": "Type", "คำตอบที่กล่าวถึง": "Answers with a mention", "อัตราการกล่าวถึง (%)": "Mention rate (%)",
  "คำตอบที่แนะนำ": "Answers that recommend", "คำตอบที่อ้างอิงเว็บ": "Answers citing the website", "อันดับเฉลี่ยในคำตอบ": "Average place in answers", "AI": "AI", "คำตอบทั้งหมด": "All answers", "กล่าวถึงแบรนด์": "Mention the brand", "อ้างอิงเว็บเรา": "Cite our website",
  "โดเมน": "Domain", "คำตอบที่อ้างอิง": "Answers citing it", "สัดส่วน (%)": "Share (%)", "คู่แข่ง": "Competitor", "รอบสแกน": "Scan", "อัตราอ้างอิงเว็บเรา (%)": "Citation rate (%)", "Visibility (%)": "Visibility (%)",
  "เดือน": "Month", "คำขอ": "Requests", "เผยแพร่": "Published", "ลิงก์ปกติ": "Links live", "ค่าใช้จ่ายจริง (บาท)": "Actual spend (THB)", "เว็บ": "Website", "ลิงก์ยังอยู่ (%)": "Links still live (%)", "จำนวน": "Count",
  "วันที่": "Date", "คลิก": "Clicks", "คลิกช่วงก่อน": "Clicks, previous period", "CTR (%)": "CTR (%)", "อันดับ": "Position", "บทความ": "Article", "URL": "URL", "Leads": "Leads", "ปิดการขาย": "Closed sales", "ยอดขาย": "Sales", "ช่องทาง": "Channel",
  "คำค้น": "Keyword", "ดีที่สุด": "Best", "ติดอันดับ (จุด)": "Ranked (points)", "จุดทั้งหมด": "All points", "Top 3 (จุด)": "Top 3 (points)", "Top 10 (จุด)": "Top 10 (points)", "Top 20 (จุด)": "Top 20 (points)", "อันดับเฉลี่ยครั้งก่อน": "Previous average rank", "เปลี่ยนแปลง (ลบ = ดีขึ้น)": "Change (minus = better)",
  "ร้าน": "Business", "ร้านเรา": "Ours", "ปรากฏ (จุด)": "Seen (points)", "สัดส่วนจุด": "Share of points", "จำนวนรีวิว": "Reviews", "จำนวนรูป": "Photos", "หมวดหมู่": "Category", "เว็บไซต์": "Website",
  "วัน": "Day", "Uptime (%)": "Uptime (%)", "Downtime (นาที)": "Downtime (min)", "จำนวนการตรวจ": "Checks", "Response เฉลี่ย (ms)": "Average response (ms)", "ต่ำสุด (ms)": "Lowest (ms)", "สูงสุด (ms)": "Highest (ms)",
  "เริ่ม (เวลาไทย)": "Start (Thai time)", "สิ้นสุด (เวลาไทย)": "End (Thai time)", "สาเหตุ": "Cause", "รายละเอียด": "Detail", "HTTP": "HTTP", "ระยะเวลา": "Duration",
  // values of the columns that hold a fixed list
  "รอเขียน": "To write", "กำลังเขียน": "Writing", "รอตรวจ": "In review", "เขียนแล้ว": "Written", "Push ไม่สำเร็จ": "Push failed", "แบรนด์ของเรา": "Our brand", "ทุกคำค้นรวมกัน": "All keywords", "ใช่": "Yes",
  "รออนุมัติ": "Waiting for approval", "อนุมัติงบแล้ว": "Budget approved", "ไม่อนุมัติ": "Rejected", "กำลังดำเนินการ": "In progress", "เผยแพร่แล้ว": "Published", "ตรวจพบลิงก์แล้ว": "Link verified", "ลิงก์หาย": "Link lost", "ยกเลิก": "Cancelled",
  "ลูกค้าใหม่": "New", "ติดต่อแล้ว": "Contacted", "คุณภาพผ่าน": "Qualified", "เสนอราคาแล้ว": "Quoted", "จองสำเร็จ": "Booked", "ชำระเงินแล้ว": "Paid", "หลุด/ไม่สนใจ": "Lost",
  "แก้ไขแล้ว": "Resolved", "ยังไม่แก้ไข": "Open", "หมดเวลา": "Timeout", "ปฏิเสธการเชื่อมต่อ": "Connection refused", "การเชื่อมต่อถูกตัด": "Connection reset", "ไม่พบ/พบ keyword": "Keyword check", "ปลายทางถูกบล็อก": "Target blocked", "ไม่ทราบสาเหตุ": "Unknown cause",
  // charts of the PDF
  "แนวโน้มรายวัน": "Daily trend", "อันดับ 1-3": "Position 1-3", "กล่าวถึงและอ้างอิง": "Mention and citation", "กล่าวถึงอย่างเดียว": "Mention only", "อ้างอิงอย่างเดียว": "Citation only", "ไม่พบแบรนด์": "Brand not found",
  "มุมบวก": "Positive", "มุมกลาง": "Neutral", "มุมลบ": "Negative", "ค่าใช้จ่ายรายเดือน (บาท)": "Spend by month (THB)", "จำนวนคำขอตามสถานะ": "Requests by status", "บทความต่อวัน": "Articles per day", "บทความตามสถานะ": "Articles by status", "บทความตามระบบ": "Articles by system",
  "Lead ตามช่องทาง": "Leads by channel", "Lead ตามสถานะ": "Leads by status", "คลิกตามอุปกรณ์": "Clicks by device", "คลิกตามประเทศ": "Clicks by country", "จำนวนคำค้นหา": "Number of queries",
  "คลิกรายวัน": "Clicks by day", "การแสดงผลรายวัน": "Impressions by day", "เวลาตอบกลับเฉลี่ยรายวัน (ms)": "Average response by day (ms)", "อัตราการกล่าวถึงแบรนด์รายวัน (%)": "Brand mention rate by day (%)", "อัตราการกล่าวถึงรายรอบสแกน (%)": "Mention rate by scan (%)",
  // Charts and tables of the PDF pages.
  "CTR ที่ควรได้": "Expected CTR",
  "หน้าที่แย่งอันดับกัน": "Competing pages",
  "สัดส่วนคลิก": "Share of clicks",
  "คำขอและลิงก์ที่เผยแพร่รายเดือน": "Requests and published links per month",
  "Uptime รายวัน (%)": "Daily uptime (%)",
  "ไม่ติด 20 อันดับแรก": "Outside the top 20",
  "จุดที่ติด 3 อันดับแรก": "Points in the top 3",
  "จุดที่ติด 10 อันดับแรก": "Points in the top 10",
  "อันดับดีที่สุด": "Best position",
  "จุดที่พบ": "Points found",
  "ชื่อธุรกิจ": "Business",
  "พบในกี่จุด (%)": "Points found (%)",
  "ยอดขายรายวัน": "Sales per day",
  "Lead ใหม่": "New lead",
  "มุมผสม": "Mixed",
  "ดี": "Good",
  "พอใช้": "Fair",
  "ต้องปรับปรุง": "Needs work",
  "อัตราการกล่าวถึง": "Mention rate",
  "อัตราการอ้างอิงเว็บเรา": "Citation rate of our site",
  "ลำดับเฉลี่ยในคำตอบ": "Average order in answers",
  "มุมมองของ AI ต่อแต่ละแบรนด์ (จำนวนคำตอบ)": "How AI sees each brand (answers)",
  "ทุกคำตอบ": "All answers",
  "ปรากฏอย่างใดอย่างหนึ่ง": "Mentioned or cited",
  "คำตอบของ AI แต่ละแพลตฟอร์ม (จำนวนคำตอบ)": "Answers from each AI platform",
  "ทุกแพลตฟอร์ม": "All platforms",
  "กลุ่มคำที่ AI ใช้ค้นหา": "Query groups AI searches with",
  "คำที่ AI ใช้ค้นหาบ่อยที่สุด": "Queries AI uses most",
  "จำนวนครั้ง": "Times",
  "อัตราการกล่าวถึงเทียบคู่แข่ง": "Mention rate against competitors",
  "เว็บของเรา": "Our site",
  "เว็บคู่แข่ง": "Competitor sites",
  "เว็บอื่น": "Other sites",
  "เว็บที่ AI อ้างอิงบ่อยที่สุด (จำนวนคำตอบ)": "Sites AI cites most (answers)",
  "เรื่องที่ AI พูดถึงแบรนด์ (จำนวนคำตอบ)": "What AI says about the brand (answers)",
  "คำถามที่ใช้ถาม AI": "Questions asked",
  "แพลตฟอร์ม": "Platform",
  "คำตอบ": "Answers",
  "คู่แข่งที่ดีที่สุด": "Best competitor",
  "เทียบรายเดือน": "Month by month",
  "ลำดับเฉลี่ย": "Average order",
  "ราคา / ความคุ้มค่า": "Price / value",
  "คุณภาพ": "Quality",
  "การบริการ": "Service",
  "ความน่าเชื่อถือ": "Trust",
  "ความเชี่ยวชาญ": "Expertise",
  "รีวิว / เสียงผู้ใช้": "Reviews / user voice",
  "ความสะดวก": "Convenience",
  "ความหลากหลาย": "Range",
  "นวัตกรรม / เทคโนโลยี": "Innovation / technology",
  "ความปลอดภัย / มาตรฐาน": "Safety / standards",
  "ความรวดเร็ว": "Speed",
  "บริการหลังการขาย": "After-sales service",
  "โปรโมชัน": "Promotions",
  "ทำเล / สาขา": "Location / branches",
  "อื่น ๆ": "Other",
};

const D = "(\\d{4}-\\d{2}-\\d{2})";
/** Sentences with a number or a name in them. `$P` = the report period, `$C` = the comparison period. */
const SENTENCES: [RegExp, string][] = [
  [/^ไม่มีบทความที่กำหนดเผยแพร่ในช่วง .+? \(มี (\d+) บทความที่ยังไม่กำหนดวัน\)$/, "No articles are scheduled in $P ($1 articles have no date yet)"],
  [/^ไม่มีบทความที่กำหนดเผยแพร่ในช่วง .+$/, "No articles are scheduled in $P"],
  [/^มี (\d+) บทความที่ยังไม่กำหนดวันเผยแพร่ ไม่นับในรายงานนี้$/, "$1 articles have no publish date and are not counted"],
  [/^ตารางแสดง (\d+) บทความล่าสุดจากทั้งหมด (\d+) บทความ$/, "The table shows the latest $1 of $2 articles"],
  [/^แบรนด์นี้ยังไม่ได้ตั้งค่าใน Brand Radar$/, "This brand is not set up in Brand Radar yet"],
  [/^ไม่มีผลสแกน Brand Radar ในช่วง .+$/, "No Brand Radar scan in $P"],
  [/^ไม่มีผลสแกนในช่วง .+ จึงไม่มีตัวเลขเปรียบเทียบ$/, "No scan in $C, so there is nothing to compare with"],
  [/^บางรอบสแกนใช้ชุดคำถาม.+$/, "Some scans used a different set of questions or AIs, so a change may come from the questions"],
  [/^ไม่มีคำขอ Backlink ที่ลงงบ.+$/, "No backlink requests in the months of $P"],
  [/^Backlink เก็บงบเป็นรายเดือน.+$/, "Backlink budgets are kept by month, so this part counts whole months"],
  [/^เทียบกับ เดือน .+$|^เทียบกับเดือน .+$/, "Compared with the same number of earlier months"],
  [/^Search Console ไม่มีข้อมูลของ (\S+) ในช่วง .+$/, "Search Console has no data for $1 in $P"],
  [new RegExp(`^เทียบกับ ${D} ถึง ${D} .*$`), "Compared with $1 to $2 (the same number of days)"],
  [/^ข้อมูล Search Console มักช้ากว่าปัจจุบัน 2-3 วัน$/, "Search Console data is usually 2-3 days behind"],
  [new RegExp(`^ข้อมูลล่าสุดที่ Google ส่งให้คือวันที่ ${D}$`), "The latest day Google has sent is $1"],
  [/^ตารางคำค้นหาเก็บ (\d+) คำแรกตามจำนวนคลิก$/, "The query table keeps the first $1 queries by clicks"],
  [/^ช่วงเวลาของรายงานไม่ถูกต้อง.*$/, "The report period is not valid"],
  [/^ไม่มี lead และไม่มีผู้เข้าเว็บ.+$/, "LINE Tracking recorded no leads and no visitors in $P"],
  [/^กราฟรายวันแสดงไม่เกิน 90 วันล่าสุดของช่วงเวลา$/, "The daily chart shows the last 90 days of the period at most"],
  [/^วันสุดท้ายของช่วงยังไม่จบวัน.+$/, "The last day of the period is not over, so its numbers are not complete"],
  [/^.+ จึงยังคิด CPA ไม่ได้$/, "Ad spend is not complete, so CPA cannot be worked out"],
  [new RegExp(`^สแกนที่เสร็จครั้งล่าสุดคือวันที่ ${D}.*$`), "The latest finished scan is from $1 (outside the report period)"],
  [/^ไม่มีการสแกนอันดับ Google Maps ที่เสร็จสมบูรณ์ในช่วง .+$/, "No finished Google Maps scan in $P"],
  [new RegExp(`^ใช้ผลสแกนวันที่ ${D} \\(.*?(\\d+) ครั้ง\\)$`), "Uses the scan of $1 (the latest of $2 finished in the period)"],
  [new RegExp(`^เทียบกับสแกนล่าสุดของช่วงเปรียบเทียบ .+ วันที่ ${D}$`), "Compared with the latest scan of the comparison period, $1"],
  [new RegExp(`^ไม่มีสแกนในช่วงเปรียบเทียบ .+ วันที่ ${D}$`), "No scan in the comparison period, so compared with the first scan of this period, $1"],
  [/^ไม่มีสแกนให้เปรียบเทียบ.+$/, "No other scan to compare with, so no change is shown"],
  [/^อันดับเป็นตัวเลขยิ่งน้อยยิ่งดี.+$/, "A lower rank is better. The average counts only the points where the business ranks"],
  [/^ไม่แสดงข้อมูลคู่แข่ง.+$/, "Competitors are not shown because this scan is too old"],
  [/^ช่วงเวลารายงานยังไม่เริ่มหรือวันที่ไม่ถูกต้อง.+$/, "The report period has not started or is not valid"],
  [/^เริ่มติดตามเว็บนี้หลังช่วงเวลารายงาน \(เริ่ม (.+)\)$/, "Monitoring of this website started after the report period ($1)"],
  [/^ช่วงเวลายาวเกิน (\d+) วัน.+$/, "The period is longer than $1 days: only the last $1 days are used"],
  [/^ไม่มีการตรวจเว็บนี้ในช่วงเวลารายงาน$/, "This website was not checked in the report period"],
  [/^มี (\d+) วันในช่วงนี้ที่ไม่มีข้อมูลการตรวจ.+$/, "$1 days in this period have no checks (not monitored yet, paused, or old data removed)"],
  [/^ข้อมูลที่เก่ากว่า 30 วันมาจากสรุปรายวัน.+$/, "Data older than 30 days comes from daily summaries (UTC days), not from single checks"],
  [/^ช่วงเวลารายงานยังไม่จบ นับถึงปัจจุบัน$/, "The report period is not over: counted up to now"],
  [new RegExp(`^เริ่มติดตามเว็บนี้วันที่ ${D}.*$`), "Monitoring of this website started on $1; uptime is counted from that day"],
  [/^แสดง incident ล่าสุด (\d+) รายการแรกเท่านั้น$/, "Only the latest $1 incidents are shown"],
  [/^ช่วงเปรียบเทียบไม่มีข้อมูลหรือยังไม่เริ่ม$/, "The comparison period has no data"],
  [/^เทียบกับ .+$/, "Compared with $C"],
  [/^แสดง ([\d,]+) จาก ([\d,]+) แถว ครบทุกแถวในไฟล์ Google Sheet$/, "$1 of $2 rows. The Google Sheet file has every row"],
  [/^Website Monitor: (.+) รายวัน$/, "Website Monitor: $1 by day"],
];

/** null = no English for this sentence */
export function englishSentence(thai: string, period: string, compare: string): string | null {
  for (const [re, to] of SENTENCES) {
    const m = thai.match(re);
    if (m) return to.replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? "").replace("$P", () => period).replace("$C", () => compare);
  }
  return null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The same rules as `rangeLabel` in period.ts */
export function englishRange(from: string, to: string): string {
  const [a, b] = [from, to].map((s) => ({ y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)) - 1, d: Number(s.slice(8, 10)) }));
  if (!MONTHS[a.m] || !MONTHS[b.m]) return `${from} – ${to}`;
  const short = (m: number) => MONTHS[m].slice(0, 3);
  if (from === to) return `${a.d} ${short(a.m)} ${a.y}`;
  if (a.d === 1 && b.d === new Date(Date.UTC(b.y, b.m + 1, 0)).getUTCDate()) {
    if (a.y === b.y && a.m === b.m) return `${MONTHS[a.m]} ${a.y}`;
    if (a.y === b.y && a.m === 0 && b.m === 11) return `${a.y}`;
    return a.y === b.y ? `${MONTHS[a.m]} – ${MONTHS[b.m]} ${b.y}` : `${MONTHS[a.m]} ${a.y} – ${MONTHS[b.m]} ${b.y}`;
  }
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${short(a.m)} ${a.y}`;
  return `${a.d} ${short(a.m)}${a.y === b.y ? "" : ` ${a.y}`} – ${b.d} ${short(b.m)} ${b.y}`;
}
