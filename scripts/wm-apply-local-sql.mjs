// Applies one Website Monitor SQL file from scripts/sql/ to the LOCAL database only
// (default: add-website-monitor-tables.sql; pass another add-wm-*.sql file name as the first argument).
// Usage: DATABASE_URL="postgresql://...127.0.0.1..." DIRECT_URL="postgresql://...127.0.0.1..." node scripts/wm-apply-local-sql.mjs [file.sql]
// Refuses to run unless both URLs point at 127.0.0.1 (the .env files point at production).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'

const db = process.env.DATABASE_URL || ''
const direct = process.env.DIRECT_URL || ''
if (!db.includes('127.0.0.1') || !direct.includes('127.0.0.1')) {
  console.error('REFUSED: DATABASE_URL and DIRECT_URL must both contain "127.0.0.1" (local database only). Nothing was executed.')
  process.exit(1)
}

const here = dirname(fileURLToPath(import.meta.url))
const file = process.argv[2] || 'add-website-monitor-tables.sql'
if (!/^add-(website-monitor|wm)-[a-z0-9-]+\.sql$/.test(file)) {
  console.error('REFUSED: only Website Monitor SQL files in scripts/sql/ can be applied. Nothing was executed.')
  process.exit(1)
}
const raw = readFileSync(join(here, 'sql', file), 'utf8')

// Strip "-- ..." line comments, then split on ";" (the file has no semicolons inside string literals).
const statements = raw
  .split('\n')
  .map((line) => line.replace(/--.*$/, ''))
  .join('\n')
  .split(';')
  .map((s) => s.trim())
  .filter((s) => s && !/^(BEGIN|COMMIT)$/i.test(s))

const prisma = new PrismaClient({ datasources: { db: { url: db } } })
try {
  await prisma.$transaction(statements.map((s) => prisma.$executeRawUnsafe(s)))
  console.log(`Applied ${statements.length} statements.`)
  const rows = await prisma.$queryRawUnsafe(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'plans_seo_pipeline' AND table_name LIKE 'wm\\_%' ORDER BY table_name`,
  )
  console.log(`wm_ tables found (${rows.length}):`)
  for (const r of rows) console.log('  ' + r.table_name)
} catch (e) {
  console.error('FAILED:', e?.message || e)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
