import { toast } from "sonner";
import { isSafeHttpUrl } from "./filters";

/**
 * Copies the reply, then opens the post in a new tab so the team can paste it by hand. Nothing is posted for them.
 * When the copy fails the tab is not opened, so nobody lands on the post with an empty clipboard.
 */
export async function copyReplyAndOpen(text: string, url: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast.error("คัดลอกไม่สำเร็จ ลองเลือกข้อความแล้วคัดลอกเอง");
    return;
  }
  toast.success("คัดลอกคำตอบแล้ว วางในช่อง comment ได้เลย");
  if (!isSafeHttpUrl(url)) return;
  const w = window.open(url, "_blank");
  if (w) w.opener = null;
  else toast.info("เบราว์เซอร์ไม่ให้เปิดแท็บใหม่ กดที่หัวข้อโพสต์แทน");
}
