import { describe, expect, test } from 'vitest'
import type { Manifest } from '../../src/shared/manifest'
import { transformRoots, type TransformOptions } from '../../src/vite/transform'

const manifest: Manifest = {
  version: 1,
  routes: {
    home: { uri: '/', domain: null, methods: ['GET'], wheres: {}, parameters: [], optional: [], bindings: {} },
    'posts.index': { uri: 'posts', domain: null, methods: ['GET'], wheres: {}, parameters: [], optional: [], bindings: {} },
    'posts.show': { uri: 'posts/{post}', domain: null, methods: ['GET'], wheres: {}, parameters: ['post'], optional: [], bindings: { post: 'slug' } },
    'posts.comments.show': {
      uri: 'posts/{post}/comments/{comment}', domain: null, methods: ['GET'], wheres: {},
      parameters: ['post', 'comment'], optional: [], bindings: { post: 'slug', comment: 'id' },
    },
    archive: { uri: 'archive/{year}/{month?}', domain: null, methods: ['GET'], wheres: {}, parameters: ['year', 'month'], optional: ['month'], bindings: {} },
    about: { uri: '{locale}/about', domain: null, methods: ['GET'], wheres: {}, parameters: ['locale'], optional: [], bindings: {} },
    'tenant.dashboard': { uri: 'dashboard', domain: '{account}.example.test', methods: ['GET'], wheres: {}, parameters: ['account'], optional: [], bindings: {} },
    'tracks.show': { uri: 'tracks/{track}', domain: null, methods: ['GET'], wheres: {}, parameters: ['track'], optional: [], bindings: {} },
    'admin.users.index': { uri: 'admin/users', domain: null, methods: ['GET'], wheres: {}, parameters: [], optional: [], bindings: {} },
  },
}

const base: TransformOptions = {
  manifest,
  absolute: false,
  dynamic: 'error',
  defaults: ['locale'],
  builderSpecifier: (name) => `virtual:roots/r/${name.length}`, // opaque in real builds; deterministic here
  runtimeSpecifier: '@osaris-uk/roots/runtime',
  dynamicSpecifier: 'virtual:roots/dynamic',
  vue: false,
}

const IMPORT = `import { route, is, current } from '@osaris-uk/roots'\n`

function run(code: string, opts: Partial<TransformOptions> = {}, id = '/app/resources/js/x.ts') {
  const r = transformRoots(code, id, { ...base, ...opts })
  if (!r) throw new Error('no result')
  return r
}

const body = (code: string) => code.split('\n').filter((l) => !l.startsWith('import ')).join('\n')

describe('static folding (#2)', () => {
  test('no params', () => {
    const r = run(IMPORT + `export const a = route('posts.index')`)
    expect(body(r.code)).toContain(`export const a = "/posts"`)
    expect(r.usages).toEqual([expect.objectContaining({ kind: 'folded', name: 'posts.index' })])
  })

  test('home is "/"', () => {
    expect(body(run(IMPORT + `route('home')`).code)).toBe(`"/"`)
  })

  test('literal params, bindings and query', () => {
    expect(body(run(IMPORT + `route('posts.show', { post: 'x' })`).code)).toBe(`"/posts/x"`)
    expect(body(run(IMPORT + `route('posts.show', { post: { slug: 'x', id: 1 } })`).code)).toBe(`"/posts/x"`)
    expect(body(run(IMPORT + `route('posts.show', { post: 'a b', page: 2, _query: { q: 'c&d' } })`).code)).toBe(
      `"/posts/a%20b?page=2&q=c%26d"`,
    )
    expect(body(run(IMPORT + `route('archive', { year: 2024, month: 5 })`).code)).toBe(`"/archive/2024/5"`)
  })

  test('explicit absolute=false folds even when the default is absolute', () => {
    expect(body(run(IMPORT + `route('posts.index', {}, false)`, { absolute: true }).code)).toBe(`"/posts"`)
  })

  test('does not fold when a param could come from URL::defaults() or a positional mapping', () => {
    expect(run(IMPORT + `route('about')`).usages[0]!.kind).toBe('builder')
    expect(run(IMPORT + `route('archive', { year: 2024 })`).usages[0]!.kind).toBe('builder') // month may be defaulted
    expect(run(IMPORT + `route('posts.show', 'x')`).usages[0]!.kind).toBe('builder')
    expect(run(IMPORT + `route('posts.show', ['x'])`).usages[0]!.kind).toBe('builder')
  })

  test('never folds absolute or domain routes', () => {
    expect(run(IMPORT + `route('posts.index', {}, true)`).usages[0]!.kind).toBe('builder')
    expect(run(IMPORT + `route('posts.index')`, { absolute: true }).usages[0]!.kind).toBe('builder')
    expect(run(IMPORT + `route('tenant.dashboard', { account: 'a' })`).usages[0]!.kind).toBe('builder')
  })
})

