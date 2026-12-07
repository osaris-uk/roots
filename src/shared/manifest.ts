/** One named route, as printed by `php/manifest.php`. */
export interface RouteDefinition {
  uri: string
  domain: string | null
  methods: string[]
  wheres: Record<string, string>
  /** Every parameter, domain first, in template order. */
  parameters: string[]
  /** Subset of `parameters` declared as `{name?}`. */
  optional: string[]
  /** Parameter → route key (explicit `{post:slug}` or implicit `getRouteKeyName()`). */
  bindings: Record<string, string>
}

export interface Manifest {
  version: 1
  routes: Record<string, RouteDefinition>
}

export function assertManifest(value: unknown, source: string): Manifest {
  const m = value as Manifest
  if (!m || typeof m !== 'object' || m.version !== 1 || typeof m.routes !== 'object' || m.routes === null) {
    throw new Error(`roots: ${source} is not a roots route manifest (expected { "version": 1, "routes": { ... } }).`)
  }
  for (const [name, def] of Object.entries(m.routes)) {
    def.domain ??= null
    def.methods ??= []
    def.wheres ??= {}
    def.parameters ??= []
    def.optional ??= []
    def.bindings ??= {}
    if (typeof def.uri !== 'string') throw new Error(`roots: route '${name}' in ${source} has no uri.`)
  }
  return m
}
