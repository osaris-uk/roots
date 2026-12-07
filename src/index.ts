import {
  configure,
  current as currentImpl,
  is as isImpl,
  route as routeImpl,
  type Params,
  type RootsState,
  type Router as RuntimeRouter,
} from './runtime/index'

export type { RootsState, Params }
export { configure }

/**
 * Augmented by the generated `roots.d.ts` (see the plugin's `types` option):
 *
 *     declare module '@osaris-uk/roots' {
 *       interface Register { routes: { ... }; patterns: ... }
 *     }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface Register {}

type AnyRoutes = Record<string, { required: Record<string, unknown>; optional: Record<string, unknown> }>
type Routes = Register extends { routes: infer R extends AnyRoutes } ? R : AnyRoutes

/** Every named route. */
export type RouteName = keyof Routes & string

/** `RouteName` or any wildcard prefix (`'posts.*'`, `'admin.users.*'`, `'*'`). */
export type RoutePattern = Register extends { patterns: infer P extends string } ? P : string

/** A scalar route parameter. */
export type ParamValue = string | number

/** A route-model parameter: a scalar, or an object carrying the binding key. */
export type BoundValue<Key> = [Key] extends [string]
  ? ParamValue | ({ [K in Key]: ParamValue } & { [k: string]: unknown })
  : ParamValue | ({ id: ParamValue } & { [k: string]: unknown })

type Req<N extends RouteName> = Routes[N]['required']
type Opt<N extends RouteName> = Routes[N]['optional']

type NamedParams<N extends RouteName> = { [K in keyof Req<N>]: BoundValue<Req<N>[K]> } & {
  [K in keyof Opt<N>]?: BoundValue<Opt<N>[K]> | null
} & { _query?: Record<string, unknown> } & { [extra: string]: unknown }

type HasKeys<T> = keyof T extends never ? false : true
type SingleKey<T> = HasKeys<T> extends true ? ([keyof T] extends [infer K] ? (K extends keyof T ? ([Exclude<keyof T, K>] extends [never] ? K : never) : never) : never) : never

/** `route('posts.show', post)`: the single model param passed directly. */
type ModelShorthand<N extends RouteName> = [SingleKey<Req<N>>] extends [never]
  ? never
  : Req<N>[SingleKey<Req<N>>] extends string
    ? { [K in Req<N>[SingleKey<Req<N>>] & string]: ParamValue } & { [k: string]: unknown }
    : never

/** Every accepted shape of the params argument for route `N`. */
export type RouteParams<N extends RouteName> =
  HasKeys<Req<N>> extends true
    ? NamedParams<N> | ParamValue | readonly unknown[] | ModelShorthand<N>
    : HasKeys<Opt<N>> extends true
      ? NamedParams<N> | ParamValue | readonly unknown[]
      : { _query?: Record<string, unknown>; [extra: string]: unknown }

type RouteArgs<N extends RouteName> =
  HasKeys<Req<N>> extends true
    ? [params: RouteParams<N>, absolute?: boolean]
    : [params?: RouteParams<N> | null, absolute?: boolean]

export interface Router {
  /** Current route name, or `undefined` (unnamed route / 404). */
  current(): string | undefined
  /** Same as `is()`. */
  current(pattern: RoutePattern | RoutePattern[], params?: Params | readonly unknown[] | ParamValue | null): boolean
  /** Whether a route exists. Literal names are folded to `true`/`false` at build time. */
  has(name: string): boolean
  /** Current route parameters (`originalParameters()`). */
  readonly params: Record<string, unknown>
}

/**
 * Generate a URL for a named route. Relative by default (see the plugin's
 * `absolute` option). With the Vite plugin, literal calls are folded to plain
 * strings or rewritten to a per-route builder at build time.
 */
export const route = routeImpl as {
  (): Router
  <N extends RouteName>(name: N, ...args: RouteArgs<N>): string
}

/** Current route name, or — with a pattern — whether it matches (Ziggy compat for `is()`). */
export const current = currentImpl as {
  (): string | undefined
  (pattern: RoutePattern | RoutePattern[], params?: Params | readonly unknown[] | ParamValue | null): boolean
}

/** Glob match on the current route name (`*` = anything, dots literal), optionally with params. */
export const is = isImpl as (pattern: RoutePattern | RoutePattern[], params?: Params | readonly unknown[] | ParamValue | null) => boolean

export type { RuntimeRouter }
