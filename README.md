# roots

**A drop-in replacement for Ziggy — not an add-on. Uninstall Ziggy when you switch.**

Unofficial. Not affiliated with or endorsed by Tighten or the Ziggy project.

`@osaris-uk/roots` gives you Laravel **named routes** in TypeScript with Ziggy's API (`route()`, `current()`, `is()`, `route().has()`) — but resolved **at build time by Vite**. Your bundle contains only the routes your code actually uses, as plain URL fragments. **No route names, no route table.**

## Benchmarks

Same source files built twice: once with roots, once with stock `ziggy-js` and the full route list in Ziggy's own format (what `ziggy:generate` / `@routes` ship). *Routing* = the build minus the same build with `route()`/`is()` stubbed out. Minified + gzip -9. Reproduce with `pnpm build && pnpm bench` ([bench/RESULTS.md](bench/RESULTS.md)).

**Fixture app** (Laravel 12 + Inertia v3 + Vue 3; public entry and every chunk it can load):

| | Ziggy | roots |
|---|---:|---:|
| Route definitions shipped | 18 of 18 | 10 of 18 |
| Route names in the bundle | 18 | 5 (only literal `is()` patterns you wrote) |
| Admin routes visible to the public entry | 3 | 0 |
| Routing code + data | 6.53 kB | 1.90 kB (71% smaller) |

**Synthetic apps**: one page using 24 routes, in apps of growing size:

| Routes in app | Ziggy routing | roots routing | Ziggy names shipped | roots names shipped |
|---:|---:|---:|---:|---:|
| 50 | 6.98 kB | 1.26 kB (82% smaller) | 50 | 1 |
| 500 | 10.63 kB | 1.38 kB (87% smaller) | 500 | 1 |
| 2000 | 21.07 kB | 1.38 kB (93% smaller) | 2000 | 1 |

roots' cost scales with the routes a page *uses*; Ziggy's scales with the routes the app *has*.

> These numbers come from the fixture and synthetic apps in this repo. Run `pnpm bench` against your own app before quoting them.

## Why

- **Ziggy** ships the entire route table to every page. `route('name')` is a runtime string lookup, so it can't be tree-shaken. Every route in your app — admin, internal, webhooks — is readable by anyone who opens devtools.
- **Laravel Wayfinder** is tree-shakeable but pre-1.0. It moves away from named routes to controller/action imports and has no `current()` / `is()`.
- **roots** keeps Ziggy's named-route API, adds full types, ships only the routes you reference and ships no route names.

## What happens to your calls

```ts
route('posts.index')                    // → '/posts'                    folded to a string
route('posts.show', { post: 'x' })      // → '/posts/x'                  folded
route('posts.show', post)               // → a ~100 B (minified) builder for this one route, in this chunk only
is('posts.*')                           // → t(n => n.startsWith('posts.'))   no glob engine
route().has('posts.store')              // → true
route('post.show', { post })            // ✖ build error: Unknown route 'post.show'. Did you mean 'posts.show'?
route('posts.show')                     // ✖ build error: Missing required parameter 'post'
is('blog.*')                            // ✖ build error: pattern matches no routes
route(someVariable)                     // ✖ build error unless allowlisted (see `dynamic`)
```

Errors include `file:line:col`, including inside `.vue` templates.

---

## Install

```bash
npm remove ziggy-js && composer remove tightenco/ziggy
```

```bash
npm install -D @osaris-uk/roots
```

There is no Composer package. A small PHP script ships inside the npm package and the Vite plugin runs it.

