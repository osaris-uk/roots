/**
 * Parity with Ziggy's `route()` behaviour, ported from Ziggy's own test suite
 * (tests/js/route.test.js, https://github.com/tighten/ziggy, MIT License,
 * Copyright (c) Tighten Co.). Every case runs through roots' *generated*
 * builders, the same code that ships to the browser.
 *
 * Deliberate divergences (not ported):
 * - `wheres` are not validated at runtime (roots ships no route requirements).
 * - Domain routes are always absolute (a relative URL can't change host).
 * - `current()` / `is()` read server state; there is no URL → route matching.
 * - Custom per-call Ziggy config objects (4th argument) don't exist.
 */
import { beforeEach, describe, expect, test } from 'vitest'
import { __register, configure, route as runtimeRoute } from '../../src/runtime'
import { compileBuilder } from '../../src/vite/codegen'
import type { RouteDefinition } from '../../src/shared/manifest'

type ZiggyRoute = { uri: string; methods: string[]; domain?: string; bindings?: Record<string, string>; wheres?: Record<string, string> }

const defaultZiggy = {
  url: 'https://ziggy.dev',
  defaults: { locale: 'en' } as Record<string, unknown>,
  routes: {
    home: { uri: '/', methods: ['GET', 'HEAD'] },
    'posts.index': { uri: 'posts', methods: ['GET', 'HEAD'] },
    'posts.show': { uri: 'posts/{post}', methods: ['GET', 'HEAD'], bindings: { post: 'id' } },
    'posts.update': { uri: 'posts/{post}', methods: ['PUT'], bindings: { post: 'id' } },
    'postComments.show': { uri: 'posts/{post}/comments/{comment}', methods: ['GET', 'HEAD'], bindings: { post: 'id', comment: 'uuid' } },
    'translatePosts.index': { uri: '{locale}/posts', methods: ['GET', 'HEAD'] },
    'translatePosts.show': { uri: '{locale}/posts/{id}', methods: ['GET', 'HEAD'] },
    'translatePosts.update': { uri: '{locale}/posts/{post}', methods: ['PUT', 'PATCH'] },
    'events.venues.index': { uri: 'events/{event}/venues', methods: ['GET', 'HEAD'], bindings: { event: 'id' } },
    'events.venues.show': { uri: 'events/{event}/venues/{venue}', methods: ['GET', 'HEAD'], bindings: { event: 'id', venue: 'id' } },
    'events.venues.update': { uri: 'events/{event}/venues/{venue}', methods: ['PUT', 'PATCH'] },
    'translateEvents.venues.show': { uri: '{locale}/events/{event}/venues/{venue}', methods: ['GET', 'HEAD'], bindings: { event: 'id', venue: 'id' } },
    'conversations.show': { uri: 'subscribers/{subscriber}/conversations/{type}/{conversation_id?}', methods: ['GET', 'HEAD'] },
    optional: { uri: 'optional/{id}/{slug?}', methods: ['GET', 'HEAD'] },
    optionalId: { uri: 'optionalId/{type}/{id?}', methods: ['GET', 'HEAD'] },
    'team.user.show': { uri: 'users/{id}', methods: ['GET', 'HEAD'], domain: '{team}.ziggy.dev' },
    'translateTeam.user.show': { uri: '{locale}/users/{id}', methods: ['GET', 'HEAD'], domain: '{team}.ziggy.dev' },
    'products.show': { uri: '{country?}/{language?}/products/{id}', methods: ['GET', 'HEAD'] },
    'hosting-contacts.index': { uri: 'hosting-contacts', methods: ['GET', 'HEAD'] },
    'pages.optional': { uri: 'optionalpage/{page?}', methods: ['GET', 'HEAD'] },
    'pages.optionalExtension': { uri: 'download/file{extension?}', methods: ['GET', 'HEAD'] },
    'pages.requiredExtension': { uri: 'strict-download/file{extension}', methods: ['GET', 'HEAD'] },
    pages: { uri: '{page}', methods: ['GET', 'HEAD'] },
    slashes: { uri: 'slashes/{encoded}/{slug}', methods: ['GET', 'HEAD'], wheres: { slug: '.*' } },
    catalog: { uri: '{catalog_uri}', methods: ['GET', 'HEAD'] },
    'catalog-path': { uri: 'catalog/{catalog_uri}', methods: ['GET', 'HEAD'] },
    'catalog-domain': { uri: '{catalog_uri}', methods: ['GET', 'HEAD'], domain: 'catalog.ziggy.dev' },
    'catalog-domain-param': { uri: '{catalog_uri}', methods: ['GET', 'HEAD'], domain: '{storefront}.ziggy.dev' },
    'catalog-domain-param-path': { uri: 'catalog/{catalog_uri}', methods: ['GET', 'HEAD'], domain: '{storefront}.ziggy.dev' },
  } as Record<string, ZiggyRoute>,
}

