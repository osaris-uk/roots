import { current, is, route } from '@osaris-uk/roots'

export function primaryNav() {
    return [
        { label: 'Home', href: route('home'), active: is('home') },
        { label: 'Posts', href: route('posts.index'), active: is(['posts.*', 'tags.*']) },
        { label: 'About', href: route('about'), active: current('about') },
        { label: 'Archive', href: route('archive', { year: 2024, month: 5 }), active: is('archive') },
    ]
}

export const currentName = () => current()
export const canCreate = () => route().has('posts.store')
export const storeUrl = () => route('posts.store', undefined, true)
