/**
 * End-to-end against fixtures/laravel-app (Laravel 12 + Inertia v3 + Vue 3 + Vite).
 * Requires PHP and the fixture's `composer install`; run `pnpm build` first.
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { loadManifestSync } from '../../src/vite/manifest'
import type { Manifest } from '../../src/shared/manifest'

const run = promisify(execFile)
const FIXTURE = resolve(__dirname, '../../fixtures/laravel-app')
const VITE = resolve(FIXTURE, 'node_modules/vite/bin/vite.js')
const ready = existsSync(join(FIXTURE, 'vendor/autoload.php')) && existsSync(resolve(__dirname, '../../dist/vite.js'))

function files(dir: string, ext = '.js'): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p, ext) : p.endsWith(ext) ? [p] : []
  })
}

async function vite(args: string[]) {
  try {
    // A real `vite build`, not one inheriting vitest's NODE_ENV=test.
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' }
    for (const k of Object.keys(env)) if (k === 'NODE_ENV' || k.startsWith('VITEST')) delete env[k]
    const { stdout, stderr } = await run(process.execPath, [VITE, ...args], { cwd: FIXTURE, env })
    return { ok: true, out: stdout + stderr }
  } catch (e: any) {
    return { ok: false, out: String(e.stdout) + String(e.stderr) }
  }
}

/** A throwaway vite config in the fixture: `rootsOptions` is a JS object literal. */
function tempConfig(name: string, input: string[], rootsOptions: string, buildDirectory = `build-${name}`) {
  const file = `vite.${name}.config.ts`
  writeFileSync(
    join(FIXTURE, file),
    `import vue from '@vitejs/plugin-vue'
import roots from '@osaris-uk/roots/vite'
import laravel from 'laravel-vite-plugin'
import { defineConfig } from 'vite'
export default defineConfig({
  plugins: [
    laravel({ input: ${JSON.stringify(input)}, buildDirectory: ${JSON.stringify(buildDirectory)} }),
    vue(),
    roots(${rootsOptions}),
  ],
})
`,
  )
  cleanup.push(join(FIXTURE, file), join(FIXTURE, 'public', buildDirectory))
  return file
}

const cleanup: string[] = []

