# SportSphere Test Plan & Verification Matrix (32 Cases)

All core business rules are also automated via `node:test` in `src/domain/bookingRules.test.ts` and `server/app.test.ts`.

| Test Case | Description | Tasks | Expected Result | Actual Result |
| :--- | :--- | :--- | :--- | :--- |
| TC-01 | Public Home loads | Open `/` | Hero, 4 sports, classes preview, plans, Yangon hours visible | Pass |
| TC-02 | Customer registration | Submit `/register` with valid name, email, phone, 6+ char password | Account created with role `customer`, logged in | Pass |
| TC-03 | Duplicate email blocked | Register with existing `customer1@sportsphere.mm` | HTTP 409 conflict message shown | Pass |
| TC-04 | Valid login (Admin/Staff/Customer) | Sign in on `/login` | Redirects to role-appropriate portal, session cookie + CSRF issued | Pass |
| TC-05 | SQL injection attempt on login | Submit `' OR 1=1 --` in email/password | Blocked by parameterized PDO/SQLite prepared statement; HTTP 401 | Pass |
| TC-06 | Login rate limiting | Submit 5 wrong passwords for `customer9@sportsphere.mm` | 5th attempt locks account for 5 minutes (HTTP 429) | Pass |
| TC-07 | Customer accessing Admin URL | Navigate to `/admin` or call `/api/admin/users` as customer | Friendly 403 page / HTTP 403 Forbidden | Pass |
| TC-08 | Customer accessing Staff URL | Navigate to `/staff` as customer | Friendly 403 page | Pass |
| TC-09 | Unauthenticated booking blocked | `POST /api/bookings` without cookie | HTTP 401 Authentication required | Pass |
| TC-10 | CSRF token validation | `POST /api/bookings` without `x-csrf-token` header | HTTP 403 Invalid CSRF token | Pass |
| TC-11 | Availability grid sport filter | Select `badminton` and future date on `/customer/book` | Shows Badminton Court A & B with lime/grey/orange/hatched slots | Pass |
| TC-12 | Maintenance court blocked | View Basketball Court 2 in slot grid or attempt booking | Slots shown hatched (`Maint.`); booking returns HTTP 409 | Pass |
| TC-13 | Successful online booking | Select free slot and click Confirm Booking | Booking saved in DB transaction; slot turns orange (`Mine`) | Pass |
| TC-14 | Booking clash at same time | Attempt to book same court and overlapping hour | Blocked inside transaction (`BEGIN IMMEDIATE`), HTTP 409 | Pass |
| TC-15 | Back-to-back bookings allowed | Book 15:00–16:00 immediately after 14:00–15:00 on same court | Allowed (`end === nextStart` does not overlap), HTTP 201 | Pass |
| TC-16 | Booking in the past blocked | Submit booking with past date/time | Blocked with HTTP 400 | Pass |
| TC-17 | Customer cancels own booking (>2h) | Click Cancel on future booking >2h away | Status becomes `cancelled`, slot becomes free again | Pass |
| TC-18 | Customer cancellation cutoff (<2h) | Attempt to cancel booking <2h before start | Blocked with 2-hour cutoff policy error | Pass |
| TC-19 | Cancelling someone else's booking | Customer 4 calls `PATCH /api/bookings/{id}/cancel` on Customer 1 booking | Blocked with HTTP 403 | Pass |
| TC-20 | Membership discount maths (active) | Customer 1 (25% Annual plan) books 12,000 MMK/hr court | `base_price=12,000`, `discount_pct=25`, `total_price=9,000 MMK` | Pass |
| TC-21 | Expired membership gets no discount | Customer 4 (expired plan) books 12,000 MMK/hr court | `discount_pct=0`, `total_price=12,000 MMK` | Pass |
| TC-22 | Guest / non-member booking | Customer without any membership books a court | Booking succeeds at full price (0% discount) | Pass |
| TC-23 | Staff walk-in / phone booking | Staff creates booking for customer on `/staff/book` | Booking saved with `booking_source = walk_in/phone` | Pass |
| TC-24 | Staff check-in & payment mark | Staff clicks Check In / Mark Paid on Today's Schedule | Booking becomes `completed` + `paid` | Pass |
| TC-25 | Staff reschedule clash check | Reschedule booking onto occupied slot vs free slot | Occupied blocked (409); free slot succeeds (200) | Pass |
| TC-26 | Equipment issue & stock decrement | Issue 2x rackets on `/staff/equipment` | `available_qty` decrements by 2 inside transaction | Pass |
| TC-27 | Equipment return & stock restore | Click Mark Returned on active/overdue loan | Loan becomes `returned`; `available_qty` increments back | Pass |
| TC-28 | Class clashing with booking blocked | Staff schedules class on already-booked court/hour | Blocked by shared clash check, HTTP 409 | Pass |
| TC-29 | Full class enrolment blocked | Customer tries to enrol in full class (`4/4` places) | Blocked with HTTP 409 "Class is full" | Pass |
| TC-30 | Expiring memberships alert (14 days) | Open `/staff/classes` or `/admin/memberships` | Displays memberships expiring within next 14 days | Pass |
| TC-31 | Reports & SVG charts + CSV export | Open `/admin/reports`, switch Daily/Monthly/Yearly, click Export CSV | Displays KPIs, SVG charts, busiest hours, downloads valid CSV | Pass |
| TC-32 | Audit log records mutations | Open `/admin/audit` after bookings/updates | Shows actor, action, entity, details, and timestamp | Pass |
