import { Parser } from 'acorn'
import MagicString, { type SourceMap } from 'magic-string'
import type { Manifest, RouteDefinition } from '../shared/manifest'
import { compileBuilder, compilePatterns, matchesAny } from './codegen'

export const PACKAGE = '@osaris-uk/roots'

type Fn = 'route' | 'current' | 'is'
const FNS = new Set<Fn>(['route', 'current', 'is'])

export type DynamicMode = 'error' | 'warn' | string[]

export interface TransformOptions {
  manifest: Manifest
  /** Default for the 3rd `route()` argument. */
  absolute: boolean
  dynamic: DynamicMode
  /** Parameter names filled at runtime by `URL::defaults()`: not required at call sites. */
  defaults: string[]
  /** Import specifier of a route's builder module. */
  builderSpecifier(name: string): string
  runtimeSpecifier: string
  dynamicSpecifier: string
  /** Treat `_ctx.route` / `$setup.route` (Vue template output) as calls to roots. */
  vue: boolean
}

export type UsageKind = 'folded' | 'builder' | 'pattern' | 'has' | 'dynamic'

export interface Usage {
  kind: UsageKind
  /** Route name (folded/builder), or the literal pattern / name. */
  name: string
  pos: number
  /** Folded URL (to confirm it survived tree-shaking). */
  url?: string
  /** Source text of the first argument, to locate the call when sourcemaps can't. */
  snippet?: string
}

export interface Diagnostic {
  message: string
  pos: number
  snippet?: string
}

export interface TransformResult {
  code: string
  map: SourceMap
  changed: boolean
  usages: Usage[]
  errors: Diagnostic[]
  warnings: Diagnostic[]
  /** Module needs the `dynamic` allowlist table. */
  dynamic: boolean
}

// Loose ESTree typing: acorn nodes with positions.
type Node = { type: string; start: number; end: number; [key: string]: any }

const NOPE = Symbol('not-literal')

/** Statically evaluate a literal expression (strings, numbers, booleans, null, arrays, plain objects). */
export function literalValue(node: Node | undefined): any {
  if (!node) return undefined
  switch (node.type) {
    case 'Literal':
      return node.regex || node.bigint ? NOPE : node.value
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? node.quasis[0].value.cooked : NOPE
    case 'Identifier':
      return node.name === 'undefined' ? undefined : NOPE
    case 'UnaryExpression': {
      const v = literalValue(node.argument)
      if (v === NOPE) return NOPE
      if (node.operator === '-' && typeof v === 'number') return -v
      if (node.operator === '+' && typeof v === 'number') return v
      if (node.operator === '!') return !v
      if (node.operator === 'void') return undefined
      return NOPE
    }
    case 'ArrayExpression': {
      const out: unknown[] = []
      for (const el of node.elements) {
        if (!el || el.type === 'SpreadElement') return NOPE
        const v = literalValue(el)
        if (v === NOPE) return NOPE
        out.push(v)
      }
      return out
    }
    case 'ObjectExpression': {
      const out: Record<string, unknown> = {}
      for (const prop of node.properties) {
        const key = propertyKey(prop)
        if (key === undefined || prop.kind !== 'init' || prop.method) return NOPE
        const v = literalValue(prop.value)
        if (v === NOPE) return NOPE
        out[key] = v
      }
      return out
    }
    default:
      return NOPE
  }
}

function propertyKey(prop: Node): string | undefined {
  if (prop.type !== 'Property') return undefined
  if (!prop.computed && prop.key.type === 'Identifier') return prop.key.name
  if (prop.key.type === 'Literal' && (typeof prop.key.value === 'string' || typeof prop.key.value === 'number')) {
    return String(prop.key.value)
  }
  const v = prop.computed ? literalValue(prop.key) : NOPE
  return typeof v === 'string' ? v : undefined
}