describe.skipIf(!ready)('fixture: production build', () => {
  let manifest: Manifest
  let client: string[]
  let ssr: string[]
  let allowedPatterns: Set<string>

  beforeAll(async () => {
    manifest = loadManifestSync({ root: FIXTURE })
    const a = await vite(['build'])
    expect(a.ok, a.out).toBe(true)
    const b = await vite(['build', '--ssr'])
    expect(b.ok, b.out).toBe(true)
    client = files(join(FIXTURE, 'public/build'))
    ssr = files(join(FIXTURE, 'bootstrap/ssr'))
    const reports = ['roots-report.json', 'roots-report.ssr.json'].map((f) => JSON.parse(readFileSync(join(FIXTURE, f), 'utf8')))
    allowedPatterns = new Set(reports.flatMap((r) => Object.values(r.chunks).flatMap((c: any) => c.patterns)))
  })

  test('no route names ship, except literal is()/current() patterns', () => {
    const offenders: string[] = []
    for (const file of [...client, ...ssr]) {
      const code = readFileSync(file, 'utf8')
      for (const name of Object.keys(manifest.routes)) {
        if (allowedPatterns.has(name)) continue
        // Dotted names are distinctive enough for a plain substring search.
        const found = name.includes('.') ? code.includes(name) : new RegExp(`["'\`]${name}["'\`]`).test(code)
        if (found) offenders.push(`${name} in ${file.slice(FIXTURE.length + 1)}`)
      }
    }
    expect(offenders).toEqual([])
    // Sanity: the allowed ones really are just the is()/current() literals used by the fixture.
    expect([...allowedPatterns].sort()).toEqual(
      ['about', 'admin.users.*', 'archive', 'home', 'posts.*', 'posts.index', 'posts.show', 'tags.*'].sort(),
    )
  })

  test('unused routes are absent from every bundle', () => {
    const all = [...client, ...ssr].map((f) => readFileSync(f, 'utf8')).join('\n')
    for (const fragment of ['secret-report', '/horizon', 'storage/', 'posts.store']) {
      expect(all, fragment).not.toContain(fragment)
    }
  })

  test('the full manifest never reaches a production bundle', () => {
    const all = [...client, ...ssr].map((f) => readFileSync(f, 'utf8')).join('\n')
    expect(all).not.toContain('roots:dev')
    expect(all).not.toContain('virtual:roots')
  })

  test('nothing admin is reachable from the public entry', () => {
    const vm = JSON.parse(readFileSync(join(FIXTURE, 'public/build/manifest.json'), 'utf8'))
    const seen = new Set<string>()
    const visit = (key: string) => {
      if (seen.has(key)) return
      seen.add(key)
      for (const k of [...(vm[key].imports ?? []), ...(vm[key].dynamicImports ?? [])]) visit(k)
    }
    visit('resources/js/app.ts')
    const code = [...seen].map((k) => readFileSync(join(FIXTURE, 'public/build', vm[k].file), 'utf8')).join('\n')
    expect(code).toContain('/posts/hello-world')
    expect(code).not.toMatch(/\/admin\b/)
    expect(code).not.toContain('admin.')
  })

  test('literal calls are folded to strings; the rest become builders', () => {
    const home = client.find((f) => /Home-.*\.js$/.test(f))!
    const code = readFileSync(home, 'utf8')
    for (const url of ['/posts/hello-world', '/posts/second', '/tags/laravel?page=2&sort=new', '/archive/2024/5']) {
      expect(code).toContain(url)
    }
    const report = JSON.parse(readFileSync(join(FIXTURE, 'roots-report.json'), 'utf8'))
    const home2 = Object.entries(report.chunks).find(([f]) => f.includes('Home-'))![1] as any
    expect(home2.routes).toMatchObject({ home: ['folded'], 'posts.show': ['folded'], about: ['builder'] })
    const show = Object.entries(report.chunks).find(([f]) => f.includes('Show-'))![1] as any
    expect(show.dynamic).toEqual(['tracks.lyrics', 'tracks.show'])
    expect(report.totals.routes).toBeLessThan(Object.keys(manifest.routes).length)
  })

  describe('SSR', () => {
    const port = 13700 + Math.floor(Math.random() * 90)
    let server: ReturnType<typeof spawn> | undefined

    beforeAll(async () => {
      server = spawn(process.execPath, [join(FIXTURE, 'bootstrap/ssr/ssr.js')], {
        cwd: FIXTURE,
        env: { ...process.env, SSR_PORT: String(port) },
        stdio: 'ignore',
      })
      for (let i = 0; i < 100; i++) {
        try {
          if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return
        } catch {}
        await new Promise((r) => setTimeout(r, 50))
      }
      throw new Error('SSR server did not start')
    })

    afterAll(() => {
      server?.kill()
    })

    const render = async (component: string, props: Record<string, unknown>, url: string) => {
      const res = await fetch(`http://127.0.0.1:${port}/render`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ component, props, url, version: null, clearHistory: false, encryptHistory: false }),
      })
      const json = (await res.json()) as { body: string }
      return json.body
    }

    const roots = (name: string, params: Record<string, unknown> = {}) => ({
      url: 'https://example.test',
      defaults: { locale: 'en' },
      route: { name, params },
    })

    test('renders builders, domain routes, dynamic table and current route from page props', async () => {
      const body = await render(
        'Posts/Show',
        {
          post: { id: 1, slug: 'hello', title: 'Hello' },
          comment: { id: 7 },
          tags: [{ name: 'vue' }],
          kind: 'lyrics',
          roots: roots('posts.show', { post: 'hello' }),
        },
        '/posts/hello',
      )
      expect(body).toContain('href="/posts/hello/comments/7"')
      expect(body).toContain('href="/tags/vue"')
      expect(body).toContain('href="https://acme.example.test/dashboard"')
      expect(body).toContain('href="/tracks/1/lyrics"')
      expect(body).toContain('href="https://example.test/posts"') // absolute, from the shared `url`
      expect(body).toContain('<span>posts.show</span>') // current(), rendered from state
    })

    test('state is per request, never module-global', async () => {
      const [a, b] = await Promise.all([
        render('Home', { roots: roots('home') }, '/'),
        render('Home', { roots: { ...roots('posts.index'), defaults: { locale: 'fr' } } }, '/posts'),
      ])
      expect(a).toContain('You are home')
      expect(a).toContain('href="/en/about"')
      expect(b).not.toContain('You are home')
      expect(b).toContain('href="/fr/about"')
    })
  })
})