describe('specialised builders (#3)', () => {
  test('rewrites to a per-route import, dropping the name', () => {
    const r = run(IMPORT + `const u = route('posts.show', post)`)
    expect(r.code).toContain(`import __roots_r0 from "virtual:roots/r/10";`)
    expect(body(r.code)).toBe(`const u = __roots_r0(post)`)
    expect(r.code).not.toContain('posts.show')
  })

  test('name-only call', () => {
    expect(body(run(IMPORT + `route('about')`).code)).toBe(`__roots_r0(void 0)`)
    expect(body(run(IMPORT + `route('about')`, { absolute: true }).code)).toBe(`__roots_r0(void 0,!0)`)
  })

  test('absolute default is appended; explicit / dynamic absolute is kept', () => {
    expect(body(run(IMPORT + `route('posts.show', p)`, { absolute: true }).code)).toBe(`__roots_r0(p,!0)`)
    expect(body(run(IMPORT + `route('posts.show', p, abs)`, { absolute: true }).code)).toBe(`__roots_r0(p, abs)`)
    expect(body(run(IMPORT + `route('posts.show', p, false,)`, { absolute: true }).code)).toBe(`__roots_r0(p, false,)`)
  })

  test('one import per route, nested calls rewritten', () => {
    const r = run(IMPORT + `route('posts.show', { post: route('posts.show', p) })`)
    expect(r.code.match(/import __roots_r/g)).toHaveLength(1)
    expect(body(r.code)).toBe(`__roots_r0({ post: __roots_r0(p) })`)
  })

  test('aliased and namespace imports', () => {
    expect(body(run(`import { route as r } from '@osaris-uk/roots'\nr('posts.show', p)`).code)).toBe(`__roots_r0(p)`)
    expect(body(run(`import * as roots from '@osaris-uk/roots'\nroots.route('posts.show', p)`).code)).toBe(`__roots_r0(p)`)
  })
})

describe('build-time checks (#5)', () => {
  test('unknown route, with a suggestion', () => {
    const r = run(IMPORT + `route('post.show', { post: 1 })`)
    expect(r.errors[0]!.message).toBe(`Unknown route 'post.show'. Did you mean 'posts.show'?`)
    expect(r.errors[0]!.pos).toBe(IMPORT.length + 6)
  })

  test('missing required params', () => {
    expect(run(IMPORT + `route('posts.show')`).errors[0]!.message).toMatch(/^Missing required parameter 'post' for route 'posts.show'\./)
    expect(run(IMPORT + `route('posts.show', {})`).errors).toHaveLength(1)
    expect(run(IMPORT + `route('posts.show', { post: null })`).errors).toHaveLength(1)
    expect(run(IMPORT + `route('posts.comments.show', { post: 'x' })`).errors[0]!.message).toMatch(/'comment'/)
    expect(run(IMPORT + `route('posts.comments.show', ['x'])`).errors[0]!.message).toMatch(/'comment'/)
    expect(run(IMPORT + `route('posts.comments.show', 'x')`).errors[0]!.message).toMatch(/'comment'/)
  })

  test('accepts every shape that can satisfy the route at runtime', () => {
    for (const call of [
      `route('posts.show', { post })`,
      `route('posts.show', { slug: 'x' })`, // single model shorthand
      `route('posts.show', { id: 1 })`,
      `route('posts.show', post)`,
      `route('posts.show', [post])`,
      `route('posts.show', { ...rest })`,
      `route('posts.comments.show', [a, b])`,
      `route('about')`, // locale comes from URL::defaults()
      `route('archive', { year: 1 })`,
    ]) {
      expect(run(IMPORT + call).errors, call).toEqual([])
    }
  })

  test('literal model object missing its binding key', () => {
    const r = run(IMPORT + `route('posts.show', { post: { id: 1 } })`)
    expect(r.errors[0]!.message).toBe(`Object passed as 'post' for route 'posts.show' is missing its route key 'slug'.`)
  })

  test('route().has() folds to a boolean', () => {
    expect(body(run(IMPORT + `const a = route().has('posts.show'), b = route().has('nope')`).code)).toBe(`const a = !0, b = !1`)
  })
})

