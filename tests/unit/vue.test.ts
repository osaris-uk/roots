// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest'
import { createSSRApp, defineComponent, h, nextTick, shallowRef, createApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { configure, current, is, t } from '../../src/runtime'
import { Roots } from '../../src/vue'

type Page = { props: Record<string, any> }

/** Stand-in for Inertia's plugin: a reactive `$page` global property. */
function inertia(page: ReturnType<typeof shallowRef<Page>>) {
  return {
    install(app: any) {
      Object.defineProperty(app.config.globalProperties, '$page', { get: () => page.value })
    },
  }
}

const roots = (name: string | null, params: Record<string, unknown> = {}) => ({
  url: 'https://example.test',
  defaults: {},
  route: { name, params },
})

const Probe = defineComponent({
  setup() {
    // Compiled form of is('posts.*'), which is what the plugin emits for literal patterns.
    return () => h('p', `${current() ?? '-'}|${is('posts.*')}|${t((n) => n.startsWith('posts.'), { post: 'a' })}`)
  },
})

describe('Roots Vue plugin', () => {
  test('exposes route/current/is to templates and provides route', () => {
    const app = createSSRApp(Probe)
    app.use(Roots)
    const gp = app.config.globalProperties as any
    expect(typeof gp.route).toBe('function')
    expect(typeof gp.current).toBe('function')
    expect(typeof gp.is).toBe('function')
  })

  test('reads Inertia page props reactively; keeps state when a partial reload omits the prop', async () => {
    const page = shallowRef<Page>({ props: { roots: roots('posts.show', { post: 'a' }) } })
    const app = createApp(Probe).use(inertia(page)).use(Roots)
    const container = document.createElement('div')
    app.mount(container)
    expect(container.textContent).toBe('posts.show|true|true')

    page.value = { props: { roots: roots('home') } }
    await nextTick()
    expect(container.textContent).toBe('home|false|false')

    // Partial reload (`only: ['users']`): no `roots` prop → previous state stays.
    page.value = { props: { users: [] } }
    await nextTick()
    expect(container.textContent).toBe('home|false|false')

    page.value = { props: { roots: roots(null) } }
    await nextTick()
    expect(container.textContent).toBe('-|false|false')
    app.unmount()
  })

  test('SSR: each app renders with its own page, even interleaved', async () => {
    const make = (name: string) => createSSRApp(Probe).use(Roots, { page: { props: { roots: roots(name, { post: 'a' }) } } })
    const [a, b] = await Promise.all([renderToString(make('posts.index')), renderToString(make('home'))])
    expect(a).toBe('<p>posts.index|true|true</p>')
    expect(b).toBe('<p>home|false|false</p>')
  })

  test('outside components, falls back to the last app, then configure()', () => {
    configure({ route: { name: 'configured.route' } })
    createSSRApp(Probe).use(Roots, { page: { props: { roots: roots('from.app') } } })
    expect(current()).toBe('from.app')
  })

  test('ignores a Ziggy config passed as the second argument', () => {
    const app = createSSRApp(Probe)
    expect(() => app.use(Roots, { url: 'https://x.test', routes: {} })).not.toThrow()
  })
})