describe.skipIf(!ready)('fixture: build-time errors', () => {
  afterAll(() => {
    for (const p of cleanup) rmSync(p, { recursive: true, force: true })
  })

  test('leak guard names the route, chunk and source line', async () => {
    const config = tempConfig(
      'leak',
      ['resources/js/app.ts'],
      `{ defaults: ['locale'], dynamic: ['tracks.*'], entries: { 'resources/js/app.ts': { forbid: ['posts.comments.*', 'tags.*'] } } }`,
    )
    const r = await vite(['build', '-c', config])
    expect(r.ok).toBe(false)
    expect(r.out).toContain('forbidden routes are reachable')
    const chunk = (name: string) => `chunk assets/${name}-[\\w-]+\\.js`
    expect(r.out).toMatch(new RegExp(`'posts\\.comments\\.show' from entry resources/js/app\\.ts → ${chunk('Show')} \\(resources/js/Pages/Posts/Show\\.vue:12\\)`))
    expect(r.out).toMatch(new RegExp(`'tags\\.show' from entry resources/js/app\\.ts → ${chunk('Home')} \\(resources/js/Pages/Home\\.vue:14\\)`))
    expect(r.out).toMatch(new RegExp(`'tags\\.show' from entry resources/js/app\\.ts → ${chunk('Show')} \\(resources/js/Pages/Posts/Show\\.vue:23\\)`))
  })

  test('errors inside Vue SFCs point at the .vue source line', async () => {
    const config = tempConfig('vueerr', ['resources/js/app.ts'], `{ defaults: ['locale'] }`)
    const r = await vite(['build', '-c', config])
    expect(r.ok).toBe(false)
    expect(r.out).toContain('resources/js/Pages/Posts/Show.vue:15:37 A dynamic route name cannot be resolved at build time.')
  })

  test('unknown routes, missing params, bad patterns and dynamic names fail with file:line', async () => {
    const bad = join(FIXTURE, 'resources/js/__roots_bad.ts')
    cleanup.push(bad)
    writeFileSync(
      bad,
      `import { route, is } from '@osaris-uk/roots'

const name: string = String(Math.random())
export const a = route('post.show', { post: 1 })
export const b = route('posts.show')
export const c = is('blog.*')
export const d = route(name)
`,
    )
    const config = tempConfig('bad', ['resources/js/__roots_bad.ts'], `{}`)
    const r = await vite(['build', '-c', config])
    expect(r.ok).toBe(false)
    expect(r.out).toContain(`resources/js/__roots_bad.ts:4:24 Unknown route 'post.show'. Did you mean 'posts.show'?`)
    expect(r.out).toContain(`resources/js/__roots_bad.ts:5:18 Missing required parameter 'post' for route 'posts.show'.`)
    expect(r.out).toContain(`resources/js/__roots_bad.ts:6:21 is() pattern 'blog.*' matches no routes.`)
    expect(r.out).toContain(`resources/js/__roots_bad.ts:7:24 A dynamic route name cannot be resolved at build time.`)
  })

  test('pre-generated manifest file (no PHP at build time)', async () => {
    const out = join(FIXTURE, 'routes.manifest.json')
    cleanup.push(out)
    await run(process.execPath, [resolve(__dirname, '../../dist/cli.js'), 'manifest', '--out', 'routes.manifest.json'], { cwd: FIXTURE })
    const config = tempConfig('file', ['resources/js/app.ts'], `{ manifest: 'routes.manifest.json', php: '/nonexistent/php', defaults: ['locale'], dynamic: ['tracks.*'] }`)
    const r = await vite(['build', '-c', config])
    expect(r.ok, r.out).toBe(true)
  })
})
