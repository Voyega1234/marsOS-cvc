/** Status unions, Thai labels and the DTOs the Website Builder APIs return. Pure: safe in client components. */

// ── Customers ───────────────────────────────────────────────────────────────
export const CUSTOMER_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];
export const CUSTOMER_STATUS_LABEL: Record<CustomerStatus, string> = {
  ACTIVE: "ใช้งานอยู่",
  ARCHIVED: "เก็บแล้ว",
};

// ── Projects ────────────────────────────────────────────────────────────────
export const PROJECT_STATUSES = [
  "DRAFT", "DESIGNING", "IN_REVIEW", "APPROVED", "DEPLOYED", "HANDED_OVER", "ARCHIVED",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  DRAFT: "ฉบับร่าง",
  DESIGNING: "กำลังออกแบบ",
  IN_REVIEW: "รอลูกค้าตรวจ",
  APPROVED: "อนุมัติแล้ว",
  DEPLOYED: "ขึ้นเว็บแล้ว",
  HANDED_OVER: "ส่งมอบแล้ว",
  ARCHIVED: "เก็บแล้ว",
};

export const PROJECT_LANGUAGES = ["th", "en", "both"] as const;
export type ProjectLanguage = (typeof PROJECT_LANGUAGES)[number];
export const LANGUAGE_LABEL: Record<ProjectLanguage, string> = {
  th: "ไทย",
  en: "อังกฤษ",
  both: "ไทย + อังกฤษ",
};

export const SITE_TYPES = [
  { value: "company", label: "เว็บไซต์บริษัท" },
  { value: "landing", label: "แลนดิ้งเพจ" },
  { value: "ecommerce", label: "ร้านค้าออนไลน์" },
  { value: "portfolio", label: "ผลงาน / พอร์ตโฟลิโอ" },
  { value: "blog", label: "บล็อก / ข่าวสาร" },
  { value: "other", label: "อื่น ๆ" },
] as const;

export function statusOf<T extends string>(list: readonly T[], v: string, fallback: T): T {
  return (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

// ── WordPress connections ──────────────────────────────────────────────────
export const CONNECTION_ROLES = ["PREVIEW", "DESTINATION"] as const;
export type ConnectionRole = (typeof CONNECTION_ROLES)[number];
export const CONNECTION_ROLE_LABEL: Record<ConnectionRole, string> = {
  PREVIEW: "เว็บพรีวิว",
  DESTINATION: "เว็บปลายทาง",
};

export const CONNECTION_STATUSES = ["UNVERIFIED", "CONNECTED", "ERROR", "REVOKED"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];
export const CONNECTION_STATUS_LABEL: Record<ConnectionStatus, string> = {
  UNVERIFIED: "ยังไม่ตรวจ",
  CONNECTED: "เชื่อมต่อแล้ว",
  ERROR: "เชื่อมต่อไม่ได้",
  REVOKED: "ยกเลิกแล้ว",
};

// ── Settings ────────────────────────────────────────────────────────────────
export interface WbSettings {
  defaultLanguage: ProjectLanguage;
  previewLinkDays: number;
  maxHomepageVariants: number;
  autosaveSeconds: number;
}
export const DEFAULT_SETTINGS: WbSettings = {
  defaultLanguage: "th",
  previewLinkDays: 14,
  maxHomepageVariants: 3,
  autosaveSeconds: 15,
};

// ── Assets ──────────────────────────────────────────────────────────────────
export const ASSET_KINDS = ["IMAGE", "LOGO", "FONT", "PACKAGE", "INTERCHANGE", "OTHER"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
/** Kinds that may be uploaded through the assets API (images only for now). */
export const UPLOAD_ASSET_KINDS = ["IMAGE", "LOGO"] as const;

// ── DTOs ────────────────────────────────────────────────────────────────────
export interface CustomerDto {
  id: string;
  name: string;
  industry: string | null;
  website: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  status: CustomerStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerListItem extends CustomerDto {
  projectCount: number;
}

export interface BrandColor {
  name: string;
  value: string;
}

export interface CompanyProfileDto {
  customerId: string;
  businessSummary: string;
  services: string[];
  targetAudience: string;
  toneOfVoice: string;
  sellingPoints: string[];
  brandColors: BrandColor[];
  brandFonts: string[];
  logoAssetId: string | null;
  sourceNotes: string;
  sourceUrls: string[];
  analyzedAt: string | null;
  updatedAt: string | null;
}

export interface ProjectDto {
  id: string;
  customerId: string;
  customerName: string;
  name: string;
  status: ProjectStatus;
  language: ProjectLanguage;
  siteType: string | null;
  brief: string | null;
  revision: number;
  locked: boolean;
  activeVariantId: string | null;
  previewConnectionId: string | null;
  destinationConnectionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PagePreview {
  id: string;
  title: string;
  isHome: boolean;
}

export interface ProjectListItem extends ProjectDto {
  pageCount: number;
  pageVersionCount: number;
  /** First 5 pages in sortOrder (home page first when the project has one). */
  pagePreviews: PagePreview[];
}

export interface ProjectProgress {
  hasProfile: boolean;
  variantCount: number;
  critiqueCount: number;
  hasSelectedVariant: boolean;
  hasDesignMd: boolean;
  pageCount: number;
  pageVersionCount: number;
  previewCount: number;
  approved: boolean;
  deployedCount: number;
  handoverCompleted: boolean;
}

export interface CustomerDetail {
  customer: CustomerDto;
  profile: CompanyProfileDto;
  projects: ProjectListItem[];
}

export interface WpCapabilities {
  wpRestOk: boolean;
  authOk: boolean;
  isAdmin: boolean;
  siteName: string;
  elementor: boolean;
  elementorPro: boolean;
  yoast: boolean;
  bridge: boolean;
  bridgeStatus?: unknown;
  checkedAt: string;
}

/** A WordPress connection as the API returns it. Never carries any secret. */
export interface ConnectionDto {
  id: string;
  customerId: string | null;
  customerName: string;
  name: string;
  role: ConnectionRole;
  siteUrl: string;
  usernameMasked: string;
  hasPassword: boolean;
  status: ConnectionStatus;
  capabilities: WpCapabilities | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AssetDto {
  id: string;
  kind: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  projectId: string | null;
  customerId: string | null;
  libraryId: string | null;
  createdAt: string;
  url: string;
}

export interface OverviewDto {
  customersActive: number;
  projectsByStatus: Record<ProjectStatus, number>;
  projectsTotal: number;
  connectionsByStatus: Record<ConnectionStatus, number>;
  openComments: number;
  pendingApprovals: number;
  recentProjects: ProjectDto[];
}
