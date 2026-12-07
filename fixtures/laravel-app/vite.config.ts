import vue from '@vitejs/plugin-vue'
import roots from '@osaris-uk/roots/vite'
import laravel from 'laravel-vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [
        laravel({
            input: ['resources/js/app.ts', 'resources/js/admin.ts'],
            ssr: 'resources/js/ssr.ts',
            refresh: true,
        }),
        vue({ template: { transformAssetUrls: { base: null, includeAbsolute: false } } }),
        roots({
            // `{locale}` comes from URL::defaults() (see SetDefaultLocale).
            defaults: ['locale'],
            // Only these may be built from non-literal names.
            dynamic: ['tracks.*'],
            entries: {
                'resources/js/app.ts': { forbid: ['admin.*', 'horizon.*', 'internal.*'] },
            },
            report: 'roots-report.json',
        }),
    ],
})
