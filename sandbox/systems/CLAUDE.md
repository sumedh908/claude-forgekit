# Parcel platform

pnpm monorepo. `apps/` are deployed on their own, `services/` run as containers, `workers/` read RabbitMQ, `functions/` run on AWS Lambda. All use one PostgreSQL server (100 connections). Peak: 60 orders per second, 800 exports per minute at the end of the month.
