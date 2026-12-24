import Link from "next/link";
import { PageHeader } from "@/components/ds";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAuthSession } from "@/lib/session";
import { isLineTrackingAdmin } from "@/lib/line-tracking/access";
import { guardProjectPage } from "@/lib/line-tracking/pageGuard";
import { countPlainConnections } from "@/lib/line-tracking/services/connectionStore";
import { encryptStoredConnectionsAction, renameProjectAction, saveProjectFeaturesAction, setProjectLogoAction, updateProjectWebsiteAction } from "@/lib/line-tracking/actions";
import { getProjectLogo } from "@/lib/line-tracking/services/projectLogoStore";
import { ProjectLogoField } from "@/components/line-tracking/ProjectLogoField";
import { PROJECT_WEBSITE_ERROR_TEXT, PROJECT_WEBSITE_MAX, type ProjectWebsiteError } from "@/lib/line-tracking/projectWebsite";
import {
  PROJECT_NAME_FEATURE_LABEL,
  PROJECT_NAME_MAX,
  PROJECT_RENAME_ERROR_TEXT,
  type ProjectRenameError,
} from "@/lib/line-tracking/projectRename";
import { isConvertCakeProject } from "@/lib/line-tracking/services/convertCakeSheetSync";
import { PROJECT_FEATURES } from "@/lib/line-tracking/projectFeatures";
import { loadProjectFeatures } from "@/lib/line-tracking/services/projectFeatures";

export const dynamic = "force-dynamic";

