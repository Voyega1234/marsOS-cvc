# Website Builder — Database Schema

## Purpose

The Website Builder module stores customers, their company profiles, website projects, design systems, pages, preview links, client comments and approvals, WordPress connections, deployments, handovers and AI job state. It is an independent module: it shares nothing with the SEO pipeline tables except the database itself.

Models live at the end of `prisma/schema.prisma` (WbCustomer ... WbInterchange). Tables are created by `scripts/sql/add-website-builder-tables.sql`.

## Isolation rule

- No foreign keys and no Prisma `@relation`, to any existing model (Organization, User, Project, Client, ...) and also between the Wb models themselves. Every link is a plain text id column (for example `projectId`, `customerId`, `createdById`).
- Every table carries `organizationId`, and every index starts with it (except the few unique indexes noted below). Every query must filter by `organizationId`.
- Because there are no relations, code that reads these tables must tolerate a missing table (same approach as the Blm* and BrandRadar* modules).
- JSON values are stored as TEXT (default `'{}'` or `'[]'`), never as the Json type.
- Table names are `wb_<plural>` in schema `plans_seo_pipeline`; column names stay camelCase. All tables have `id` (cuid text, primary key) and `createdAt`. Tables also have `updatedAt` except `wb_assets`, `wb_asset_blobs`, `wb_page_versions` and `wb_approvals` (append-only).

## Tables

Common columns on every table (not repeated below): `id`, `organizationId`, `createdAt`, and `updatedAt` where noted above.

### wb_customers (WbCustomer) — a client of the agency
| Column | Meaning |
| --- | --- |
| name | Customer name |
| industry, website | Optional business info |
| contactName, contactEmail, contactPhone | Optional contact person |
| notes | Free text |
| status | ACTIVE or ARCHIVED |
| createdById | User who created it |

Index: (organizationId, status).

### wb_company_profiles (WbCompanyProfile) — what the AI learned about the customer
| Column | Meaning |
| --- | --- |
| customerId | Unique, one profile per customer |
| businessSummary, targetAudience, toneOfVoice | Text summary |
| services, sellingPoints, brandColors, brandFonts, sourceUrls | JSON arrays (TEXT) |
| logoAssetId | Id of a wb_assets row |
| sourceNotes | Notes the staff typed in |
| analysis | JSON object with the raw AI analysis |
| analyzedAt | When the analysis last ran |
| updatedById | Last editor |

### wb_projects (WbProject) — one website being built
| Column | Meaning |
| --- | --- |
| customerId | Plain id of wb_customers |
| name, language (default th), siteType, brief | Project basics |
| status | DRAFT, IN_PROGRESS, IN_REVIEW, APPROVED, DEPLOYED, HANDED_OVER, ARCHIVED |
| designLibraryId | Library entry used as the starting design |
| activeVariantId | Chosen wb_design_variants row |
| previewConnectionId, destinationConnectionId | wb_wp_connections used for preview and for the final site |
| approvedApprovalId | wb_approvals row that approved the project |
| lockedAt | Set once approved; the project is read-only afterwards |
| revision | Counter bumped on every change |
| createdById | Creator |

Indexes: (organizationId, customerId), (organizationId, status).

### wb_design_library (WbDesignLibrary) — reusable reference designs
| Column | Meaning |
| --- | --- |
| name, category (default general), description, tags (JSON array) | Catalogue info |
| thumbnailAssetId, logoAssetId | wb_assets ids |
| sourceUrl | Where the design came from |
| usageRights | unknown, own, licensed, reference-only |
| usageNotes | Licence notes |
| designMd | The design system written as Markdown |
| tokens | JSON design tokens extracted from designMd |
| tokenStatus | PENDING, PARSED, PARTIAL |
| useCount, viewCount | Usage counters |
| status | ACTIVE or ARCHIVED |
| source | manual (default) or refero. Together with externalId it identifies an imported item |
| externalId | Id in the source system (Refero style_id). Null for manual items |
| referenceUrl | Link to the item in the source system (Refero page) |
| contentSha256 | SHA-256 (hex) of the UTF-8 bytes of designMd as imported; used to detect unchanged re-imports |
| theme | light, dark or mixed (null when unknown) |
| preview | JSON DesignPreview (colours, fonts, radius) so the gallery never loads designMd |
| createdById | Creator |

Indexes: (organizationId, status, createdAt), (organizationId, category). Unique: (organizationId, source, externalId); manual rows have a null externalId, so they never collide.

