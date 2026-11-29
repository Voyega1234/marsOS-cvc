import { Coins } from "lucide-react";

/** Always-visible reminder next to every button that calls a model. */
export default function AiCostNotice({ className }: { className?: string }) {
  return (
    <p className={`flex items-center gap-1 text-xs text-gray-500 ${className ?? ""}`}>
      <Coins className="h-3.5 w-3.5 shrink-0" aria-hidden />
      เรียก AI มีค่าใช้จ่าย ระบบบันทึกในหน้า AI Cost
    </p>
  );
}
