# Stack Detection

Standard fallback for detecting the project's tech stack when it is not declared in `CLAUDE.md` or a plan document. Run this only if the stack label is not already known.

```bash
if [ -f package.json ]; then \
 if grep -qE '"react"|"next"' package.json 2>/dev/null; then echo "STACK=react"; \
 elif grep -qE '"vue"|"nuxt"' package.json 2>/dev/null; then echo "STACK=vue"; \
 elif grep -q '"@angular/core"' package.json 2>/dev/null; then echo "STACK=angular"; \
 elif grep -q '"svelte"' package.json 2>/dev/null; then echo "STACK=svelte"; \
 elif grep -q '"typescript"' package.json 2>/dev/null || [ -f tsconfig.json ]; then echo "STACK=typescript"; \
 else echo "STACK=javascript"; fi; \
elif [ -f pyproject.toml ] || [ -f requirements.txt ] || [ -f setup.py ]; then echo "STACK=python"; \
elif [ -f go.mod ]; then echo "STACK=go"; \
elif [ -f Cargo.toml ]; then echo "STACK=rust"; \
elif [ -f pom.xml ] || [ -f build.gradle ] || [ -f build.gradle.kts ]; then echo "STACK=java"; \
elif ls *.csproj *.sln 2>/dev/null | head -1 | grep -q .; then echo "STACK=dotnet"; \
elif [ -f Gemfile ] || [ -f .ruby-version ]; then echo "STACK=ruby"; \
else echo "STACK=generic"; fi
```

After running, also determine:

- **Test runner** — from `package.json` scripts or config files (jest, vitest, pytest, go test, etc.)
- **DB layer** — from dependencies or config (prisma, typeorm, sequelize, sqlalchemy, gorm, etc.)
