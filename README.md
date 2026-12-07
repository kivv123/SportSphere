# SportSphere — Integrated Sports Complex Management System

SportSphere is a full-stack web application built for a multi-sport complex in Bahan Township, Yangon, Myanmar. It manages court availability, clash-safe reservations, optional memberships with automatic discounts, equipment loans, coached group classes, staff reception workflows, and management analytics in Myanmar Kyat (MMK).

## Tech Stack
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, custom inline SVG sport icons & SVG analytics charts
- **Backend**: Node.js 22 + Express 4 (`server.ts`, `server/app.ts`)
- **Database**: Embedded SQLite (`node:sqlite` `DatabaseSync`) with atomic `BEGIN IMMEDIATE` transactions, foreign keys, and WAL mode (`sportsphere.db`), plus MySQL/MariaDB DDL & seed scripts in `database/schema.sql` and `database/seed.sql`

## Default Demo Accounts (Seeded Automatically)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@sportsphere.mm` | `Admin@123` |
| **Staff 1** | `staff1@sportsphere.mm` | `Staff@123` |
| **Staff 2** | `staff2@sportsphere.mm` | `Staff@123` |
| **Customer 1 (Active 25% Annual Plan)** | `customer1@sportsphere.mm` | `Customer@123` |
| **Customer 2 (Expiring in 5 days)** | `customer2@sportsphere.mm` | `Customer@123` |
| **Customer 4 (Expired Plan — 0% Discount)** | `customer4@sportsphere.mm` | `Customer@123` |

## Folder Map
- `server.ts` — Express + Vite full-stack entry point on port 3000
- `server/app.ts` — All REST API endpoints, RBAC guards, CSRF validation, rate limiting, and atomic booking/class/equipment transactions
- `server/db.ts` — Relational schema initialization (12 tables) & audit log helper
- `server/seed.ts` — Deterministic Yangon seed data (18 users, 8 courts, 3 plans, 20 equipment items, 6 classes, ~125 bookings over 12 months)
- `server/security.ts` — Salted `scrypt` password hashing, HttpOnly cookie helpers, CSV formula-safe escaping
- `src/domain/bookingRules.ts` — Pure domain logic (overlap math, 2h cancellation cutoff, membership discount calculation, MMK formatting)
- `src/pages/` — Public home, Courts, Classes, Auth, Customer Portal, Staff Portal, Admin Portal, and 403/404 Error pages
- `database/schema.sql` & `database/seed.sql` — MySQL/MariaDB reference DDL & seed data
- `tests/test-cases.md` — 32-case verification matrix

## Running & Testing
```bash
# Start full-stack dev server on http://localhost:3000
npm run dev

# Run pure domain unit tests
npx --yes tsx --test src/domain/bookingRules.test.ts

# Run API security, clash-prevention, and integration tests
npx --yes tsx --test server/app.test.ts

# Type-check & production build
npm run lint
npm run build
```
