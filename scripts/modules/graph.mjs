// Reads the repository and answers: which module owns each file, and what each module needs.
// Used by build.mjs (writes docs/modules) and export.mjs (copies one module out).
// Read-only: nothing here changes a file.

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { builtinModules, createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { MODULES } from './registry.mjs'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const CODE = /\.(tsx?|jsx?|mjs|cjs)$/
export const TEST = /\.test\.(tsx?|mjs|js)$/
const NETWORK = /\bfetch\(|useSWR|EventSource\(|sendBeacon\(|XMLHttpRequest/
const RESOLVE_TRIES = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js']
const HTTP_METHODS = 'GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS'
const PRISMA_CALLS =
  'findMany|findFirst|findUnique|findUniqueOrThrow|findFirstOrThrow|create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany|count|aggregate|groupBy'

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const sorted = (values) => [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

function listFiles(...dirs) {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...dirs], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  return sorted(out.split('\0').filter((file) => file && fs.existsSync(path.join(ROOT, file))))
}

function ruleMatches(rule, file) {
  if (rule.endsWith('*')) return file.startsWith(rule.slice(0, -1))
  return file === rule || file.startsWith(rule + '/')
}

function packageName(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function routeUrl(file) {
  const parts = file.split('/').slice(2, -1).filter((part) => !/^\(.*\)$/.test(part))
  return '/' + parts.join('/')
}

export function loadGraph() {
  const ts = createRequire(path.join(ROOT, 'package.json'))('typescript')
  const files = listFiles('src')
  const fileSet = new Set(files)
  const builtins = new Set(builtinModules)

  const resolveInternal = (from, specifier) => {
    let base = null
    if (specifier.startsWith('@/')) base = 'src/' + specifier.slice(2)
    else if (specifier.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
    if (base === null) return undefined // an npm package or a Node builtin
    for (const tail of RESOLVE_TRIES) if (fileSet.has(base + tail)) return base + tail
    return base.startsWith('src/') ? null : false // null: missing file, false: a file outside src/
  }

  // ── Per-file facts ────────────────────────────────────────────────────────
  const imports = new Map() // file -> Set of internal files
  const packages = new Map() // file -> Set of npm package names
  const envKeys = new Map() // file -> Set of env keys
  const apiCalls = new Map() // file -> Set of "/api/..." strings
  const prismaUse = new Map() // file -> Set of prisma accessor names
  const unresolved = [] // imports of a file under src/ that does not exist
  const outside = [] // imports of a file outside src/ (for example a script)

  for (const file of files) {
    imports.set(file, new Set())
    if (!CODE.test(file)) continue
    const text = read(file)
    const info = ts.preProcessFile(text, true, true)
    const pkgs = new Set()
    for (const { fileName } of info.importedFiles) {
      const target = resolveInternal(file, fileName)
      if (target) imports.get(file).add(target)
      else if (target === null) unresolved.push(`${file} -> ${fileName}`)
      else if (target === false) outside.push(`${file} -> ${fileName}`)
      else if (!fileName.startsWith('node:') && !builtins.has(packageName(fileName))) pkgs.add(packageName(fileName))
    }
    packages.set(file, pkgs)

    const env = new Set()
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) env.add(m[1])
    for (const m of text.matchAll(/process\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g)) env.add(m[1])
    envKeys.set(file, env)

    // An "/api/..." string counts as a call only in a file that makes requests. Lists of paths
    // (the activity-log labels, the public-path list of the middleware) and tests are not callers.
    const calls = new Set()
    if (!TEST.test(file) && NETWORK.test(text))
      for (const m of text.matchAll(/["'`](\/api\/[A-Za-z0-9_\-/]+)/g)) calls.add(m[1].replace(/\/$/, ''))
    apiCalls.set(file, calls)

    const models = new Set()
    for (const m of text.matchAll(new RegExp(`\\.([a-z][A-Za-z0-9]*)\\.(?:${PRISMA_CALLS})\\(`, 'g'))) models.add(m[1])
    prismaUse.set(file, models)
  }

  const importers = new Map(files.map((file) => [file, new Set()]))
  for (const [file, targets] of imports) for (const target of targets) importers.get(target).add(file)

  // ── Ownership ─────────────────────────────────────────────────────────────
  const bySlug = new Map(MODULES.map((mod) => [mod.slug, mod]))
  const owner = new Map() // file -> slug
  const ruleOf = new Map() // file -> the registry rule that placed it
  const auto = new Set() // files placed by their importers, not by a rule
  const pending = []

  for (const file of files) {
    let best = null
    for (const mod of MODULES)
      for (const rule of mod.paths) if (ruleMatches(rule, file) && (!best || rule.length > best.rule.length)) best = { rule, slug: mod.slug }
    if (best) {
      owner.set(file, best.slug)
      ruleOf.set(file, best.rule)
    } else pending.push(file)
  }

  // A file without a rule belongs to whoever imports it (followed through other such files).
  const reach = new Map(pending.map((file) => [file, new Set()]))
  for (let changed = true; changed; ) {
    changed = false
    for (const file of pending) {
      const mine = reach.get(file)
      const before = mine.size
      for (const from of importers.get(file)) {
        if (TEST.test(from)) continue
        if (owner.has(from)) mine.add(owner.get(from))
        else for (const slug of reach.get(from) ?? []) mine.add(slug)
      }
      if (mine.size !== before) changed = true
    }
  }
  for (const file of pending) {
    if (TEST.test(file)) continue
    const slugs = reach.get(file)
    owner.set(file, slugs.size === 1 ? [...slugs][0] : slugs.size ? 'shared-misc' : 'unreferenced')
    auto.add(file)
  }
  for (const file of pending) {
    if (!TEST.test(file)) continue
    const subject = [...imports.get(file)].find((target) => path.posix.dirname(target) === path.posix.dirname(file))
    owner.set(file, (subject && owner.get(subject)) || 'unreferenced')
    auto.add(file)
  }

  const own = new Map(MODULES.map((mod) => [mod.slug, []]))
  for (const file of files) own.get(owner.get(file)).push(file)

  // ── What each module pulls in ─────────────────────────────────────────────
  const closureOf = (roots) => {
    const seen = new Set(roots)
    const queue = [...roots]
    while (queue.length) {
      for (const target of imports.get(queue.pop())) {
        if (seen.has(target)) continue
        seen.add(target)
        queue.push(target)
      }
    }
    return seen
  }
  const closure = new Map(MODULES.map((mod) => [mod.slug, closureOf(own.get(mod.slug))]))

  const usedBy = new Map(files.map((file) => [file, new Set()])) // file -> slugs whose code reaches it
  for (const [slug, reached] of closure) for (const file of reached) if (owner.get(file) !== slug) usedBy.get(file).add(slug)

  // ── Database ──────────────────────────────────────────────────────────────
  const models = new Map() // accessor -> model name
  const schemaPath = 'prisma/schema.prisma'
  if (fs.existsSync(path.join(ROOT, schemaPath)))
    for (const m of read(schemaPath).matchAll(/^model\s+(\w+)\s*\{/gm)) models.set(m[1][0].toLowerCase() + m[1].slice(1), m[1])

  const sqlFiles = listFiles('scripts/sql').filter((file) => file.endsWith('.sql'))
  const sqlTables = new Map() // sql file -> table names
  for (const file of sqlFiles) {
    const tables = new Set()
    for (const m of read(file).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?\w+"?\.)?"?\w+"?)/gi)) tables.add(m[1].replaceAll('"', ''))
    sqlTables.set(file, sorted(tables))
  }
  const sqlOf = (mod) => sqlFiles.filter((file) => (mod.sql ?? []).some((prefix) => path.posix.basename(file).startsWith(prefix)))
  const sqlOwned = new Set(MODULES.flatMap(sqlOf))

  const scriptFiles = listFiles('scripts').filter((file) => !file.startsWith('scripts/sql/') && !file.startsWith('scripts/modules/'))
  const scriptsOf = (mod) => scriptFiles.filter((file) => (mod.scripts ?? []).some((prefix) => file.startsWith(prefix)))

  // ── Cron ──────────────────────────────────────────────────────────────────
  const isRoute = (file) => /^src\/app\/(.*\/)?route\.(ts|js)$/.test(file)
  const isPage = (file) => /^src\/app\/(.*\/)?page\.tsx$/.test(file)
  const routes = files.filter(isRoute)
  const routeByUrl = new Map(routes.map((file) => [routeUrl(file), file]))
  let crons = []
  if (fs.existsSync(path.join(ROOT, 'vercel.json'))) {
    crons = (JSON.parse(read('vercel.json')).crons ?? []).map((cron) => ({
      ...cron,
      slug: owner.get(routeByUrl.get(cron.path)) ?? null,
    }))
  }

  // "/api/a/b/123" -> owner of the deepest matching API folder, when all its files share one owner.
  const apiOwner = (url) => {
    const parts = url.split('/').filter(Boolean)
    for (let depth = parts.length; depth >= 2; depth--) {
      const dir = 'src/app/' + parts.slice(0, depth).join('/')
      const slugs = new Set(routes.filter((file) => file.startsWith(dir + '/')).map((file) => owner.get(file)))
      if (slugs.size === 1) return [...slugs][0]
      if (slugs.size > 1) return null
    }
    return null
  }

  const pkg = JSON.parse(read('package.json'))
  const versions = { ...pkg.devDependencies, ...pkg.dependencies }

  // ── Per-module summary ────────────────────────────────────────────────────
  const summary = new Map()
  for (const mod of MODULES) {
    const mine = own.get(mod.slug)
    const reached = closure.get(mod.slug)
    const union = (map, list) => sorted(new Set(list.flatMap((file) => [...(map.get(file) ?? [])])))

    const direct = new Map() // other slug -> Map(target file -> count)
    for (const file of mine)
      for (const target of imports.get(file)) {
        const slug = owner.get(target)
        if (slug === mod.slug) continue
        if (!direct.has(slug)) direct.set(slug, new Map())
        direct.get(slug).set(target, (direct.get(slug).get(target) ?? 0) + 1)
      }

    const calls = new Map() // other slug -> Set of api urls
    for (const file of mine)
      for (const url of apiCalls.get(file) ?? []) {
        const slug = apiOwner(url)
        if (!slug || slug === mod.slug) continue
        if (!calls.has(slug)) calls.set(slug, new Set())
        calls.get(slug).add(url)
      }

    const outside = [...reached].filter((file) => owner.get(file) !== mod.slug)
    summary.set(mod.slug, {
      mod,
      files: mine,
      autoFiles: mine.filter((file) => auto.has(file)),
      tests: mine.filter((file) => TEST.test(file)),
      pages: mine.filter(isPage).map((file) => ({ url: routeUrl(file), file })),
      routes: mine
        .filter(isRoute)
        .map((file) => ({
          url: routeUrl(file),
          file,
          methods: sorted(new Set([...read(file).matchAll(new RegExp(`export\\s+(?:async\\s+function|function|const)\\s+(${HTTP_METHODS})\\b`, 'g'))].map((m) => m[1]))),
        })),
      crons: crons.filter((cron) => cron.slug === mod.slug),
      sql: sqlOf(mod).map((file) => ({ file, tables: sqlTables.get(file) })),
      scripts: scriptsOf(mod),
      models: union(prismaUse, mine).filter((name) => models.has(name)).map((name) => models.get(name)),
      env: union(envKeys, mine),
      envOutside: union(envKeys, outside).filter((key) => !union(envKeys, mine).includes(key)),
      packages: union(packages, mine),
      direct,
      calls,
      outside,
      dependents: MODULES.filter((other) => other.slug !== mod.slug && mine.some((file) => [...importers.get(file)].some((from) => owner.get(from) === other.slug))).map((other) => other.slug),
    })
  }

  return {
    files, fileSet, imports, importers, packages, envKeys, apiCalls, owner, ruleOf, auto, own, closure, usedBy, summary, bySlug, crons,
    sqlFiles, sqlOwned, sqlTables, scriptFiles, versions, unresolved, outside, closureOf, models, apiOwner,
  }
}
