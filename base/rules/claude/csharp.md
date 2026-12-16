---
paths:
  - '**/*.cs'
  - '**/*.csx'
---

# C# Coding Conventions

> ForgeKit coding standards for C# / .NET. Applies to `.cs` files.

## Naming Conventions

- Classes, records, interfaces, enums, properties, methods, events: `PascalCase`
- Local variables and parameters: `camelCase`
- Private fields: `_camelCase` (underscore prefix)
- Constants (`const` and `static readonly`): `PascalCase`
- Interfaces: `I` prefix + `PascalCase` (`IUserRepository`, `IOrderService`)
- Async methods: suffix with `Async` (`GetUserAsync`, `SaveOrderAsync`)
- Boolean members: prefix with `Is`, `Has`, `Can`, or `Should` (`IsValid`, `HasPermission`)
- Test classes: suffix with `Tests` (`UserServiceTests`); test methods: `MethodName_Scenario_ExpectedResult`

## Code Style

- C# 10+ — use file-scoped namespaces, record types, pattern matching, and `global using` where appropriate
- `var` for local variable declarations when the type is obvious from the right-hand side; explicit types for primitive and ambiguous cases
- Expression-bodied members for single-expression getters, operators, and simple methods
- Object and collection initializers over multi-line assignment chains
- `string.IsNullOrWhiteSpace` over `== null || == ""`; null-coalescing (`??`, `??=`) for null fallbacks
- Prefer primary constructors (C# 12) for simple data-carrying classes and records
- `record` types for immutable DTOs and value objects; `record struct` for small stack-allocated values
- `sealed` on leaf classes that will never be subclassed — improves devirtualization

## Async / Await

- All I/O-bound operations must be async end-to-end; never `Task.Result` or `.Wait()` — causes deadlocks in ASP.NET contexts
- Always pass `CancellationToken` through the call chain to all async APIs that accept one
- `await` directly; never store a `Task` in a local variable unless you need `Task.WhenAll` / `Task.WhenAny`
- `ConfigureAwait(false)` in library code to avoid capturing the synchronization context
- `ValueTask<T>` for hot-path methods that frequently complete synchronously (cache hits, in-memory ops)

## Null Safety

- Enable `<Nullable>enable</Nullable>` in every project; treat warnings as errors in CI
- Never suppress `CS8601`–`CS8625` nullability warnings without a comment
- Use `!` (null-forgiving operator) only where null is provably impossible and document why
- Return `null` only from reference-type members explicitly typed as `T?`; otherwise use `Option<T>` patterns or throw

## Error Handling

- Catch specific exception types; never bare `catch (Exception)` without re-throwing or logging with context
- Custom domain exceptions inherit from `Exception`; include a message and an inner exception when wrapping
- Use `ILogger<T>` for all diagnostic output; never `Console.WriteLine` in production code
- Top-level handlers (middleware, `IExceptionHandler`) for cross-cutting HTTP error translation
- Never swallow exceptions with empty `catch {}` blocks

## Dependency Injection

- Constructor injection exclusively; no property or method injection for required dependencies
- Register services at the composition root (`Program.cs` / `Startup.cs`); never resolve manually from `IServiceProvider` inside domain logic
- Depend on interfaces; bind concrete types in DI registration, not in consuming code
- Scoped lifetime for services that hold per-request state (e.g. `DbContext`); singleton only for stateless or thread-safe services

## Testing

- xUnit with `[Fact]` and `[Theory]` + `[InlineData]` for parameterised tests
- FluentAssertions for readable assertions (`result.Should().Be(expected)`)
- Moq or NSubstitute for interface mocking
- `WebApplicationFactory<TProgram>` for integration tests against the real DI container and middleware pipeline
- Test method names: `MethodName_WhenCondition_ShouldExpectedResult`

## Patterns to Use

- CQRS with MediatR for separating reads from writes in complex domains
- `Result<T, TError>` pattern (ErrorOr, OneOf, or custom) for explicit error representation without exceptions on expected failures
- `IOptions<T>` for typed configuration binding; never read `IConfiguration` directly in business logic
- Extension methods on interfaces and common types to keep core classes small
- Cancellation token propagation from controller/handler down to the data access layer

## Patterns to Avoid

- `Thread.Sleep` and synchronous wrappers around async code (`Task.Run(...).Result`)
- Static mutable state; use DI-registered singletons instead
- God classes with more than one responsibility
- LINQ inside tight loops where it causes repeated allocation — materialise once with `.ToList()` / `.ToArray()`
- Returning `IEnumerable<T>` from repository methods when callers always iterate fully — return `List<T>` or `IReadOnlyList<T>`
- `dynamic` type except for COM interop or JSON deserialization edge cases
