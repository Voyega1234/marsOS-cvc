/** Thai labels of the inspector: field keys, enum values, node types. Unknown keys fall back to the key itself. */

export const NODE_TYPE_LABEL: Record<string, string> = {
  container: "กล่อง",
  heading: "หัวข้อ",
  text: "ข้อความ",
  image: "รูปภาพ",
  video: "วิดีโอ",
  button: "ปุ่ม",
  "icon-box": "กล่องไอคอน",
  spacer: "ช่องว่าง",
};

export const FIELD_LABEL: Record<string, string> = {
  // container
  htmlTag: "แท็ก HTML",
  contentWidth: "ความกว้างเนื้อหา",
  boxedWidth: "ความกว้างสูงสุดของเนื้อหา",
  width: "ความกว้าง",
  minHeight: "ความสูงขั้นต่ำ",
  direction: "ทิศทางการจัดเรียง",
  justify: "การจัดแนวหลัก",
  alignItems: "การจัดแนวขวาง",
  gap: "ระยะห่างระหว่างรายการ",
  wrap: "การขึ้นบรรทัดใหม่",
  padding: "ระยะขอบใน",
  margin: "ระยะขอบนอก",
  background: "สีพื้นหลัง",
  backgroundImage: "รูปพื้นหลัง",
  border: "เส้นขอบ",
  borderColor: "สีเส้นขอบ",
  radius: "มุมโค้ง",
  shadow: "เงา",
  overflow: "ส่วนที่ล้น",
  // heading / text
  text: "ข้อความ",
  tag: "แท็กหัวข้อ",
  link: "ลิงก์",
  html: "เนื้อหา",
  align: "การจัดวาง",
  color: "สีตัวอักษร",
  typography: "ตัวอักษร",
  linkColor: "สีลิงก์",
  // image
  image: "รูปภาพ",
  size: "ขนาด",
  caption: "คำบรรยายภาพ",
  maxWidth: "ความกว้างสูงสุด",
  height: "ความสูง",
  fit: "การปรับรูป",
  // video
  youtubeUrl: "ลิงก์ YouTube",
  aspect: "สัดส่วนภาพ",
  // button
  textColor: "สีข้อความ",
  hoverText: "สีข้อความเมื่อชี้",
  hoverBackground: "สีพื้นเมื่อชี้",
  icon: "ไอคอน",
  iconPosition: "ตำแหน่งไอคอน",
  // icon-box
  title: "หัวข้อ",
  description: "คำอธิบาย",
  titleTag: "แท็กหัวข้อ",
  position: "ตำแหน่งไอคอน",
  textAlign: "การจัดวางข้อความ",
  iconColor: "สีไอคอน",
  iconSize: "ขนาดไอคอน",
  iconSpace: "ระยะห่างไอคอน",
  titleColor: "สีหัวข้อ",
  titleTypography: "ตัวอักษรหัวข้อ",
  descriptionColor: "สีคำอธิบาย",
  descriptionTypography: "ตัวอักษรคำอธิบาย",
  titleSpace: "ระยะห่างหัวข้อ",
  // advanced
  cssId: "CSS ID",
  cssClasses: "CSS Class",
  zIndex: "ลำดับชั้น (z-index)",
};

/** Same key, different meaning in another section. */
const SECTION_LABEL: Record<string, string> = {
  "advanced.position": "ตำแหน่ง (CSS)",
};

export function fieldLabel(section: string, key: string): string {
  return SECTION_LABEL[`${section}.${key}`] ?? FIELD_LABEL[key] ?? key;
}

/** Labels of enum values; a value without a label is shown as it is. */
export const VALUE_LABEL: Record<string, string> = {
  "": "ค่าเริ่มต้น",
  start: "ชิดต้น / ซ้าย",
  center: "กลาง",
  end: "ชิดท้าย / ขวา",
  justify: "เต็มแนว",
  stretch: "ยืดเต็ม",
  "space-between": "กระจายชิดขอบ",
  "space-around": "กระจายรอบ",
  "space-evenly": "กระจายเท่ากัน",
  row: "แนวนอน",
  column: "แนวตั้ง",
  "row-reverse": "แนวนอน (กลับด้าน)",
  "column-reverse": "แนวตั้ง (กลับด้าน)",
  nowrap: "ไม่ขึ้นบรรทัดใหม่",
  wrap: "ขึ้นบรรทัดใหม่",
  boxed: "จำกัดความกว้าง",
  full: "เต็มความกว้าง",
  visible: "แสดงทั้งหมด",
  hidden: "ซ่อนส่วนที่ล้น",
  auto: "เลื่อนได้",
  large: "ใหญ่",
  fill: "เติมเต็ม",
  cover: "คลุมพื้นที่",
  contain: "พอดีกรอบ",
  xs: "เล็กมาก",
  sm: "เล็ก",
  md: "กลาง",
  lg: "ใหญ่",
  xl: "ใหญ่มาก",
  "block-start": "ด้านบน",
  "inline-start": "ด้านซ้าย",
  "inline-end": "ด้านขวา",
  solid: "เส้นทึบ",
  dashed: "เส้นประ",
  dotted: "จุดไข่ปลา",
  double: "เส้นคู่",
  none: "ไม่แปลง",
  uppercase: "ตัวพิมพ์ใหญ่",
  lowercase: "ตัวพิมพ์เล็ก",
  capitalize: "ขึ้นต้นด้วยตัวใหญ่",
  normal: "ปกติ",
  italic: "ตัวเอียง",
  section: "section",
};

export function valueLabel(value: string): string {
  return Object.prototype.hasOwnProperty.call(VALUE_LABEL, value) ? (VALUE_LABEL[value] as string) : value;
}

export const DEVICE_BADGE: Record<string, string> = { tablet: "แท็บเล็ต", mobile: "มือถือ" };
