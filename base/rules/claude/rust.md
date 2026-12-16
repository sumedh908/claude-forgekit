---
paths:
  - '**/*.rs'
---

# Rust Coding Conventions

> ForgeKit coding standards for Rust. Applies to `.rs` files.

## Naming Conventions

- Variables, functions, modules, and crates: `snake_case`
- Types, structs, enums, and traits: `PascalCase`
- Constants and statics: `SCREAMING_SNAKE_CASE`
- Lifetimes: short lowercase (`'a`, `'db`, `'ctx`)
- Boolean functions: prefix with `is_`, `has_`, `can_`, or `should_`
- Test functions: `test_function_name_scenario` (`test_parse_url_empty_input`)

## Code Style

- Edition: Rust 2021 or later
- `rustfmt` for all formatting; `clippy` for lints — both run in CI
- Max line length 100 characters
- `#[must_use]` on types and functions whose return value must not be discarded silently
- Prefer `impl Trait` in argument position over generic bounds for simple cases
- Use `#[derive(Debug, Clone, PartialEq)]` liberally on data types; add others as needed
- Never `#[allow(clippy::*)]` without a comment explaining the exception

## Ownership and Borrowing

- Prefer borrowing (`&T`) over cloning; clone only when ownership transfer is genuinely needed
- Use `Cow<'a, T>` when a function sometimes needs owned data and sometimes borrowed
- Return owned types from public APIs; accept borrows where feasible
- Avoid interior mutability (`RefCell`, `Cell`) except at clear architectural boundaries; document why
- `Arc<T>` for shared ownership across threads; `Rc<T>` only in single-threaded code

## Error Handling

- All fallible public functions return `Result<T, E>`; never `unwrap()` or `expect()` in library code
- Use `thiserror` for library error types; use `anyhow` for application-level error aggregation
- Propagate with `?`; add context with `.context("doing X")` (anyhow) or `.map_err(|e| MyError::from(e))`
- Custom error types implement `std::error::Error`, `Debug`, and `Display`
- `panic!` only for unrecoverable programming errors (violated invariants, impossible states) — document why
- Never ignore a `Result` with `let _ = ...` without a comment explaining why

## Concurrency

- Prefer `tokio` for async I/O; use `async`/`await` throughout the async call chain
- Never block in an async context — use `tokio::task::spawn_blocking` for CPU-bound or blocking I/O
- Share data across async tasks with `Arc<Mutex<T>>` or channels (`tokio::sync::mpsc`, `broadcast`)
- Use `tokio::select!` for racing futures; always handle the cancellation case
- `Send + Sync` bounds on public async functions that cross thread boundaries

## Testing

- `#[cfg(test)]` module in each source file for unit tests
- Integration tests in `tests/` at the crate root; one file per major feature
- Use `assert_eq!`, `assert_matches!`, `assert!(matches!(...))` for precise assertions
- `mockall` or hand-written trait fakes for mocking — never mock concrete structs
- Table-driven tests with a `cases: &[(&str, Input, Expected)]` slice and a loop + `assert_eq!`

## Patterns to Use

- Builder pattern for structs with 3+ optional fields; derive with `typed-builder` or manual `impl`
- `From`/`Into` for infallible conversions between types; `TryFrom`/`TryInto` for fallible
- `Iterator` adapters (`.map()`, `.filter()`, `.flat_map()`) over imperative loops
- `Option::map`, `Option::and_then`, `Option::unwrap_or_else` over nested `if let` chains
- Feature flags in `Cargo.toml` to gate optional dependencies; never `cfg(debug_assertions)` for logic

## Patterns to Avoid

- `unwrap()` or `expect()` in production paths — use `?` or proper error handling
- Unnecessary `clone()` — profile before adding clones for performance reasons
- `unsafe` without a `// SAFETY:` comment explaining the invariant being upheld
- Mutable global state (`static mut`) — use `once_cell::sync::Lazy<Mutex<T>>` instead
- `Box<dyn Error>` as a return type in library APIs — use a concrete error type
- Importing `*` from modules except in test files and preludes
