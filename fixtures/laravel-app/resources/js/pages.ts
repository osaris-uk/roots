import type { DefineComponent } from 'vue'

// The public entry deliberately excludes Admin pages: code splitting is per
// build, not per user, so lazy admin chunks would still be downloadable.
const pages = import.meta.glob<DefineComponent>(['./Pages/**/*.vue', '!./Pages/Admin/**'])

export function resolvePage(name: string) {
    const page = pages[`./Pages/${name}.vue`]
    if (!page) throw new Error(`Page not found: ${name}`)
    return page()
}
