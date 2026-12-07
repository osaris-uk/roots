import { ZiggyVue } from 'ziggy-js'
import { Ziggy } from 'virtual:ziggy-config'
import { current, is, route } from './ziggy-shim.js'

export const Roots = {
  install(app) {
    app.use(ZiggyVue, Ziggy)
    Object.assign(app.config.globalProperties, { route, is, current })
  },
}
