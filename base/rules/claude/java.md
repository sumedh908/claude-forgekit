---
paths:
  - '**/*.java'
---

# Java Coding Conventions

> ForgeKit coding standards for Java. Applies to `.java` files.

## Naming Conventions

- Classes and interfaces: `PascalCase`
- Methods and variables: `camelCase`
- Constants (`static final`): `SCREAMING_SNAKE_CASE`
- Packages: all lowercase, reverse-domain format (`com.example.service`)
- Boolean methods: prefix with `is`, `has`, `can`, or `should` (`isValid()`, `hasPermission()`)
- Interfaces: noun or adjective describing capability (`Serializable`, `UserRepository`); avoid `I` prefix
- Test classes: suffix with `Test` or `IT` (`UserServiceTest`, `OrderRepositoryIT`)

## Code Style

- Java 17+ — prefer records for immutable data carriers, sealed interfaces for closed type hierarchies, pattern matching for `instanceof`
- `final` on local variables and parameters by default — signals immutability intent
- `var` for local variables when the type is obvious from the right-hand side; never for ambiguous types
- Immutability by default: `List.of()`, `Map.of()`, `Set.of()` over mutable collections when the collection won't change
- Use `Optional<T>` as method return type when the absence of a value is an expected outcome — never return `null` from public methods
- Stream API for collection transformations: `.filter()`, `.map()`, `.collect()` over imperative loops
- Text blocks for multi-line strings (SQL, JSON, HTML templates)
- Try-with-resources for every `AutoCloseable` (connections, streams, readers, writers)

## Error Handling

- Catch specific exception types — never `catch (Exception e)` or `catch (Throwable t)` unless re-throwing or at a top-level handler
- Checked exceptions for recoverable conditions; unchecked (`RuntimeException`) for programming errors
- Always log meaningful context before re-throwing or wrapping: include operation name and key identifiers
- Never swallow exceptions with empty `catch` blocks; at minimum, log with `logger.warn()`
- Custom domain exceptions should extend `RuntimeException` and include a message and optional `cause`

## Dependency Injection

- Constructor injection over field injection (`@Autowired` on fields is discouraged)
- Mark constructor-injected fields `final`
- Avoid `@Autowired` on constructors when there is only one (Spring infers it)
- Depend on interfaces, not concrete implementations

## Testing

- Unit tests with JUnit 5; use `@DisplayName` for readable test names
- Mockito for mocking collaborators; `@ExtendWith(MockitoExtension.class)` over `@RunWith`
- Assertion style: AssertJ (`assertThat(result).isEqualTo(expected)`) for fluent, readable assertions
- Integration tests (`@SpringBootTest`) for end-to-end flows only — not for unit logic
- Test method names: `should_returnEmpty_when_inputIsNull` or `givenX_whenY_thenZ`

## Patterns to Use

- Builder pattern for objects with 4+ optional fields; use Lombok `@Builder` or manual
- Factory methods (`User.of(...)`, `Result.success(...)`) over complex constructors
- `Map.getOrDefault()`, `computeIfAbsent()`, `getOrDefault()` over manual null checks on maps
- `Objects.requireNonNull(param, "param must not be null")` for parameter validation in public methods

## Patterns to Avoid

- `null` returns from public methods — use `Optional<T>` or throw
- Mutable static state
- `instanceof` checks in polymorphic code — use pattern matching or virtual dispatch
- String concatenation in loops — use `StringBuilder`
- Checked exceptions in functional interfaces (lambdas/streams) — wrap in unchecked
- Raw types (`List` instead of `List<String>`)