/** Keys of an object literal, when all of them are statically known. */
function staticKeys(node: Node): Map<string, Node> | undefined {
  const keys = new Map<string, Node>()
  for (const prop of node.properties) {
    const key = propertyKey(prop)
    if (key === undefined) return undefined
    keys.set(key, prop.value)
  }
  return keys
}

function stringLiteral(node: Node | undefined): string | undefined {
  const v = literalValue(node)
  return typeof v === 'string' ? v : undefined
}

function stringList(node: Node | undefined): string[] | undefined {
  const v = literalValue(node)
  if (typeof v === 'string') return [v]
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')) return v
  return undefined
}

function isNullish(node: Node | undefined): boolean {
  if (!node) return true
  const v = literalValue(node)
  return v === null || v === undefined
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!
    dp[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return dp[b.length]!
}

function suggest(name: string, names: string[]): string {
  let best: string | undefined
  let score = Infinity
  for (const n of names) {
    const d = levenshtein(name, n)
    if (d < score) [best, score] = [n, d]
  }
  return best && score <= Math.max(2, Math.floor(name.length / 3)) ? ` Did you mean '${best}'?` : ''
}

// ---------------------------------------------------------------------------
// AST helpers

function children(node: Node): Node[] {
  const out: Node[] = []
  for (const key in node) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'range') continue
    const v = node[key]
    if (Array.isArray(v)) {
      for (const c of v) if (c && typeof c.type === 'string') out.push(c)
    } else if (v && typeof v === 'object' && typeof v.type === 'string') out.push(v)
  }
  return out
}

function walk(node: Node, enter: (node: Node, parents: Node[]) => void | false, parents: Node[] = []): void {
  if (enter(node, parents) === false) return
  parents.push(node)
  for (const c of children(node)) walk(c, enter, parents)
  parents.pop()
}

function patternNames(p: Node | null, out: string[] = []): string[] {
  if (!p) return out
  switch (p.type) {
    case 'Identifier':
      out.push(p.name)
      break
    case 'ObjectPattern':
      for (const prop of p.properties) patternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out)
      break
    case 'ArrayPattern':
      for (const el of p.elements) patternNames(el, out)
      break
    case 'AssignmentPattern':
      patternNames(p.left, out)
      break
    case 'RestElement':
      patternNames(p.argument, out)
      break
  }
  return out
}

const isFunction = (n: Node) =>
  n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression'

/** Source ranges in which a tracked name is shadowed by a local declaration. */
function shadowRanges(ast: Node, names: Set<string>): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  if (!names.size) return ranges
  const add = (scope: Node | undefined) => scope && ranges.push([scope.start, scope.end])
  const nearest = (parents: Node[], pred: (n: Node) => boolean) => {
    for (let i = parents.length - 1; i >= 0; i--) if (pred(parents[i]!)) return parents[i]
    return undefined
  }
  walk(ast, (node, parents) => {
    if (isFunction(node)) {
      if (node.params.some((p: Node) => patternNames(p).some((n) => names.has(n)))) add(node)
      if (node.type === 'FunctionDeclaration' && node.id && names.has(node.id.name)) add(nearest(parents, (n) => isFunction(n) || n.type === 'BlockStatement' || n.type === 'Program'))
      if (node.type === 'FunctionExpression' && node.id && names.has(node.id.name)) add(node)
    } else if (node.type === 'VariableDeclaration') {
      if (node.declarations.some((d: Node) => patternNames(d.id).some((n) => names.has(n)))) {
        const scope =
          node.kind === 'var'
            ? nearest(parents, isFunction)
            : nearest(parents, (n) => isFunction(n) || /^(BlockStatement|ForStatement|ForInStatement|ForOfStatement|SwitchStatement|StaticBlock)$/.test(n.type))
        if (scope) add(scope)
      }
    } else if (node.type === 'CatchClause' && node.param && patternNames(node.param).some((n) => names.has(n))) {
      add(node)
    } else if (node.type === 'ClassDeclaration' && node.id && names.has(node.id.name)) {
      add(nearest(parents, (n) => isFunction(n) || n.type === 'BlockStatement'))
    }
  })
  return ranges
}

