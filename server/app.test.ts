import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from './db';
import { seedDatabaseIfEmpty } from './seed';
import { createApp } from './app';

function startTestServer() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDatabaseIfEmpty(db);
  const app = createApp(db);
  const server = http.createServer(app);
  return new Promise<{ server: http.Server; baseUrl: string; db: DatabaseSync }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, db });
    });
  });
}

async function loginAs(baseUrl: string, email: string, password: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  const data = (await res.json()) as {
    user?: { id: number; role: string };
    csrfToken?: string;
    sessionToken?: string;
    error?: string;
  };
  return { status: res.status, cookie, data };
}

function futureDateStr(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

test('SportSphere API end-to-end security, clash prevention, discounts, equipment, and classes', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  // 1. Customer login + Bearer token auth (no cookie) + RBAC check on admin endpoint
  const custLogin = await loginAs(baseUrl, 'customer1@sportsphere.mm', 'Customer@123');
  assert.equal(custLogin.status, 200);
  assert.equal(custLogin.data.user?.role, 'customer');
  assert.ok(custLogin.data.csrfToken);
  assert.ok(custLogin.data.sessionToken);

  const bearerBookingsRes = await fetch(`${baseUrl}/api/bookings`, {
    headers: { Authorization: `Bearer ${custLogin.data.sessionToken!}` },
  });
  assert.equal(bearerBookingsRes.status, 200);

  const classesRes = await fetch(`${baseUrl}/api/classes`, {
    headers: { Authorization: `Bearer ${custLogin.data.sessionToken!}` },
  });
  assert.equal(classesRes.status, 200);
  const classesJson = (await classesRes.json()) as { classes: Array<{ id: number; title: string }> };
  assert.ok(classesJson.classes.length >= 5);

  const adminAttempt = await fetch(`${baseUrl}/api/admin/users`, {
    headers: { Cookie: custLogin.cookie },
  });
  assert.equal(adminAttempt.status, 403);

  // 2. Customer booking with active 25% Annual membership discount on Court 1 (12,000 MMK/hr) -> 9,000 MMK
  const bookDate = futureDateStr(10);
  const bookRes1 = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 14:00:00`,
      end_time: `${bookDate} 15:00:00`,
    }),
  });
  assert.equal(bookRes1.status, 201);
  const bookJson1 = (await bookRes1.json()) as { booking: { id: number; discount_pct: number; total_price: number } };
  assert.equal(bookJson1.booking.discount_pct, 25);
  assert.equal(bookJson1.booking.total_price, 9000);

  // 2b. Custom multi-hour session (10:00 AM - 1:00 PM = 3 hours) using Bearer auth -> 3 * 9,000 = 27,000 MMK
  const customBookRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${custLogin.data.sessionToken!}`,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 10:00:00`,
      end_time: `${bookDate} 13:00:00`,
    }),
  });
  assert.equal(customBookRes.status, 201);
  const customBookJson = (await customBookRes.json()) as { booking: { total_price: number } };
  assert.equal(customBookJson.booking.total_price, 27000);

  // Any session inside 10:00-13:00 (e.g. 11:00-12:00) must clash -> 409
  const midClashRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${custLogin.data.sessionToken!}`,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 11:00:00`,
      end_time: `${bookDate} 12:00:00`,
    }),
  });
  assert.equal(midClashRes.status, 409);

  // 3. Same court, overlapping time -> 409 clash blocked
  const clashRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 14:00:00`,
      end_time: `${bookDate} 15:00:00`,
    }),
  });
  assert.equal(clashRes.status, 409);

  // 4. Back-to-back booking (15:00-16:00 right after 14:00-15:00) -> 201 allowed
  const b2bRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 15:00:00`,
      end_time: `${bookDate} 16:00:00`,
    }),
  });
  assert.equal(b2bRes.status, 201);

  // 5. Booking in the past -> 400 blocked
  const pastRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: '2024-01-01 10:00:00',
      end_time: '2024-01-01 11:00:00',
    }),
  });
  assert.equal(pastRes.status, 400);

  // 6. Customer 4 (expired membership) gets 0% discount
  const cust4Login = await loginAs(baseUrl, 'customer4@sportsphere.mm', 'Customer@123');
  assert.equal(cust4Login.status, 200);
  const expBookRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cust4Login.cookie,
      'x-csrf-token': cust4Login.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${bookDate} 16:00:00`,
      end_time: `${bookDate} 17:00:00`,
    }),
  });
  assert.equal(expBookRes.status, 201);
  const expJson = (await expBookRes.json()) as { booking: { discount_pct: number; total_price: number } };
  assert.equal(expJson.booking.discount_pct, 0);
  assert.equal(expJson.booking.total_price, 12000);

  // 7. Customer 4 cannot cancel Customer 1's booking -> 403
  const cancelOther = await fetch(`${baseUrl}/api/bookings/${bookJson1.booking.id}/cancel`, {
    method: 'PATCH',
    headers: {
      Cookie: cust4Login.cookie,
      'x-csrf-token': cust4Login.data.csrfToken!,
    },
  });
  assert.equal(cancelOther.status, 403);

  // 8. Enrolling in full class #5 is blocked -> 409
  const fullClassRes = await fetch(`${baseUrl}/api/classes/5/enrol`, {
    method: 'POST',
    headers: {
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
  });
  assert.equal(fullClassRes.status, 409);

  // 9. Staff scheduling a class overlapping an existing booking is blocked -> 409
  const staffLogin = await loginAs(baseUrl, 'staff1@sportsphere.mm', 'Staff@123');
  assert.equal(staffLogin.status, 200);
  const classClashRes = await fetch(`${baseUrl}/api/classes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      title: 'Clashing Clinic',
      sport_type: 'badminton',
      coach_name: 'Coach Test',
      court_id: 1,
      start_time: `${bookDate} 14:00:00`,
      end_time: `${bookDate} 15:00:00`,
      max_places: 8,
      price: 5000,
    }),
  });
  assert.equal(classClashRes.status, 409);

  // 10. Walk-in booking without registered customer account (walkin_name + walkin_phone)
  const walkinDate = futureDateStr(11);
  const badWalkin = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 3,
      walkin_name: 'A',
      walkin_phone: '123',
      start_time: `${walkinDate} 15:00:00`,
      end_time: `${walkinDate} 17:00:00`,
      booking_source: 'walk_in',
      payment_status: 'paid',
    }),
  });
  assert.equal(badWalkin.status, 400);

  const okWalkin = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 3,
      walkin_name: 'Ko Hein Htet',
      walkin_phone: '+95 9 777 8899',
      start_time: `${walkinDate} 15:00:00`,
      end_time: `${walkinDate} 17:00:00`,
      booking_source: 'walk_in',
      payment_status: 'paid',
    }),
  });
  assert.equal(okWalkin.status, 201);
  const walkinJson = (await okWalkin.json()) as {
    booking: { user_id: number | null; customer_name: string; customer_phone: string; total_price: number };
  };
  assert.equal(walkinJson.booking.user_id, null);
  assert.equal(walkinJson.booking.customer_name, 'Ko Hein Htet');
  assert.equal(walkinJson.booking.customer_phone, '+95 9 777 8899');
  assert.equal(walkinJson.booking.total_price, 90000);

  // Overlapping online booking against walk-in slot must clash -> 409
  const walkinClash = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 3,
      start_time: `${walkinDate} 16:00:00`,
      end_time: `${walkinDate} 17:00:00`,
    }),
  });
  assert.equal(walkinClash.status, 409);

  // 11. Equipment loan hourly price calculation: equipment #1 (3,000 MMK/hr) * 2 qty * 3 hours = 18,000 MMK
  const loanRes = await fetch(`${baseUrl}/api/equipment/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      equipment_id: 1,
      user_id: 4,
      qty: 2,
      hours: 3,
    }),
  });
  assert.equal(loanRes.status, 201);
  const loanCreated = (await loanRes.json()) as {
    id: number;
    hourly_price: number;
    hours: number;
    total_price: number;
  };
  assert.equal(loanCreated.hourly_price, 3000);
  assert.equal(loanCreated.hours, 3);
  assert.equal(loanCreated.total_price, 18000);

  // 12. Staff Field Open / Close / Maintenance management + Manager Attribution + Closed court booking guard
  const custFieldTry = await fetch(`${baseUrl}/api/courts/7/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({ status: 'closed' }),
  });
  assert.equal(custFieldTry.status, 403);

  const staffCloseRes = await fetch(`${baseUrl}/api/courts/7/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({ status: 'closed', notes: 'Monsoon rain closure' }),
  });
  assert.equal(staffCloseRes.status, 200);
  const closedCourtJson = (await staffCloseRes.json()) as {
    court: { status: string; updated_by_name: string; notes: string };
  };
  assert.equal(closedCourtJson.court.status, 'closed');
  assert.equal(closedCourtJson.court.updated_by_name, 'Ma Hnin Wai Lwin');
  assert.equal(closedCourtJson.court.notes, 'Monsoon rain closure');

  const closedAvail = await fetch(`${baseUrl}/api/availability?date=${walkinDate}&sport=tennis`);
  assert.equal(closedAvail.status, 200);
  const closedAvailJson = (await closedAvail.json()) as {
    grid: Array<{ court: { id: number }; slots: Array<{ state: string }> }>;
  };
  const court7Row = closedAvailJson.grid.find((g) => g.court.id === 7);
  assert.ok(court7Row);
  assert.equal(court7Row.slots[0].state, 'closed');

  const closedBookAttempt = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 7,
      start_time: `${walkinDate} 14:00:00`,
      end_time: `${walkinDate} 15:00:00`,
    }),
  });
  assert.equal(closedBookAttempt.status, 409);

  const reopenRes = await fetch(`${baseUrl}/api/courts/7/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({ status: 'active', notes: 'Reopened after court dried' }),
  });
  assert.equal(reopenRes.status, 200);

  // 13. Equipment catalogue & loans return image_url
  const equipRes = await fetch(`${baseUrl}/api/equipment`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(equipRes.status, 200);
  const equipJson = (await equipRes.json()) as {
    equipment: Array<{ id: number; image_url: string }>;
  };
  assert.ok(equipJson.equipment.length >= 20);
  assert.ok(equipJson.equipment.every((e) => e.image_url.startsWith('/src/assets/images/')));

  // 14. Rate limiting: 5 failed attempts lock login -> 429
  for (let i = 0; i < 4; i++) {
    const fail = await loginAs(baseUrl, 'customer9@sportsphere.mm', 'WrongPass!');
    assert.equal(fail.status, 401);
  }
  const locked = await loginAs(baseUrl, 'customer9@sportsphere.mm', 'WrongPass!');
  assert.equal(locked.status, 429);
});

function offsetHoursSql(hoursFromNow: number): string {
  const d = new Date(Date.now() + hoursFromNow * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:00`;
}

