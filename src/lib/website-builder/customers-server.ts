/**
 * Customers and company profiles. All Prisma access for them lives here; every function takes the
 * organization id first and filters by it. No import from @/lib/auth, so tests can call it directly.
 */
import { prisma } from "@/lib/prisma";
import type {
  BrandColor, CompanyProfileDto, CustomerDetail, CustomerDto, CustomerListItem, CustomerStatus,
} from "./types";
import { statusOf, CUSTOMER_STATUSES } from "./types";
import type { CustomerInput, ProfileInput } from "./validate";
import { WbError, readJson } from "./util";
import { listProjects } from "./projects-server";

type CustomerRow = Awaited<ReturnType<typeof prisma.wbCustomer.findFirstOrThrow>>;

export function toCustomerDto(r: CustomerRow): CustomerDto {
  return {
    id: r.id,
    name: r.name,
    industry: r.industry,
    website: r.website,
    contactName: r.contactName,
    contactEmail: r.contactEmail,
    contactPhone: r.contactPhone,
    notes: r.notes,
    status: statusOf(CUSTOMER_STATUSES, r.status, "ACTIVE"),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listCustomers(
  orgId: string, opts: { q?: string; status?: CustomerStatus | "ALL" } = {},
): Promise<CustomerListItem[]> {
  const q = opts.q?.trim();
  const rows = await prisma.wbCustomer.findMany({
    where: {
      organizationId: orgId,
      ...(opts.status && opts.status !== "ALL" ? { status: opts.status } : {}),
      ...(q ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { industry: { contains: q, mode: "insensitive" } },
          { contactName: { contains: q, mode: "insensitive" } },
          { website: { contains: q, mode: "insensitive" } },
        ],
      } : {}),
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 500,
  });
  const counts = rows.length === 0 ? [] : await prisma.wbProject.groupBy({
    by: ["customerId"],
    where: { organizationId: orgId, customerId: { in: rows.map((r) => r.id) }, status: { not: "ARCHIVED" } },
    _count: { _all: true },
  });
  const byCustomer = new Map(counts.map((c) => [c.customerId, c._count._all]));
  return rows.map((r) => ({ ...toCustomerDto(r), projectCount: byCustomer.get(r.id) ?? 0 }));
}

export async function getCustomerRow(orgId: string, id: string): Promise<CustomerRow | null> {
  return prisma.wbCustomer.findFirst({ where: { id, organizationId: orgId } });
}

export async function getCustomer(orgId: string, id: string): Promise<CustomerDto | null> {
  const r = await getCustomerRow(orgId, id);
  return r ? toCustomerDto(r) : null;
}

/** Customer + profile + its website projects; null when the customer is not in this organization. */
export async function getCustomerDetail(orgId: string, id: string): Promise<CustomerDetail | null> {
  const customer = await getCustomer(orgId, id);
  if (!customer) return null;
  const [profile, projects] = await Promise.all([
    getProfile(orgId, id),
    listProjects(orgId, { customerId: id }),
  ]);
  return { customer, profile, projects };
}

export async function createCustomer(orgId: string, userId: string, input: CustomerInput): Promise<CustomerDto> {
  const r = await prisma.wbCustomer.create({
    data: {
      organizationId: orgId,
      name: input.name,
      industry: input.industry,
      website: input.website,
      contactName: input.contactName,
      contactEmail: input.contactEmail,
      contactPhone: input.contactPhone,
      notes: input.notes,
      status: input.status ?? "ACTIVE",
      createdById: userId,
    },
  });
  return toCustomerDto(r);
}

export async function updateCustomer(orgId: string, id: string, input: Partial<CustomerInput>): Promise<CustomerDto> {
  const res = await prisma.wbCustomer.updateMany({ where: { id, organizationId: orgId }, data: { ...input } });
  if (res.count === 0) throw new WbError("ไม่พบลูกค้า", 404);
  const r = await getCustomerRow(orgId, id);
  if (!r) throw new WbError("ไม่พบลูกค้า", 404);
  return toCustomerDto(r);
}

/** Archive (soft delete) or bring back. Customers are never hard-deleted. */
export async function setCustomerStatus(orgId: string, id: string, status: CustomerStatus): Promise<CustomerDto> {
  return updateCustomer(orgId, id, { status });
}
export const archiveCustomer = (orgId: string, id: string) => setCustomerStatus(orgId, id, "ARCHIVED");
export const unarchiveCustomer = (orgId: string, id: string) => setCustomerStatus(orgId, id, "ACTIVE");

// ── Company profile ─────────────────────────────────────────────────────────
export function emptyProfile(customerId: string): CompanyProfileDto {
  return {
    customerId,
    businessSummary: "",
    services: [],
    targetAudience: "",
    toneOfVoice: "",
    sellingPoints: [],
    brandColors: [],
    brandFonts: [],
    logoAssetId: null,
    sourceNotes: "",
    sourceUrls: [],
    analyzedAt: null,
    updatedAt: null,
  };
}

type ProfileRow = Awaited<ReturnType<typeof prisma.wbCompanyProfile.findFirstOrThrow>>;

function toProfileDto(r: ProfileRow): CompanyProfileDto {
  const colors = readJson<unknown[]>(r.brandColors, []);
  const brandColors: BrandColor[] = [];
  for (const c of colors) {
    const o = c as { name?: unknown; value?: unknown } | null;
    if (o && typeof o.value === "string") brandColors.push({ name: typeof o.name === "string" ? o.name : "", value: o.value });
  }
  const strings = (raw: string) => readJson<unknown[]>(raw, []).filter((x): x is string => typeof x === "string");
  return {
    customerId: r.customerId,
    businessSummary: r.businessSummary ?? "",
    services: strings(r.services),
    targetAudience: r.targetAudience ?? "",
    toneOfVoice: r.toneOfVoice ?? "",
    sellingPoints: strings(r.sellingPoints),
    brandColors,
    brandFonts: strings(r.brandFonts),
    logoAssetId: r.logoAssetId,
    sourceNotes: r.sourceNotes ?? "",
    sourceUrls: strings(r.sourceUrls),
    analyzedAt: r.analyzedAt ? r.analyzedAt.toISOString() : null,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function getProfile(orgId: string, customerId: string): Promise<CompanyProfileDto> {
  const r = await prisma.wbCompanyProfile.findFirst({ where: { customerId, organizationId: orgId } });
  return r ? toProfileDto(r) : emptyProfile(customerId);
}

export async function upsertProfile(
  orgId: string, userId: string, customerId: string, input: ProfileInput,
): Promise<CompanyProfileDto> {
  const customer = await getCustomerRow(orgId, customerId);
  if (!customer) throw new WbError("ไม่พบลูกค้า", 404);
  if (input.logoAssetId) {
    const asset = await prisma.wbAsset.findFirst({ where: { id: input.logoAssetId, organizationId: orgId }, select: { id: true } });
    if (!asset) throw new WbError("ไม่พบไฟล์โลโก้", 400);
  }
  const data = {
    businessSummary: input.businessSummary || null,
    services: JSON.stringify(input.services),
    targetAudience: input.targetAudience || null,
    toneOfVoice: input.toneOfVoice || null,
    sellingPoints: JSON.stringify(input.sellingPoints),
    brandColors: JSON.stringify(input.brandColors),
    brandFonts: JSON.stringify(input.brandFonts),
    logoAssetId: input.logoAssetId,
    sourceNotes: input.sourceNotes || null,
    sourceUrls: JSON.stringify(input.sourceUrls),
    updatedById: userId,
  };
  const existing = await prisma.wbCompanyProfile.findFirst({ where: { customerId, organizationId: orgId }, select: { id: true } });
  const row = existing
    ? await prisma.wbCompanyProfile.update({ where: { id: existing.id }, data })
    : await prisma.wbCompanyProfile.create({ data: { ...data, organizationId: orgId, customerId } });
  return toProfileDto(row);
}
