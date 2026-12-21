"use client";

import { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useSession } from "@/components/layout/SessionProvider";
import { NotificationBell } from "./NotificationBell";
import { CommandMenu } from "./CommandMenu";
import { Kbd } from "@/components/ui/kbd";
import { useMars } from "@/lib/context/mars-context";
import { IconBolt } from "@tabler/icons-react";
import { fetchProjectsList } from "@/lib/client/projects-list";

const PAGE_LABELS: Record<string, string> = {
  "/dashboard":            "หน้าหลัก",
  "/morning-brief":        "News & Update",
  "/mars-report":          "Mars Report",
  "/upload-article":       "Upload Article",
  "/pbn-backlinks":        "PBN Backlinks",
  "/keyword-research":     "Keyword Research",
  "/brand-radar":          "Brand Radar",
  "/seeding":             "Seeding",
  "/content-engine":       "Content Engine",
  "/image-studio":         "Image Studio",
  "/settings/ai-cost":     "AI Cost",
  "/admin/users":          "Users",
  "/my-tasks":             "งานของฉัน",
  "/calendar":             "ปฏิทิน",
  "/projects":             "SEO SME",
  "/articles":             "บทความ",
  "/review":               "รอ Review",
  "/content-studio":       "Content Studio",
  "/ai-jobs":              "งานที่กำลังทำ",
  "/prompts":              "Prompt Library",
  "/templates":            "Templates",
  "/backlink-assistant":   "Backlink",
  "/ai-seo-report":        "SEO Report",
  "/ai-connect":           "เชื่อมต่อ AI",
  "/users":                "ทีมงาน",
  "/activity-logs":        "Activity Logs",
  "/setup":                "เริ่มใช้งาน",
  "/settings":             "ตั้งค่า",
  "/notifications":        "การแจ้งเตือน",
};