Requirements: Vite ≥ 5, PHP on the build machine (or a [pre-generated manifest](#builds-without-php)). For Vue: Vue ≥ 3.3. Inertia is optional.

### 1. Vite plugin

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

### 2. Shared prop (Inertia)

`current()` and `is()` read state that the server sends; they never need route data in the bundle. Add this to `app/Http/Middleware/HandleInertiaRequests.php`:

```php
use Illuminate\Support\Facades\URL;

public function share(Request $request): array
{
    return [
        ...parent::share($request),
        'roots' => fn () => [
            'url'      => $request->root(),                     // only needed for absolute URLs / domain routes
            'defaults' => URL::getDefaultParameters(),
            'route'    => [
                'name'   => $request->route()?->getName(),
                'params' => $request->route()?->originalParameters(), // NOT parameters(): that serialises bound models
            ],
        ],
    ];
}
```

### 3. Vue plugin (replaces `ZiggyVue`)

```ts
import { Roots } from '@osaris-uk/roots/vue'

createInertiaApp({
  setup({ el, App, props, plugin }) {
    createApp({ render: () => h(App, props) }).use(plugin).use(Roots).mount(el)
  },
})
```

This makes `route`, `current` and `is` available in templates. It follows Inertia's reactive `$page`, so templates re-render on navigation. If a partial reload (`only: [...]`) omits the `roots` prop, the previous state is kept.

**SSR**: pass the page so state is per request (never module-global):

```ts
createSSRApp({ render: () => h(App, props) }).use(plugin).use(Roots, { page })
```

### Without Inertia

Call `configure()` once from a small inline script or your entry:

```ts
import { configure } from '@osaris-uk/roots'

configure({ route: { name: 'posts.show', params: { post: 'hello' } }, defaults: {}, url: 'https://example.test' })
```

---

## API

```ts
import { route, current, is } from '@osaris-uk/roots'

route('posts.show', { post })           // '/posts/my-slug' (relative by default)
route('posts.show', { post }, true)     // 'https://example.test/posts/my-slug' (uses shared `url`)
route('posts.show', post)               // model: uses its route key ({post:slug} or getRouteKeyName())
route('posts.show', [post])             // positional, Ziggy-style
route('posts.index', { page: 2, _query: { sort: 'new' } })   // '/posts?page=2&sort=new'

current()                               // 'posts.show' | undefined
current('posts.*')                      // same as is() (Ziggy compat)
is('posts.*')                           // glob on the current route name: * = anything, dots literal
is('posts.show', { post: 'my-slug' })   // name + partial param match (compared as strings)
is(['posts.*', 'drafts.*'])             // any of

route().current()                       // Ziggy-compatible Router object
route().has('posts.show')               // literal → folded to true/false at build time
route().params                          // current route params
```

Parameter handling matches Ziggy: scalars, positional arrays, objects, model objects (by binding key, with Ziggy's `id` fallback), `URL::defaults()`, optional params, domain routes, extra params → query string (nested, `[]` indices, booleans as `1`/`0`), `_query`, and Laravel's segment encoding. Ziggy's own `route()` test suite is ported in [`tests/unit/ziggy-parity.test.ts`](tests/unit/ziggy-parity.test.ts) and runs against the generated builders.

## Types

The plugin writes `resources/js/types/roots.d.ts` on every build and whenever routes change in dev. You get:

- `RouteName`: the union of route names.
- `RouteParams<N>`: required vs optional params per route. Model params are typed by binding key.
- `RoutePattern`: every `RouteName` plus each wildcard prefix (`'posts.*' | 'admin.*' | 'admin.users.*' | '*'`).

```ts
route('posts.show', { post: 'x' })            // ✅ scalar
route('posts.show', { post: { slug: 'x' } })  // ✅ object with binding key
route('posts.show', { post: { id: 1 } })      // ❌ binding key is slug
route('posts.show')                           // ❌ missing required param
is('post.*')                                  // ❌ no such prefix
```

Commit the file or ignore it, either works. It is never shipped to the browser.

## Options

```ts
roots({
  absolute: false,                         // true = Ziggy-compatible absolute URLs by default
  dynamic: 'error',                        // 'error' | 'warn' | ['tracks.*', ...] allowlist
  defaults: [],                            // params filled by URL::defaults(), e.g. ['locale']
  manifest: undefined,                     // pre-generated manifest JSON (no-PHP builds)
  php: 'php',                              // PHP binary (or $ROOTS_PHP)
  watch: ['routes/**/*.php'],              // dev: re-read routes when these change
  types: 'resources/js/types/roots.d.ts',  // or false
  entries: {                               // leak guard, per Vite entry
    'resources/js/app.ts': { forbid: ['admin.*', 'horizon.*'] },
  },
  report: 'roots-report.json',             // or false
})
```

### `defaults`

`URL::defaults()` values are runtime data, so the manifest never contains them. List the parameters your app fills this way (`defaults: ['locale']`). Calls may then omit them, the types mark them optional, and they are filled at runtime from the shared prop.

### `dynamic`: non-literal route names

`route(name)` with a variable can't be resolved at build time.

- `'error'` (default): the build fails and names the call.
- `'warn'`: the build continues, and the call throws at runtime unless the route is otherwise available.
- `['tracks.*', 'reports.*']`: ships a lookup table with **only** the matching routes. It is imported **only** by modules that contain dynamic calls, and keyed by hash, so no names ship.

Using `route` as a value (`items.map(route)`, re-exporting it) counts as dynamic.

### `entries`: leak guard

After bundling, roots walks each listed entry's static **and dynamic** import graph. If any forbidden route's builder or folded URL is reachable, the build fails:

```
[roots] forbidden routes are reachable:
  'admin.users.show' from entry resources/js/app.ts → chunk assets/Users-4-vIywhJ.js (resources/js/Pages/Admin/Users.vue:7)
```

### `report`

`roots-report.json` lists, per chunk, the routes included (folded vs builder), the `is()` patterns and the dynamic allowlist hits. It contains route names: **don't deploy it** (add it to `.gitignore`).

## Builds without PHP

For multi-stage Docker builds where the Node stage has no PHP:

```bash
npx @osaris-uk/roots manifest > routes.manifest.json   # in a stage with PHP + your app
```

```ts
roots({ manifest: 'routes.manifest.json' })
```

**Never put this file in `public/`.** It is your whole route table.

`npx @osaris-uk/roots types` writes the `.d.ts` from the CLI as well.

## Dev mode

`vite` (serve) does no rewriting. `route()` resolves against the full manifest, which is served **only** by the dev server. Editing `routes/**/*.php` re-reads the routes, regenerates types and reloads the page. The full-manifest module refuses to load in a build, and CI checks that it never appears in production output.

---

## Read this before you rely on it

### Obscurity, not security

Not shipping route names makes your app harder to map. It does **not** protect anything: URLs are still in the bundle, and anyone can guess or probe endpoints. **Every route still needs server-side authorisation.**

### Code splitting is per build, not per user

A lazily loaded admin chunk is still a public file that anyone can download. If you `import.meta.glob('./Pages/**/*.vue')` from your public entry, the admin pages and their URLs are in that build. Put admin in **its own Vite entry**, ideally served only behind auth, and use `forbid` on the public entry:

```ts
laravel({ input: ['resources/js/app.ts', 'resources/js/admin.ts'] }),
roots({ entries: { 'resources/js/app.ts': { forbid: ['admin.*'] } } }),
```

### Differences from Ziggy

- **No URL-matching fallback.** `current()` and `is()` read the server-provided route. Without the shared prop or `configure()` they return `undefined` / `false`.
- **`wheres` are not validated in the browser.** No route requirements ship. Laravel still validates on the server.
- **Domain routes are always absolute.** A relative URL can't change host.
- **Leading empty optional segments are trimmed** (`/products/1`, not Ziggy's `//products/1`), matching Laravel.
- **`route().has(name)`** means "available in this build": literal names are folded to true/false, dynamic names check the allowlist table.
- **Literal model objects missing their binding key** (`{ post: { id: 1 } }` for `{post:slug}`) are a build error. Non-literal ones keep Ziggy's `id` fallback at runtime, and the types reject them.

### Runtime size

The shared helpers come to about **0.77 kB min+gz** for the common set (normalise params, segments, path, query string). They load once, and only if a non-folded call exists. Each builder is about 100 B minified, and less once gzipped alongside its chunk. That is above the original ~300 B target. Most of the weight is Ziggy-compatible parameter handling: positional arrays, model shorthand and `qs`-style nested queries.

## Migrating from Ziggy

1. `composer remove tightenco/ziggy` and `npm remove ziggy-js`. Remove `@routes` from your Blade layout. **Do not run both.**
2. `npm i -D @osaris-uk/roots` and add `roots()` to `vite.config` after `vue()`.
3. Replace imports: `from 'ziggy-js'` → `from '@osaris-uk/roots'`, and `ZiggyVue` → `Roots` (`@osaris-uk/roots/vue`).
4. Add the `roots` shared prop to `HandleInertiaRequests` (above).
5. Run `vite build`. Fix what it reports: typos, missing params, and dynamic `route()` calls (make them literal, or allowlist them with `dynamic`).
6. Decide on `absolute`. Ziggy defaults to absolute URLs, roots to relative. Set `absolute: true` if you depend on that.
7. If you use `URL::defaults()`, list those params in `defaults`.
8. Move admin to its own entry and add `entries.forbid` (see above).

## How it works

1. `php node_modules/@osaris-uk/roots/php/manifest.php` boots your app like `artisan` does and prints every named route: URI, domain, methods, wheres, required/optional params and binding keys. Binding keys come from explicit fields (`{post:slug}`) and from type-hinted models' `getRouteKeyName()`, which is why `route:list --json` isn't enough. It works with `route:cache`.
2. A Vite `transform` (after `@vitejs/plugin-vue`) finds `route`/`is`/`current` from `@osaris-uk/roots`, plus Vue's compiled template forms (`_ctx.route`, `$setup.route`, `_unref(route)`).
3. Literal calls are validated, then folded to strings or rewritten to `import b from 'virtual:roots/r/<hash>'`. There is one virtual module per route, so a builder lands only in the chunks that use it.
4. Literal `is()` patterns are validated and compiled to `n === …` / `n.startsWith(…)` / a precompiled regex.
5. `generateBundle` runs the leak guard and writes the report.

## Development

```bash
pnpm install
(cd fixtures/laravel-app && composer install)
pnpm build
pnpm test          # unit + fixture (production build, SSR render, dev server, leak guard)
pnpm test:php      # manifest.php against the fixture, with and without route:cache
pnpm bench
```

## Credits

The parity tests are adapted from [Ziggy](https://github.com/tighten/ziggy)'s test suite (MIT, © Tighten Co.). Ziggy defined this API; roots compiles it.

## License

MIT
