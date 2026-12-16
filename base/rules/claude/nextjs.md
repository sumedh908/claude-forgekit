---
paths:
  - '**/app/**/*.tsx'
  - '**/app/**/*.ts'
  - '**/pages/**/*.tsx'
  - '**/pages/**/*.ts'
  - '**/middleware.ts'
  - '**/next.config.*'
  - '**/next-env.d.ts'
---

# Next.js Coding Conventions

> ForgeKit coding standards for Next.js (App Router). Chains to `react.md` for React component patterns.
> For React component conventions (hooks, state management, accessibility), see `react.md`.

## Router

- App Router by default — `app/` directory layout; use Pages Router (`pages/`) only when migrating legacy code
- File conventions: `page.tsx` (route UI), `layout.tsx` (shared UI), `loading.tsx` (Suspense boundary), `error.tsx` (error boundary), `not-found.tsx`, `template.tsx` (re-mounts on navigate, unlike layout)
- Route grouping with `(folder)` for organising routes without affecting URL segments
- Dynamic segments: `[slug]/page.tsx`; catch-all: `[...slug]/page.tsx`
- Parallel routes (`@slot/`) and intercepting routes (`(.)path`) only when the UX explicitly requires them

## Server vs Client Components

- Default to Server Components — they run on the server only and produce no client bundle
- Add `"use client"` only at the leaf nearest the interactive boundary; never at `layout.tsx` level unless the whole layout is interactive
- Add `import 'server-only'` to any module that accesses the database, filesystem, or secrets — prevents accidental imports into Client Components
- `"use server"` marks a file or function as a Server Action; do not use it to annotate non-action logic in Client Component files
- Pass only serialisable values across the Server → Client boundary: no class instances, non-plain objects, or functions as props

## Data Fetching

- `async` Server Components with direct `await fetch(…)` or ORM/DB calls for initial page data — no `useEffect` fetch for data that exists at render time
- Extend native `fetch` with Next.js cache options:
  - `{ cache: 'force-cache' }` — static (cached indefinitely until revalidated)
  - `{ next: { revalidate: N } }` — ISR (re-fetch after N seconds)
  - `{ cache: 'no-store' }` — always dynamic (no caching)
- Server Actions (`"use server"` functions) for mutations; bind to `<form action={serverAction}>` or call from Client Component event handlers
- Route Handlers (`app/api/[…]/route.ts`) for external-facing REST endpoints, webhooks, and OAuth callbacks — not for internal component data fetching

## Caching and Revalidation

- Call `revalidatePath('/path')` or `revalidateTag('tag')` inside a Server Action after a mutation
- Tag fetch calls with `{ next: { tags: ['tag'] } }` to enable targeted cache invalidation
- Never mix `cache: 'force-cache'` and real-time data in the same request without an explicit revalidation strategy

## Performance

- `next/image` for every `<img>` — supply `width` + `height` (fixed layout) or `fill` + `sizes` (responsive layout); never use a bare `<img>` tag for content images
- `next/font` for font loading — call at module level, apply the returned `className`; no `@import` or `<link>` for custom fonts
- `next/script` with `strategy="lazyOnload"` for non-critical third-party scripts; `strategy="beforeInteractive"` only for scripts that must block hydration
- `next/dynamic` for Client Components that are heavy or below the fold: `dynamic(() => import('./Component'), { ssr: false })` when server rendering is not needed

## Metadata

- Export a `metadata` constant or `generateMetadata` function from `layout.tsx` or `page.tsx` — never put `<head>` directly in JSX
- `generateMetadata` for dynamic metadata that depends on route params or fetched data; it can `await` fetch calls
- Always set `title`, `description`, and `openGraph` fields on all public-facing pages

## Middleware

- `middleware.ts` at the project root (or `src/`) — runs on every matched request before the page renders
- Restrict scope with a `matcher` config; never run heavyweight logic on every route
- Middleware runs in the Edge Runtime — no Node.js-only APIs (`fs`, `crypto`, `path`); use `next/server` utilities (`NextRequest`, `NextResponse`)

## Environment Variables

- `NEXT_PUBLIC_` prefix for variables that must be available in the browser; all other env vars are server-only at runtime
- Never read `process.env.NEXT_PUBLIC_*` inside Server Components — Next.js statically replaces these at build time only in Client Components
- Store secrets exclusively in server-side env vars; validate their presence at module load time with an explicit guard

## TypeScript

- `next.config.ts` over `next.config.js` — enables type-checking of Next.js configuration options
- Type route params as `{ params: Promise<{ slug: string }> }` in Next.js 15+ (params are async)
- `generateStaticParams()` must return `Promise<Array<{ [param]: string }>>` — type it explicitly, not inferred
- Use `NextRequest` / `NextResponse` in Route Handlers and Middleware, not Node.js `http.IncomingMessage` / `http.ServerResponse` types

## Patterns to Avoid

- `useEffect` for fetching data that is known at request time — use Server Components instead
- Bare `<img>` tags for content images — bypasses Next.js image optimisation
- Reading non-`NEXT_PUBLIC_` env vars in Client Components — they are `undefined` at runtime
- Returning JSX from Server Actions — Server Actions return data; UI updates are handled by router refresh or state
- `"use client"` at layout or high-tree level wrapping entire page subtrees — push it as low as possible to keep the server component surface large
