# roots

**A drop-in replacement for Ziggy, not an add-on. Uninstall Ziggy when you switch.**

Unofficial, and not affiliated with Tighten or the Ziggy project.

roots gives you Laravel named routes in TypeScript with the same API as Ziggy (`route()`, `current()`, `is()`, `route().has()`), but the routes are resolved by Vite when you build. Your bundle only contains the routes your code actually uses, as plain URLs. The route table and route names never ship.

```ts
route('posts.index')                // becomes '/posts' at build time
route('posts.show', { post: 'x' })  // becomes '/posts/x'
route('posts.show', post)           // becomes a small function for that one route
is('posts.*')                       // becomes n.startsWith('posts.')
```

Mistakes fail the build with a file and line number, including inside `.vue` templates:

```
resources/js/Pages/Posts/Show.vue:12:24 Unknown route 'post.show'. Did you mean 'posts.show'?
resources/js/lib/nav.ts:7:18 Missing required parameter 'post' for route 'posts.show'.
```

## Why

Ziggy sends your whole route table to every page, and `route('name')` is a lookup at runtime, so it can't be tree-shaken. Anyone who opens devtools can read every route in your app, admin and internal ones included.

Laravel Wayfinder is tree-shakeable, but it replaces named routes with controller imports and has no `current()` or `is()`.

roots keeps the named-route API you already have, adds types, and only ships what you use. In the test app in this repo, the routing code went from 6.5 kB (Ziggy) to 1.9 kB gzipped, and admin routes are no longer visible from the public entry. On bigger apps the gap grows, because Ziggy's cost depends on how many routes the app has and roots' depends on how many a page uses. `pnpm bench` reproduces the numbers ([bench/RESULTS.md](bench/RESULTS.md)).

## Install

Remove Ziggy first:

```bash
composer remove tightenco/ziggy && npm remove ziggy-js
```

```bash
npm install -D @osaris-uk/roots
```

