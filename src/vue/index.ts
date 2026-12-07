import { computed, getCurrentInstance, type App, type ComputedRef, type Plugin } from 'vue'
import { current, is, route, type RootsState } from '../index'
import { __configured, __setResolver } from '../runtime/index'

export interface RootsVueOptions {
  /**
   * The initial Inertia page (`props.initialPage` in `createInertiaApp`'s
   * `setup`). Optional on the client, since the plugin reads Inertia's reactive
   * `$page`, but recommended for SSR.
   */
  page?: { props?: Record<string, any> } | null
  /** Shared prop name. Default `'roots'`. */
  prop?: string
}

const KEY = '__roots'

let lastApp: ComputedRef<RootsState> | undefined

// State is resolved per app (per request under SSR), from the component that is
// currently rendering. Outside of a component it falls back to the most recently
// installed app (client), then to `configure()`.
__setResolver(() => {
  const instance = getCurrentInstance()
  const own = instance?.appContext.config.globalProperties[KEY] as ComputedRef<RootsState> | undefined
  return (own ?? lastApp)?.value ?? __configured()
})

/**
 * Drop-in for `ZiggyVue`. Exposes `route`, `current` and `is` in templates and
 * keeps the current route in sync with Inertia's `roots` shared prop.
 *
 *     createInertiaApp({ setup({ el, App, props, plugin }) {
 *       createApp({ render: () => h(App, props) }).use(plugin).use(Roots).mount(el)
 *     } })
 */
export const Roots: Plugin<[RootsVueOptions?] | [unknown?]> = {
  install(app: App, raw?: unknown) {
    // Ziggy passed its route config as the 2nd argument; ignore that shape.
    const options: RootsVueOptions = raw && typeof raw === 'object' && ('page' in raw || 'prop' in raw) ? (raw as RootsVueOptions) : {}
    const prop = options.prop ?? 'roots'
    const gp = app.config.globalProperties as Record<string, any>

    // Partial reloads (`only: [...]`) omit the prop: keep the previous state.
    let last: RootsState = (options.page?.props?.[prop] as RootsState) ?? {}
    const state = computed<RootsState>(() => {
      const page = gp.$page as { props?: Record<string, any> } | undefined
      const next = page?.props?.[prop] as RootsState | undefined
      return next ? (last = next) : last
    })

    gp[KEY] = state
    lastApp = state

    gp.route = route
    gp.current = current
    gp.is = is
    app.provide('route', route)
  },
}

export default Roots

declare module 'vue' {
  interface ComponentCustomProperties {
    route: typeof route
    current: typeof current
    is: typeof is
  }
}