### wb_design_systems (WbDesignSystem) — the design system of one project
| Column | Meaning |
| --- | --- |
| projectId | Unique, one per project |
| libraryId | Library entry it was copied from (optional) |
| designMd, tokens | Markdown and JSON tokens for this project |
| overrides | JSON of project-specific changes |
| revision | Change counter |
| updatedById | Last editor |

Index: (organizationId).

### wb_design_variants (WbDesignVariant) — design options generated by the AI
| Column | Meaning |
| --- | --- |
| projectId, name | Owner and label |
| kind | DEFAULT, AI, IMPORTED |
| status | DRAFT, READY, SELECTED, REJECTED |
| direction | JSON describing the art direction |
| tree | JSON component tree of the sample page |
| critique | JSON with the AI review |
| score | Optional 0 to 100 score |
| selected | True for the chosen variant |
| aiJobId | wb_ai_jobs row that produced it |
| createdById | Creator |

Index: (organizationId, projectId).

### wb_assets (WbAsset) — metadata of an uploaded or generated file
| Column | Meaning |
| --- | --- |
| projectId, customerId, libraryId | Optional owner (any one of them) |
| kind | IMAGE, LOGO, FONT, PACKAGE, INTERCHANGE, OTHER |
| name, mimeType, sizeBytes, sha256 | File facts |
| width, height, alt | Image info |
| source | UPLOAD, AI, SCAN, SYSTEM |
| remoteMap | JSON map of connectionId to the media URL/id on that WordPress site |
| createdById | Creator |

Indexes: (organizationId, projectId), (organizationId, sha256). No updatedAt.

### wb_asset_blobs (WbAssetBlob) — the bytes of an asset
| Column | Meaning |
| --- | --- |
| id | Same id as the wb_assets row (no default) |
| data | The file bytes (bytea, storage EXTERNAL) |

Kept in a separate table so listing assets never loads bytes. Index: (organizationId). No createdAt or updatedAt.

### wb_pages (WbPage) — a page of the website
| Column | Meaning |
| --- | --- |
| projectId, title, slug | Identity |
| pageType | PAGE, POST, TEMPLATE, HEADER, FOOTER |
| sortOrder, isHome | Menu order and home flag |
| status | DRAFT, READY, PUBLISHED |
| tree | JSON component tree |
| seo, settings | JSON |
| revision | Change counter |
| updatedById | Last editor |

Unique: (projectId, pageType, slug). Index: (organizationId, projectId).

### wb_page_versions (WbPageVersion) — saved snapshots of a page
| Column | Meaning |
| --- | --- |
| projectId, pageId | Owner |
| versionNo | 1, 2, 3 ... per page |
| label | Optional name |
| reason | MANUAL, AUTO, AI, PRE_RESTORE, PREVIEW, APPROVAL |
| tree, seo, settings | Frozen copies |
| treeHash | Hash of the tree, to skip duplicate snapshots |
| immutable | True for versions that must never be deleted (preview, approval) |
| createdById | Creator |

Unique: (pageId, versionNo). Index: (organizationId, projectId). No updatedAt.

### wb_ai_jobs (WbAiJob) — one AI task and its progress
| Column | Meaning |
| --- | --- |
| projectId, customerId, pageId | Optional scope |
| operation | Name of the task (analyze-company, generate-variants, ...) |
| status | PENDING, RUNNING, DONE, FAILED, CANCELLED |
| progress, step, totalSteps, doneSteps | Progress display |
| input, output, state | JSON; state lets a job resume after a restart |
| error | Failure message |
| costUsd, tokens | Cost tracking (stored in USD) |
| attempts | Retry count |
| lockedAt | Worker lease time |
| cancelRequested | Set when the user cancels |
| createdById, finishedAt | Creator and end time |

Indexes: (organizationId, projectId, createdAt), (organizationId, status).

### wb_previews (WbPreview) — a shareable preview link
| Column | Meaning |
| --- | --- |
| projectId | Owner |
| tokenHash | Unique hash of the secret token; the raw token is never stored |
| label | Optional name |
| snapshot | JSON frozen copy of what the client sees |
| expiresAt, revokedAt | Link lifetime |
| allowComments | Whether the client may comment |
| viewCount, lastViewedAt | Usage |
| createdById | Creator |

Index: (organizationId, projectId).

### wb_comments (WbComment) — feedback on a preview
| Column | Meaning |
| --- | --- |
| projectId, previewId, pageId, pageVersionId, componentId | Where the comment applies |
| parentId | Reply to another comment |
| authorType | STAFF or CLIENT |
| authorName, authorUserId | Author (userId empty for clients) |
| body | The text |
| status | OPEN, RESOLVED |
| anchor | JSON position hint |
| resolvedAt, resolvedById | Resolution |

