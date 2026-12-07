<script setup lang="ts">
import { route } from '@osaris-uk/roots'
</script>

<template>
    <h1>Admin</h1>
    <a :href="route('admin.users.index')">Users</a>
    <a :href="route('admin.users.show', { user: 1 })">User 1</a>
</template>
