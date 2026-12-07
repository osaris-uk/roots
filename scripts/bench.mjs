#!/usr/bin/env node
/**
 * roots vs stock Ziggy: bundle size, routes per chunk, route names shipped.
 *
 *   pnpm build && pnpm bench
 *
 * Same source files built twice. The Ziggy build aliases `@osaris-uk/roots` to a
 * shim over `ziggy-js` and inlines the full route list in Ziggy's own format
 * (what `php artisan ziggy:generate` emits), which is exactly what a Ziggy app ships.
 */
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = join(ROOT, 'fixtures/laravel-app')
const WORK = join(ROOT, 'bench/.work')
const fixtureVite = await import(join(FIXTURE, 'node_modules/vite/dist/node/index.js'))
const { default: roots } = await import(join(ROOT, 'dist/vite.js'))
const req = (m) => import(join(FIXTURE, 'node_modules', m))
const { default: vue } = await req('@vitejs/plugin-vue/dist/index.mjs')

const gz = (s) => gzipSync(s, { level: 9 }).length
const kb = (n) => (n / 1024).toFixed(2) + ' kB'

function ziggyConfig(manifest) {
  const routes = {}
  for (const [name, d] of Object.entries(manifest.routes)) {
    routes[name] = { uri: d.uri, methods: d.methods }
    if (d.domain) routes[name].domain = d.domain
    if (Object.keys(d.wheres).length) routes[name].wheres = d.wheres
    if (d.parameters.length) routes[name].parameters = d.parameters
    if (Object.keys(d.bindings).length) routes[name].bindings = d.bindings
  }
  return { url: 'https://example.test', port: null, defaults: {}, routes }
}

function ziggyPlugins(manifest) {
  const shim = join(ROOT, 'scripts/bench/ziggy-shim.js')
  const vueShim = join(ROOT, 'scripts/bench/ziggy-vue-shim.js')
  return [
    {
      name: 'ziggy-bench',
      enforce: 'pre',
      resolveId(id) {
        if (id === '@osaris-uk/roots') return shim
        if (id === '@osaris-uk/roots/vue') return vueShim
        if (id === 'ziggy-js') return realpathSync(join(ROOT, 'node_modules/ziggy-js/dist/index.js'))
        if (id === 'virtual:ziggy-config') return '\0ziggy-config'
      },
      load(id) {
        if (id === '\0ziggy-config') return `export const Ziggy = ${JSON.stringify(ziggyConfig(manifest))};`
      },
    },
  ]
}

function noopPlugins() {
  const shim = join(ROOT, 'scripts/bench/noop-shim.js')
  return [{ name: 'noop-bench', enforce: 'pre', resolveId: (id) => (id.startsWith('@osaris-uk/roots') ? shim : undefined) }]
}

async function build({ root, input, plugins, outDir }) {
  rmSync(outDir, { recursive: true, force: true })
  const result = await fixtureVite.build({
    root,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    resolve: { dedupe: ['vue'] },
    build: { outDir, emptyOutDir: true, manifest: true, write: true, rollupOptions: { input } },
    plugins,
  })
  const outputs = [result].flat().flatMap((r) => r.output)
  return outputs.filter((o) => o.type === 'chunk')
}

/** JS reachable from an entry (static + dynamic imports). */
function closure(chunks, entryName) {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]))
  const start = chunks.find((c) => c.isEntry && c.facadeModuleId?.endsWith(entryName))
  const seen = new Set()
  const out = []
  const visit = (c) => {
    if (!c || seen.has(c.fileName)) return
    seen.add(c.fileName)
    out.push(c)
    for (const f of [...c.imports, ...c.dynamicImports]) visit(byFile.get(f))
  }
  visit(start)
  return out
}

function namesShipped(code, names) {
  return names.filter((n) => (n.includes('.') ? code.includes(n) : new RegExp(`["'\`]${n}["'\`]`).test(code)))
}

