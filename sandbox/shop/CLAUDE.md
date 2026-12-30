# Shop

Node HTTP service with PostgreSQL through `pg`. No ORM. `orders` has 40 million rows, indexed on `id` and `user_id`. All queries live in `src/*-repository.mjs`. Tests use `node:test` in `test/<name>.test.mjs`.