// leading = ปุ่มเปิดเมนูซ้ายบนมือถือ (ส่งมาจาก AppLayout เพราะ CLIENT ไม่มี SidebarProvider)
export function ProTopBar({ leading }: { leading?: React.ReactNode } = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const { enterFront } = useMars();
  const { data: session } = useSession();
  const isClient = session?.user?.role === 'CLIENT';
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>("ALL");
  const [showProjectPicker, setShowProjectPicker] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [demoDismissed, setDemoDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("mars_demo_dismissed") === "1";
  });
  // null = ยังไม่รู้สถานะ (ไม่โชว์แบนเนอร์จนกว่าจะเช็คเสร็จ)
  const [aiConnected, setAiConnected] = useState<boolean | null>(null);

  function dismissDemo() {
    localStorage.setItem("mars_demo_dismissed", "1");
    setDemoDismissed(true);
  }

  useEffect(() => {
    fetch("/api/ai/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setAiConnected(Boolean(d.connected)); })
      .catch(() => {});
  }, []);

  const pageLabel =
    Object.entries(PAGE_LABELS).find(([k]) => pathname === k || (k !== "/dashboard" && pathname.startsWith(k)))?.[1] ?? "Console";

  // Global Cmd+K
  useEffect(() => {
    function down(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  useEffect(() => {
    fetchProjectsList()
      .then((data) => { if (Array.isArray(data)) setProjects(data as { id: string; name: string }[]); })
      .catch(() => {});
  }, []);

  // ให้ตัวเลือกบนแถบบนสะท้อนโปรเจกต์ที่กำลังเปิดอยู่ (/projects/[id]) — เปลี่ยนหน้าแล้วป้ายต้องตาม
  useEffect(() => {
    const m = pathname?.match(/^\/projects\/([^/?#]+)/);
    setSelectedProject(m ? m[1] : "ALL");
  }, [pathname]);

  const selectedProjectName = projects.find((p) => p.id === selectedProject)?.name ?? "All Projects";

  // กดเลือกโปรเจกต์ = พาไปหน้าโปรเจกต์นั้นจริง ๆ, All Projects = หน้ารวม Clients (/projects)
  function goToProject(id: string) {
    setSelectedProject(id);
    setShowProjectPicker(false);
    router.push(id === "ALL" ? "/projects" : `/projects/${id}`);
  }

  return (
    <>
      <CommandMenu open={cmdOpen} onOpenChange={setCmdOpen} />

      {/* แบนเนอร์เตือนเมื่อ AI ยังไม่ได้เชื่อมต่อจริงเท่านั้น (เช็คจาก /api/ai/status) */}
      {!demoDismissed && !isClient && aiConnected === false && (
        <div className="mx-2 mt-2 md:mx-6 md:mt-3 rounded-full bg-amber-50 border border-amber-100 px-4 py-1.5 flex items-center gap-2 text-xs text-amber-700">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
          <span className="font-medium">AI ยังไม่ได้เชื่อมต่อ</span>
          <span className="hidden md:inline text-amber-500">— local: รัน ./scripts/gcloud-adc.sh · หรือใส่ key ที่</span>
          <Link href="/ai-connect" className="underline underline-offset-2 font-medium hover:text-amber-800">เชื่อมต่อ AI</Link>
          <button onClick={dismissDemo} className="ml-auto text-amber-400 hover:text-amber-700 transition-colors p-0.5 rounded" aria-label="ปิด">✕</button>
        </div>
      )}

      {/* แถบบนลอยแบบกระจก — ชั้นกระจกแยกเป็นลูก (ไม่ใส่ backdrop-filter ที่ตัวแถบ)
          เพราะ backdrop-filter ทำให้ลูกที่เป็น position:fixed (ฉากปิดเมนูเลือกโปรเจกต์) ยึดกับแถบแทนทั้งจอ */}
      <div className="sticky top-2 md:top-3 z-30 mx-2 mt-2 md:mx-6 md:mt-3 px-3 md:px-4 py-2 flex items-center gap-2 md:gap-3">
        <div aria-hidden className="glass absolute inset-0 -z-10 rounded-[22px]" />
        {leading}
        {/* Mars back button */}
        <button
          onClick={enterFront}
          className="flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-gray-500 hover:text-brand-navy hover:bg-white/80 transition-colors shrink-0"
        >
          <IconBolt className="h-3.5 w-3.5" />
          MarsOS
        </button>
        <span className="hidden md:inline text-gray-300 shrink-0">/</span>

        {/* Page Label — มือถือซ่อน (หัวหน้าเพจมีชื่ออยู่แล้ว) */}
        <div className="hidden md:block flex-shrink-0">
          <h1 className="text-sm font-semibold text-brand-navy">{pageLabel}</h1>
        </div>

        {/* Project Switcher — hidden for CLIENT */}
        {!isClient && projects.length > 0 && (
          <div className="relative min-w-0 md:flex-shrink-0">
            <button
              onClick={() => setShowProjectPicker(!showProjectPicker)}
              className="flex max-w-full items-center gap-2 px-3 py-1.5 text-xs font-medium bg-white/70 border border-white rounded-full hover:bg-white transition-colors"
            >
              <span className="w-2 h-2 shrink-0 rounded-full bg-brand-blue" />
              <span className="min-w-0 max-w-32 truncate text-gray-700">{selectedProjectName}</span>
              <ChevronDown className="h-3 w-3 text-gray-400" />
            </button>
            {showProjectPicker && (
              <div className="absolute top-full left-0 mt-2 w-60 max-w-[calc(100vw-1.5rem)] max-h-[70vh] overflow-y-auto bg-white border border-gray-100 rounded-2xl shadow-xl z-50 p-1.5">
                <button
                  onClick={() => goToProject("ALL")}
                  className={`w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-left hover:bg-brand-mist transition-colors ${selectedProject === "ALL" ? "text-brand-blue font-medium bg-brand-blue/10" : "text-gray-700"}`}
                >
                  All Projects · หน้ารวม Clients
                </button>
                {projects.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => goToProject(p.id)}
                    className={`w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-left hover:bg-brand-mist transition-colors ${selectedProject === p.id ? "text-brand-blue font-medium bg-brand-blue/10" : "text-gray-700"}`}
                  >
                    <span className="w-2 h-2 rounded-full bg-brand-soft flex-shrink-0" />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
            )}
            {showProjectPicker && (
              <div className="fixed inset-0 z-40" onClick={() => setShowProjectPicker(false)} />
            )}
          </div>
        )}

        {/* Search bar — hidden for CLIENT */}
        {!isClient && (
          <button
            onClick={() => setCmdOpen(true)}
            aria-label="ค้นหา"
            className="ml-auto md:ml-0 shrink-0 md:shrink md:flex-1 md:max-w-md flex items-center gap-2 p-2 md:px-3.5 md:py-1.5 text-sm bg-white/70 border border-white rounded-full hover:bg-white transition-colors text-gray-400 text-left"
          >
            <Search className="h-3.5 w-3.5 flex-shrink-0" />
            <span className="hidden md:inline flex-1">ค้นหา หรือสั่งงาน...</span>
            <KbdGroup className="hidden md:flex items-center gap-0.5">
              <Kbd>⌘</Kbd><Kbd>K</Kbd>
            </KbdGroup>
          </button>
        )}

        <div className="flex shrink-0 items-center gap-2 md:ml-auto">
          {!isClient && <NotificationBell />}
        </div>
      </div>
    </>
  );
}

// re-export KbdGroup locally to avoid unused import warning
function KbdGroup({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={className}>{children}</span>;
}
