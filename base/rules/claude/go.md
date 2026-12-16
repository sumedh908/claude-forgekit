---
paths:
  - '**/*.go'
---

# Go Coding Conventions

> ForgeKit coding standards for Go. Applies to `.go` files.

## Naming Conventions

- Unexported identifiers: short, lowercase (`r`, `cfg`, `srv`); longer names for larger scopes
- Exported identifiers: full descriptive `PascalCase` (`UserRepository`, `ParseConfig`)
- Interfaces: name by primary method + `er` suffix (`Reader`, `Handler`, `Stringer`, `UserFetcher`)
- Acronyms: preserve original casing (`URL`, `HTTP`, `ID` — not `Url`, `Http`, `Id`)
- Test functions: `TestFunctionName_scenario` (`TestParseURL_emptyInput`)
- Error variables: `Err` prefix for sentinel errors (`ErrNotFound`, `ErrTimeout`)
- Packages: short, lowercase, no underscores or plurals (`user`, `config`, `httputil`)

## Code Style

- `gofmt` and `goimports` — always run; no manual formatting discussions
- `go vet` and `staticcheck` in CI
- Short variable declarations (`:=`) in function bodies; `var` for package-level and zero-value initialization
- Named return values only when they significantly improve clarity in a `defer`-heavy function; always document them
- Avoid deep nesting: early returns over nested `if/else` blocks (guard clauses)
- Group imports: stdlib, then external, then internal (blank line separated)
- Constants: `const` block with `iota` for enumerations; `const` over `var` for unchanging values

## Error Handling

- Errors are values — return `(T, error)` from functions that can fail; never use `panic` for expected failures
- Wrap errors with context: `fmt.Errorf("loading user %d: %w", id, err)`
- Check errors with `errors.Is(err, ErrTarget)` and `errors.As(err, &target)` (not string matching)
- `panic` only for unrecoverable programming errors (index out of bounds caught in init, nil interface that must be non-nil); always document why
- Log errors at the boundary where you can add context; do not re-log at every level

## Concurrency

- `context.Context` as the first parameter of every function that does I/O or long-running work
- Pass context down, never store it in a struct
- Goroutines must always have a defined exit path; pair every `go func()` with a termination signal (channel close, `WaitGroup`, or `context.Cancel`)
- Prefer channels for coordination; `sync.Mutex` for protecting shared state
- `sync.WaitGroup` or `errgroup.Group` for fan-out goroutines
- Never share memory by communicating — share by communicating (use channels to pass ownership)

## Interfaces

- Define interfaces at the point of use (in the package that calls, not the package that implements)
- Keep interfaces small: 1–3 methods; large interfaces are a code smell
- Accept interfaces, return concrete types (for exported functions/methods)
- Embed interfaces in structs for composition, not inheritance

## Testing

- Table-driven tests with `[]struct{ name, input, expected }` and `t.Run(tc.name, ...)`
- Use `testify/assert` or `testify/require` for readable assertions; `require` for fatal failures
- Mock interfaces with `mockery` or hand-written fakes — never mock concrete types
- `_test.go` files in the same package for white-box tests; separate `_test` package for black-box

## Patterns to Use

- `defer` for cleanup (close, unlock, span.End()); register defers close to the resource acquisition
- Struct embedding for behaviour composition (not inheritance simulation)
- Functional options (`WithTimeout(d)`, `WithLogger(l)`) for optional config in constructors
- `sync.Once` for lazy singleton initialization

## Patterns to Avoid

- Named return values as a shortcut for shorter code — only when defer makes them necessary
- Global mutable state; use dependency injection instead
- Goroutine leaks — every goroutine launched must have a path to exit
- Ignoring errors with `_` assignments for error return values
- Importing packages solely for side effects without a `// Required for ...` comment
