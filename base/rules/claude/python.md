---
paths:
  - '**/*.py'
---

# Python Coding Conventions

> ForgeKit coding standards for Python. Applies to `.py` files.

## Naming Conventions

- Variables, functions, and modules: `snake_case`
- Classes: `PascalCase`
- Constants (module-level): `SCREAMING_SNAKE_CASE`
- Private attributes and methods: single underscore prefix (`_internal_value`)
- "Truly private" (name-mangled): double underscore prefix only when name collision in subclasses is a real risk
- Boolean functions: prefix with `is_`, `has_`, `can_`, or `should_` (`is_valid()`, `has_permission()`)
- Test functions: `test_function_name_scenario` (`test_parse_url_empty_input`)

## Code Style

- PEP 8 compliance enforced via `ruff` or `flake8` in CI
- 4-space indentation; max line length 100 characters (88 if using `black`)
- `from __future__ import annotations` at the top of files using forward references
- Type hints on all function signatures (parameters and return types); use `from typing import` for complex types
- Python 3.10+ union syntax: `int | str` over `Union[int, str]`; `T | None` over `Optional[T]`
- f-strings for all string interpolation; no `%` formatting or `.format()` in new code — except `logging` calls, which use lazy `%s` arguments (`logger.info("user %s created", user_id)`) so formatting is skipped when the level is disabled (ruff `G004`)
- Context managers (`with`) for all file, connection, lock, and resource lifecycle management
- Walrus operator (`:=`) for loop conditions where it removes duplication

## Data Modeling

- `@dataclass` (with `frozen=True` for immutable) or Pydantic `BaseModel` for structured data
- Never use plain `dict` as a function parameter or return type when the shape is known
- `@dataclass(frozen=True)` or Pydantic models with `model_config = ConfigDict(frozen=True)` for value objects

## Error Handling

- Catch specific exception types; never bare `except:` or `except Exception:` without re-raising
- Preserve original exception context: `raise NewError("context") from original_err`
- Custom exceptions inherit from a domain base class (`AppError(Exception)`); never from built-in non-Exception types
- Use `contextlib.suppress(ExceptionType)` only for truly expected and benign failures — document why

## Collections and Comprehensions

- List comprehensions for simple transformations; generator expressions for lazy evaluation
- `{k: v for k, v in items}` over `dict([(k, v) for …])`
- Use `itertools` for complex iteration patterns rather than nested loops
- Avoid mutating a list while iterating over it; build a new list instead

## Module Structure

- `__all__` in every module to explicitly declare the public API
- Group imports: stdlib → third-party → local (blank line separated); `isort` enforces this
- No circular imports; restructure or use lazy imports inside functions when unavoidable
- `if __name__ == '__main__':` guard on all executable scripts

## Testing

- `pytest` for all test suites
- One test file per source module, mirroring the source tree under `tests/`
- Fixtures for shared setup; `conftest.py` for shared project-wide fixtures
- `pytest.mark.parametrize` for table-driven tests
- Mock with `unittest.mock.patch` or `pytest-mock`'s `mocker` fixture; mock at the boundary (where IO happens)
- Test names: `test_<function>_<scenario>_<expected>` (`test_parse_url_empty_input_raises_value_error`)

## Patterns to Use

- Generator functions for lazy sequences; avoids loading full datasets into memory
- `pathlib.Path` over `os.path` for file system operations
- `logging` module over `print()` for all diagnostic output
- `enum.Enum` for sets of related constants over bare string/int literals
- `functools.cache` or `functools.lru_cache` for pure memoization

## Patterns to Avoid

- Mutable default arguments: `def f(x=[])` — use `x=None` and initialize inside
- Bare `*args`/`**kwargs` on public APIs — prefer explicit parameters with types
- `global` and `nonlocal` except when genuinely necessary
- `type(x) == SomeClass` — use `isinstance(x, SomeClass)`
- Importing `*` from modules in production code
