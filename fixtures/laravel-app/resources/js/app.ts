import { createInertiaApp } from '@inertiajs/vue3'
import { Roots } from '@osaris-uk/roots/vue'
import { createApp, h } from 'vue'
import { resolvePage } from './pages'

createInertiaApp({
    resolve: resolvePage,
    setup({ el, App, props, plugin }) {
        createApp({ render: () => h(App, props) })
            .use(plugin)
            .use(Roots)
            .mount(el)
    },
})
