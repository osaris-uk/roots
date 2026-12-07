<script setup lang="ts">
import { current, route } from '@osaris-uk/roots'
import { computed } from 'vue'

const props = defineProps<{
    post: { id: number; slug: string; title: string }
    comment?: { id: number }
    tags: Array<{ name: string }>
    kind: 'show' | 'lyrics'
}>()

const commentUrl = computed(() => props.comment && route('posts.comments.show', { post: props.post, comment: props.comment }))
const tenant = route('tenant.dashboard', { account: 'acme' })
// Dynamic name: allowed only because `tracks.*` is in the `dynamic` allowlist.
const track = (id: number) => route(`tracks.${props.kind}`, { track: id })
const onThisPost = computed(() => route().current('posts.show', { post: props.post.slug }))
const here = computed(() => current())
</script>

<template>
    <h1>{{ post.title }}</h1>
    <a v-if="commentUrl" :href="commentUrl">Comment</a>
    <a v-for="tag in tags" :key="tag.name" :href="route('tags.show', tag)">#{{ tag.name }}</a>
    <a :href="tenant">Tenant</a>
    <a :href="track(1)">Track</a>
    <span v-if="onThisPost">{{ here }}</span>
    <a v-if="current('posts.*')" :href="route('posts.index', undefined, true)">All posts</a>
</template>
