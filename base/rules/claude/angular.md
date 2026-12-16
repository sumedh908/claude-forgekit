---
paths:
  - '**/*.component.ts'
  - '**/*.component.html'
  - '**/*.service.ts'
  - '**/*.pipe.ts'
  - '**/*.directive.ts'
  - '**/*.guard.ts'
  - '**/*.resolver.ts'
  - '**/*.interceptor.ts'
---

# Angular Coding Conventions

> ForgeKit coding standards for Angular. Applies to Angular component, service, pipe, directive, and guard files.

## Component Design

- Standalone components by default (`standalone: true`); NgModules only for third-party library wrappers or lazy-loaded feature boundaries
- Change detection: `ChangeDetectionStrategy.OnPush` on all components — required, not optional
- One component per file; file name: `kebab-case.component.ts` matching the selector `app-kebab-case`
- Inject dependencies via `inject()` function (Angular 14+) rather than constructor injection for new code
- Keep component classes thin: template logic only; delegate business logic to injectable services
- `@Input` with `required: true` for mandatory inputs; `transform` option for input coercion (Angular 16+)

## Signals (Angular 17+)

- Prefer `signal()`, `computed()`, and `effect()` over `BehaviorSubject` + `async` pipe for component-local state
- `input()` and `output()` signal-based API for new components replacing `@Input()`/`@Output()` decorators
- `effect()` for side effects that respond to signal changes; always clean up subscriptions created inside effects
- `toSignal()` to bridge Observables into signals at component boundaries; `toObservable()` for the reverse

## RxJS

- Use `async` pipe in templates to subscribe and auto-unsubscribe; never subscribe manually in components without `takeUntilDestroyed()`
- `takeUntilDestroyed()` (Angular 16+) for subscriptions in constructor/inject context; `DestroyRef` for manual teardown
- Pipeable operators only; no deprecated `do`, `switch`, `mergeMap` aliases
- `switchMap` for cancellable requests (search, navigation); `mergeMap` for fire-and-forget; `exhaustMap` for submit actions; `concatMap` for ordered sequential operations
- `catchError` on individual streams — never let an Observable error propagate to the top-level subscription
- `combineLatest` / `forkJoin` for composing multiple streams; document the emission semantics

## Services

- Injectable services with `providedIn: 'root'` for singletons; `providedIn: 'any'` for scoped instances
- Services hold application state, HTTP calls, and business logic — never components
- HttpClient for all HTTP; use interceptors for auth headers, error handling, and request logging
- Type all `HttpClient` responses explicitly; never rely on `any` response types
- Separate data-access services (`UserApiService`) from state services (`UserStateService`)

## Routing

- `loadComponent` and `loadChildren` for all lazy routes — no eagerly loaded feature routes
- Route guards as functional guards (`CanActivateFn`, `CanMatchFn`) not class-based guards in new code
- Typed route parameters via `withComponentInputBinding()` and `@Input()` / `input()` mapping
- Route resolvers for pre-loading data before navigation commits

## Templates

- Prefer new control flow (`@if`, `@for`, `@switch`) over `*ngIf`, `*ngFor`, `*ngSwitch` (Angular 17+)
- `@for` requires `track` expression bound to a stable unique identifier — never the loop `$index` for reorderable lists
- Interpolation (`{{ }}`) only for read display; use template variables (`#ref`) for DOM access
- No complex expressions in templates — move to `computed`, a signal, or a getter in the component class
- `aria-*` attributes for all interactive elements; prefer semantic HTML over ARIA overrides

## Testing

- Jest or Jasmine + Karma for unit tests; Playwright or Cypress for e2e
- `TestBed.configureTestingModule` for component tests; use `provideHttpClientTesting` for HTTP
- Prefer Angular Testing Library (`@testing-library/angular`) for component tests: query by role/label, not by CSS
- Stub services with Jasmine spies or Jest mocks; avoid `NO_ERRORS_SCHEMA` — it hides template errors
- `ComponentFixture.detectChanges()` after signal or input mutations in `OnPush` components

## Patterns to Avoid

- `ChangeDetectionStrategy.Default` in new components — forces full tree re-check on every event
- Direct DOM manipulation via `ElementRef.nativeElement` — use Angular CDK, Renderer2, or template variables
- `document` / `window` access inside services or components — use `DOCUMENT` injection token and `isPlatformBrowser()`
- Memory leaks from unmanaged subscriptions — always use `async` pipe or `takeUntilDestroyed()`
- Deep component nesting beyond 4 levels — extract feature modules and use router outlets
- `any` in template expressions and component inputs — type everything
