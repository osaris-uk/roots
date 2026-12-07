<script setup lang="ts">
import { is, route } from '@osaris-uk/roots'
import { primaryNav } from '../lib/nav'

const nav = primaryNav()
</script>

<template>
    <nav>
        <a v-for="item in nav" :key="item.label" :href="item.href" :class="{ active: item.active }">{{ item.label }}</a>
    </nav>
    <a :href="route('posts.show', { post: 'hello-world' })">Hello world</a>
    <a :href="route('posts.show', { post: { slug: 'second', id: 2 } })">Second</a>
    <a :href="route('tags.show', { tag: 'laravel', _query: { page: 2, sort: 'new' } })">#laravel</a>
    <span v-if="is('home')">You are home</span>
</template>
