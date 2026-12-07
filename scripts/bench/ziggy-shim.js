// Ziggy stand-in for the benchmark: same call sites, stock ziggy-js + the full Ziggy route config.
import { route as ziggy } from 'ziggy-js'
import { Ziggy } from 'virtual:ziggy-config'

const router = () => ziggy(undefined, undefined, undefined, Ziggy)

export const route = (name, params, absolute) =>
  name === undefined ? router() : ziggy(name, params, absolute ?? false, Ziggy)
export const is = (pattern, params) => [pattern].flat().some((p) => router().current(p, params))
export const current = (pattern, params) => (pattern === undefined ? router().current() : is(pattern, params))
export const configure = () => {}
