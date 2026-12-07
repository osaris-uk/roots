<script setup lang="ts">
defineProps<{ posts: Array<{ id: number; slug: string; title: string }> }>()
</script>

<!-- No import: `route` and `is` come from the Roots Vue plugin (template globals). -->
<template>
    <ul>
        <li v-for="post in posts" :key="post.id">
            <a :href="route('posts.show', post)">{{ post.title }}</a>
            <a :href="route('posts.show', { post })">{{ post.title }} (object)</a>
        </li>
    </ul>
    <a :class="{ active: is('posts.index') }" :href="route('archive', { year: 2023 })">2023</a>
    <a :href="route('archive', [2022, 12])">Dec 2022</a>
</template>