function toDefinition(z: ZiggyRoute): RouteDefinition {
  const matches = [...`${z.domain ?? ''}/${z.uri}`.matchAll(/\{(\w+)(\?)?\}/g)]
  return {
    uri: z.uri,
    domain: z.domain ?? null,
    methods: z.methods,
    wheres: z.wheres ?? {},
    parameters: matches.map((m) => m[1]!),
    optional: matches.filter((m) => m[2]).map((m) => m[1]!),
    bindings: z.bindings ?? {},
  }
}

let Ziggy: typeof defaultZiggy

/** Ziggy's signature, backed by roots' generated builders. Ziggy defaults to absolute. */
function route(name: string, params?: unknown, absolute = true): string {
  configure({ url: Ziggy.url, defaults: Ziggy.defaults })
  const z = Ziggy.routes[name]
  if (!z) throw new Error(`roots: route '${name}' is not in the route list.`)
  return compileBuilder(toDefinition(z))(params, absolute)
}

beforeEach(() => {
  Ziggy = { ...defaultZiggy, defaults: { ...defaultZiggy.defaults } }
})

describe('route()', () => {
  test('can generate a URL with no parameters', () => {
    expect(route('posts.index')).toBe('https://ziggy.dev/posts')
  })

  test('can generate a URL with default parameters', () => {
    expect(route('translatePosts.index')).toBe('https://ziggy.dev/en/posts')
  })

  test('can generate a relative URL by passing absolute = false', () => {
    expect(route('posts.index', [], false)).toBe('/posts')
  })

  test('can generate a URL with filled optional parameters', () => {
    expect(route('conversations.show', { type: 'email', subscriber: 123, conversation_id: 1234 })).toBe(
      'https://ziggy.dev/subscribers/123/conversations/email/1234',
    )
  })

  test('can generate a relative URL with filled optional parameters', () => {
    expect(route('conversations.show', { type: 'email', subscriber: 123, conversation_id: 1234 }, false)).toBe(
      '/subscribers/123/conversations/email/1234',
    )
  })

  test('can generate a relative URL with default parameters', () => {
    expect(route('translatePosts.index', [], false)).toBe('/en/posts')
  })

  test('can error if a required parameter is not provided', () => {
    expect(() => route('posts.show')).toThrow(/'post' parameter is required/)
  })

  test('can error if a required parameter is not provided to a route with default parameters', () => {
    expect(() => route('translatePosts.show')).toThrow(/'id' parameter is required/)
  })

  test('can error if a required parameter with a default has no default value', () => {
    Ziggy.defaults = {}
    expect(() => route('translatePosts.index')).toThrow(/'locale' parameter is required/)
  })

  test('can generate a URL using an integer', () => {
    expect(route('posts.show', 1)).toBe('https://ziggy.dev/posts/1')
    expect(route('translatePosts.show', 1)).toBe('https://ziggy.dev/en/posts/1')
  })

  test('can generate a URL using a string', () => {
    expect(route('posts.show', 'my-first-post')).toBe('https://ziggy.dev/posts/my-first-post')
    expect(route('translatePosts.show', 'my-first-post')).toBe('https://ziggy.dev/en/posts/my-first-post')
  })

  test('can generate a URL using an object', () => {
    expect(route('posts.show', { id: 1 })).toBe('https://ziggy.dev/posts/1')
    expect(route('events.venues.show', { event: 1, venue: 2 })).toBe('https://ziggy.dev/events/1/venues/2')
    expect(route('optionalId', { type: 'model', id: 1 })).toBe('https://ziggy.dev/optionalId/model/1')
    expect(route('translateEvents.venues.show', { event: 1, venue: 2 })).toBe('https://ziggy.dev/en/events/1/venues/2')
  })

  test('can generate a URL using an array', () => {
    expect(route('posts.show', [1])).toBe('https://ziggy.dev/posts/1')
    expect(route('events.venues.show', [1, 2])).toBe('https://ziggy.dev/events/1/venues/2')
    expect(route('events.venues.show', [1, 'coliseum'])).toBe('https://ziggy.dev/events/1/venues/coliseum')
    expect(route('translatePosts.show', [1])).toBe('https://ziggy.dev/en/posts/1')
    expect(route('translateEvents.venues.show', [1, 2])).toBe('https://ziggy.dev/en/events/1/venues/2')
  })

  test('can generate a URL using an array of objects', () => {
    const event = { id: 1, name: 'World Series' }
    const venue = { id: 2, name: 'Rogers Centre' }
    expect(route('events.venues.show', [event, venue])).toBe('https://ziggy.dev/events/1/venues/2')
    expect(route('translateEvents.venues.show', [event, venue])).toBe('https://ziggy.dev/en/events/1/venues/2')
  })

  test('can generate a URL using an array of integers and objects', () => {
    const venue = { id: 2, name: 'Rogers Centre' }
    expect(route('events.venues.show', [1, venue])).toBe('https://ziggy.dev/events/1/venues/2')
    expect(route('translateEvents.venues.show', [1, venue])).toBe('https://ziggy.dev/en/events/1/venues/2')
  })

  test('can generate a URL for a route with domain parameters', () => {
    expect(route('team.user.show', { team: 'tighten', id: 1 })).toBe('https://tighten.ziggy.dev/users/1')
    expect(route('translateTeam.user.show', { team: 'tighten', id: 1 })).toBe('https://tighten.ziggy.dev/en/users/1')
  })

  test('can generate a URL for a route with a custom route model binding scope', () => {
    expect(route('postComments.show', [{ id: 1, title: 'Post' }, { uuid: 12345, title: 'Comment' }])).toBe(
      'https://ziggy.dev/posts/1/comments/12345',
    )
    expect(route('postComments.show', [1, { uuid: 'correct-horse-etc-etc' }])).toBe(
      'https://ziggy.dev/posts/1/comments/correct-horse-etc-etc',
    )
  })

  test("can fall back to an 'id' key if an object is passed for a parameter with no registered bindings", () => {
    expect(route('translatePosts.update', { id: 14 })).toBe('https://ziggy.dev/en/posts/14')
    expect(route('translatePosts.update', [{ id: 14 }])).toBe('https://ziggy.dev/en/posts/14')
    expect(route('events.venues.update', [{ id: 10 }, { id: 1 }])).toBe('https://ziggy.dev/events/10/venues/1')
  })

  test("falling back to 'id' key does not mutate registered route model bindings", () => {
    expect(route('postComments.show', [1, { id: 1 }])).toBe('https://ziggy.dev/posts/1/comments/1')
    expect(route('postComments.show', [1, { id: 1, uuid: '1-2-3' }])).toBe('https://ziggy.dev/posts/1/comments/1-2-3')
  })

  test('can generate a URL for an app installed in a subfolder', () => {
    Ziggy.url = 'https://ziggy.dev/subfolder'
    expect(route('postComments.show', [1, { uuid: 'correct-horse-etc-etc' }])).toBe(
      'https://ziggy.dev/subfolder/posts/1/comments/correct-horse-etc-etc',
    )
  })

  test('can error if a route model binding key is missing', () => {
    expect(() => route('postComments.show', [1, { count: 20 }])).toThrow(
      /object passed as 'comment' parameter is missing route model binding key 'uuid'\./,
    )
  })

  test('can return base URL if path is "/"', () => {
    expect(route('home')).toBe('https://ziggy.dev')
  })

  test('can generate a relative URL to a root path', () => {
    expect(route('home', undefined, false)).toBe('/')
  })

  test('can ignore an optional parameter', () => {
    expect(route('optional', { id: 123 })).toBe('https://ziggy.dev/optional/123')
    expect(route('optional', { id: 123, slug: 'news' })).toBe('https://ziggy.dev/optional/123/news')
    expect(route('optional', { id: 123, slug: null })).toBe('https://ziggy.dev/optional/123')
  })

  test('can ignore a single optional parameter', () => {
    expect(route('pages.optional')).toBe('https://ziggy.dev/optionalpage')
    expect(route('pages.optional', {})).toBe('https://ziggy.dev/optionalpage')
    expect(route('pages.optional', undefined)).toBe('https://ziggy.dev/optionalpage')
    expect(route('pages.optional', null)).toBe('https://ziggy.dev/optionalpage')
  })

  test('missing optional parameter in first path segment', () => {
    expect(route('products.show', { country: 'ca', language: 'fr', id: 1 })).toBe('https://ziggy.dev/ca/fr/products/1')
    // Not valid URLs, but this is what Laravel's route() helper generates.
    expect(route('products.show', { country: 'ca', id: 1 })).toBe('https://ziggy.dev/ca//products/1')
    // Ziggy returns '//products/1' here; Laravel trims leading slashes, and so do we.
    expect(route('products.show', { id: 1 })).toBe('https://ziggy.dev/products/1')
    expect(route('products.show', { language: 'fr', id: 1 })).toBe('https://ziggy.dev/fr/products/1')
  })

  test('can error if a route name doesn’t exist', () => {
    expect(() => route('unknown-route')).toThrow(/route 'unknown-route' is not in the route list\./)
  })

  test('can automatically append extra parameter values as a query string', () => {
    expect(route('events.venues.show', { event: 1, venue: 2, search: 'rogers', page: 2 })).toBe(
      'https://ziggy.dev/events/1/venues/2?search=rogers&page=2',
    )
    expect(route('events.venues.show', { id: 2, event: 1, venue: 2, search: 'rogers' })).toBe(
      'https://ziggy.dev/events/1/venues/2?id=2&search=rogers',
    )
    expect(route('posts.index', { filled: 'filling', empty: null })).toBe('https://ziggy.dev/posts?filled=filling')
  })

  test('can cast boolean query parameters to integers', () => {
    expect(route('posts.show', { post: 1, preview: true })).toBe('https://ziggy.dev/posts/1?preview=1')
  })

  test('can explicitly append query parameters using _query parameter', () => {
    expect(route('events.venues.show', { event: 1, venue: 2, _query: { event: 4, venue: 2 } })).toBe(
      'https://ziggy.dev/events/1/venues/2?event=4&venue=2',
    )
    expect(
      route('events.venues.show', { event: { id: 4, name: 'Fun Event' }, _query: { event: 9, id: 12 }, venue: 2 }),
    ).toBe('https://ziggy.dev/events/4/venues/2?event=9&id=12')
  })

  test('can generate a URL with a port', () => {
    Ziggy.url = 'https://ziggy.dev:81'
    expect(route('posts.index')).toBe('https://ziggy.dev:81/posts')
    expect(route('team.user.show', { team: 'tighten', id: 1 })).toBe('https://tighten.ziggy.dev:81/users/1')
  })

  test('can handle trailing path segments in the base URL', () => {
    Ziggy.url = 'https://test.thing/ab/cd'
    expect(route('events.venues.index', 1)).toBe('https://test.thing/ab/cd/events/1/venues')
  })

  test('URL-encode query parameters', () => {
    Ziggy.url = 'https://test.thing/ab/cd'
    expect(route('events.venues.index', { event: 'Fun&Games' })).toBe('https://test.thing/ab/cd/events/Fun&Games/venues')
    expect(route('events.venues.index', { event: 'Fun&Games', location: 'Blues&Clues' })).toBe(
      'https://test.thing/ab/cd/events/Fun&Games/venues?location=Blues%26Clues',
    )
  })

  test('can format an array of query parameters', () => {
    expect(route('events.venues.index', { event: 'test', guests: ['a', 'b', 'c'] })).toBe(
      'https://ziggy.dev/events/test/venues?guests[0]=a&guests[1]=b&guests[2]=c',
    )
  })

  test('can handle a parameter explicity set to `0`', () => {
    expect(route('posts.update', 0)).toBe('https://ziggy.dev/posts/0')
  })

  test('can handle an object parameter with a falsy value for the segment name', () => {
    expect(route('posts.show', { post: 0 })).toBe('https://ziggy.dev/posts/0')
  })

  test("can append 'extra' string/number parameter to query", () => {
    expect(route('posts.index', 'extra')).toBe('https://ziggy.dev/posts?extra=')
    expect(route('posts.index', [{ extra: 2 }])).toBe('https://ziggy.dev/posts?extra=2')
    expect(route('posts.index', 1)).toBe('https://ziggy.dev/posts?1=')
  })

  test("can append 'extra' elements in array of parameters to query", () => {
    expect(route('posts.show', [1, 2])).toBe('https://ziggy.dev/posts/1?2=')
    expect(route('posts.show', ['my-first-post', 'foo', 'bar'])).toBe('https://ziggy.dev/posts/my-first-post?foo=&bar=')
    expect(route('posts.show', ['my-first-post', 'foo', { bar: 'baz' }])).toBe(
      'https://ziggy.dev/posts/my-first-post?foo=&bar=baz',
    )
  })

  test("can automatically append object with only 'extra' parameters to query", () => {
    expect(route('hosting-contacts.index', { filter: { name: 'Dwyer' } })).toBe(
      'https://ziggy.dev/hosting-contacts?filter[name]=Dwyer',
    )
  })

  test("can append 'extra' object parameter to query", () => {
    expect(route('posts.show', { post: 2, filter: { name: 'Dwyer' } })).toBe('https://ziggy.dev/posts/2?filter[name]=Dwyer')
  })

  test('can generate a URL for a route with parameters inside individual segments', () => {
    expect(route('pages.requiredExtension', 'x')).toBe('https://ziggy.dev/strict-download/filex')
    expect(route('pages.requiredExtension', '.html')).toBe('https://ziggy.dev/strict-download/file.html')
    expect(route('pages.requiredExtension', { extension: '.pdf' })).toBe('https://ziggy.dev/strict-download/file.pdf')
  })

  test('can generate a URL for a route with optional parameters inside individual segments', () => {
    expect(route('pages.optionalExtension')).toBe('https://ziggy.dev/download/file')
    expect(route('pages.optionalExtension', '.html')).toBe('https://ziggy.dev/download/file.html')
    expect(route('pages.optionalExtension', { extension: '.pdf' })).toBe('https://ziggy.dev/download/file.pdf')
  })

  test('skip encoding slashes inside last parameter when explicitly allowed', () => {
    expect(route('slashes', ['one/two', 'three/four'])).toBe('https://ziggy.dev/slashes/one/two/three/four')
    expect(route('slashes', ['one/two', 'Fun&Games/venues'])).toBe('https://ziggy.dev/slashes/one/two/Fun&Games/venues')
    expect(route('slashes', ['one/two/three', 'Fun&Games/venues/outdoors'])).toBe(
      'https://ziggy.dev/slashes/one/two/three/Fun&Games/venues/outdoors',
    )
  })

  // https://github.com/tighten/ziggy/issues/751 (relative domain-route cases dropped: domain routes are always absolute)
  test('strip leading slash in first route param at root domain with domain parameter', () => {
    expect(route('catalog', '/p/test')).toBe('https://ziggy.dev/p/test')
    expect(route('catalog-path', '/p/test')).toBe('https://ziggy.dev/catalog//p/test')
    expect(route('catalog-domain', '/p/test')).toBe('https://catalog.ziggy.dev/p/test')
    expect(route('catalog-domain-param', ['me', '/p/test'])).toBe('https://me.ziggy.dev/p/test')
    expect(route('catalog-domain-param-path', ['me', '/p/test'])).toBe('https://me.ziggy.dev/catalog//p/test')
  })

  test('skip encoding some characters in route parameters', () => {
    // Laravel doesn't encode these characters in route parameters: / @ : ; , = + ! * | ? & # %
    for (const c of ['/', '@', ':', ';', ',', '=', '+', '!', '*', '|', '?', '&', '#', '%']) {
      expect(route('pages', `a${c}b`)).toBe(`https://ziggy.dev/a${c}b`)
    }
    // Laravel does encode '$', but encodeURI() doesn't
    expect(route('pages', 'a$b')).toBe('https://ziggy.dev/a%24b')
  })
})

describe('has()', () => {
  test('can check if given named route exists', () => {
    __register(Object.fromEntries(Object.entries(defaultZiggy.routes).map(([n, z]) => [n, compileBuilder(toDefinition(z))])))
    expect(runtimeRoute().has('posts.show')).toBe(true)
    expect(runtimeRoute().has('non.existing.route')).toBe(false)
  })
})
