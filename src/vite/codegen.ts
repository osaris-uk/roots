import { createHash } from 'node:crypto'
import { P, b, c, h, o, q, s, H, type Builder } from '../runtime/index'
import type { Manifest, RouteDefinition } from '../shared/manifest'

const J = JSON.stringify

/** Opaque, stable id for a route's builder module (never the name itself). */
export function routeId(name: string): string {
  return createHash('sha256').update('roots:' + name).digest('hex').slice(0, 12)
}

/** Key used for a route in a production `dynamic` table: same hash the runtime computes. */
export const tableKey = (name: string) => '#' + H(name)

const PARAM = /\{(\w+)(?::\w+)?(\?)?\}/g

/** Template → list of JS expression parts (string literals and helper calls). */
function templateParts(template: string): string[] {
  const parts: string[] = []
  let last = 0
  for (const m of template.matchAll(PARAM)) {
    const text = template.slice(last, m.index)
    if (text) parts.push(J(text))
    parts.push(m[2] ? `o(p,${J(m[1])})` : `s(p,${J(m[1])})`)
    last = m.index! + m[0].length
  }
  const tail = template.slice(last)
  if (tail) parts.push(J(tail))
  return parts
}

/**
 * The specialised builder for one route, as a JS arrow function expression
 * over the runtime helpers `P s o c q b h`. No template parsing at runtime.
 *
 *   posts/{post} (post → slug)
 *   (r,a)=>{const k=["post"],p=P(r,k,{"post":"slug"});return(a?b():"")+"/posts/"+s(p,"post")+q(p,k)}
 */
export function builderExpression(def: RouteDefinition): string {
  const keys = J(def.parameters)
  const bind = Object.keys(def.bindings).length ? ',' + J(def.bindings) : ''
  const uri = def.uri.replace(/^\/+|\/+$/g, '')

  let path: string
  if (!uri) {
    path = ''
  } else {
    const parts = templateParts(uri)
    // Values can carry slashes and optionals can be empty: only then normalise at runtime.
    const clean = /^\{|\}$|\?\}/.test(uri)
    if (clean) path = `c(${parts.join('+')})`
    else path = parts[0]!.startsWith('"') ? [J('/' + JSON.parse(parts[0]!)), ...parts.slice(1)].join('+') : ['"/"', ...parts].join('+')
  }

  const origin = def.domain
    ? `h(${templateParts(def.domain).join('+') || '""'})`
    : path
      ? '(a?b():"")'
      : '(a?b():"/")'

  return `(r,a)=>{const k=${keys},p=P(r,k${bind});return ${path ? origin + '+' + path : origin}+q(p,k)}`
}

/** Build-time instance of a builder (used for folding and tests). Same code as shipped. */
export function compileBuilder(def: RouteDefinition): Builder {
  // eslint-disable-next-line no-new-func
  return new Function('P', 's', 'o', 'c', 'q', 'b', 'h', `return ${builderExpression(def)}`)(P, s, o, c, q, b, h)
}

const HELPERS = 'P,s,o,c,q,b,h'

/** `virtual:roots/r/<id>`: one route, one module, so each builder lands only in chunks that use it. */
export function routeModule(def: RouteDefinition, runtime: string): string {
  return `import{${HELPERS}}from${J(runtime)};\nexport default ${builderExpression(def)};\n`
}

/** `virtual:roots/dev`: the whole manifest, keyed by name. Serve only. */
export function devModule(manifest: Manifest, runtime: string, absolute: boolean): string {
  const entries = Object.entries(manifest.routes).map(([name, def]) => `${J(name)}:${builderExpression(def)}`)
  return `import{${HELPERS},__register}from${J(runtime)};\n__register({\n${entries.join(',\n')}\n},${absolute});\n`
}

/** `virtual:roots/dynamic`: allowlisted routes only, keyed by hash (no names ship). */
export function dynamicModule(names: string[], specifier: (name: string) => string, runtime: string, absolute: boolean): string {
  const imports = names.map((n, i) => `import r${i} from${J(specifier(n))};`).join('\n')
  const table = names.map((n, i) => `${J(tableKey(n))}:r${i}`).join(',')
  return `${imports}\nimport{__register}from${J(runtime)};\n__register({${table}},${absolute});\n`
}

// ---------------------------------------------------------------------------
// Patterns (is / current / dynamic allowlist / forbid)

const esc = (s: string) => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')

export function globToRegExp(pattern: string): RegExp {
  return new RegExp('^' + pattern.split('*').map(esc).join('.*') + '$')
}

export function matchesAny(name: string, patterns: string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(name))
}

/** Cheapest JS boolean expression over `n` for one glob. */
function compileOne(p: string): string {
  const stars = p.split('*').length - 1
  if (p === '*') return '!0'
  if (stars === 0) return `n===${J(p)}`
  if (stars === 1 && p.endsWith('*')) return `n.startsWith(${J(p.slice(0, -1))})`
  if (stars === 1 && p.startsWith('*')) return `n.endsWith(${J(p.slice(1))})`
  return `${globToRegExp(p).toString()}.test(n)`
}

/** `['posts.*', 'drafts.show']` → `n=>n.startsWith("posts.")||n==="drafts.show"` */
export function compilePatterns(patterns: string[]): string {
  const unique = [...new Set(patterns)]
  return `n=>${unique.length ? unique.map(compileOne).join('||') : '!1'}`
}
