# Instructions for AI coding tools

MarsOS is one Next.js 14 (App Router) application. Each item in the sidebar is one module. All modules share one login, one database, one AI gateway and one UI shell.

## Read before editing

1. `ARCHITECTURE.md`: the layers, the folder layout, the rules, and how to roll back.
2. `docs/modules/README.md`: the list of modules.
3. `docs/modules/<slug>.md` for the module you will change: its files, pages, API routes, tables, environment variables, packages, what it depends on and what depends on it.

`docs/modules/modules.json` holds the same facts as JSON. Its `owners` object maps every source file to the module that owns it.

## Where code lives

| Path | Holds |
| --- | --- |
| `src/app/(app)/<module>` | pages behind the login |
| `src/app/api/<module>` | API routes |
| `src/components/<module>` | components |
| `src/lib/<module>` | logic and unit tests (`*.test.ts`) |

Shared code is in the groups `core-shell`, `core-auth`, `core-data`, `core-ai`, `article-engine`, `seo-data` and `shared-misc`. A change there affects every module listed on that group's page.

## Rules

- Change only the files of the module you were asked to change. Before editing a shared file, read its "module ที่ใช้" table and check those modules afterwards.
- Every route that calls an AI model must record the cost with `logAIJob`.
- A public route (webhook, cron, embed) must be on the exempt list in `src/middleware.ts`, or it returns 401.
- Do not import a file that uses `node:` modules or Prisma from a client component.
- Do not run a file in `scripts/sql` that has already been run on production. Write a new file for a new table.
- Never commit `.env*` or `credentials/`. Documents name environment variables; they never hold values.
- `docs/modules` is generated. Do not edit it by hand. After adding, removing or moving a file run `node scripts/modules/build.mjs` and commit the result.

## Checks

```bash
npx tsc --noEmit
npx tsx --test $(node scripts/modules/build.mjs --tests <slug>)
node scripts/modules/build.mjs --check
```

There is no CI. These checks run only when you run them.

## Deploy

`main` is production. Every push to `main` starts one Vercel build and deploy, and the build quota is shared with other projects. Do not push, and do not run any `vercel` command, unless the owner asks for it. If a build fails, stop and report; do not push again to retry.