Index: (organizationId, projectId, status).

### wb_approvals (WbApproval) — the customer's decision
| Column | Meaning |
| --- | --- |
| projectId, previewId | What was reviewed |
| decision | APPROVED or CHANGES_REQUESTED |
| approverName, approverEmail, note | Who and why |
| snapshot, snapshotHash | Frozen copy of the approved content and its hash |
| userAgent | Browser of the approver |

Index: (organizationId, projectId). Append-only: no updatedAt.

### wb_wp_connections (WbWpConnection) — a WordPress site we can push to
| Column | Meaning |
| --- | --- |
| customerId | Optional owner |
| name, role | role is PREVIEW or DESTINATION |
| siteUrl, username | Site address and WordPress user |
| appPasswordEnc, bridgeKeyEnc | Encrypted secrets; plaintext must never be stored |
| status | UNVERIFIED, OK, FAILED, REVOKED |
| capabilities | JSON of what the site supports |
| lastCheckedAt, lastError | Health check |
| revokedAt | When access was removed |
| createdById | Creator |

Indexes: (organizationId, customerId), (organizationId, status).

### wb_deployments (WbDeployment) — one push of a project to a site
| Column | Meaning |
| --- | --- |
| projectId, connectionId | What and where |
| kind | PREVIEW, FINAL, ROLLBACK |
| status | PENDING, RUNNING, DONE, FAILED, ROLLED_BACK |
| packageAssetId, packageHash | The package that was sent |
| manifest | JSON list of what the package contains |
| remoteJobId | Job id on the WordPress side |
| result, qa | JSON results and quality-check report |
| log | Text log |
| rollbackOfId | Deployment that this one reverts |
| startedAt, finishedAt | Timing |
| createdById | Creator |

Index: (organizationId, projectId, createdAt).

### wb_handovers (WbHandover) — final delivery to the customer
| Column | Meaning |
| --- | --- |
| projectId, deploymentId | Project and the deployment handed over |
| status | OPEN, RUNNING, NEEDS_CONFIRMATION, INCOMPLETE, DONE (`HANDOVER_STATUSES` in `handover-logic.ts`) |
| checklist | JSON array of checklist items |
| notes | Free text |
| credentialsRevokedAt, bridgeRemovedAt | Clean-up steps completed |
| verifiedAt | Final check time |
| report | JSON report |
| createdById | Creator |

Index: (organizationId, projectId).

### wb_settings (WbSetting) — key/value settings per organization
| Column | Meaning |
| --- | --- |
| key, value | Setting name and value (TEXT) |

Unique: (organizationId, key).

### wb_interchanges (WbInterchange) — import or export with Figma or Stitch
| Column | Meaning |
| --- | --- |
| projectId, pageId | Scope |
| target | FIGMA or STITCH |
| direction | EXPORT or IMPORT |
| status | PENDING, RUNNING, DONE, FAILED |
| baseRevision | Page/project revision the exchange started from, to detect conflicts |
| payloadAssetId | wb_assets row with the exchanged file |
| summary, diff | JSON |
| error | Failure message |
| createdById | Creator |

Index: (organizationId, projectId, createdAt).

## Status values

The value lists above are conventions enforced in application code, not database constraints. The columns are plain TEXT so a new value never needs a migration.

## How to apply

- Production: the owner runs `scripts/sql/add-website-builder-tables.sql` by hand, once, in the Supabase SQL editor. It only creates tables and indexes (`IF NOT EXISTS`), never alters or drops existing ones, and is safe to run again.
- Local: start the local database (`bash scripts/localdev.sh start`), then run with both URLs inline:
  `DATABASE_URL="$L" DIRECT_URL="$L" node scripts/wb-apply-local-sql.mjs`
  where `$L` is the local URL (host 127.0.0.1). The script refuses to run if either URL is not local. The `.env` files point at production, so never run Prisma CLI or the script without the inline local URLs. Do not use `prisma db push` or `migrate`.

## Rollback

Dropping these tables removes only Website Builder data. Run in the SQL editor:

```sql
BEGIN;
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_customers";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_company_profiles";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_projects";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_design_library";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_design_systems";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_design_variants";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_assets";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_asset_blobs";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_pages";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_page_versions";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_ai_jobs";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_previews";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_comments";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_approvals";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_wp_connections";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_deployments";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_handovers";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_settings";
DROP TABLE IF EXISTS "plans_seo_pipeline"."wb_interchanges";
COMMIT;
```

## Status

The SQL has NOT been run on production. It has only been applied to the local development database.