test('SportSphere Staff-Managed Equipment Loan System: view-only customer, booking notes, staff desk issue/return/condition, strict RBAC, admin rules & reports', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  const adminLogin = await loginAs(baseUrl, 'admin@sportsphere.mm', 'Admin@123');
  const staffLogin = await loginAs(baseUrl, 'staff1@sportsphere.mm', 'Staff@123');
  const cust1Login = await loginAs(baseUrl, 'customer1@sportsphere.mm', 'Customer@123');
  const cust4Login = await loginAs(baseUrl, 'customer4@sportsphere.mm', 'Customer@123');
  assert.equal(adminLogin.status, 200);
  assert.equal(staffLogin.status, 200);
  assert.equal(cust1Login.status, 200);
  assert.equal(cust4Login.status, 200);

  // 1. Admin creates a category + 5-unit racket item at 4,000 MMK/hr + an unused item for delete testing
  const catRes = await fetch(`${baseUrl}/api/equipment/categories`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({ name: 'Match Pro Rackets', description: 'Competition racket stock' }),
  });
  assert.equal(catRes.status, 201);
  const { id: newCatId } = (await catRes.json()) as { id: number };

  const eqCreateRes = await fetch(`${baseUrl}/api/equipment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      name: 'Victor Thruster Pro Racket',
      category_id: newCatId,
      sport_type: 'badminton',
      total_qty: 5,
      hourly_price: 4000,
      item_condition: 'excellent',
      notes: 'Competition stock of 5 rackets',
    }),
  });
  assert.equal(eqCreateRes.status, 201);
  const { id: racketId } = (await eqCreateRes.json()) as { id: number };

  const unusedEqRes = await fetch(`${baseUrl}/api/equipment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      name: 'Temporary Unused Shuttle Pack',
      category_id: newCatId,
      sport_type: 'badminton',
      total_qty: 2,
      hourly_price: 1000,
      item_condition: 'good',
    }),
  });
  assert.equal(unusedEqRes.status, 201);
  const { id: unusedEqId } = (await unusedEqRes.json()) as { id: number };

  // 2. Customer view-only checks & booking note support
  const catalogRes = await fetch(`${baseUrl}/api/equipment/catalog?sport=badminton`);
  assert.equal(catalogRes.status, 200);
  const catalogJson = (await catalogRes.json()) as {
    equipment: Array<{ id: number; available_qty: number; item_condition: string }>;
  };
  const catalogRacket = catalogJson.equipment.find((e) => e.id === racketId);
  assert.equal(catalogRacket?.available_qty, 5);
  assert.equal(catalogRacket?.item_condition, 'excellent');

  const rulesReadRes = await fetch(`${baseUrl}/api/equipment/rules`, {
    headers: { Cookie: cust1Login.cookie },
  });
  assert.equal(rulesReadRes.status, 200);

  // Customer CANNOT attach equipment_items online when booking -> 403
  const testDay = futureDateStr(15);
  const blockedOnlineGearRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cust1Login.cookie,
      'x-csrf-token': cust1Login.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 2,
      start_time: `${testDay} 10:00:00`,
      end_time: `${testDay} 12:00:00`,
      equipment_items: [{ equipment_id: racketId, qty: 2 }],
    }),
  });
  assert.equal(blockedOnlineGearRes.status, 403);

  // Customer CANNOT self-issue or cancel rentals -> 403
  const custSelfRentTry = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cust1Login.cookie,
      'x-csrf-token': cust1Login.data.csrfToken!,
    },
    body: JSON.stringify({
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(2),
      items: [{ equipment_id: racketId, qty: 1 }],
    }),
  });
  assert.equal(custSelfRentTry.status, 403);

  // Customer CAN book court with optional gear prep note ("I need 2 rackets")
  const noteBookRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cust1Login.cookie,
      'x-csrf-token': cust1Login.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 2,
      start_time: `${testDay} 10:00:00`,
      end_time: `${testDay} 12:00:00`,
      notes: 'I need 2 rackets',
    }),
  });
  assert.equal(noteBookRes.status, 201);
  const noteBookJson = (await noteBookRes.json()) as {
    booking: { id: number; notes: string; total_price: number };
    rental: null;
  };
  assert.equal(noteBookJson.rental, null);
  assert.equal(noteBookJson.booking.notes, 'I need 2 rackets');

  // Also create a near-term booking (starting today/soon within max_loan_hours) for booking-linked issue test
  const soonDay = futureDateStr(1);
  const soonBookRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cust4Login.cookie,
      'x-csrf-token': cust4Login.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: 1,
      start_time: `${soonDay} 11:00:00`,
      end_time: `${soonDay} 13:00:00`,
      notes: 'I need 3 rackets for doubles',
    }),
  });
  assert.equal(soonBookRes.status, 201);
  const soonBookJson = (await soonBookRes.json()) as { booking: { id: number; end_time: string } };

  // 3. Staff issues loan linked to Customer 4's booking (auto-sets due time to booking end_time)
  const issueLinkedRes = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      booking_id: soonBookJson.booking.id,
      start_time: `${soonDay} 11:00:00`,
      // omit end_time to verify auto-default to booking's end_time
      payment_status: 'paid',
      notes: 'Prepared for Customer 4 note',
      items: [{ equipment_id: racketId, qty: 3 }],
    }),
  });
  assert.equal(issueLinkedRes.status, 201);
  const issuedLinkedJson = (await issueLinkedRes.json()) as {
    rental: {
      id: number;
      status: string;
      end_time: string;
      total_price: number;
      items: Array<{ id: number; unit_price: number; qty: number }>;
    };
  };
  assert.equal(issuedLinkedJson.rental.status, 'Issued');
  assert.equal(issuedLinkedJson.rental.end_time, soonBookJson.booking.end_time);
  assert.equal(issuedLinkedJson.rental.total_price, 24000); // 3 qty * 2h * 4,000 MMK

  // Shelf available_qty dropped from 5 -> 2 immediately
  const shelfAfterIssue = (
    await (await fetch(`${baseUrl}/api/equipment/catalog?search=Victor`)).json()
  ) as { equipment: Array<{ id: number; available_qty: number }> };
  assert.equal(shelfAfterIssue.equipment.find((e) => e.id === racketId)?.available_qty, 2);

  // Customer 4 can see their own issued loan (and NOT Customer 1's loans), and cannot cancel it -> 403
  const cust4Rentals = (
    await (await fetch(`${baseUrl}/api/rentals`, { headers: { Cookie: cust4Login.cookie } })).json()
  ) as { rentals: Array<{ id: number; end_time: string }> };
  assert.ok(cust4Rentals.rentals.some((r) => r.id === issuedLinkedJson.rental.id));

  const cust4CancelTry = await fetch(`${baseUrl}/api/rentals/${issuedLinkedJson.rental.id}/cancel`, {
    method: 'PATCH',
    headers: { Cookie: cust4Login.cookie, 'x-csrf-token': cust4Login.data.csrfToken! },
  });
  assert.equal(cust4CancelTry.status, 403);

  // 4. Staff processes returns: 2 good (restores stock -> 4), 1 damaged (excluded from shelf -> stays 4, damaged_qty=1)
  const rentalItemId = issuedLinkedJson.rental.items[0].id;
  const partialRetRes = await fetch(`${baseUrl}/api/rentals/${issuedLinkedJson.rental.id}/return`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      items: [
        { rental_item_id: rentalItemId, return_qty: 2, damaged_qty: 0, missing_qty: 0, return_condition: 'good' },
      ],
    }),
  });
  assert.equal(partialRetRes.status, 200);
  assert.equal(((await partialRetRes.json()) as { rental: { status: string } }).rental.status, 'Partially Returned');

  const finalRetRes = await fetch(`${baseUrl}/api/rentals/${issuedLinkedJson.rental.id}/return`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      items: [
        {
          rental_item_id: rentalItemId,
          return_qty: 0,
          damaged_qty: 1,
          missing_qty: 0,
          return_condition: 'damaged',
          condition_notes: 'Cracked shaft on court',
        },
      ],
    }),
  });
  assert.equal(finalRetRes.status, 200);
  assert.equal(((await finalRetRes.json()) as { rental: { status: string } }).rental.status, 'Returned');

  const shelfAfterReturn = (
    await (await fetch(`${baseUrl}/api/equipment/catalog?search=Victor`)).json()
  ) as { equipment: Array<{ id: number; available_qty: number; damaged_qty: number }> };
  const eqAfterReturn = shelfAfterReturn.equipment.find((e) => e.id === racketId);
  assert.equal(eqAfterReturn?.available_qty, 4);
  assert.equal(eqAfterReturn?.damaged_qty, 1);

  // 5. Staff walk-in loan + Mark Lost (does NOT restore stock; increments missing_qty)
  const walkinLoanRes = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      customer_name: 'Walk-in Guest Kyaw',
      customer_phone: '+959777888999',
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(2),
      payment_status: 'paid',
      items: [{ equipment_id: racketId, qty: 1 }],
    }),
  });
  assert.equal(walkinLoanRes.status, 201);
  const walkinLoanJson = (await walkinLoanRes.json()) as { rental: { id: number; status: string } };
  assert.equal(walkinLoanJson.rental.status, 'Issued');

  const markLostRes = await fetch(`${baseUrl}/api/rentals/${walkinLoanJson.rental.id}/lost`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({ notes: 'Customer left without returning racket' }),
  });
  assert.equal(markLostRes.status, 200);
  assert.equal(((await markLostRes.json()) as { rental: { status: string } }).rental.status, 'Lost');

  const shelfAfterLost = (
    await (await fetch(`${baseUrl}/api/equipment/catalog?search=Victor`)).json()
  ) as { equipment: Array<{ id: number; missing_qty: number; available_qty: number }> };
  const eqAfterLost = shelfAfterLost.equipment.find((e) => e.id === racketId);
  assert.equal(eqAfterLost?.missing_qty, 1);
  assert.equal(eqAfterLost?.available_qty, 3); // 5 total - 1 damaged - 1 missing = 3

  // Staff logs a condition report ("racket 3 string broken") -> reduces shelf stock to 2
  const condReportRes = await fetch(`${baseUrl}/api/equipment/${racketId}/maintenance`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      issue_type: 'damaged',
      qty: 1,
      notes: 'racket 3 string broken',
    }),
  });
  assert.equal(condReportRes.status, 201);
  const condTicket = (await condReportRes.json()) as { id: number };

  // 6. Strict Staff Restrictions: Staff CANNOT delete/add/edit equipment, change rules, write off, or access financial reports
  const staffAddEq = await fetch(`${baseUrl}/api/equipment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
    body: JSON.stringify({ name: 'Unauthorized', category: 'Rackets', total_qty: 1, hourly_price: 1000 }),
  });
  assert.equal(staffAddEq.status, 403);

  const staffEditEq = await fetch(`${baseUrl}/api/equipment/${racketId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
    body: JSON.stringify({ hourly_price: 9999 }),
  });
  assert.equal(staffEditEq.status, 403);

  const staffDelEq = await fetch(`${baseUrl}/api/equipment/${unusedEqId}`, {
    method: 'DELETE',
    headers: { Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
  });
  assert.equal(staffDelEq.status, 403);

  const staffRulesTry = await fetch(`${baseUrl}/api/equipment/rules`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
    body: JSON.stringify({ fee_mode: 'free', fee_amount: 0, max_loan_hours: 10, max_items_per_customer: 10 }),
  });
  assert.equal(staffRulesTry.status, 403);

  const staffStockFixTry = await fetch(`${baseUrl}/api/equipment/${racketId}/stock-fix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
    body: JSON.stringify({ action: 'stock_count', new_total_qty: 10 }),
  });
  assert.equal(staffStockFixTry.status, 403);

  const staffWriteOffTry = await fetch(`${baseUrl}/api/equipment/maintenance/${condTicket.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: staffLogin.cookie, 'x-csrf-token': staffLogin.data.csrfToken! },
    body: JSON.stringify({ status: 'resolved', write_off: true }),
  });
  assert.equal(staffWriteOffTry.status, 403);

  const staffFinSummaryTry = await fetch(`${baseUrl}/api/reports/summary?period=daily`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(staffFinSummaryTry.status, 403);

  const staffEquipFinTry = await fetch(`${baseUrl}/api/reports/equipment?period=monthly`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(staffEquipFinTry.status, 403);

  // Staff CAN access non-financial daily operational snapshot (no revenue keys)
  const staffSnapshotRes = await fetch(`${baseUrl}/api/staff/daily-snapshot`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(staffSnapshotRes.status, 200);
  const staffSnapshotJson = (await staffSnapshotRes.json()) as Record<string, unknown>;
  assert.equal('totalRevenue' in staffSnapshotJson, false);
  assert.ok(typeof staffSnapshotJson.totalBookings === 'number');

  // 7. Admin rules enforcement: max_loan_hours, max_items_per_customer, free & per_item fee modes
  const setRulesFreeRes = await fetch(`${baseUrl}/api/equipment/rules`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      fee_mode: 'free',
      fee_amount: 0,
      max_loan_hours: 2,
      max_items_per_customer: 2,
    }),
  });
  assert.equal(setRulesFreeRes.status, 200);

  // Exceeding max_loan_hours (3h > 2h) -> 400
  const overHourLoan = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      user_id: 12,
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(3),
      items: [{ equipment_id: racketId, qty: 1 }],
    }),
  });
  assert.equal(overHourLoan.status, 400);

  // Exceeding max_items_per_customer (3 > 2) -> 400
  const overItemsLoan = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      user_id: 12,
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(1),
      items: [{ equipment_id: 1, qty: 3 }],
    }),
  });
  assert.equal(overItemsLoan.status, 400);

  // Valid free-mode loan -> total_price === 0, payment_status === 'paid'
  const freeLoanRes = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      user_id: 12,
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(2),
      items: [{ equipment_id: racketId, qty: 1 }],
    }),
  });
  assert.equal(freeLoanRes.status, 201);
  const freeLoanJson = (await freeLoanRes.json()) as {
    rental: { total_price: number; payment_status: string };
  };
  assert.equal(freeLoanJson.rental.total_price, 0);
  assert.equal(freeLoanJson.rental.payment_status, 'paid');

  // Switch rule to per_item (1,500 MMK/item) and verify calculation
  const setRulesPerItem = await fetch(`${baseUrl}/api/equipment/rules`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      fee_mode: 'per_item',
      fee_amount: 1500,
      max_loan_hours: 4,
      max_items_per_customer: 5,
    }),
  });
  assert.equal(setRulesPerItem.status, 200);

  const perItemLoanRes = await fetch(`${baseUrl}/api/rentals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      customer_name: 'Walk-in Per Item Test',
      customer_phone: '+959111222333',
      start_time: offsetHoursSql(0),
      end_time: offsetHoursSql(2),
      items: [{ equipment_id: 1, qty: 2 }],
    }),
  });
  assert.equal(perItemLoanRes.status, 201);
  const perItemJson = (await perItemLoanRes.json()) as { rental: { total_price: number } };
  assert.equal(perItemJson.rental.total_price, 3000); // 2 items * 1,500 flat fee

  // 8. Admin Stock Count Fix, Write-Off Lost/Broken, Delete unused vs Retire used, and Audit Log
  const stockCountRes = await fetch(`${baseUrl}/api/equipment/${racketId}/stock-fix`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      action: 'stock_count',
      new_total_qty: 6,
      reason: 'Added 1 spare competition racket found in storage',
    }),
  });
  assert.equal(stockCountRes.status, 200);
  assert.equal(((await stockCountRes.json()) as { total_qty: number }).total_qty, 6);

  const writeOffRes = await fetch(`${baseUrl}/api/equipment/${racketId}/stock-fix`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminLogin.cookie,
      'x-csrf-token': adminLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      action: 'write_off',
      damaged_writeoff_qty: 1,
      missing_writeoff_qty: 1,
      reason: 'Monthly write-off of 1 cracked and 1 lost racket',
    }),
  });
  assert.equal(writeOffRes.status, 200);
  assert.equal(((await writeOffRes.json()) as { total_qty: number }).total_qty, 4);

  // Deleting unused equipment permanently removes it
  const delUnusedRes = await fetch(`${baseUrl}/api/equipment/${unusedEqId}`, {
    method: 'DELETE',
    headers: { Cookie: adminLogin.cookie, 'x-csrf-token': adminLogin.data.csrfToken! },
  });
  assert.equal(delUnusedRes.status, 200);
  assert.equal(((await delUnusedRes.json()) as { deleted?: boolean }).deleted, true);

  // Verify audit log captured rule updates and stock fixes
  const auditRes = await fetch(`${baseUrl}/api/admin/audit`, {
    headers: { Cookie: adminLogin.cookie },
  });
  assert.equal(auditRes.status, 200);
  const auditJson = (await auditRes.json()) as { logs: Array<{ action: string }> };
  assert.ok(auditJson.logs.some((l) => l.action === 'EQUIPMENT_RULES_UPDATE'));
  assert.ok(auditJson.logs.some((l) => l.action === 'EQUIPMENT_STOCK_COUNT_FIX'));
  assert.ok(auditJson.logs.some((l) => l.action === 'EQUIPMENT_WRITE_OFF'));
  assert.ok(auditJson.logs.some((l) => l.action === 'EQUIPMENT_DELETE'));

  // 9. Admin Equipment & Facility Reports: Previous Period KPIs, Most Borrowed, Overdue & Lost Items, Monthly Usage + CSV
  for (const period of ['daily', 'monthly', 'yearly']) {
    const sumRes = await fetch(`${baseUrl}/api/reports/summary?period=${period}`, {
      headers: { Cookie: adminLogin.cookie },
    });
    assert.equal(sumRes.status, 200);
    const sumJson = (await sumRes.json()) as {
      period: string;
      previousKpis?: { totalBookings: number; totalRevenue: number; utilisationPct: number };
    };
    assert.equal(sumJson.period, period);
    assert.equal(typeof sumJson.previousKpis?.totalBookings, 'number');
    assert.equal(typeof sumJson.previousKpis?.totalRevenue, 'number');
    assert.equal(typeof sumJson.previousKpis?.utilisationPct, 'number');

    const repRes = await fetch(`${baseUrl}/api/reports/equipment?period=${period}`, {
      headers: { Cookie: adminLogin.cookie },
    });
    assert.equal(repRes.status, 200);
    const repJson = (await repRes.json()) as {
      period: string;
      kpis: { totalRentals: number; openMaintenanceTickets: number };
      previousKpis?: { totalRentals: number; totalRevenue: number; totalUnitsRented: number };
      mostBorrowed: Array<{ name: string; units: number }>;
      overdueAndLostItems: Array<{ rental_id: number; status: string }>;
      monthlyUsage: Array<{ month: string; rentals: number; units: number }>;
    };
    assert.equal(repJson.period, period);
    assert.equal(typeof repJson.previousKpis?.totalRentals, 'number');
    assert.equal(typeof repJson.previousKpis?.totalRevenue, 'number');
    assert.equal(typeof repJson.previousKpis?.totalUnitsRented, 'number');
    assert.ok(Array.isArray(repJson.mostBorrowed));
    assert.ok(Array.isArray(repJson.overdueAndLostItems));
    assert.ok(Array.isArray(repJson.monthlyUsage));
    assert.ok(repJson.overdueAndLostItems.some((o) => o.status === 'Overdue' || o.status === 'Lost'));
  }

  const csvRes = await fetch(`${baseUrl}/api/reports/equipment/export.csv?period=yearly`, {
    headers: { Cookie: adminLogin.cookie },
  });
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('Rental ID,Booking ID,Customer'));
});

test('SportSphere Staff Classes roster inspection & Customer Membership upgrade workflows', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  const staffLogin = await loginAs(baseUrl, 'staff1@sportsphere.mm', 'Staff@123');
  assert.equal(staffLogin.status, 200);
  const custLogin = await loginAs(baseUrl, 'customer10@sportsphere.mm', 'Customer@123');
  assert.equal(custLogin.status, 200);
  const custId = custLogin.data.user!.id;

  // 1. Staff creates a 2-hour class and customer enrols
  const classDay = futureDateStr(10);
  const createClsRes = await fetch(`${baseUrl}/api/classes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      title: 'Weekend Doubles Footwork',
      sport_type: 'badminton',
      coach_name: 'Coach Kyaw',
      court_id: 1,
      start_time: `${classDay} 09:00:00`,
      end_time: `${classDay} 11:00:00`,
      max_places: 8,
      price: 10000,
    }),
  });
  assert.equal(createClsRes.status, 201);
  const createdCls = (await createClsRes.json()) as { id: number };

  const enrolRes = await fetch(`${baseUrl}/api/classes/${createdCls.id}/enrol`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
  });
  assert.equal(enrolRes.status, 201);

  // Customer cannot view enrolled roster (403); Staff can check enrolled roster (200)
  const custRosterRes = await fetch(`${baseUrl}/api/classes/${createdCls.id}/enrolments`, {
    headers: { Cookie: custLogin.cookie },
  });
  assert.equal(custRosterRes.status, 403);

  const staffRosterRes = await fetch(`${baseUrl}/api/classes/${createdCls.id}/enrolments`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(staffRosterRes.status, 200);
  const staffRosterJson = (await staffRosterRes.json()) as {
    enrolments: Array<{ user_id: number; full_name: string }>;
  };
  assert.equal(staffRosterJson.enrolments.length, 1);
  assert.equal(staffRosterJson.enrolments[0].user_id, custId);

  // 2. Staff upgrades customer from Monthly Pass (plan 1) -> Annual All-Access (plan 3)
  const assign1 = await fetch(`${baseUrl}/api/memberships/assign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({ user_id: custId, plan_id: 1 }),
  });
  assert.equal(assign1.status, 201);

  const assignUpgrade = await fetch(`${baseUrl}/api/memberships/assign`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: staffLogin.cookie,
      'x-csrf-token': staffLogin.data.csrfToken!,
    },
    body: JSON.stringify({ user_id: custId, plan_id: 3 }),
  });
  assert.equal(assignUpgrade.status, 201);
  const upgradeJson = (await assignUpgrade.json()) as { upgraded_from: string | null };
  assert.equal(upgradeJson.upgraded_from, 'Shuttle & Rally Monthly');

  // Verify customer directory reports upgraded plan and only 1 active membership row exists
  const custDirRes = await fetch(`${baseUrl}/api/staff/customers`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(custDirRes.status, 200);
  const custDirJson = (await custDirRes.json()) as {
    customers: Array<{ id: number; active_plan: string | null; active_discount_pct: number | null }>;
  };
  const updatedCust = custDirJson.customers.find((c) => c.id === custId);
  assert.equal(updatedCust?.active_plan, 'Annual All-Access');
  assert.equal(updatedCust?.active_discount_pct, 25);

  const allMemRes = await fetch(`${baseUrl}/api/memberships`, {
    headers: { Cookie: staffLogin.cookie },
  });
  assert.equal(allMemRes.status, 200);
  const allMemJson = (await allMemRes.json()) as {
    memberships: Array<{ user_id: number; status: string }>;
  };
  const custActiveRows = allMemJson.memberships.filter(
    (m) => m.user_id === custId && m.status === 'active'
  );
  assert.equal(custActiveRows.length, 1);
});

test('SportSphere complex has 3 outdoor futsal, 1 indoor futsal, 5 badminton, 3 tennis, and 3 padel fields', async (t) => {
  const { server, baseUrl } = await startTestServer();
  t.after(() => server.close());

  const courtsRes = await fetch(`${baseUrl}/api/public/overview`);
  assert.equal(courtsRes.status, 200);
  const { courts } = (await courtsRes.json()) as {
    courts: Array<{ id: number; name: string; sport_type: string; status: string }>;
  };

  assert.equal(courts.length, 15);
  const futsalCourts = courts.filter((c) => c.sport_type === 'futsal');
  const indoorFutsal = futsalCourts.filter((c) => c.name.toLowerCase().includes('indoor'));
  const outdoorFutsal = futsalCourts.filter((c) => !c.name.toLowerCase().includes('indoor'));
  const badmintonCourts = courts.filter((c) => c.sport_type === 'badminton');
  const tennisCourts = courts.filter((c) => c.sport_type === 'tennis');
  const padelCourts = courts.filter((c) => c.sport_type === 'padel');

  assert.equal(indoorFutsal.length, 1);
  assert.equal(outdoorFutsal.length, 3);
  assert.equal(badmintonCourts.length, 5);
  assert.equal(tennisCourts.length, 3);
  assert.equal(padelCourts.length, 3);

  const custLogin = await loginAs(baseUrl, 'customer1@sportsphere.mm', 'Customer@123');
  assert.equal(custLogin.status, 200);

  const padelDay = futureDateStr(18);
  const padelAvail = await fetch(`${baseUrl}/api/availability?date=${padelDay}&sport=padel`);
  assert.equal(padelAvail.status, 200);
  const padelGrid = (await padelAvail.json()) as { grid: Array<{ court: { id: number; sport_type: string } }> };
  assert.equal(padelGrid.grid.length, 3);

  const padelBookRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: custLogin.cookie,
      'x-csrf-token': custLogin.data.csrfToken!,
    },
    body: JSON.stringify({
      court_id: padelCourts[0].id,
      start_time: `${padelDay} 17:00:00`,
      end_time: `${padelDay} 18:00:00`,
    }),
  });
  assert.equal(padelBookRes.status, 201);
});
