# Design: clinic booking

## Summary

One TypeScript application with one PostgreSQL database. It serves the patient pages, the staff pages and the payment webhook, and runs the background work (reminders, refunds, payment checks) in the same process. Three developers without operations staff can run that, and the load is small: about 1.5 bookings per second at the first-year peak.

The database itself prevents double bookings, duplicate reminders and access to another clinic's patients. No screen or job has to remember those rules.

**First risk: SMS do not fit in 400 EUR per month.** 40 clinics × 200 appointments × 22 working days × 0.08 EUR is about **14,080 EUR per month**, and ten times that in year three. This design reads the 400 EUR as hosting only.

## Targets and assumptions

Marked *(A)* where assumed. Service prices, limits and versions could not be looked up for this design; check those marked *(check)* before choosing a vendor.

| Target | Value | What depends on it |
| --- | --- | --- |
| Bookings, year 1 | 8,000 a day; 2,667 in the peak 30 minutes = 1.5/s; bursts of 8/s *(A: 5×)* | One application, no queue product |
| Bookings, year 3 | 80,000 a day; 15/s; bursts of 75/s | Same structure, larger machines |
| Page requests | 10 per booking *(A)*: bursts of 80/s, later 750/s | No cache in the first version |
| Data | 2.1 million appointments in year 1, 21 million a year at 400 clinics; roughly 1 KB each *(A)* | One database, no partitions yet |
| Response time | 95% under 500 ms at peak, without the provider's payment page *(A)* | No provider call inside a transaction |
| Availability | 99.9% a month *(A)* | Two instances, standby database |
| Data loss / time to restore | 5 minutes / 1 hour *(A)* | Managed database with point-in-time recovery |

**Out of scope for now:** patient accounts, cancelling or moving by patients, bookings entered by staff, waiting lists, email, medical notes, payouts to clinics, several languages.

## Structure

```mermaid
flowchart LR
  subgraph Internet[Untrusted: internet]
    P[Patient browser]
    S[Staff browser]
  end
  subgraph Ext[Outside services]
    Pay[Payment provider]
    Sms[SMS provider]
  end
  subgraph EU[Trusted: one EU region]
    subgraph App[Application, two identical instances]
      W[Web: patient, staff, webhook]
      K[Background worker]
    end
    D[(PostgreSQL)]
  end
  P -->|public pages, secret link| W
  S -->|session + second factor| W
  P -->|card data only here| Pay
  Pay -->|signed webhook| W
  W -->|create checkout| Pay
  W --> D
  K --> D
  K -->|refund, status| Pay
  K -->|reminder| Sms
```

Only the application is deployed. Pages are rendered on the server, with little browser code. Inside, each module owns its tables, and others use only its public entry point. A lint rule that runs with `npm test` checks this.

| Module | Responsibility | Owns |
| --- | --- | --- |
| `clinics` | Clinics, staff, sign-in, access log | clinics, staff, sessions, access log |
| `booking` | Free slots, holds, booking, moving, cancelling, deletion of patient data | calendars, slots, appointments, patient details, deletion requests |
| `payments` | Checkout, payment results, refunds; the only code that knows the payment provider | payments, refunds, received webhook events |
| `reminders` | Which reminder is due, sending it once; the only code that knows the SMS provider | reminders |
| `jobs` | Claiming background work, retries, failed work | jobs |

A thin layer of use cases ("cancel appointment", "apply payment result") calls the modules and holds the transaction. Modules therefore do not call each other in circles.

**Main data rules**

- A clinic has calendars (a doctor or a room). Staff publish opening hours with a slot length, and the application creates the slots *(A)*. Slots of one calendar cannot overlap (database constraint).
- An appointment is `held`, `confirmed`, `cancelled` or `expired`. **A unique index allows one held or confirmed appointment per slot.**
- Patient details (name, phone, date of birth) are stored per booking *(A)*. Bookings are not merged by phone number, because numbers are unverified and families share them.
- Every table with clinic data carries the clinic, and foreign keys include it.
- Times are stored as instants and shown in the clinic's time zone. "24 hours" means elapsed hours on the server clock.

## Main flows

**Book and pay**

