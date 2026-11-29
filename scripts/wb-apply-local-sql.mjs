// Applies scripts/sql/add-website-builder-tables.sql to the LOCAL database only.
// Usage: DATABASE_URL="postgresql://...127.0.0.1..." DIRECT_URL="postgresql://...127.0.0.1..." node scripts/wb-apply-local-sql.mjs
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
const raw = readFileSync(join(here, 'sql', 'add-website-builder-tables.sql'), 'utf8')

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
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'plans_seo_pipeline' AND table_name LIKE 'wb\\_%' ORDER BY table_name`,
  )
  console.log(`wb_ tables found (${rows.length}):`)
  for (const r of rows) console.log('  ' + r.table_name)
} catch (e) {
  console.error('FAILED:', e?.message || e)
  process.exitCode = 1
} finally {
  await prisma.$disconnect()
}