// ---------------------------------------------------------------------------

/** Cheap pre-check before parsing. */
export function mightUseRoots(code: string, vue: boolean): boolean {
  if (code.includes(PACKAGE)) return true
  return vue && /(?:_ctx|\$setup)(?:\.|\[["'])(?:route|current|is)\b/.test(code)
}

export function transformRoots(code: string, id: string, opts: TransformOptions): TransformResult | null {
  if (!mightUseRoots(code, opts.vue)) return null

  let ast: Node
  try {
    ast = Parser.parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }) as unknown as Node
  } catch {
    return null // Not plain JS (yet); nothing we can safely do.
  }

  const { manifest } = opts
  const names = Object.keys(manifest.routes)
  const s = new MagicString(code)
  const result: Omit<TransformResult, 'code' | 'map' | 'changed'> = {
    usages: [],
    errors: [],
    warnings: [],
    dynamic: false,
  }

  // --- bindings -------------------------------------------------------------
  const locals = new Map<string, Fn>() // local identifier → fn
  const namespaces = new Set<string>()
  const unrefs = new Set<string>(['_unref'])

  let reexports = false
  for (const node of (ast as any).body as Node[]) {
    if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source?.value === PACKAGE) reexports = true
    if (node.type !== 'ImportDeclaration') continue
    const source = node.source.value
    if (source === PACKAGE || source === `${PACKAGE}/runtime`) {
      for (const spec of node.specifiers) {
        if (spec.type === 'ImportNamespaceSpecifier') namespaces.add(spec.local.name)
        else if (spec.type === 'ImportSpecifier') {
          const imported = spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value
          if (FNS.has(imported)) locals.set(spec.local.name, imported)
        }
      }
    } else if (source === 'vue') {
      for (const spec of node.specifiers) {
        if (spec.type === 'ImportSpecifier' && (spec.imported.name ?? spec.imported.value) === 'unref') unrefs.add(spec.local.name)
      }
    }
  }

  if (!locals.size && !namespaces.size && !opts.vue && !reexports) return null

  const shadowed = shadowRanges(ast, new Set([...locals.keys(), ...namespaces]))
  const isShadowed = (pos: number) => shadowed.some(([a, b]) => pos >= a && pos < b)

  const memberName = (node: Node): string | undefined => {
    if (node.type !== 'MemberExpression') return undefined
    if (!node.computed && node.property.type === 'Identifier') return node.property.name
    if (node.computed && node.property.type === 'Literal' && typeof node.property.value === 'string') return node.property.value
    return undefined
  }

  /** Which roots function an expression refers to (handles Vue's `_unref(x)`, `(0, x)`, `_ctx.x`). */
  const fnOf = (node: Node): Fn | undefined => {
    switch (node.type) {
      case 'Identifier':
        return !isShadowed(node.start) ? locals.get(node.name) : undefined
      case 'MemberExpression': {
        const prop = memberName(node) as Fn | undefined
        if (!prop || !FNS.has(prop) || node.object.type !== 'Identifier') return undefined
        const obj = node.object.name
        if (namespaces.has(obj) && !isShadowed(node.start)) return prop
        if (opts.vue && (obj === '_ctx' || obj === '$setup')) return prop
        return undefined
      }
      case 'CallExpression':
        return node.callee.type === 'Identifier' && unrefs.has(node.callee.name) && node.arguments.length === 1
          ? fnOf(node.arguments[0])
          : undefined
      case 'SequenceExpression':
        return node.expressions.length === 2 && node.expressions[0].type === 'Literal' ? fnOf(node.expressions[1]) : undefined
      case 'ParenthesizedExpression':
        return fnOf(node.expression)
      default:
        return undefined
    }
  }

  // --- injected imports ----------------------------------------------------
  const builderLocals = new Map<string, string>()
  const runtimeLocals = new Map<string, string>()
  const builderFor = (name: string) => {
    let local = builderLocals.get(name)
    if (!local) builderLocals.set(name, (local = `__roots_r${builderLocals.size}`))
    return local
  }
  const runtimeFor = (name: string) => {
    let local = runtimeLocals.get(name)
    if (!local) runtimeLocals.set(name, (local = `__roots_${name}`))
    return local
  }

  const handled = new Set<Node>() // callee nodes already accounted for
  const text = (node: Node | undefined) => (node ? code.slice(node.start, node.end) : undefined)

  const dynamic = (node: Node, what: string) => {
    const mode = opts.dynamic
    if (Array.isArray(mode)) {
      result.dynamic = true
      result.usages.push({ kind: 'dynamic', name: what, pos: node.start })
      return
    }
    const message =
      `${what} cannot be resolved at build time. Use a string literal, or allowlist the routes it may produce ` +
      `with the plugin option \`dynamic: ['pattern.*']\`.`
    const d = { message, pos: node.start, snippet: text(node) }
    if (mode === 'warn') result.warnings.push(d)
    else result.errors.push(d)
  }

  const checkParams = (name: string, def: RouteDefinition, params: Node | undefined, call: Node): boolean => {
    const required = def.parameters.filter((p) => !def.optional.includes(p) && !opts.defaults.includes(p))
    if (!required.length) return true
    const missing = (list: string[]) => {
      const hint = def.parameters.some((p) => !opts.defaults.includes(p))
        ? ` If a parameter is filled by URL::defaults(), list it in the plugin's \`defaults\` option.`
        : ''
      result.errors.push({
        message: `Missing required parameter${list.length > 1 ? 's' : ''} ${list.map((p) => `'${p}'`).join(', ')} for route '${name}'.${hint}`,
        pos: (params ?? call).start,
        snippet: text(params ?? call.arguments[0]),
      })
      return false
    }
    if (!params || isNullish(params)) return missing(required)

    const positional = def.parameters.filter((p) => !opts.defaults.includes(p))
    const neededPositional = Math.max(...required.map((r) => positional.indexOf(r))) + 1

    if (params.type === 'ObjectExpression') {
      const keys = staticKeys(params)
      if (!keys) return true
      const absent = required.filter((k) => !keys.has(k) || isNullish(keys.get(k)))
      if (!absent.length) return true
      // `route('posts.show', { slug: 'x' })`: object *is* the single model param.
      if (positional.length === 1 && required.length === 1 && !keys.has(required[0]!)) {
        const key = def.bindings[required[0]!] ?? 'id'
        if (keys.has(key) || keys.has('id')) return true
      }
      return missing(absent)
    }
    if (params.type === 'ArrayExpression') {
      if (params.elements.some((e: Node | null) => !e || e.type === 'SpreadElement')) return true
      if (params.elements.length < neededPositional) return missing(required.filter((r) => positional.indexOf(r) >= params.elements.length))
      return true
    }
    const v = literalValue(params)
    if (typeof v === 'string' || typeof v === 'number') {
      if (neededPositional > 1) return missing(required.filter((r) => positional.indexOf(r) >= 1))
    }
    return true
  }

  /** `{ post: { id: 1 } }` where `post` binds by `slug`: Ziggy silently falls back to `id`; we refuse literals. */
  const checkBindings = (name: string, def: RouteDefinition, params: Node | undefined): boolean => {
    if (!params || params.type !== 'ObjectExpression') return true
    const keys = staticKeys(params)
    if (!keys) return true
    let ok = true
    for (const [param, key] of Object.entries(def.bindings)) {
      const value = keys.get(param)
      if (!value || value.type !== 'ObjectExpression') continue
      const inner = staticKeys(value)
      if (inner && !inner.has(key)) {
        ok = false
        result.errors.push({ message: `Object passed as '${param}' for route '${name}' is missing its route key '${key}'.`, pos: value.start, snippet: text(value) })
      }
    }
    return ok
  }

  const handleRoute = (call: Node) => {
    const args: Node[] = call.arguments
    if (args.length === 0) return // Router object: methods handled by the parent call, rest is runtime.
    if (args.some((a) => a.type === 'SpreadElement')) return dynamic(call, 'route() with spread arguments')

    const name = stringLiteral(args[0])
    if (name === undefined) return dynamic(args[0]!, 'A dynamic route name')

    const def = manifest.routes[name]
    if (!def) {
      result.errors.push({ message: `Unknown route '${name}'.${suggest(name, names)}`, pos: args[0]!.start, snippet: text(args[0]) })
      return
    }

    const [, params, abs] = args
    if (!checkParams(name, def, params, call)) return
    if (!checkBindings(name, def, params)) return

    const absLiteral = abs === undefined ? opts.absolute : literalValue(abs)
    const absolute = typeof absLiteral === 'boolean' ? absLiteral : undefined

    // --- #2 static folding -------------------------------------------------
    const paramsValue = params === undefined ? undefined : literalValue(params)
    if (absolute === false && !def.domain && paramsValue !== NOPE) {
      const allExplicit =
        def.parameters.length === 0 ||
        (paramsValue && typeof paramsValue === 'object' && !Array.isArray(paramsValue) &&
          def.parameters.every((p) => (paramsValue as Record<string, unknown>)[p] != null))
      if (allExplicit) {
        try {
          const url = compileBuilder(def)(paramsValue, false)
          s.overwrite(call.start, call.end, JSON.stringify(url))
          result.usages.push({ kind: 'folded', name, pos: call.start, url, snippet: text(args[0]) })
          return
        } catch (e) {
          result.errors.push({ message: `${(e as Error).message.replace(/^roots: /, '')} (route '${name}')`, pos: call.start, snippet: text(args[0]) })
          return
        }
      }
    }

    // --- #3 specialised builder ---------------------------------------------
    const local = builderFor(name)
    s.overwrite(call.callee.start, call.callee.end, local)
    if (args.length === 1) {
      s.overwrite(args[0]!.start, args[0]!.end, opts.absolute ? 'void 0,!0' : 'void 0')
    } else {
      s.remove(args[0]!.start, args[1]!.start)
      if (abs === undefined && opts.absolute) s.appendLeft(args[args.length - 1]!.end, ',!0')
    }
    result.usages.push({ kind: 'builder', name, pos: call.start, snippet: text(args[0]) })
  }

  /** is(pattern, params?) / current(pattern, params?) / route().current(pattern, params?) */
  const handlePattern = (call: Node, calleeRange: Node, label: string) => {
    const args: Node[] = call.arguments
    if (!args.length || args[0]!.type === 'SpreadElement') return
    const patterns = stringList(args[0])
    if (!patterns) return // non-literal: runtime glob
    let ok = true
    for (const p of patterns) {
      if (!names.some((n) => matchesAny(n, [p]))) {
        ok = false
        result.errors.push({ message: `${label} pattern '${p}' matches no routes.${p.includes('*') ? '' : suggest(p, names)}`, pos: args[0]!.start, snippet: text(args[0]) })
      }
    }
    if (!ok) return
    s.overwrite(calleeRange.start, args[0]!.end, `${runtimeFor('t')}(${compilePatterns(patterns)}`)
    result.usages.push(...patterns.map((p) => ({ kind: 'pattern' as const, name: p, pos: call.start, snippet: text(args[0]) })))
  }

  // --- main walk ------------------------------------------------------------
  walk(ast, (node, parents) => {
    if (node.type === 'ImportDeclaration') return false
    if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source) {
      const reexportsRoute =
        node.source.value === PACKAGE &&
        (node.type === 'ExportAllDeclaration' ||
          node.specifiers.some((sp: Node) => (sp.local.name ?? sp.local.value) === 'route'))
      if (reexportsRoute) dynamic(node, 'Re-exporting `route`')
      return false
    }

    // Vue non-inline <script setup> (dev-mode builds) exposes imports to the template as
    // `const __returned__ = { get route() { return route } }`; the template's own
    // `$setup.route(...)` calls are handled individually.
    if (opts.vue && node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.id.name === '__returned__') {
      markInner(node)
      return false
    }

    if (node.type === 'CallExpression') {
      // route().has(x) / route().current(...)
      const callee = node.callee
      const method = memberName(callee)
      if (method && callee.object.type === 'CallExpression' && callee.object.arguments.length === 0 && fnOf(callee.object.callee) === 'route') {
        handled.add(callee.object.callee)
        markInner(callee.object.callee)
        if (method === 'has') {
          const arg = node.arguments[0]
          const name = stringLiteral(arg)
          if (name !== undefined) {
            s.overwrite(node.start, node.end, manifest.routes[name] ? '!0' : '!1')
            result.usages.push({ kind: 'has', name, pos: node.start })
            return false
          }
          if (arg) dynamic(arg, 'route().has() with a dynamic name')
          return
        }
        if (method === 'current' && node.arguments.length) {
          handlePattern(node, callee, 'route().current()')
          return
        }
        return
      }

      const fn = fnOf(callee)
      if (fn) {
        handled.add(callee)
        markInner(callee)
        if (fn === 'route') handleRoute(node)
        else handlePattern(node, callee, `${fn}()`)
      }
      return
    }

    // Any other reference to `route` is a value we cannot follow.
    if (fnOf(node) === 'route' && !handled.has(node)) {
      const parent = parents[parents.length - 1]
      if (node.type === 'Identifier' && !isReference(node, parent)) return
      if (node.type === 'MemberExpression' || node.type === 'Identifier') {
        handled.add(node)
        dynamic(node, '`route` used as a value')
        return false
      }
    }
    return undefined
  })

  function markInner(node: Node) {
    // Identifiers inside `_unref(route)` / `(0, route)` / `_ctx.route` are part of the callee.
    walk(node, (n) => {
      handled.add(n)
    })
  }

  // --- emit -----------------------------------------------------------------
  const header: string[] = []
  for (const [name, local] of builderLocals) header.push(`import ${local} from ${JSON.stringify(opts.builderSpecifier(name))};`)
  if (runtimeLocals.size) {
    header.push(
      `import { ${[...runtimeLocals].map(([n, l]) => `${n} as ${l}`).join(', ')} } from ${JSON.stringify(opts.runtimeSpecifier)};`,
    )
  }
  if (result.dynamic) header.push(`import ${JSON.stringify(opts.dynamicSpecifier)};`)
  if (header.length) s.prepend(header.join('\n') + '\n')

  const changed = s.hasChanged()
  return {
    ...result,
    changed,
    code: s.toString(),
    map: s.generateMap({ source: id, includeContent: true, hires: true }),
  }
}

function isReference(node: Node, parent: Node | undefined): boolean {
  if (!parent) return true
  switch (parent.type) {
    case 'MemberExpression':
      return parent.object === node || parent.computed
    case 'Property':
      return parent.value === node && (parent.shorthand || parent.key !== node || parent.computed)
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return parent.computed && parent.key === node
    case 'ImportSpecifier':
    case 'ImportDefaultSpecifier':
    case 'ImportNamespaceSpecifier':
    case 'ExportSpecifier':
      return parent.type === 'ExportSpecifier' && parent.local === node
    case 'LabeledStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return false
    case 'VariableDeclarator':
      return parent.init === node
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return !parent.params.includes(node) && parent.id !== node
    default:
      return true
  }
}
