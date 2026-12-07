/**
 * Dev server: no rewriting, full manifest available, refreshed when routes change.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const FIXTURE = resolve(__dirname, '../../fixtures/laravel-app')
const ready = existsSync(join(FIXTURE, 'vendor/autoload.php')) && existsSync(resolve(__dirname, '../../dist/vite.js'))
const WEB = join(FIXTURE, 'routes/web.php')
const TYPES = join(FIXTURE, 'resources/js/types/roots.d.ts')

describe.skipIf(!ready)('fixture: dev server', () => {
  let server: import('vite').ViteDevServer
  let originalRoutes: string

  beforeAll(async () => {
    originalRoutes = readFileSync(WEB, 'utf8')
    // The fixture's own Vite, so plugin instances and module graph match the app.
    const { createServer } = (await import(join(FIXTURE, 'node_modules/vite/dist/node/index.js'))) as typeof import('vite')
    server = await createServer({
      root: FIXTURE,
      configFile: join(FIXTURE, 'vite.config.ts'),
      logLevel: 'silent',
      server: { port: 0, strictPort: false, hmr: false },
    })
    await server.listen()
  })

  afterAll(async () => {
    writeFileSync(WEB, originalRoutes)
    await server?.close()
    rmSync(join(FIXTURE, 'public/hot'), { force: true })
  })

  test('source is not rewritten; the dev manifest is imported instead', async () => {
    const result = await server.transformRequest('/resources/js/lib/nav.ts')
    expect(result!.code).toMatch(/import ["']\/@id\/__x00__roots:dev["']/)
    expect(result!.code).toContain(`route("home")`)
  })

  test('route(), is() and current() work against the full manifest', async () => {
    const runtime = await server.ssrLoadModule('@osaris-uk/roots/runtime')
    runtime.configure({ defaults: { locale: 'en' }, route: { name: 'posts.index', params: {} } })
    const nav = await server.ssrLoadModule('/resources/js/lib/nav.ts')
    expect(nav.primaryNav()).toEqual([
      { label: 'Home', href: '/', active: false },
      { label: 'Posts', href: '/posts', active: true },
      { label: 'About', href: '/en/about', active: false },
      { label: 'Archive', href: '/archive/2024/5', active: false },
    ])
    expect(nav.canCreate()).toBe(true)
    // Dynamic names resolve too: dev has every route.
    expect(runtime.route('admin.users.show', 3)).toBe('/admin/users/3')
    expect(() => runtime.route('posts.show')).toThrow("roots: 'post' parameter is required for route 'posts.show'.")
  })

  test('editing routes/*.php refreshes the manifest and the types', async () => {
    writeFileSync(WEB, originalRoutes + `\nRoute::get('/roots-dev-added/{thing}', fn () => 'x')->name('roots.dev.added');\n`)
    const deadline = Date.now() + 20_000
    while (!readFileSync(TYPES, 'utf8').includes('"roots.dev.added"')) {
      if (Date.now() > deadline) throw new Error('types were not regenerated')
      await new Promise((r) => setTimeout(r, 100))
    }
    // The dev manifest module was invalidated: reloading it registers the new route.
    const runtime = await server.ssrLoadModule('@osaris-uk/roots/runtime')
    await server.ssrLoadModule('/resources/js/lib/nav.ts')
    expect(runtime.route('roots.dev.added', { thing: 'yes' })).toBe('/roots-dev-added/yes')
  })
})
