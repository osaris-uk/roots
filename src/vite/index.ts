import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping'
import picomatch from 'picomatch'
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite'
import type { Manifest } from '../shared/manifest'
import { generateTypes } from '../types/codegen'
import { devModule, dynamicModule, matchesAny, routeId, routeModule } from './codegen'
import { buildReport, leakGuard, liveBuilders, type ChunkLike } from './leak'
import { loadManifest } from './manifest'
import { PACKAGE, transformRoots, type DynamicMode, type Usage } from './transform'

export type { DynamicMode, Usage }
export { generateTypes } from '../types/codegen'
export { loadManifest, loadManifestSync, manifestScript } from './manifest'

export interface RootsOptions {
  /** `true` = Ziggy-compatible absolute URLs by default. Default `false` (relative). */
  absolute?: boolean
  /**
   * Non-literal route names. `'error'` (default) fails the build, `'warn'` leaves
   * the call to throw at runtime, an array of patterns ships a hashed lookup
   * table with only the matching routes, imported only where dynamic calls exist.
   */
  dynamic?: DynamicMode
  /** Path to a pre-generated manifest JSON (Docker / no-PHP builds). Never put it in `public/`. */
  manifest?: string
  /** PHP binary used to run the bundled manifest script. Default `$ROOTS_PHP` or `php`. */
  php?: string
  /** Files that trigger a manifest refresh in dev. */
  watch?: string[]
  /** Where to write the generated `.d.ts`, or `false`. */
  types?: string | false
  /**
   * Parameters filled at runtime by `URL::defaults()` (e.g. `['locale']`): not
   * required at call sites, typed as optional.
   */
  defaults?: string[]
  /** Leak guard: per Vite entry, route patterns that must never be reachable from it. */
  entries?: Record<string, { forbid?: string[] }>
  /** Where to write the per-chunk report (it includes route names, so don't deploy it), or `false`. Default `roots-report.json`. */
  report?: string | false
}

const RUNTIME = `${PACKAGE}/runtime`
const V_ROUTE = 'virtual:roots/r/'
const V_DYNAMIC = 'virtual:roots/dynamic'
const V_DEV = 'virtual:roots/dev'
const R_ROUTE = '\0roots:r/'
const R_DYNAMIC = '\0roots:dynamic'
const R_DEV = '\0roots:dev'

const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte)(?:$|\?)/
const STYLE = /[?&]type=style/
const IMPORTS_ROOTS = new RegExp(`(?:from\\s*|import\\s*\\(?\\s*)["']${PACKAGE.replace('/', '\\/')}(?:/vue)?["']`)

function lineCol(code: string, pos: number): { line: number; column: number } {
  let line = 1
  let last = -1
  for (let i = 0; i < pos && i < code.length; i++) {
    if (code.charCodeAt(i) === 10) {
      line++
      last = i
    }
  }
  return { line, column: pos - last - 1 }
}