describe('dynamic names', () => {
  const dyn = IMPORT + `route(name, { track: 1 })`

  test("'error' (default)", () => {
    expect(run(dyn).errors[0]!.message).toMatch(/^A dynamic route name cannot be resolved at build time/)
  })

  test("'warn' leaves the call to the runtime", () => {
    const r = run(dyn, { dynamic: 'warn' })
    expect(r.errors).toEqual([])
    expect(r.warnings).toHaveLength(1)
    expect(r.code).toBe(dyn)
  })

  test('allowlist imports the hashed table only where needed', () => {
    const r = run(dyn, { dynamic: ['tracks.*'] })
    expect(r.errors).toEqual([])
    expect(r.dynamic).toBe(true)
    expect(r.code).toContain(`import "virtual:roots/dynamic";`)
    expect(run(IMPORT + `route('posts.index')`, { dynamic: ['tracks.*'] }).code).not.toContain('virtual:roots/dynamic')
  })

  test('route used as a value, or re-exported', () => {
    expect(run(IMPORT + `const f = route`).errors[0]!.message).toMatch(/`route` used as a value/)
    expect(run(IMPORT + `items.map(route)`).errors).toHaveLength(1)
    expect(run(IMPORT + `export { route }`).errors).toHaveLength(1)
    expect(run(`export { route } from '@osaris-uk/roots'`).errors[0]!.message).toMatch(/Re-exporting/)
  })

  test('shadowed names are not ours', () => {
    const code = IMPORT + `function f(route) { return route.path }\nconst g = () => { const route = useRoute(); return route.name }\nfor (const route of list) route.x`
    const r = run(code)
    expect(r.errors).toEqual([])
    expect(r.changed).toBe(false)
  })

  test('property keys are not references', () => {
    expect(run(IMPORT + `const o = { route: 1 }; o.route; class A { route() {} }`).errors).toEqual([])
  })
})

describe('is() / current() (#4)', () => {
  test('compiles literal patterns to the cheapest check', () => {
    const r = run(IMPORT + `is('posts.show'); is('posts.*'); is(['posts.*', 'home'], { post: 'x' }); current('*.show')`)
    expect(r.code).toContain(`import { t as __roots_t } from "@osaris-uk/roots/runtime";`)
    expect(body(r.code)).toBe(
      `__roots_t(n=>n==="posts.show"); __roots_t(n=>n.startsWith("posts.")); __roots_t(n=>n.startsWith("posts.")||n==="home", { post: 'x' }); __roots_t(n=>n.endsWith(".show"))`,
    )
  })

  test('mid-string wildcards use a precompiled regex', () => {
    expect(body(run(IMPORT + `is('posts.*.show')`).code)).toBe(`__roots_t(n=>/^posts\\..*\\.show$/.test(n))`)
  })

  test('route().current(pattern)', () => {
    expect(body(run(IMPORT + `route().current('posts.*', p)`).code)).toBe(`__roots_t(n=>n.startsWith("posts."), p)`)
    expect(body(run(IMPORT + `route().current()`).code)).toBe(`route().current()`)
  })

  test('patterns matching no route are build errors', () => {
    const r = run(IMPORT + `is('post.show'); is('blog.*'); current(['home', 'nope.*'])`)
    expect(r.errors.map((e) => e.message)).toEqual([
      `is() pattern 'post.show' matches no routes. Did you mean 'posts.show'?`,
      `is() pattern 'blog.*' matches no routes.`,
      `current() pattern 'nope.*' matches no routes.`,
    ])
  })

  test('non-literal patterns and current() stay runtime', () => {
    const code = IMPORT + `is(p); current(); current(x)`
    expect(run(code).code).toBe(code)
  })
})

describe('Vue template output', () => {
  const vue = { vue: true }
  const id = '/app/Pages/Home.vue'

  test('_ctx globals (template without import)', () => {
    const r = run(`export function render(_ctx) { return [_ctx.route('posts.index'), _ctx.route('posts.show', _ctx.post), _ctx.is('posts.*')] }`, vue, id)
    expect(r.code).toContain(`return ["/posts", __roots_r0(_ctx.post), __roots_t(n=>n.startsWith("posts."))]`)
  })

  test('script setup inline: _unref(route)', () => {
    const r = run(IMPORT + `import { unref as _unref } from 'vue'\nconst x = () => _unref(route)('posts.show', p)`, vue, id)
    expect(r.code).toContain(`const x = () => __roots_r0(p)`)
  })

  test('$setup forms', () => {
    const r = run(`function render(_ctx, _cache, $props, $setup) { return $setup.route('home') + $setup["route"]('posts.index') }`, vue, id)
    expect(r.code).toContain(`return "/" + "/posts"`)
  })

  test('_ctx members are ignored outside .vue modules', () => {
    expect(transformRoots(`_ctx.route('nope')`, '/x.ts', base)).toBeNull()
  })

  test('non-inline <script setup> (dev-mode builds) exposes imports via __returned__', () => {
    const code = IMPORT + `const __returned__ = { get route() { return route }, get is() { return is } }\nfunction render(_ctx, _cache, $props, $setup) { return $setup.route('home') }`
    const r = run(code, vue, id)
    expect(r.errors).toEqual([])
    expect(r.code).toContain(`return "/"`)
  })

  test('route().has in templates', () => {
    expect(run(`function r(_ctx) { return _ctx.route().has('home') }`, vue, id).code).toContain('return !0')
  })
})

describe('no-ops', () => {
  test('modules that never mention roots are skipped without parsing', () => {
    expect(transformRoots(`const route = 1; route('x')`, '/x.ts', base)).toBeNull()
  })

  test('unparseable input is left alone', () => {
    expect(transformRoots(`import '@osaris-uk/roots'; <div/>`, '/x.ts', base)).toBeNull()
  })
})