1. In one short transaction, the application releases an expired hold on that slot, checks that the slot is still offered, and inserts the appointment as `held` for 10 minutes together with its payment record. If two patients choose the same slot, the unique index refuses one, who sees "just taken" and the current free slots. A token in the form makes a double click return the same booking.
2. After the commit, the application creates a checkout at the provider, with the payment's own ID as idempotency key. On a timeout it repeats the call with the same key. If the provider stays down, the patient can try again until the hold ends.
3. The patient pays on the provider's page. The webhook is checked for its signature, stored once by event ID, and answered. The worker then marks the payment as paid and the appointment as `confirmed` in one transaction. The page the patient returns to shows "payment being checked" until then: **the browser's return proves nothing**.
4. **Lost webhook:** the worker asks the provider about payments that stay open for more than 5 minutes, until their result is final. Results may arrive twice or in the wrong order; a paid or refunded payment never goes back to an earlier state.
5. **Payment after the hold ended:** if the slot is still free, the appointment is confirmed. Otherwise the deposit is refunded in full and the page says so. The application also closes the checkout at the provider when the hold ends, which makes this rare *(check: shortest checkout lifetime)*.

**Move or cancel.** A move changes the slot of the appointment in one transaction. The same unique index protects the new slot, and the old one becomes free. A version number stops two staff members from overwriting each other. A cancellation frees the slot and, when the current start is more than 24 hours away, records the refund **in the same transaction**. The worker sends it with a fixed idempotency key. When the outcome is unknown, it asks for the status before it repeats, because providers may forget keys after a time *(check)*. One refund per payment is a unique constraint. A refund that keeps failing raises an alarm and is visible to staff.

**Remind.** Every minute the worker looks for confirmed appointments that start within 24 hours and have no reminder for their present time. Because it reads the appointments themselves, a move or cancellation leaves no old reminder behind.

1. It inserts the reminder as `sending`, unique per appointment and scheduled time, and commits. A second worker cannot claim it.
2. It sends the SMS with the reminder's ID as reference and stores the result.
3. A clear refusal (such as "too many requests") is retried. **After a timeout or crash it does not simply send again.** It asks the provider by reference, and repeats only if the provider confirms that it has no such message. If it cannot tell, the reminder stays `unknown` and staff see it. A few patients may get no SMS; nobody gets the same one twice.

After an outage, late reminders still go out until 2 hours before the start *(A)*. Bookings made less than 24 hours ahead get none *(A)*. If an appointment moves after its reminder, one new SMS gives the new time *(A)*, since the first is now wrong.

**Delete patient data.** The patient asks the clinic, or uses the secret link from the confirmation page. Staff check the identity, select all bookings of that person in their clinic, and delete. Upcoming appointments are cancelled first by the normal deposit rule. Name, phone, date of birth and link are erased in one transaction. Slot times and payment amounts remain, without the person. An outstanding refund continues, since it needs only the payment reference. Requests open for 21 days raise an alarm, as the legal limit is normally one month.

## Decisions

| Decision | Reason | Rejected | Price | Look again when |
| --- | --- | --- | --- | --- |
| One application, web and worker together | One team, 1.5 bookings/s, low budget | Services for patients and staff: both change the same appointments, so data would have two owners | A bad release affects both sides | Background work slows the pages: start the same code as a separate worker |
| Unique index prevents double booking | Holds under any number of instances | Check first, then write: two requests pass at once. Locks in Redis: another service, can be lost | Slots must exist as rows | Appointments need free lengths |
| Hold the slot before payment | Nobody pays for a slot already gone | Pay first, refund the loser | Unpaid holds block slots for 10 minutes | Many holds expire unpaid |
| Background work in PostgreSQL tables | Commits together with the booking; 8,000 SMS a day is little | Queue product: one more service, and it cannot share the transaction | Polling, own retry code | Work waits over 5 minutes at peak |
| Shared tables with row-level security per clinic | One schema to run for 400 clinics | Database per clinic: 400 migrations and backups | One clinic cannot be restored alone | A clinic needs isolation by contract |
| Rather no SMS than two | Requested | Repeat after every timeout | Rare missing reminders | The provider guarantees idempotent sending |
| Patients without accounts | Not requested; fewer personal data | Sign-in by SMS code: every sign-in costs an SMS | A lost link means calling the clinic | Patients should cancel themselves |

## Security and operations