export default function roots(options: RootsOptions = {}): Plugin {
  const absolute = options.absolute ?? false
  const dynamic: DynamicMode = options.dynamic ?? 'error'
  const defaults = options.defaults ?? []
  const watch = options.watch ?? ['routes/**/*.php']
  const typesPath = options.types === undefined ? 'resources/js/types/roots.d.ts' : options.types
  const reportPath = options.report === undefined ? 'roots-report.json' : options.report

  let config: ResolvedConfig
  let manifest: Manifest | undefined
  let manifestJson = ''
  let idToName = new Map<string, string>()
  /** module id → roots usages found in it */
  const usages = new Map<string, Usage[]>()

  const root = () => config.root

  function setManifest(m: Manifest): boolean {
    const json = JSON.stringify(m)
    if (json === manifestJson) return false
    manifest = m
    manifestJson = json
    idToName = new Map(Object.keys(m.routes).map((n) => [routeId(n), n]))
    if (idToName.size !== Object.keys(m.routes).length) throw new Error('roots: route id collision; please report this.')
    writeTypes()
    return true
  }

  function writeTypes() {
    if (!typesPath || !manifest) return
    const file = resolve(root(), typesPath)
    const content = generateTypes(manifest, defaults)
    let current: string | undefined
    try {
      current = readFileSync(file, 'utf8')
    } catch {}
    if (current === content) return
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }

  const refresh = async () =>
    setManifest(await loadManifest({ root: root(), file: options.manifest, php: options.php }))

  const allowlisted = () =>
    Array.isArray(dynamic) && manifest ? Object.keys(manifest.routes).filter((n) => matchesAny(n, dynamic)) : []

  function watchDev(server: ViteDevServer) {
    const globs = options.manifest ? [options.manifest] : watch
    const isMatch = picomatch(globs, { dot: true })
    server.watcher.add(globs.map((g) => resolve(root(), picomatch.scan(g).base || '.')))
    let timer: ReturnType<typeof setTimeout> | undefined
    server.watcher.on('all', (_event, file) => {
      if (!isMatch(relative(root(), file).split('\\').join('/'))) return
      clearTimeout(timer)
      timer = setTimeout(async () => {
        try {
          if (!(await refresh())) return
        } catch (e) {
          config.logger.error(`[roots] ${(e as Error).message}`, { timestamp: true })
          return
        }
        const graphs = server.environments
          ? Object.values(server.environments).map((env) => env.moduleGraph)
          : [server.moduleGraph]
        for (const graph of graphs as any[]) {
          const mod = graph.getModuleById?.(R_DEV)
          if (mod) graph.invalidateModule(mod)
        }
        config.logger.info('[roots] routes changed, reloading', { timestamp: true })
        server.ws.send({ type: 'full-reload', path: '*' })
      }, 100)
    })
  }

  return {
    name: 'roots',
    enforce: 'post',

    config() {
      // Keep one copy of the runtime: the virtual modules import it by package name.
      return { optimizeDeps: { exclude: [PACKAGE, RUNTIME, `${PACKAGE}/vue`] } }
    },

    configResolved(resolved) {
      config = resolved
    },

    async buildStart() {
      if (!manifest || config.command === 'build') await refresh()
      if (options.manifest) this.addWatchFile?.(resolve(root(), options.manifest))
    },

    configureServer(server) {
      watchDev(server)
    },

    resolveId(id) {
      if (id.startsWith(V_ROUTE)) return R_ROUTE + id.slice(V_ROUTE.length)
      if (id === V_DYNAMIC) return R_DYNAMIC
      if (id === V_DEV) return R_DEV
      return null
    },

    async load(id) {
      if (!id.startsWith('\0roots:')) return null
      if (!manifest) await refresh()
      const m = manifest!
      if (id === R_DEV) {
        // The full table is a dev convenience only. It must never reach a production bundle.
        if (config.command !== 'serve') this.error('roots: the full route manifest cannot be bundled in a build.')
        return devModule(m, RUNTIME, absolute)
      }
      if (id === R_DYNAMIC) {
        return dynamicModule(allowlisted(), (n) => V_ROUTE + routeId(n), RUNTIME, absolute)
      }
      if (id.startsWith(R_ROUTE)) {
        const name = idToName.get(id.slice(R_ROUTE.length))
        if (!name) this.error(`roots: unknown route module ${id.slice(1)}`)
        return routeModule(m.routes[name]!, RUNTIME)
      }
      return null
    },

    transform(code, id) {
      if (id.startsWith('\0') || id.includes('/node_modules/') || !SCRIPT.test(id) || STYLE.test(id)) return null

      if (config.command === 'serve') {
        // Dev: no rewriting. Make the full manifest available to the runtime.
        if (!IMPORTS_ROOTS.test(code)) return null
        return { code: `import ${JSON.stringify(V_DEV)};\n${code}`, map: null }
      }

      if (!manifest) this.error('roots: route manifest not loaded')
      const result = transformRoots(code, id, {
        manifest: manifest!,
        absolute,
        dynamic,
        defaults,
        builderSpecifier: (name) => V_ROUTE + routeId(name),
        runtimeSpecifier: RUNTIME,
        dynamicSpecifier: V_DYNAMIC,
        vue: /\.vue(?:$|\?)/.test(id),
      })
      if (!result) {
        usages.delete(id)
        return null
      }

      // Report diagnostics against the original source: through the sourcemap chain when
      // it leads back to the file, else (Vue SFC sub-modules, whose load-hook maps aren't
      // in the combined map) by finding the call's literal argument in the original file.
      const filePath = id.split('?')[0]!
      const file = relative(root(), filePath)
      let trace: TraceMap | null | undefined
      let original: string | null | undefined
      const occurrences = new Map<string, number>()
      const where = (pos: number, snippet?: string): { line: number; column: number } | undefined => {
        const at = lineCol(code, pos)
        if (trace === undefined) {
          try {
            const map = (this as any).getCombinedSourcemap()
            const sources: string[] = (map.sources ?? []).map((s: string) => s.split('?')[0])
            const mapsBack = !id.includes('?') || map.sources?.some((s: string) => s && !s.includes('?') && s.endsWith(file.split('/').pop()!))
            trace = mapsBack && sources.length ? new TraceMap(map) : null
          } catch {
            trace = null
          }
        }
        if (trace) {
          const orig = originalPositionFor(trace, { line: at.line, column: at.column })
          if (orig.line != null) return { line: orig.line, column: orig.column ?? 0 }
        }
        if (snippet) {
          if (original === undefined) {
            try {
              original = readFileSync(filePath, 'utf8')
            } catch {
              original = null
            }
          }
          if (original) {
            // Compilers may change quote style ('x' → "x"): match string literals by value.
            const quoted = /^(['"`])([^'"`\\$]*)\1$/.exec(snippet)
            const key = quoted ? quoted[2]! : snippet
            const re = quoted
              ? new RegExp(`(['"\`])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`, 'g')
              : null
            const nth = occurrences.get(key) ?? 0
            occurrences.set(key, nth + 1)
            let idx = -1
            for (let i = 0, from = 0; i <= nth; i++) {
              let next: number
              if (re) {
                re.lastIndex = from
                next = re.exec(original)?.index ?? -1
              } else next = original.indexOf(snippet, from)
              if (next === -1) {
                idx = -1
                break
              }
              idx = next
              from = next + 1
            }
            if (idx !== -1) return lineCol(original, idx)
          }
        }
        return id.includes('?') ? undefined : at
      }
      // Resolve every location in code order, so repeated snippets map to successive occurrences.
      const located = new Map<object, { line: number; column: number } | undefined>()
      for (const item of [...result.warnings, ...result.errors, ...result.usages].sort((a, b) => a.pos - b.pos)) {
        located.set(item, where(item.pos, item.snippet))
      }
      const fmt = (d: { message: string; pos: number; snippet?: string }) => {
        const loc = located.get(d)
        return loc ? `${file}:${loc.line}:${loc.column + 1} ${d.message}` : `${file} ${d.message}`
      }

      for (const w of result.warnings) this.warn(`[roots] ${fmt(w)}`)
      if (result.errors.length) {
        this.error(`[roots] ${result.errors.length} route error${result.errors.length > 1 ? 's' : ''}:\n  ${result.errors.map(fmt).join('\n  ')}`)
      }

      usages.set(
        id,
        result.usages.map((u) => ({ ...u, pos: located.get(u)?.line ?? 0 })),
      )
      return result.changed ? { code: result.code, map: result.map as any } : null
    },

    generateBundle(_output, bundle) {
      if (!manifest) return
      const chunks: ChunkLike[] = []
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        const modules = Object.entries((item as any).modules ?? {})
          .filter(([, info]: [string, any]) => info?.renderedLength === undefined || info.renderedLength > 0)
          .map(([id]) => id)
        chunks.push({
          fileName: item.fileName,
          isEntry: item.isEntry,
          facadeModuleId: item.facadeModuleId ?? null,
          imports: item.imports,
          dynamicImports: item.dynamicImports,
          modules: modules.length ? modules : ((item as any).moduleIds ?? []),
          code: item.code,
        })
      }

      const routeName = (id: string) => (id.startsWith(R_ROUTE) ? idToName.get(id.slice(R_ROUTE.length)) : undefined)
      const ctx = {
        root: root(),
        liveBuilders: liveBuilders(chunks, { routeName }),
        usages,
        routeName,
        dynamicModule: R_DYNAMIC,
        devModule: R_DEV,
        allowlisted: allowlisted(),
      }

      if (chunks.some((c) => c.modules.includes(R_DEV))) {
        this.error('roots: the full route manifest ended up in a production chunk. This is a bug; please report it.')
      }

      if (reportPath) {
        const ssr = !!config.build.ssr
        const file = resolve(root(), ssr ? reportPath.replace(/(\.json)?$/, '.ssr$1') : reportPath)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, JSON.stringify(buildReport(chunks, ctx), null, 2) + '\n')
      }

      if (options.entries) {
        const violations = leakGuard(chunks, options.entries, ctx)
        if (violations.length) {
          this.error(
            `[roots] forbidden routes are reachable:\n  ` +
              violations
                .map((v) => `'${v.route}' from entry ${v.entry} → chunk ${v.chunk}${v.source ? ` (${v.source})` : ''}`)
                .join('\n  '),
          )
        }
      }
    },
  }
}

export { roots }
