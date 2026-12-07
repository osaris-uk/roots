// Typechecked by tests/unit/types.test.ts against a generated roots.d.ts.
import { current, is, route, type RouteName, type RoutePattern } from '@osaris-uk/roots'

declare const post: { id: number; slug: string; title: string }
declare const tag: { id: number; name: string }

// --- route() ---------------------------------------------------------------
route('posts.index')
route('posts.index', { page: 2 })
route('posts.show', { post: 'x' }) // ✅ scalar
route('posts.show', { post: 1 })
route('posts.show', { post: { slug: 'x' } }) // ✅ object with binding key
route('posts.show', { post }) // ✅ model with extra fields
route('posts.show', post) // ✅ single-model shorthand
route('posts.show', 'x')
route('posts.show', ['x'])
route('posts.show', { post: 'x', page: 2, _query: { sort: 'new' } })
route('posts.show', { post: 'x' }, true)
route('tags.show', tag) // implicit getRouteKeyName() → name
route('posts.comments.show', { post: 'x', comment: { id: 3 } })
route('archive', { year: 2024 })
route('archive', { year: 2024, month: 5 })
route('about') // {locale} filled by URL::defaults()
route('tenant.dashboard', { account: 'acme' })

// @ts-expect-error ❌ binding key is slug
route('posts.show', { post: { id: 1 } })
// @ts-expect-error ❌ unknown route
route('nope')
// @ts-expect-error ❌ missing required param
route('posts.show')
// @ts-expect-error ❌ missing required param
route('posts.comments.show', { post: 'x' })
// @ts-expect-error ❌ tags bind by name
route('tags.show', { tag: { id: 1 } })

const url: string = route('home')
const name: RouteName = 'posts.show'
// @ts-expect-error ❌ not a route
const bad: RouteName = 'posts.nope'

// --- is() / current() --------------------------------------------------------
is('posts.show')
is('posts.*')
is('*')
is(['posts.*', 'admin.users.*'])
is('posts.show', { post: 'x' })
// @ts-expect-error ❌ no such prefix
is('post.*')
// @ts-expect-error ❌ mid-string wildcards aren't in RoutePattern
is('posts.*.show')

const here: string | undefined = current()
const inPosts: boolean = current('posts.*')
const pattern: RoutePattern = 'admin.*'

// --- Router ------------------------------------------------------------------
const has: boolean = route().has('posts.show')
const params: Record<string, unknown> = route().params
const cur: string | undefined = route().current()
const cur2: boolean = route().current('posts.*', { post: 'x' })

export { url, name, bad, here, inPosts, pattern, has, params, cur, cur2 }
