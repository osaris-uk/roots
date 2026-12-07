/**
 * roots runtime.
 *
 * Everything in here is route-agnostic: it never contains or receives a route
 * table. Generated builders (one module per route, emitted by the Vite plugin)
 * call the tiny helpers `P`, `s`, `o`, `c`, `q`, `b` and `h`; `t` is the compiled
 * form of `is()` / `current(pattern)`. The rest (`route`, `current`, `is`,
 * `configure`) only matter when a call could not be resolved at build time.
 */

export type Params = Record<string, any>
export type Builder = (params?: unknown, absolute?: boolean) => string

export interface RootsState {
  /** `$request->root()`, only needed for absolute URLs and domain routes. */
  url?: string | null
  /** `URL::getDefaultParameters()` */
  defaults?: Record<string, unknown> | null
  /** Current route: name and `originalParameters()`. */
  route?: { name?: string | null; params?: Record<string, unknown> | null } | null
}

// ---------------------------------------------------------------------------
// State (server-provided; never contains route definitions)

let configured: RootsState = {}
let resolver: () => RootsState | null | undefined = () => configured

/** Non-Inertia apps: `configure({ route: { name, params }, defaults, url })`. */
export function configure(state: RootsState): void {
  configured = state || {}
}

/** @internal Used by the Vue plugin to make state reactive and per-app (SSR). */
export function __setResolver(fn: () => RootsState | null | undefined): void {
  resolver = fn
}

/** @internal */
export function __configured(): RootsState {
  return configured
}

const state = (): RootsState => resolver() || configured

// ---------------------------------------------------------------------------
// Builder helpers (the hot path; keep tiny)

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
const fail = (msg: string): never => {
  throw new Error('roots: ' + msg)
}

/**
 * Normalise params the way Ziggy does: scalar / positional array / object /
 * single model object, then defaults, then model → route key.
 */
export function P(raw: unknown, keys: string[], bind?: Record<string, string>): Params {
  const defaults = (state().defaults || {}) as Params
  let p: any = raw == null ? {} : typeof raw == 'object' ? raw : [raw]
  const pos = keys.filter((k) => defaults[k] == null)

  if (Array.isArray(p)) {
    const o: Params = {}
    p.forEach((v, i) => {
      if (pos[i] !== undefined) o[pos[i]!] = v
      else if (v && typeof v == 'object') Object.assign(o, v)
      else o[v] = ''
    })
    p = o
  } else if (pos.length == 1 && p[pos[0]!] == null && (has(p, (bind && bind[pos[0]!]) || 'id') || has(p, 'id'))) {
    // `route('posts.show', post)`: the object *is* the only parameter.
    p = { [pos[0]!]: p }
  }

  const out: Params = {}
  for (const k of keys) if (defaults[k] != null) out[k] = defaults[k]
  for (const k in p) {
    let v = p[k]
    if (v && typeof v == 'object' && !Array.isArray(v) && keys.includes(k)) {
      const key = (bind && bind[k]) || 'id'
      // Ziggy compat: fall back to `id` (the generated types reject this).
      v = has(v, key) ? v[key] : has(v, 'id') ? v.id : fail(`object passed as '${k}' parameter is missing route model binding key '${key}'.`)
    }
    out[k] = v
  }
  return out
}

// Laravel leaves `/ @ : ; , = + ! * | ? & # %` alone in segments but encodes `$`.
const enc = (v: unknown) => encodeURI(String(v)).replace(/%7C|%25|\$/g, (m) => (m == '$' ? '%24' : m == '%25' ? '%' : '|'))

/** Required segment. */
export function s(p: Params, k: string): string {
  return p[k] == null ? fail(`'${k}' parameter is required.`) : enc(p[k])
}

/** Optional segment. */
export function o(p: Params, k: string): string {
  return p[k] == null ? '' : enc(p[k])
}

/** Laravel's path normalisation: one leading slash, no trailing slash, inner `//` kept. */
export function c(path: string): string {
  return '/' + path.replace(/^\/+|\/+$/g, '')
}

const qenc = (v: unknown) => encodeURIComponent(v instanceof Date ? v.toISOString() : typeof v == 'boolean' ? +v : String(v))

function ser(v: unknown, key: string, out: string[]): void {
  if (v == null) return
  if (typeof v == 'object' && !(v instanceof Date)) {
    for (const k in v as object) ser((v as Params)[k], key ? `${key}[${k}]` : k, out)
  } else out.push(key + '=' + qenc(v))
}

