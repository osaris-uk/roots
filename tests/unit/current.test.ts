/**
 * current() / is() against server-provided state. Pattern cases ported from
 * Ziggy's test suite (https://github.com/tighten/ziggy, MIT, Tighten Co.), with
 * the current route supplied as state instead of matched from window.location.
 * Every pattern is checked twice: the runtime glob, and the build-time compiled
 * form the plugin emits for literal patterns.
 */
import { describe, expect, test } from 'vitest'
import { configure, current, is, route, t } from '../../src/runtime'
import { compilePatterns } from '../../src/vite/codegen'

const at = (name: string | null, params: Record<string, unknown> = {}, defaults: Record<string, unknown> = {}) =>
  configure({ route: { name, params }, defaults })

// eslint-disable-next-line no-new-func
const compiled = (patterns: string | string[], params?: unknown) => t(new Function(`return ${compilePatterns([patterns].flat())}`)(), params)

function check(pattern: string | string[], expected: boolean, params?: unknown) {
  expect(is(pattern, params), `is(${JSON.stringify(pattern)})`).toBe(expected)
  expect(compiled(pattern, params), `compiled ${JSON.stringify(pattern)}`).toBe(expected)
  expect(current(pattern as string, params)).toBe(expected)
  expect(route().current(pattern as string, params)).toBe(expected)
}

describe('current()', () => {
  test('returns the current route name', () => {
    at('events.venues.show', { event: '1', venue: '2' })
    expect(current()).toBe('events.venues.show')
    expect(route().current()).toBe('events.venues.show')
  })

  test('returns undefined on an unnamed route / 404', () => {
    at(null)
    expect(current()).toBeUndefined()
    configure({})
    expect(current()).toBeUndefined()
    expect(is('*')).toBe(false)
  })

  test('can check the current route name against a pattern', () => {
    at('events.venues.show', { event: '1', venue: '2' })
    check('events.venues.show', true)
    check('events.venues.*', true)
    check('events.*.show', true)
    check('*.venues.show', true)
    check('events.*', true)
    check('*', true)

    check('events.venues.index', false)
    check('events.users.*', false)
    check('*.users.show', false)
    check('events', false)
    check('show', false)

    at('hosting-contacts.index')
    check('hosting-contacts.index', true)
    check('*.index', true)
    // https://github.com/tighten/ziggy/pull/296
    check('hosting.*', false)
  })

  test('any-of arrays', () => {
    at('drafts.edit')
    check(['posts.*', 'drafts.*'], true)
    check(['posts.*', 'drafts.show'], false)
  })

  test('can check the current route with parameters', () => {
    at('events.venues.show', { event: '1', venue: '2' })
    check('events.venues.show', true, { event: 1, venue: 2 })
    check('events.venues.show', true, [1, 2])
    check('events.venues.show', true, [1, { id: 2, name: 'Grand Canyon' }])
    check('events.venues.show', true, { event: 1 })
    check('events.venues.show', true, { venue: 2 })
    check('events.venues.show', true, [1])
    check('events.venues.show', true, {})
    check('events.venues.show', true, null)

    check('events.venues.show', false, { event: 4, venue: 2 })
    check('events.venues.show', false, { event: null })
    check('events.venues.show', false, [1, 6])
    check('events.venues.show', false, [{ id: 1 }, { id: 4, name: 'Great Pyramids' }])
    check('events.venues.show', false, { event: 4 })
    check('events.venues.show', false, { venue: 4 })
    check('events.venues.show', false, [5])
  })

  test('positional params skip URL::defaults()', () => {
    at('translate.posts.show', { locale: 'en', post: 'hello' }, { locale: 'en' })
    check('translate.posts.show', true, ['hello'])
    check('translate.posts.show', true, { locale: 'en', post: 'hello' })
  })

  test('can check the current route with parameters with incorrect parameter names', () => {
    at('events.venues.show', { event: '1', venue: '2' })
    check('events.venues.show', false, { eventz: 2 })
  })

  test('matches route name with multiple periods', () => {
    at('events.venues.index')
    check('events.venues-index', false)
    check('events.venues.index', true)
    at('events.venues-index')
    check('events.venues-index', true)
    check('events.venues.index', false)
  })

  test('matches route name with multiple periods and wildcards', () => {
    at('events.venues-index')
    check('events.venues-index', true)
    check('events.venues.*', false)
  })

  test('treats regex special characters in names literally', () => {
    at('regex.special+chars$')
    check('regex.special+chars$', true)
    check('regex.*+chars$', true)
    check('regex.special.chars', false)
  })
})