- **Clinic separation:** the clinic comes from the staff session, never from the request. Each transaction sets it, and PostgreSQL row-level security refuses other rows. The application's database user neither owns the tables nor bypasses this. Jobs carry the clinic and set it the same way. Another clinic's ID answers "not found". Public pages read free slots only.
- **Staff sign-in:** password and authenticator app *(A, because of health data)*, sessions that can be revoked, limited attempts. The operator creates a clinic and its first administrator by command; administrators add and remove their staff.
- **Patient link:** long, random, stored only as a hash. It shows one booking and is kept out of logs and referrers.
- **Abuse:** at most 3 open holds per phone number, and a generous limit per network address, because many patients share one at 8:00.
- **Personal data:** a booking at a clinic is health data. The form has no free text. The SMS holds only clinic name and time. The payment provider gets a neutral reference. Card data never reaches the application. Logs contain IDs, never names, phones or webhook bodies. Views and changes by staff are recorded. Encryption in transit and at rest. Processor agreements with host and both providers.
- **Backups:** kept 14 days *(A)*. Deleted booking IDs are also written to storage outside the database and kept for 30 days; after a restore, those deletions are repeated before the application opens. After a restore, reminders and refunds are paused until compared with the providers, so that none goes out twice. Practise a restore before launch and every quarter.
- **Environments and releases:** local, staging with provider test modes, production. Instances are replaced one by one. Schema changes first add, and remove only in a later release, so the previous version can always return.
- **Alarms:** over 2% of bookings failing for 5 minutes; payments without a result for 15 minutes; refunds not done after 1 hour; reminders over 15 minutes late or `unknown`; SMS spending above the expected daily number. A request ID links logs, jobs and provider calls. The health check does not depend on the providers.
- **Hosting budget:** ceilings, not quotes *(check)*: database with standby 200 EUR, two small instances 80, logs, alarms and backups 60, reserve 60. If it does not fit, drop the standby first and accept about 99.5%. SMS and payment fees come on top and grow with each appointment.

**Without accounts.** `npm ci` also brings a real PostgreSQL as a development dependency *(check: package and platforms)*. An imitation is not enough, since the tests must show real concurrent bookings, row-level security and job claiming. `npm test` starts it, together with local HTTP stand-ins for both providers that can delay, fail, repeat and reorder, and sign webhooks with a test key. The clock can be set. `npm start` without configuration runs the same local setup with example data; in production mode it refuses to start when a secret is missing or a stand-in is configured.

**Kept possible for later:** a separate worker process, partitions by date, read replicas, payouts (payments already carry the clinic), and cancelling by patients through their link.

## Risks

| Risk | Mitigation |
| --- | --- |
| SMS cost is 35 times the stated budget | Settle who pays before launch; daily count and alarm; one switch per clinic |
| Collecting deposits for clinics on one account may be regulated | Legal advice before the first real payment |
| The SMS provider has no lookup by reference | Make it a selection criterion; otherwise timeouts stay `unknown` |
| Monday peak is sharper than assumed | Load test at 8 bookings/s, many for the same slot, before launch; add instances |
| A query runs without the clinic | It returns nothing; tests try each staff action across clinics |
| Provider outage at the peak | Timeouts, limited parallel calls; staff pages and existing bookings keep working |

## Open questions

1. **Does the 400 EUR include SMS?** Assumed no. If yes, SMS cannot go to every patient.
2. **Who receives the deposit?** Assumed one account of the operator, with settlement to clinics outside the system. Separate accounts per clinic would change onboarding and refunds.
3. **Is the deposit returned when the clinic itself cancels within 24 hours?** Assumed no, as written: the rule looks only at the time. Clinics will probably want an exception.
4. **Is a new SMS after a move welcome?** Assumed yes, once per new time.
5. **How long may data stay when nobody asks for deletion?** Assumed until asked. A fixed period is likely needed before launch; the privacy adviser decides, also on payment records.

## Delivery order

1. Thinnest path: one clinic, published slots, hold, payment through the stand-in, confirmation. Include the unique index and clinic separation from the start.
2. Hardest payment cases: lost, repeated and late results, and refunds.
3. Staff sign-in, calendar, move and cancel.
4. Reminders.
5. Deletion, access log, backups with a practised restore, alarms and load test. All of it comes before the first real patient.
