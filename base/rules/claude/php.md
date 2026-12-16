---
paths:
  - '**/*.php'
---

# PHP Coding Conventions

> ForgeKit coding standards for PHP. Applies to `.php` files.

## Naming Conventions

- Variables and functions: `camelCase`
- Classes, interfaces, traits, enums: `PascalCase`
- Constants: `SCREAMING_SNAKE_CASE`
- Files: one class per file; filename matches class name exactly (`UserRepository.php`)
- Interfaces: descriptive noun or adjective; no `I` prefix or `Interface` suffix (`UserRepository`, not `IUserRepository`)
- Abstract classes: `Abstract` prefix (`AbstractHandler`) only when it meaningfully communicates the role
- Test classes: suffix with `Test` (`UserServiceTest`)

## Code Style

- `declare(strict_types=1);` at the top of every file — non-negotiable
- PSR-12 formatting; enforce via `PHP CS Fixer` or `PHP_CodeSniffer` in CI
- PHP 8.1+ minimum: use enums, readonly properties, intersection types, `never` return type, first-class callable syntax
- Constructor property promotion for dependency-injected classes:
  ```php
  public function __construct(
      private readonly UserRepository $users,
      private readonly Logger $logger,
  ) {}
  ```
- Type declarations on all properties, function parameters, and return types — no exceptions
- `readonly` on DTO and value object properties; `readonly class` (PHP 8.2+) for fully immutable objects
- Trailing comma on the last item in multi-line arrays, function calls, and parameter lists
- `match` expression over `switch` when returning a value — it is exhaustive and returns a value

## Error Handling

- Never use `@` (error suppression operator) — fix the root cause
- Use typed exceptions; domain exceptions extend a project-specific `DomainException`
- Catch specific exception types; avoid `catch (\Exception $e)` or `catch (\Throwable $e)` without re-throwing
- Always log context before re-throwing: include operation, entity IDs, and original message
- `finally` blocks for cleanup that must run regardless of outcome

## Dependency Injection

- Constructor injection only; never `new` inside constructors or service methods for collaborators
- Bind to interfaces, not concrete classes, in the DI container
- Avoid service locator pattern (`$container->get(...)` inside business logic)
- Static methods and state only for pure utility functions (no I/O, no dependencies)

## Data Transfer Objects

- Use `readonly` classes or final value objects for DTOs
- No setter methods on DTOs; populate fully via constructor
- Named constructors (`static function fromRequest(Request $r): static`) over multiple constructors

## Testing

- PHPUnit for unit and integration tests
- Arrange-Act-Assert structure; one logical assertion per test (or group related assertions with `@group`)
- `@dataProvider` for parameterized tests
- Mock interfaces with PHPUnit Mocks or Mockery; never mock concrete classes
- Test method names: `test_it_returns_null_when_input_is_empty()` (snake_case with `test_` prefix)

## Patterns to Use

- Named arguments for functions with 3+ parameters or boolean flags: `array_slice(array: $items, offset: 2, length: 5, preserve_keys: true)`
- Nullsafe operator (`?->`) for chained optional calls
- `array_map()`, `array_filter()`, `array_reduce()` for collection transformations
- PHP `Fiber` for async/concurrent workloads (PHP 8.1+)

## Patterns to Avoid

- `eval()` — never
- `extract()` and `compact()` — implicit variable creation hinders static analysis
- `is_null()` — use `=== null` instead
- `empty()` — be explicit about what you are checking (`=== ''`, `=== []`, `=== 0`)
- Dynamic property creation (`$obj->newProp = 'value'` on an undeclared property)
- `global` variables inside functions