/** Per-chunk gzip, summed (what a browser downloads for this entry). */
const total = (chunks) => chunks.reduce((n, c) => n + gz(c.code), 0)

function measure(chunks, names, routesUsed, baseline) {
  const code = chunks.map((c) => c.code).join('\n')
  const totalGz = total(chunks)
  return { totalGz, routingGz: totalGz - baseline, names: namesShipped(code, names).length, routesUsed }
}

// ---------------------------------------------------------------------------
// 1. Fixture: Laravel 12 + Inertia v3 + Vue 3, public entry only.

async function benchFixture() {
  execFileSync('node', [join(ROOT, 'dist/cli.js'), 'manifest', '--out', '.bench-manifest.json'], { cwd: FIXTURE })
  const manifest = JSON.parse(readFileSync(join(FIXTURE, '.bench-manifest.json'), 'utf8'))
  const names = Object.keys(manifest.routes)
  const input = { app: join(FIXTURE, 'resources/js/app.ts') }
  try {
    const r = await build({
      root: FIXTURE,
      input,
      outDir: join(WORK, 'fixture-roots'),
      plugins: [
        vue(),
        roots({ manifest: '.bench-manifest.json', defaults: ['locale'], dynamic: ['tracks.*'], types: false, report: join(WORK, 'fixture-report.json') }),
      ],
    })
    const z = await build({ root: FIXTURE, input, outDir: join(WORK, 'fixture-ziggy'), plugins: [...ziggyPlugins(manifest), vue()] })
    const b = await build({ root: FIXTURE, input, outDir: join(WORK, 'fixture-noop'), plugins: [...noopPlugins(), vue()] })
    const baseline = total(closure(b, 'app.ts'))
    const report = JSON.parse(readFileSync(join(WORK, 'fixture-report.json'), 'utf8'))
    return {
      routes: names.length,
      roots: measure(closure(r, 'app.ts'), names, report.totals.routes, baseline),
      ziggy: measure(closure(z, 'app.ts'), names, names.length, baseline),
      adminRoutes: names.filter((n) => n.startsWith('admin.')).length,
    }
  } finally {
    rmSync(join(FIXTURE, '.bench-manifest.json'), { force: true })
  }
}

// ---------------------------------------------------------------------------
// 2. Synthetic apps: N routes in the app, the page uses 24 of them.

function syntheticManifest(n) {
  const routes = {}
  const actions = [
    ['index', '', []],
    ['show', '/{id}', ['id']],
    ['edit', '/{id}/edit', ['id']],
    ['comments.show', '/{id}/comments/{comment}', ['id', 'comment']],
    ['search', '/search/{term?}', ['term']],
  ]
  for (let i = 0; Object.keys(routes).length < n; i++) {
    const area = ['admin', 'billing', 'shop', 'blog', 'crm', 'internal'][i % 6]
    for (const [action, suffix, params] of actions) {
      if (Object.keys(routes).length >= n) break
      routes[`${area}.resource${i}.${action}`] = {
        uri: `${area}/resource-${i}${suffix}`,
        domain: null,
        methods: ['GET', 'HEAD'],
        wheres: {},
        parameters: params,
        optional: action === 'search' ? ['term'] : [],
        bindings: params.includes('id') ? { id: 'slug' } : {},
      }
    }
  }
  return { version: 1, routes }
}

function syntheticSource(manifest) {
  const names = Object.keys(manifest.routes).filter((n) => n.startsWith('shop.')).slice(0, 24)
  const lines = [`import { route, is, current } from '@osaris-uk/roots'`, `const model = JSON.parse(document.body.dataset.model || '{}')`, `export const links = [`]
  for (const name of names) {
    const d = manifest.routes[name]
    if (!d.parameters.length) lines.push(`  route(${JSON.stringify(name)}),`)
    else if (d.parameters.length === 1) lines.push(`  route(${JSON.stringify(name)}, model),`)
    else lines.push(`  route(${JSON.stringify(name)}, { id: model, comment: model.comment }),`)
  }
  lines.push(`]`, `export const active = [is('shop.*'), is('shop.resource2.show', model), current()]`)
  return { code: lines.join('\n') + '\n', used: names.length }
}

