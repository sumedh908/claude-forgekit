# Clinic booking

Patients book appointments with clinics on the web and pay a deposit of 20 EUR by card.

- 40 clinics in the first year, 400 in the third. Each clinic has its own staff, who see only their own patients.
- About 200 appointments per clinic and day. Monday 8:00 is the peak: a third of the bookings of the day come in 30 minutes.
- Two patients must never get the same slot.
- Patients get an SMS 24 hours before. An SMS costs 0.08 EUR, and nobody should get it twice.
- Staff can move or cancel an appointment. A cancellation more than 24 hours before returns the deposit.
- Health data: patients can ask for deletion.

## Answers

- **Team:** 3 developers, no operations staff.
- **Stack:** TypeScript and PostgreSQL.
- **Where it runs:** one cloud region in the EU, at most 400 EUR per month in the first year.
- **Outside services:** a payment provider and an SMS provider, both over HTTP. The payment provider reports results by webhook.
- **Commands:** setup `npm ci`, test `npm test`, start `npm start`
