---
paths:
  - '**/*.svelte'
  - '**/*.svelte.ts'
  - '**/*.svelte.js'
---

# Svelte Coding Conventions

> ForgeKit coding standards for Svelte / SvelteKit. Applies to `.svelte` files.

## Component Structure

- One component per `.svelte` file; file name: `PascalCase` (`UserCard.svelte`) for components, `+page.svelte` / `+layout.svelte` for SvelteKit routes
- Order: `<script>` (or `<script module>`) → `<template>` → `<style>`
- `lang="ts"` on `<script>` in all TypeScript projects — no untyped Svelte components
- Keep component templates under ~100 lines; extract reusable pieces into child components

## Reactivity (Svelte 5 / Runes)

- Svelte 5: use `$state()`, `$derived()`, `$effect()`, `$props()` runes for all reactive state
- Never use legacy `$:` reactive declarations or `store` subscriptions in Svelte 5 components
- `$derived()` for computed values; never recompute in the template
- `$effect()` for side effects; always return a cleanup function when registering event listeners or timers
- `$state.raw()` for large objects where fine-grained reactivity is unnecessary

## Svelte 4 (if still used)

- `$:` reactive declarations for derived values only — not for side effects (use `$: { sideEffect() }` sparingly with comments)
- Writeable stores (`writable`, `readable`, `derived`) for cross-component state; unsubscribe in `onDestroy`
- Use the `$storeName` shorthand in templates and `<script>` for auto-subscription

## Props

- Svelte 5: `const { prop1, prop2 = defaultValue }: Props = $props()` with a TypeScript interface
- Svelte 4: `export let prop: Type;` with explicit TypeScript type; always provide a default or document as required
- Never mutate props — emit events or use two-way binding only when explicitly designing for it

## Events and Bindings

- Svelte 5: `<button onclick={handler}>` — no `on:` directive; event delegation is built in
- Svelte 4: `on:event={handler}` for DOM events; `createEventDispatcher` only for custom component events
- `bind:value` for two-way form binding; use sparingly on non-form elements
- Forward events from wrapper components with `on:click` (Svelte 4) or pass event handler props (Svelte 5)

## SvelteKit Specifics

- Route data loaded in `+page.server.ts` (`load` function) for server-only fetches; `+page.ts` for universal loads
- Form actions in `+page.server.ts` for mutations; use `enhance` action for progressive enhancement without full page reloads
- `$page`, `$navigating`, `$updated` stores from `$app/stores` for router state
- Server-only secrets and database calls exclusively in `.server.ts` files — never in shared load functions
- `error()` and `redirect()` helpers from `@sveltejs/kit` for typed HTTP responses in load functions

## Testing

- Vitest for unit tests; `@testing-library/svelte` for component tests
- Mount components with `render()` from Testing Library; query by role, label, or text
- Svelte 5 components: use `mount()` from `svelte` in test environments where Testing Library support is incomplete
- Mock SvelteKit modules (`$app/stores`, `$app/navigation`) with `vi.mock()` in tests

## Patterns to Avoid

- Global mutable state in module-level `let` variables — use stores or runes
- `document.querySelector` inside components — use `bind:this` for element references
- Side effects directly in reactive declarations (`$:`) without cleanup
- Deeply nested slot composition — prefer component composition with props or context API
- Mixing Svelte 4 and Svelte 5 reactive patterns in the same file
