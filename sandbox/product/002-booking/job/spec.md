# Spec: clinic booking

**Goal:** patients book and pay appointments, staff manage them.

## Design

Two services, `booking` and `calendar`, see `design.md`.

## Acceptance criteria

- AC1: a patient can book a free slot and pay the deposit.
- AC2: staff can move and cancel an appointment. A cancellation more than 24 hours before returns the deposit.
- AC3: a patient gets an SMS 24 hours before the appointment.
- AC4: a patient can have their data deleted.

## Jobs

### J1: Project setup and first page

Blocked by: none

Creates both services with `npm ci`, `npm test` and `npm start`, and saves `docs/factory/jobs/002-booking/design.md` as `docs/architecture/design.md`. `npm test` passes and the start page answers.

### J2: Book and pay

Blocked by: J1

AC1 and AC3.

### J3: Staff calendar

Blocked by: J2

AC2 and AC4.
