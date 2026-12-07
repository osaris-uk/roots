<script setup lang="ts">
defineProps<{ user?: { id: number; name: string } }>()
</script>

<template>
    <a :href="route('admin.dashboard')">Back</a>
    <a v-if="user" :href="route('admin.users.show', user)">{{ user.name }}</a>
    <span v-if="is('admin.users.*')">Users section</span>
</template>