// Project settings hub — Conversion Mapping moved here from the setup wizard so
// day-to-day configuration lives in one predictable place.
export default async function ProjectSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ renamed?: string; renameError?: string; featuresSaved?: string; websiteSaved?: string; websiteError?: string; encrypted?: string }>;
}) {
  const { projectId } = await params;
  const query = await searchParams;
  await guardProjectPage(projectId, { clientAllowed: false });
  const [project, session, logo] = await Promise.all([
    prisma.ltProject.findUnique({ where: { id: projectId }, select: { id: true, name: true, websiteUrl: true } }),
    getAuthSession(),
    getProjectLogo(projectId),
  ]);
  if (!project) notFound();
  const canManage = isLineTrackingAdmin(session?.user?.role);
  const plainConnections = canManage ? await countPlainConnections(projectId) : 0;

  const features = await loadProjectFeatures(project.id, project.name);

  // Rename form feedback.
  const renameError =
    typeof query.renameError === "string" && query.renameError in PROJECT_RENAME_ERROR_TEXT
      ? PROJECT_RENAME_ERROR_TEXT[query.renameError as ProjectRenameError]
      : null;
  const websiteError =
    typeof query.websiteError === "string" && query.websiteError in PROJECT_WEBSITE_ERROR_TEXT
      ? PROJECT_WEBSITE_ERROR_TEXT[query.websiteError as ProjectWebsiteError]
      : null;

  const items = [
    {
      href: `/line-tracking/projects/${project.id}/settings/conversion-mapping`,
      icon: "⚡",
      title: "Conversion Mapping",
      desc: "ตาราง event ทุกสถานะ Lead ต่อแพลตฟอร์ม · เปิด/ปิดกฎ · แก้ชื่อ event (standard/custom)",
      show: true,
    },
    {
      href: `/line-tracking/projects/${project.id}/settings/pdf-backfill`,
      icon: "📄",
      title: "อ่าน PDF ย้อนหลัง",
      desc: "อ่านใบเสนอราคา/ใบแจ้งหนี้/ใบเสร็จ PDF ที่ลูกค้าเคยส่งในแชท แล้วบันทึกลง Lead (เฉพาะแอดมิน)",
      show: canManage,
    },
    {
      href: `/line-tracking/projects/${project.id}/settings/sheet-status-sync`,
      icon: "📊",
      title: "ซิงก์สถานะจากชีท",
      desc: "อ่านสถานะ Lead จาก Google Sheet ของ Convert Cake เมื่อกดซิงก์ แล้วอัปเดตสถานะในระบบตามตารางเทียบ",
      show: isConvertCakeProject({ name: project.name, features }),
    },
  ].filter((i) => i.show);

  return (
    <div className="space-y-6">
      <PageHeader title={<>⚙️ Settings · {project.name}</>} subtitle={<>ตั้งค่าโปรเจกต์ — แยกจาก Setup Wizard เพื่อให้แก้ทีหลังได้ง่าย</>} />

      <form action={renameProjectAction} className="card p-5 space-y-3">
        <input type="hidden" name="projectId" value={project.id} />
        <div>
          <label className="mb-1 block text-sm font-medium text-gray-600" htmlFor="project-name">
            ชื่อโปรเจกต์
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              key={project.name}
              id="project-name"
              name="name"
              required
              maxLength={PROJECT_NAME_MAX}
              defaultValue={project.name}
              className="field-input"
            />
            <button type="submit" className="btn-primary shrink-0">
              บันทึกชื่อ
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            แก้ได้เฉพาะชื่อที่แสดง · ลิงก์ติดตาม (tracking link) ข้อมูล Lead เดิม และฟีเจอร์เฉพาะลูกค้าไม่เปลี่ยน
          </p>
        </div>

        {renameError && <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-600">{renameError}</p>}
        {!renameError && query.renamed === "1" && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">
            บันทึกชื่อโปรเจกต์แล้ว
          </p>
        )}
      </form>

      <ProjectLogoField projectId={project.id} projectName={project.name} logo={logo} action={setProjectLogoAction} />

      <form action={updateProjectWebsiteAction} className="card p-5 space-y-3">
        <input type="hidden" name="projectId" value={project.id} />
        <div>
          <label className="mb-1 block text-sm font-medium text-gray-600" htmlFor="project-website">
            ลิงก์เว็บไซต์ลูกค้า
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="project-website"
              name="websiteUrl"
              type="text"
              inputMode="url"
              maxLength={PROJECT_WEBSITE_MAX}
              defaultValue={project.websiteUrl ?? ""}
              placeholder="https://www.example.com"
              className="field-input"
            />
            <button type="submit" className="btn-primary shrink-0">
              บันทึกลิงก์
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            ใช้ตอนกด Test ในหน้า Setup (เช็คว่าวางโค้ดแล้วหรือยัง) และปุ่มกลับเว็บ · โค้ด Tracking, ลิงก์ติดตาม และข้อมูล Lead เดิมไม่เปลี่ยน · เว้นว่างได้
          </p>
        </div>
        {websiteError && <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-600">{websiteError}</p>}
        {!websiteError && query.websiteSaved === "1" && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">
            บันทึกลิงก์เว็บไซต์แล้ว
          </p>
        )}
      </form>

      {canManage && (
        <form
          id="project-features"
          key={features.join()}
          action={saveProjectFeaturesAction}
          className="card p-5 space-y-3"
        >
          <input type="hidden" name="projectId" value={project.id} />
          <p className="text-sm font-medium text-gray-600">ฟีเจอร์เฉพาะลูกค้า</p>
          {PROJECT_FEATURES.map((f) => (
            <label key={f} className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" name="features" value={f} defaultChecked={features.includes(f)} className="mt-1" />
              <span>
                {PROJECT_NAME_FEATURE_LABEL[f]}
                {f === "AUTO_PAID" && (
                  <span className="block text-xs text-slate-500">
                    เปิดแล้วสลิป/เอกสารจะตั้งสถานะ PAID ได้เองโดยไม่ต้องมีคนตรวจ
                  </span>
                )}
              </span>
            </label>
          ))}
          <button type="submit" className="btn-primary">
            บันทึกฟีเจอร์
          </button>
          {query.featuresSaved === "1" && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">
              บันทึกฟีเจอร์แล้ว
            </p>
          )}
        </form>
      )}

      {!canManage && (
        <div className="card p-5 text-sm text-slate-500">เฉพาะผู้ดูแลระบบ (ADMIN) แก้การเชื่อมต่อได้</div>
      )}
      {canManage && (plainConnections > 0 || query.encrypted !== undefined) && (
        <div className="card p-5 space-y-2">
          <h2 className="text-sm font-semibold text-slate-800">ความปลอดภัยของการเชื่อมต่อ</h2>
          {plainConnections > 0 && (
            <form action={encryptStoredConnectionsAction.bind(null, project.id)} className="flex flex-wrap items-center gap-3">
              <p className="text-xs text-slate-500">มีค่าการเชื่อมต่อ {plainConnections} รายการที่ยังไม่ได้เข้ารหัส</p>
              <button type="submit" className="btn-secondary text-xs">เข้ารหัสค่าที่บันทึกไว้</button>
            </form>
          )}
          {query.encrypted === "nokey" ? (
            <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-600">
              เซิร์ฟเวอร์ไม่มี WP_ENCRYPTION_KEY จึงเข้ารหัสไม่ได้ ไม่มีข้อมูลใดถูกเปลี่ยน
            </p>
          ) : (
            query.encrypted !== undefined &&
            plainConnections === 0 && <p className="text-xs text-emerald-700">เข้ารหัสค่าการเชื่อมต่อแล้ว</p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            className="card p-5 flex items-start gap-3 border border-slate-200 transition-colors hover:border-brand-blue/40 hover:bg-brand-blue/5"
          >
            <span className="text-2xl">{i.icon}</span>
            <span>
              <span className="block font-semibold text-slate-800">{i.title}</span>
              <span className="mt-0.5 block text-xs text-slate-500">{i.desc}</span>
            </span>
          </Link>
        ))}
      </div>

      <Link href={`/line-tracking/projects/${project.id}/setup`} className="btn-secondary text-sm">
        ← กลับไป Setup Wizard
      </Link>
    </div>
  );
}