There is no Composer package. A small PHP script ships inside the npm package, and the Vite plugin runs it to read your routes. You need Vite 5 or later, and PHP on the machine that builds (or a [pre-generated manifest](#building-without-php)).

### 1. Add the Vite plugin

```ts
// vite.config.ts
import vue from '@vitejs/plugin-vue'
import roots from '@osaris-uk/roots/vite'
import laravel from 'laravel-vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    laravel({ input: ['resources/js/app.ts'] }),
    vue(),
    roots(), // after vue()
  ],
})
```

### 2. Share the current route with Inertia

`current()` and `is()` work from the route the server tells them about, so they never need route data in the bundle. Add this to `HandleInertiaRequests`:

```php
use Illuminate\Support\Facades\URL;

public function share(Request $request): array
{
    return [
        ...parent::share($request),
        'roots' => fn () => [
            'url' => $request->root(), // only needed for absolute URLs and domain routes
            'defaults' => URL::getDefaultParameters(),
            'route' => [
                'name' => $request->route()?->getName(),
                // originalParameters(), not parameters(), which would serialise bound models
                'params' => $request->route()?->originalParameters(),
            ],
        ],
    ];
}
```

### 3. Swap `ZiggyVue` for `Roots`

```ts
import { Roots } from '@osaris-uk/roots/vue'

createInertiaApp({
  setup({ el, App, props, plugin }) {
    createApp({ render: () => h(App, props) }).use(plugin).use(Roots).mount(el)
  },
})
```

`route`, `current` and `is` are then available in templates, and update when Inertia navigates. A partial reload that doesn't include the `roots` prop keeps the previous state.

For SSR, pass the page so each request gets its own state:

```ts
createSSRApp({ render: () => h(App, props) }).use(plugin).use(Roots, { page })
```

### Without Inertia

Call `configure()` once, from your entry or a small inline script:

```ts
import { configure } from '@osaris-uk/roots'

configure({ route: { name: 'posts.show', params: { post: 'hello' } }, defaults: {}, url: 'https://example.test' })
```

## Usage

```ts
import { route, current, is } from '@osaris-uk/roots'

route('posts.show', { post })           // '/posts/my-slug'
route('posts.show', { post }, true)     // 'https://example.test/posts/my-slug'
route('posts.show', post)               // a model, using its route key
route('posts.show', [post])             // positional, like Ziggy
route('posts.index', { page: 2, _query: { sort: 'new' } })  // '/posts?page=2&sort=new'

current()                               // 'posts.show', or undefined
current('posts.*')                      // same as is(), for Ziggy compatibility
is('posts.*')                           // * matches anything, dots are literal
is('posts.show', { post: 'my-slug' })   // name plus a partial match on params
is(['posts.*', 'drafts.*'])             // any of these

route().current()
route().has('posts.show')
route().params
```

URLs are relative by default. Parameters behave the way they do in Ziggy: scalars, positional arrays, objects, models (by their route key), `URL::defaults()`, optional parameters, domain routes, extra parameters as a query string, `_query`, and Laravel's encoding rules. Ziggy's own `route()` tests are ported in [tests/unit/ziggy-parity.test.ts](tests/unit/ziggy-parity.test.ts) and run against the code roots generates.

## Types

The plugin writes `resources/js/types/roots.d.ts` on every build, and again in dev when your routes change. It gives you:

- `RouteName`, a union of every route name
- `RouteParams<N>`, the required and optional params for each route, with model params typed by their route key
- `RoutePattern`, every route name plus each wildcard prefix, such as `'posts.*'` or `'admin.users.*'`

```ts
route('posts.show', { post: { slug: 'x' } })  // ok
route('posts.show', { post: { id: 1 } })      // error: posts bind by slug
route('posts.show')                           // error: missing post
is('post.*')                                  // error: no routes start with post.
```

The file is never shipped to the browser. Commit it or ignore it, whichever you prefer.

## Options

```ts
roots({
  absolute: false,                         // true gives Ziggy-style absolute URLs by default
  dynamic: 'error',                        // 'error', 'warn', or an allowlist like ['tracks.*']
  defaults: [],                            // params filled by URL::defaults(), e.g. ['locale']
  manifest: undefined,                     // a pre-generated manifest, for builds without PHP
  php: 'php',                              // PHP binary (or set ROOTS_PHP)
  watch: ['routes/**/*.php'],              // files that trigger a reload in dev
  types: 'resources/js/types/roots.d.ts',  // or false
  entries: {},                             // leak guard, see below
  report: 'roots-report.json',             // or false
})
```

**`defaults`**: values from `URL::defaults()` only exist at runtime, so roots can't see them. List the parameters your app fills that way, and calls can leave them out. They'll be filled in from the shared prop.

**`dynamic`**: `route(someVariable)` can't be resolved at build time. By default that's a build error. `'warn'` lets the build continue, and the call will throw if it runs. An allowlist such as `['tracks.*']` ships a small lookup table with only the matching routes. The table is keyed by hash rather than by name, and only loads in modules that make dynamic calls. Passing `route` around as a value (`items.map(route)`) counts as dynamic too.

**`entries`**: after bundling, roots follows each listed entry through its static and dynamic imports. If a forbidden route is reachable, the build fails and tells you where it came from:

```ts
entries: { 'resources/js/app.ts': { forbid: ['admin.*', 'horizon.*'] } }
```

```
'admin.users.show' from entry resources/js/app.ts → chunk assets/Users-4-vIywhJ.js (resources/js/Pages/Admin/Users.vue:7)
```

**`report`**: lists the routes in each chunk, whether they were turned into plain strings or small functions, and any `is()` patterns. It contains route names, so add it to `.gitignore` and don't deploy it.

## Building without PHP

If the stage that runs Vite has no PHP (common with multi-stage Docker builds), generate the manifest somewhere that does:

```bash
npx @osaris-uk/roots manifest > routes.manifest.json
```

```ts
roots({ manifest: 'routes.manifest.json' })
```

This file is your full route table. Don't put it in `public/`.

## Dev mode

The dev server doesn't rewrite anything. `route()` uses the full route table, which only the dev server ever serves. When you edit `routes/*.php`, roots reads the routes again, updates the types and reloads the page. Production builds refuse to include the full table.

## Things to know

**This is obscurity, not security.** Leaving route names out makes your app harder to map, but URLs are still in the bundle and anyone can try endpoints. Every route still needs authorisation on the server.

**Code splitting happens per build, not per user.** A lazily loaded admin page is still a file anyone can download. If your public entry globs `./Pages/**/*.vue`, your admin pages are part of that build. Give admin its own Vite entry, ideally only served behind auth, and use `forbid` on the public one:

```ts
laravel({ input: ['resources/js/app.ts', 'resources/js/admin.ts'] }),
roots({ entries: { 'resources/js/app.ts': { forbid: ['admin.*'] } } }),
```

**Where roots differs from Ziggy:**

- `current()` and `is()` don't match against the URL. Without the shared prop (or `configure()`) they return `undefined` and `false`.
- `wheres` aren't checked in the browser. Laravel still checks them on the server.
- Domain routes are always absolute, since a relative URL can't change the host.
- An empty optional segment at the start of a path is trimmed (`/products/1` rather than Ziggy's `//products/1`), which matches Laravel.
- `route().has(name)` tells you whether a route is available in this build.
- A literal object missing its route key, like `{ post: { id: 1 } }` when posts bind by slug, is a build error. Ziggy would quietly use the `id`.

## Migrating from Ziggy

1. Run `composer remove tightenco/ziggy` and `npm remove ziggy-js`, and take `@routes` out of your Blade layout. Don't run both packages side by side.
2. Install roots and add `roots()` to your Vite config, after `vue()`.
3. Change `from 'ziggy-js'` to `from '@osaris-uk/roots'`, and `ZiggyVue` to `Roots` from `@osaris-uk/roots/vue`.
4. Add the `roots` shared prop to `HandleInertiaRequests`.
5. Run `vite build` and fix whatever it reports. Usually that's typos, missing parameters, and `route()` calls with a variable name, which you can make literal or add to `dynamic`.
6. Ziggy makes absolute URLs by default and roots makes relative ones. Set `absolute: true` if you rely on absolute URLs.
7. If you use `URL::defaults()`, list those parameters in `defaults`.
8. Move admin into its own entry and add `forbid` to the public one.

## How it works

1. `php/manifest.php` boots your app the same way `artisan` does and prints every named route: URI, domain, methods, wheres, parameters and route keys. Route keys come from explicit fields like `{post:slug}` and from the `getRouteKeyName()` of type-hinted models, which `route:list --json` doesn't give you. It works with `route:cache`.
2. During the build, roots looks at every call to `route`, `is` and `current`, including the forms Vue's template compiler produces.
3. Calls with fixed arguments become strings. The rest become a call to a small function generated for that route, in its own module, so it only ends up in the chunks that use it.
4. `is()` patterns written as strings are checked against your routes and compiled to a plain comparison.
5. Once the bundle is written, roots runs the leak guard and writes the report.

## Contributing

```bash
pnpm install
(cd fixtures/laravel-app && composer install)
pnpm build
pnpm test        # unit tests, plus builds, SSR and the dev server against the fixture app
pnpm test:php    # the manifest script, with and without route:cache
pnpm bench
```

## Credits

The parity tests are adapted from [Ziggy](https://github.com/tighten/ziggy)'s test suite (MIT, Tighten Co.). Ziggy designed this API.

## License

MIT