/** Query string from every param that is not a route segment, plus `_query`. */
export function q(p: Params, keys: string[]): string {
  const query: Params = {}
  for (const k in p) if (k != '_query' && !keys.includes(k)) query[k] = p[k]
  Object.assign(query, p._query)
  const out: string[] = []
  ser(query, '', out)
  return out.length ? '?' + out.join('&') : ''
}

/** Absolute base URL (no trailing slash). */
export function b(): string {
  const url = state().url
  if (url) return url.replace(/\/+$/, '')
  return typeof location != 'undefined' ? location.origin : ''
}

/** Origin for a domain route: base protocol + host + base port. */
export function h(host: string): string {
  const m = /^(\w+:\/\/)[^/:]*(:\d+)?/.exec(b())
  return (m ? m[1] : 'https://') + host + ((m && m[2]) || '')
}

// ---------------------------------------------------------------------------
// current() / is()

const globCache: Record<string, RegExp> = {}
const glob = (p: string) =>
  (globCache[p] ||= new RegExp('^' + p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'))

function paramsMatch(params?: unknown): boolean {
  if (params == null) return true
  const st = state()
  const cur = (st.route?.params || {}) as Params
  let want: any = typeof params == 'object' ? params : [params]
  if (Array.isArray(want)) {
    // Positional, Ziggy-style: route params in order, skipping URL::defaults().
    const keys = Object.keys(cur).filter((k) => (st.defaults || {})[k] == null)
    want = Object.fromEntries(want.map((v: unknown, i: number) => [keys[i] ?? '\0' + i, v]))
  }
  for (const k in want) {
    const w = want[k]
    const c = cur[k]
    if (w === undefined) continue
    if (w && typeof w == 'object') {
      // A model: route keys aren't shipped, so match on any scalar field.
      if (c == null || !Object.values(w).some((v) => v != null && typeof v != 'object' && String(v) === String(c))) return false
    } else if (c == null ? w != null : String(c) !== String(w)) return false
  }
  return true
}

/** @internal Compiled `is()` / `current(pattern)`: the plugin generates `test`. */
export function t(test: (name: string) => boolean, params?: unknown): boolean {
  const name = state().route?.name
  return !!name && test(name) && paramsMatch(params)
}

/** Whether the current route matches a glob (`*` = anything, dots literal), or any of several. */
export function is(pattern: string | string[], params?: unknown): boolean {
  const list = Array.isArray(pattern) ? pattern : [pattern]
  return t((n) => list.some((p) => glob(p).test(n)), params)
}

/** `current()` → current route name; `current(pattern, params?)` → `is()` (Ziggy compat). */
export function current(): string | undefined
export function current(pattern: string | string[], params?: unknown): boolean
export function current(pattern?: string | string[], params?: unknown): string | undefined | boolean {
  if (pattern == null) return state().route?.name || undefined
  return is(pattern, params)
}

// ---------------------------------------------------------------------------
// Registry: only populated with the dev manifest (`serve`) or a `dynamic`
// allowlist table. Production tables are keyed by hash, never by name.

const registry: Record<string, Builder> = {}
let absoluteDefault = false

/** Short non-cryptographic hash (cyrb53). The plugin uses the same function. */
export function H(str: string): string {
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** @internal */
export function __register(table: Record<string, Builder>, absolute?: boolean): void {
  Object.assign(registry, table)
  if (absolute != null) absoluteDefault = absolute
}

const lookup = (name: string): Builder | undefined =>
  has(registry, name) ? registry[name] : registry['#' + H(name)]

export interface Router {
  current(): string | undefined
  current(pattern: string | string[], params?: unknown): boolean
  has(name: string): boolean
  readonly params: Record<string, unknown>
}

const router: Router = {
  current: current as Router['current'],
  has: (name: string) => !!lookup(name),
  get params() {
    return { ...(state().route?.params || {}) }
  },
}

/**
 * Runtime fallback. With the Vite plugin, literal calls never get here: they
 * are folded to strings or rewritten to per-route builders at build time.
 */
export function route(): Router
export function route(name: string, params?: unknown, absolute?: boolean): string
export function route(name?: string, params?: unknown, absolute?: boolean): string | Router {
  if (name == null) return router
  const fn = lookup(name)
  if (!fn) {
    throw new Error(
      `roots: route '${name}' is not available in this build. Literal route names are resolved at build time; ` +
        `dynamic names must match the plugin's \`dynamic\` allowlist.`,
    )
  }
  try {
    return fn(params, absolute ?? absoluteDefault)
  } catch (e) {
    if (e instanceof Error) e.message = e.message.replace(/\.?$/, ` for route '${name}'.`)
    throw e
  }
}
