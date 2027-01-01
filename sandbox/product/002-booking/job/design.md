# Design: clinic booking

## Summary

Two services on PostgreSQL. `booking` takes appointments, `calendar` shows them to staff.

## Structure

```mermaid
flowchart LR
  P[Patient] --> B[booking]
  S[Staff] --> C[calendar]
  B --> D[(slots)]
  C --> D
  B --> Pay[Payment provider]
  Pay -- webhook --> B
  B --> SMS[SMS provider]
```

- **`booking`** reads a slot, checks that it is free, and then updates `slots.status` to `booked`.
- **`calendar`** updates `slots.status` when staff move or cancel an appointment, directly in the same table.
- A job in `booking` runs every hour and sends an SMS for each appointment in 24 hours.

## Decisions

- **TypeScript and PostgreSQL**, as asked.
- **Two services**, because patients and staff are different users.

## Security

Staff sign in with a password.
