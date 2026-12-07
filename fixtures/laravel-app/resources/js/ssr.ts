import { createInertiaApp } from '@inertiajs/vue3'
import createServer from '@inertiajs/vue3/server'
import { Roots } from '@osaris-uk/roots/vue'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { resolvePage } from './pages'

declare const process: { env: Record<string, string | undefined> }

createServer((page) =>
    createInertiaApp({
        page,
        render: renderToString,
        resolve: resolvePage,
        setup({ App, props, plugin }) {
            // State is per app, so per request: never module-global under SSR.
            return createSSRApp({ render: () => h(App, props) })
                .use(plugin)
                .use(Roots, { page })
        },
    }),
    { port: Number(process.env.SSR_PORT ?? 13714), host: process.env.SSR_HOST ?? '127.0.0.1' },
)
