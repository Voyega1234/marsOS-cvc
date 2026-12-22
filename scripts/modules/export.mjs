// Copies one module, and every file its code imports, into an empty folder outside this repository.
//
//   node scripts/modules/export.mjs <module slug> <empty target folder> [--with-shell]
//
// --with-shell also copies the app shell, sign-in, the database client, the project config files,
// the Prisma schema and public/ — what a new Next.js project needs before the module can be opened.
//
// Read-only for this repository: it only reads here and only writes in the target folder.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ROOT, loadGraph } from './graph.mjs'

const SHELL_MODULES = ['core-shell', 'core-auth', 'core-data']
const SHELL_FILES = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'next.config.mjs',
  'next-env.d.ts',
  'postcss.config.mjs',
  'tailwind.config.ts',
  'components.json',
  'prisma/schema.prisma',
]
// Never copied, whatever lists them.
const FORBIDDEN = /(^|\/)(\.env[^/]*|credentials|\.vercel|\.git|node_modules)(\/|$)/

const args = process.argv.slice(2)
const withShell = args.includes('--with-shell')
const [slug, target] = args.filter((arg) => !arg.startsWith('--'))

function fail(message) {
  console.error(message)
  process.exit(1)
}

const graph = loadGraph()
if (!slug || !target) {
  fail(
    'Usage: node scripts/modules/export.mjs <module slug> <empty target folder> [--with-shell]\n\nModules:\n' +
      [...graph.summary.values()].filter((s) => s.files.length).map((s) => `  ${s.mod.slug.padEnd(22)} ${s.mod.title}`).join('\n'),
  )
}
const info = graph.summary.get(slug)
if (!info) fail(`Unknown module "${slug}". Run the command with no arguments to list the modules.`)
if (!info.files.length) fail(`Module "${slug}" has no files.`)

const outDir = path.resolve(target)
const relative = path.relative(ROOT, outDir)
if (!relative || (!relative.startsWith('..') && !path.isAbsolute(relative))) fail('The target folder must be outside this repository.')
if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) fail(`The target folder is not empty: ${outDir}`)

const tracked = (...dirs) =>
  execFileSync('git', ['ls-files', '-z', '--', ...dirs], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean)

// ── What to copy ──────────────────────────────────────────────────────────────
const wanted = new Map() // file -> why it is copied
const add = (file, why) => {
  if (!wanted.has(file)) wanted.set(file, why)
}

for (const file of info.files) add(file, 'module')
for (const file of graph.closure.get(slug)) add(file, 'imported')
for (const { file } of info.sql) add(file, 'sql')
for (const file of info.scripts) add(file, 'script')
if (withShell) {
  for (const shell of SHELL_MODULES) for (const file of graph.closure.get(shell)) add(file, 'shell')
  for (const file of SHELL_FILES) add(file, 'shell')
  for (const file of tracked('public')) add(file, 'shell')
}

const copied = []
const skipped = []
for (const [file, why] of wanted) {
  const from = path.join(ROOT, file)
  if (FORBIDDEN.test(file) || !fs.existsSync(from)) {
    skipped.push(file)
    continue
  }
  const to = path.join(outDir, file)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
  copied.push({ file, why })
}

const docPage = path.join(ROOT, 'docs/modules', slug + '.md')
if (fs.existsSync(docPage)) fs.copyFileSync(docPage, path.join(outDir, 'MODULE.md'))

// ── What the copy still needs ─────────────────────────────────────────────────
const copiedSet = new Set(copied.map((entry) => entry.file))
const sourceFiles = copied.filter((entry) => entry.file.startsWith('src/')).map((entry) => entry.file)
const union = (map) => [...new Set(sourceFiles.flatMap((file) => [...(map.get(file) ?? [])]))].sort()

const env = union(graph.envKeys)
const packages = union(graph.packages)
const missingPackages = packages.filter((name) => !graph.versions[name])

// API routes the copied code calls that were not copied (a request is not an import, so it is not followed).
const missingApi = new Map() // slug -> Set of urls
for (const file of sourceFiles)
  for (const url of graph.apiCalls.get(file) ?? []) {
    const owner = graph.apiOwner(url)
    if (!owner) continue
    const dir = 'src/app' + url.split('?')[0]
    if ([...copiedSet].some((other) => other.startsWith(dir.replace(/\/$/, '') + '/') || other.startsWith(dir))) continue
    if (!missingApi.has(owner)) missingApi.set(owner, new Set())
    missingApi.get(owner).add(url)
  }

