import { createInertiaApp } from '@inertiajs/vue3'
import { Roots } from '@osaris-uk/roots/vue'
import { createApp, h, type DefineComponent } from 'vue'

const pages = import.meta.glob<DefineComponent>('./Pages/Admin/**/*.vue')

createInertiaApp({
    resolve: (name) => pages[`./Pages/${name}.vue`]!(),
    setup({ el, App, props, plugin }) {
        createApp({ render: () => h(App, props) })
            .use(plugin)
            .use(Roots)
            .mount(el)
    },
})
