---
paths:
  - '**/*.tsx'
  - '**/*.jsx'
  - '**/components/**/*.ts'
  - '**/hooks/**/*.ts'
---

# React Coding Conventions

> ForgeKit coding standards for React. Applies to `.tsx`, `.jsx` files and component/hook directories.
> For Next.js-specific conventions (App Router, Server Components, data fetching), see `nextjs.md`.

## Component Design

- One component per file; file name matches component name in `PascalCase`
- Functional components only — no class components in new code
- Props interface named `[ComponentName]Props`, declared above the component
- No inline object or array literals in JSX props — they create new refs on every render
- Extract repeated JSX fragments (3+ lines, reused 2+ times) into a named component
- Page and feature files exceeding ~250 lines are a signal to split: extract form state and handlers into a `use[Feature]Form` custom hook; extract large JSX sections into named sub-components (`[Feature]SectionComponent` files in the same directory)

## Hooks

- `useEffect` dependency array must be exhaustive — no suppressed `exhaustive-deps` warnings
- Never mutate state directly; always call the setter
- No async function directly as the `useEffect` callback — wrap with an inner async function
- `useMemo` for expensive computations and stable object/array references passed to memoised children — never `useMemo` to wrap a primitive boolean, number, or string; the memoisation overhead exceeds any benefit and clutters the code
- `useCallback` for callbacks passed to memoised children
- Custom hooks: file named `use[Feature].ts`; return named objects, not positional tuples (except when cloning `useState` behaviour)

## Server State (React Query / TanStack Query)

- Define all query keys as typed constants in a central `query-keys.ts` file — never inline raw string arrays at call sites:
  ```ts
  export const QUERY_KEYS = {
    projects: ['projects'] as const,
    accounts: ['accounts'] as const,
  };
  ```
- After a mutation succeeds, invalidate the query key that corresponds to the resource that was mutated — a key mismatch silently leaves the list stale; verify the key passed to `invalidateQueries` matches a key returned by `useQuery`
- Do not call a broad-scope invalidation (e.g. accounts cache) when only a narrower resource changed (e.g. a project was created)
- `queryFn` must destructure and forward `{ signal }` into the underlying request (`queryFn: ({ signal }) => fetchThing({ ...args, signal })`) — omitting it, even against a mock fetch implementation, breaks cancellation once the mock is replaced with a real call

## State Management

- Local state (`useState`) for component-scoped data
- Lift state only as high as the nearest common ancestor that needs it
- No derived state in `useState` — compute from existing state in render or `useMemo`
- Avoid prop drilling beyond 2 levels; use context or a state store
- Any setter whose new value is derived from that state's current value (list add/remove, toggle, increment) must use the functional updater form — `setState((prev) => [...prev, item])`, never `setState([...state, item])` — otherwise two updates queued in the same batch both read the same stale snapshot and one is silently dropped

## Rendering and Performance

- Lists: always a stable, unique `key` prop — never array index when the list can reorder or filter
- No inline function definitions passed as props to memoised children — stabilise with `useCallback`
- Code-split heavy components and large libraries with `React.lazy` + `Suspense`
- No side effects in render — only in `useEffect` or event handlers
- A stateless, prop-only component explicitly documented or intended for list/group rendering (avatars, chips, table rows) should be wrapped in `React.memo` — the parent re-rendering (e.g. on a 1-second timer tick) otherwise reconciles every item in the list even when none of their props changed

## Prop Spreading

- When a component spreads `...rest` (or any rest-props object) onto a DOM node alongside computed attributes (`role`, `aria-*`, or `data-*` used as styling hooks), the computed attributes must be spread _after_ `rest` so they cannot be silently overridden by a caller — or `rest`'s type must omit those specific keys
- A component whose accessibility semantics depend on a prop (e.g. `role="img"` only when `name` is provided) needs a test asserting the computed value survives when the caller also passes an unrelated prop through `rest`

## Accessibility (required)

- Every `<img>` must have `alt` text (empty string `""` for purely decorative images)
- Interactive elements must have accessible labels: `aria-label` or visible text content
- Form `<input>` elements must be associated with a `<label>` via `htmlFor`
- All interactive elements must be keyboard-navigable — no mouse-only interactions

## Security

- No `dangerouslySetInnerHTML` with user-provided content
- Sanitize with DOMPurify or equivalent before any HTML injection
- Any exported prop type that extends `HTMLAttributes<T>` (or another DOM-attributes type) and spreads its rest props onto a real DOM node must explicitly `Omit<..., 'dangerouslySetInnerHTML'>` unless the component is specifically designed to accept raw HTML — closing this at the type level, not just by convention, is what keeps a future refactor (e.g. removing a `children` guard) from silently reopening the surface

## Cleanup

- `useEffect` must return a cleanup function when registering event listeners, subscriptions, or timers
- Fetch calls inside `useEffect` must handle component unmount: `AbortController` pattern or a `mounted` flag