const byOwner = new Map()
for (const file of sourceFiles) {
  const owner = graph.owner.get(file)
  byOwner.set(owner, (byOwner.get(owner) ?? 0) + 1)
}

const lines = []
lines.push(`# Export: ${info.mod.title} (${slug})`)
lines.push('')
lines.push(`Made by \`scripts/modules/export.mjs\`${withShell ? ' with `--with-shell`' : ''}. ${copied.length} files, same folder layout as the source repository.`)
lines.push('`MODULE.md` next to this file is the module page from the source repository.')
lines.push('')
lines.push('## What is here')
lines.push('')
lines.push('| From | Files |')
lines.push('| --- | --- |')
for (const [owner, count] of [...byOwner].sort((a, b) => b[1] - a[1])) lines.push(`| \`${owner}\`${owner === slug ? ' (the module)' : ''} | ${count} |`)
const other = copied.length - sourceFiles.length
if (other) lines.push(`| SQL, helper scripts, config, public | ${other} |`)
lines.push('')
lines.push('## What it still needs')
lines.push('')
if (!withShell) {
  lines.push('- A Next.js app-router project with the `@/*` alias pointing at `src/*`. This copy has no layout, no sign-in and no config files;')
  lines.push('  run the export again with `--with-shell` to get them.')
}
lines.push('- npm packages (versions used in the source repository):')
for (const name of packages) lines.push(`  - \`${name}\`${graph.versions[name] ? ' ' + graph.versions[name] : ' (not in package.json: comes with another package)'}`)
lines.push('- Environment variables (names only; ask the owner for values):')
for (const key of env) lines.push(`  - \`${key}\``)
if (!env.length) lines.push('  - none')
if (info.sql.length) {
  lines.push('- Database tables: run the files in `scripts/sql/` on the new database, once.')
} else lines.push('- Database tables: this module has no SQL file of its own.')
if (info.models.length) {
  lines.push(`- Prisma models the module reads or writes: ${info.models.map((name) => '`' + name + '`').join(', ')}.`)
  lines.push(withShell ? '  `prisma/schema.prisma` is the full schema of the source system; trim it by hand.' : '  The Prisma schema is not copied without `--with-shell`.')
}
if (missingApi.size) {
  lines.push('- API routes this code calls that are **not** in this copy (they belong to other modules):')
  for (const [owner, urls] of [...missingApi].sort()) for (const url of [...urls].sort()) lines.push(`  - \`${url}\` (\`${owner}\`)`)
}
if (info.crons.length) {
  lines.push('- Scheduled jobs (add them to the new project\'s `vercel.json`):')
  for (const cron of info.crons) lines.push(`  - \`${cron.path}\` at \`${cron.schedule}\``)
}
lines.push('')
lines.push('## Limits')
lines.push('')
lines.push('- Only files reached through `import` are copied. A file read by path at run time, or a page opened through a link, is not followed.')
lines.push('- Files of other modules are copied as they are. They may contain more than this module uses.')
lines.push('- Nothing here was run. Type-check the copy (`npx tsc --noEmit`) and open the pages before relying on it.')
if (skipped.length) {
  lines.push('')
  lines.push('Not copied: ' + skipped.map((file) => '`' + file + '`').join(', '))
}
lines.push('')
fs.writeFileSync(path.join(outDir, 'EXPORT.md'), lines.join('\n'))

console.log(`Copied ${copied.length} files to ${outDir}`)
for (const [owner, count] of [...byOwner].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(5)}  ${owner}`)
if (other) console.log(`  ${String(other).padStart(5)}  sql / scripts / config / public`)
if (missingPackages.length) console.log(`Packages not in package.json: ${missingPackages.join(', ')}`)
if (missingApi.size) console.log(`API routes of other modules that were not copied: ${[...missingApi.values()].reduce((sum, urls) => sum + urls.size, 0)} (see EXPORT.md)`)
if (skipped.length) console.log(`Skipped: ${skipped.join(', ')}`)
console.log('Read EXPORT.md in the target folder for what the copy still needs.')