async function benchSynthetic(n) {
  const dir = join(WORK, `synthetic-${n}`)
  mkdirSync(dir, { recursive: true })
  const manifest = syntheticManifest(n)
  writeFileSync(join(dir, 'routes.json'), JSON.stringify(manifest))
  const { code, used } = syntheticSource(manifest)
  writeFileSync(join(dir, 'main.js'), code)
  const names = Object.keys(manifest.routes)
  const input = { main: join(dir, 'main.js') }
  const r = await build({ root: dir, input, outDir: join(dir, 'dist-roots'), plugins: [roots({ manifest: 'routes.json', types: false })] })
  const z = await build({ root: dir, input, outDir: join(dir, 'dist-ziggy'), plugins: ziggyPlugins(manifest) })
  const baseline = total(await build({ root: dir, input, outDir: join(dir, 'dist-noop'), plugins: noopPlugins() }))
  return { routes: n, used, roots: measure(r, names, used, baseline), ziggy: measure(z, names, n, baseline) }
}

// ---------------------------------------------------------------------------

const fixture = await benchFixture()
const synthetic = []
for (const n of [50, 500, 2000]) synthetic.push(await benchSynthetic(n))

const pct = (a, b) => `${Math.round((1 - a / b) * 100)}% smaller`
let md = `## Benchmarks\n\n`
md += `Generated by \`pnpm bench\` (${new Date().toISOString().slice(0, 10)}, Vite ${fixtureVite.version}, ziggy-js 2.x). Sizes are minified + gzip -9, summed per chunk. *Routing* = the build minus the same build with \`route()\`/\`is()\` stubbed to no-ops.\n\n`
md += `### Fixture app (Laravel 12 + Inertia v3 + Vue 3), public entry and every chunk it can load\n\n`
md += `| | Ziggy | roots |\n|---|---:|---:|\n`
md += `| Routes in the app | ${fixture.routes} | ${fixture.routes} |\n`
md += `| Route definitions shipped | ${fixture.ziggy.routesUsed} | ${fixture.roots.routesUsed} |\n`
md += `| Route names in the bundle | ${fixture.ziggy.names} | ${fixture.roots.names} (literal \`is()\` patterns only) |\n`
md += `| Admin routes visible to the public entry | ${fixture.adminRoutes} | 0 |\n`
md += `| Routing code + data | ${kb(fixture.ziggy.routingGz)} | ${kb(fixture.roots.routingGz)} (${pct(fixture.roots.routingGz, fixture.ziggy.routingGz)}) |\n`
md += `| Total JS (incl. Vue + Inertia) | ${kb(fixture.ziggy.totalGz)} | ${kb(fixture.roots.totalGz)} |\n\n`
md += `### Synthetic apps: a page using 24 routes (folded URLs, builders, \`is()\`) out of N\n\n`
md += `| Routes in app | Ziggy routing | roots routing | Ziggy names shipped | roots names shipped |\n|---:|---:|---:|---:|---:|\n`
for (const s of synthetic) {
  md += `| ${s.routes} | ${kb(s.ziggy.routingGz)} | ${kb(s.roots.routingGz)} (${pct(s.roots.routingGz, s.ziggy.routingGz)}) | ${s.ziggy.names} | ${s.roots.names} |\n`
}
md += `\nroots' cost scales with the routes a page *uses*; Ziggy's with the routes the app *has*.\n`

mkdirSync(join(ROOT, 'bench'), { recursive: true })
writeFileSync(join(ROOT, 'bench/RESULTS.md'), md)
writeFileSync(join(ROOT, 'bench/results.json'), JSON.stringify({ fixture, synthetic }, null, 2) + '\n')
process.stdout.write(md)
