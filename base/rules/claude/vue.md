---
paths:
  - '**/*.vue'
  - '**/composables/**/*.ts'
---

# Vue.js Coding Conventions

> ForgeKit coding standards for Vue.js. Applies to `.vue` files and `composables/`.

## Component Structure

- Use `<script setup>` with the Composition API for all new components; no Options API in new code
- Component file names: `PascalCase` matching the component name (`UserProfile.vue`)
- One component per file; extract sub-components when template exceeds ~100 lines or is reused
- Order: `<script setup>` → `<template>` → `<style scoped>`
- Props interface defined with `defineProps<Props>()` using a named TypeScript interface above the component
- Emits defined with `defineEmits<Emits>()` using a typed interface; never use string-array form

## Composables

- File: `use[Feature].ts` in a `composables/` directory (`useAuth.ts`, `useProductSearch.ts`)
- Return named objects (`{ state, actions }`) not positional arrays except when mirroring `ref`/`computed` semantics
- Composables encapsulate reactive state and side effects; keep them free of UI rendering concerns
- Extract shared logic into a composable rather than duplicating `watch`/`computed` across components
- Cleanup reactive effects in `onUnmounted` or via the return value of `watchEffect`

## Reactivity

- `ref()` for primitive values; `reactive()` for objects where deep reactivity is needed
- Never destructure a `reactive()` object at the top level — use `toRefs()` when destructuring is required
- `computed()` for derived state; never recompute in templates with inline expressions
- `watch` for side effects triggered by state change; `watchEffect` for immediate, dependency-auto-tracked effects
- `shallowRef` / `shallowReactive` for large data structures where deep reactivity is unnecessary

## Props and Events

- Explicitly type all props; never use `PropType<any>` — use precise types or `unknown` and narrow
- Mark required props with `required: true` or by omitting `default`; optional props must have a typed default
- Emit event names in `camelCase` in `defineEmits`; listen with `v-on:camelCase` or `@camelCase` in templates
- No two-way binding (`v-model`) on multiple props simultaneously — use named `v-model` bindings (Vue 3.4+)

## Template

- `v-if` / `v-else-if` / `v-else` for conditional rendering; never `v-if` + `v-show` on the same element
- `v-for` always with `:key` bound to a stable unique ID — never the loop index when the list may reorder
- `v-show` for elements that toggle frequently; `v-if` for conditional mounting
- No complex expressions in template — extract to a `computed` or composable
- `<component :is="...">` for dynamic components; wrap in `<Suspense>` if async

## State Management (Pinia)

- One store per domain (`useUserStore`, `useCartStore`) in `stores/`
- Define stores with `defineStore('id', () => { ... })` (Setup Stores syntax)
- Actions modify state; getters (computed) derive read-only views; state is the reactive source of truth
- Never mutate store state outside of actions
- Reset store state via a dedicated `$reset()` method or explicit action

## Routing (Vue Router)

- Define routes with typed `RouteRecordRaw`; use named routes for programmatic navigation
- Route guards in `router/guards/`; access per-route meta via `RouteMeta` augmentation
- Lazy-load route components: `component: () => import('./views/UserProfile.vue')`

## Testing

- Vitest + Vue Test Utils for unit/component tests
- `mount` for shallow integration; `shallowMount` for pure unit isolation
- Prefer testing from the user perspective: query by accessible role, label, or text
- Stub child components only when they have meaningful side effects (network, complex DOM)
- Test composables independently by calling them inside `withSetup` or a minimal wrapper component

## Patterns to Avoid

- `this` inside `<script setup>` — not available; use the returned bindings directly
- Mutating props directly — emit events to the parent instead
- `$parent` / `$root` access — tightly couples components; use provide/inject or a store
- Large template logic — move to `computed` or composables
- Options API in new components alongside Composition API — pick one per component
