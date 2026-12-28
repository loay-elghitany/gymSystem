import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../src/server.js';
import { createDatabase } from '../src/db.js';

test('database migrations can be rerun without losing tenant store data', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gym-saas-migration-'));
  const databasePath = join(directory, 'gym.sqlite');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const first = createDatabase(databasePath);
  first.prepare(`INSERT INTO store_products
    (id, gym_id, name_ar, name_en, category, selling_price, cost_price, stock_quantity)
    VALUES ('migration-product', 'demo-gym', 'منتج', 'Product', 'gear', 20, 10, 4)`).run();
  first.close();
  const second = createDatabase(databasePath);
  const product = second.prepare(`SELECT name_en, stock_quantity FROM store_products
    WHERE gym_id = ? AND id = ?`).get('demo-gym', 'migration-product');
  assert.equal(product.name_en, 'Product');
  assert.equal(product.stock_quantity, 4);
  assert.ok(second.prepare('PRAGMA table_info(subscriptions)').all()
    .some((column) => column.name === 'frozen_at'));
  const saleColumns = second.prepare('PRAGMA table_info(store_sales)').all();
  assert.ok(['subtotal', 'discount_amount', 'discount_percent', 'buyer_staff_id', 'salesperson_id']
    .every((name) => saleColumns.some((column) => column.name === name)));
  assert.equal(second.prepare('PRAGMA table_info(supplier_payments)').all()
    .find((column) => column.name === 'supplier_purchase_id').notnull, 0);
  assert.ok(second.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get('payment_requests'));
  assert.ok(second.prepare('PRAGMA table_info(payment_requests)').all()
    .some((column) => column.name === 'receipt_data' && column.type === 'BLOB'));
  assert.ok(second.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get('staff_attendance'));
  assert.ok(['platform_plans', 'platform_settings', 'signup_orders'].every((name) =>
    second.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name)));
  assert.ok(['platform_plan_id', 'is_trial', 'trial_end'].every((name) =>
    second.prepare('PRAGMA table_info(gyms)').all().some((column) => column.name === name)));
  const starter = second.prepare('SELECT price, max_active_members, features FROM platform_plans WHERE id = ?')
    .get('starter-staff');
  assert.equal(starter.price, 500);
  assert.equal(starter.max_active_members, 0);
  assert.equal(JSON.parse(starter.features).member_accounts, false);
  assert.ok(second.prepare('PRAGMA foreign_key_list(store_sale_items)').all()
    .some((foreignKey) => foreignKey.table === 'store_products' && foreignKey.from === 'gym_id'));
  second.close();
});

async function fixture(t, options = {}) {
  const app = createApp({
    dbPath: ':memory:',
    tokenSecret: 'test-secret-with-sufficient-length',
    ...options
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => app.server.close((error) => error ? reject(error) : resolve()));
    app.db.close();
  });
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  async function request(path, { method = 'GET', token, body, signal } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal
    });
    return { status: response.status, data: await response.json() };
  }
  async function login(username, password) {
    const result = await request('/api/auth/login', {
      method: 'POST', body: { username, password }
    });
    assert.equal(result.status, 200);
    return result.data.token;
  }
  return { ...app, request, login };
}

test('health endpoint checks SQLite and exposes only generic status', async (t) => {
  const app = await fixture(t);
  const health = await app.request('/api/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.data, { status: 'ok', database: 'ok' });
});

test('login account rate limit returns 429 and Retry-After', async (t) => {
  const app = await fixture(t, {
    rateLimits: { loginAccount: { limit: 2, windowMs: 60_000 } }
  });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await app.request('/api/auth/login', {
      method: 'POST', body: { username: 'owner', password: 'wrong-password' }
    });
    assert.equal(response.status, 401);
  }
  const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'owner', password: 'wrong-password' })
  });
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
  assert.match((await response.json()).error, /المحاولات/);
});

test('attendance and payment-request endpoints enforce their configured rate limits', async (t) => {
  const app = await fixture(t, {
    rateLimits: {
      attendanceIp: { limit: 2, windowMs: 60_000 },
      receiptIp: { limit: 2, windowMs: 60_000 }
    }
  });
  const member = await app.login('member', 'Member123!');
  const receptionist = await app.login('reception', 'Reception123!');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await app.request('/api/check-in', {
      method: 'POST', token: member, body: { qr_token: 'invalid' }
    });
  }
  const attendanceLimit = await fetch(
    `http://127.0.0.1:${app.server.address().port}/api/check-in`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${member}`, 'content-type': 'application/json' },
      body: JSON.stringify({ qr_token: 'invalid' })
    }
  );
  assert.equal(attendanceLimit.status, 429);
  assert.ok(Number(attendanceLimit.headers.get('retry-after')) > 0);

  app.db.prepare(`INSERT INTO member_debts
    (id, gym_id, member_id, source_type, subscription_id, total_amount, paid_amount,
      remaining_amount, due_date)
    VALUES ('rate-limit-debt', 'demo-gym', 'demo-member', 'subscription',
      'demo-subscription', 100, 0, 100, date('now', '+7 day'))`).run();
  const debtId = app.db.prepare(`SELECT id FROM member_debts
    WHERE gym_id = ? AND id = ?`).get('demo-gym', 'rate-limit-debt').id;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const request = await app.request(`/api/debts/${debtId}/payment-requests`, {
      method: 'POST', token: member, body: { amount: 1, payment_method: 'cash' }
    });
    assert.equal(request.status, 201);
  }
  const receiptLimit = await fetch(
    `http://127.0.0.1:${app.server.address().port}/api/debts/${debtId}/payment-requests`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${member}`, 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 1, payment_method: 'cash' })
    }
  );
  assert.equal(receiptLimit.status, 429);
  assert.ok(Number(receiptLimit.headers.get('retry-after')) > 0);
  assert.equal((await app.request('/api/payment-requests', { token: receptionist })).status, 200);
});

test('production startup rejects missing or insecure production configuration before DB creation', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gym-saas-production-config-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'must-not-be-created.sqlite');
  const script = "import { createApp } from './src/server.js'; const app = createApp(); app.db.close();";
  const run = (extraEnvironment) => spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DB_PATH: databasePath,
      BOOTSTRAP_ADMIN_USERNAME: 'initial-admin',
      BOOTSTRAP_ADMIN_PASSWORD: 'StrongBootstrapPassword123!',
      ...extraEnvironment
    }
  });

  const missingSecret = run({ TOKEN_SECRET: '', PUBLIC_URL: 'https://gym.example.com' });
  assert.notEqual(missingSecret.status, 0);
  assert.match(missingSecret.stderr, /strong TOKEN_SECRET/);
  assert.equal(existsSync(databasePath), false);

  const weakSecret = run({
    TOKEN_SECRET: 'too-short',
    PUBLIC_URL: 'https://gym.example.com'
  });
  assert.notEqual(weakSecret.status, 0);
  assert.match(weakSecret.stderr, /strong TOKEN_SECRET/);
  assert.equal(existsSync(databasePath), false);

  const insecureUrl = run({
    TOKEN_SECRET: 'Abcdefghijklmnopqrstuvwxyz-0123456789-strong',
    PUBLIC_URL: 'http://gym.example.com'
  });
  assert.notEqual(insecureUrl.status, 0);
  assert.match(insecureUrl.stderr, /PUBLIC_URL.*HTTPS/);
  assert.equal(existsSync(databasePath), false);

  const valid = run({
    TOKEN_SECRET: 'Abcdefghijklmnopqrstuvwxyz-0123456789-strong',
    PUBLIC_URL: 'https://gym.example.com'
  });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(existsSync(databasePath), true);
});

test('backup CLI writes a timestamped snapshot and verifies its SQLite contents', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gym-saas-backup-test-'));
  const databasePath = join(directory, 'source.sqlite');
  const backupDirectory = join(directory, 'snapshots');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = createDatabase(databasePath);
  source.prepare(`INSERT INTO operating_expenses
    (id, gym_id, category, description, amount, expense_date, created_by)
    VALUES ('backup-expense', 'demo-gym', 'other', 'backup test', 7, '2025-01-01', 'demo-owner')`).run();
  source.close();

  const result = spawnSync(process.execPath, ['scripts/backup.js', '--dir', backupDirectory], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, DB_PATH: databasePath }
  });
  assert.equal(result.status, 0, result.stderr);
  const snapshotPath = result.stdout.match(/Verified SQLite backup created: (.+)/)?.[1].trim();
  assert.ok(snapshotPath);
  assert.match(snapshotPath, /gym-\d{8}T\d{6}-\d{3}Z-\d+-[a-f0-9]{8}\.sqlite$/);
  const snapshot = new DatabaseSync(snapshotPath);
  assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(snapshot.prepare('SELECT amount FROM operating_expenses WHERE id = ?')
    .get('backup-expense').amount, 7);
  snapshot.close();
});

test('check-in deducts one session atomically, rejects duplicates, and occupancy expires after 90 minutes', async (t) => {
  const app = await fixture(t);
  const memberToken = await app.login('member', 'Member123!');
  const gym = app.db.prepare('SELECT qr_token FROM gyms WHERE id = ?').get('demo-gym');

  const accepted = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gym.qr_token }
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.approved, true);
  assert.equal(accepted.data.remaining_sessions, 11);
  const feed = await app.request('/api/checkins/recent', { token: await app.login('reception', 'Reception123!') });
  assert.equal(feed.data.attempts[0].package_name, 'اشتراك ١٢ حصة');
  assert.equal(feed.data.attempts[0].remaining_sessions, 11);

  const duplicate = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gym.qr_token }
  });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.reason, /٣٠ دقيقة/);
  assert.equal(app.db.prepare('SELECT remaining_sessions FROM subscriptions WHERE id = ?')
    .get('demo-subscription').remaining_sessions, 11);

  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  app.db.prepare('UPDATE checkins SET checked_in_at = ?').run(ago(31));
  const secondArrival = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gym.qr_token }
  });
  assert.equal(secondArrival.status, 200);
  assert.equal(secondArrival.data.remaining_sessions, 10);
  const occupancyNow = await app.request('/api/occupancy', { token: memberToken });
  assert.equal(occupancyNow.data.occupancy, 2);

  app.db.prepare('UPDATE subscriptions SET remaining_sessions = 0 WHERE id = ?').run('demo-subscription');
  const noSessions = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gym.qr_token }
  });
  assert.equal(noSessions.status, 409);
  assert.match(noSessions.data.reason, /لا توجد حصص/);

  app.db.prepare('UPDATE checkins SET checked_in_at = ?').run(ago(91));
  const occupancy = await app.request('/api/occupancy', { token: memberToken });
  assert.equal(occupancy.data.occupancy, 0);
});

test('member attendance history is limited to the authenticated member', async (t) => {
  const app = await fixture(t);
  const member = await app.login('member', 'Member123!');
  const owner = await app.login('owner', 'Owner123!');
  const qr = await app.request('/api/auth/me', { token: member });
  assert.equal(qr.data.user.role, 'member');
  const history = await app.request('/api/checkins/mine', { token: member });
  assert.equal(history.status, 200);
  assert.deepEqual(history.data.checkins, []);
  const denied = await app.request('/api/checkins/mine', { token: owner });
  assert.equal(denied.status, 403);
});

test('trainers receive three reusable starter templates scoped to their gym', async (t) => {
  const app = await fixture(t);
  const trainer = await app.login('trainer', 'Trainer123!');
  const first = await app.request('/api/workout-templates', { token: trainer });
  const second = await app.request('/api/workout-templates', { token: trainer });
  assert.equal(first.status, 200);
  assert.equal(first.data.templates.length, 3);
  assert.deepEqual(second.data.templates.map((template) => template.id),
    first.data.templates.map((template) => template.id));
  assert.ok(first.data.templates.every((template) =>
    template.gym_id === 'demo-gym' && template.exercises.length >= 9));
});

test('manual reception check-in follows the same validation, quota, and tenant rules', async (t) => {
  const app = await fixture(t);
  const receptionist = await app.login('reception', 'Reception123!');
  const approved = await app.request('/api/reception/manual-check-in', {
    method: 'POST', token: receptionist, body: { member_id: 'demo-member' }
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.remaining_sessions, 11);

  const duplicate = await app.request('/api/reception/manual-check-in', {
    method: 'POST', token: receptionist, body: { member_id: 'demo-member' }
  });
  assert.equal(duplicate.status, 409);

  const member = await app.login('member', 'Member123!');
  const forbidden = await app.request('/api/reception/manual-check-in', {
    method: 'POST', token: member, body: { member_id: 'demo-member' }
  });
  assert.equal(forbidden.status, 403);
});

test('reception QR is stable and only reception roles can view it', async (t) => {
  const app = await fixture(t);
  const receptionist = await app.login('reception', 'Reception123!');
  const first = await app.request('/api/reception/qr', { token: receptionist });
  const second = await app.request('/api/reception/qr', { token: receptionist });
  assert.equal(first.status, 200);
  assert.equal(first.data.check_in_url, second.data.check_in_url);
  assert.match(first.data.qr_code, /^data:image\/png;base64,/);

  const member = await app.login('member', 'Member123!');
  const forbidden = await app.request('/api/reception/qr', { token: member });
  assert.equal(forbidden.status, 403);
});

test('check-in rejects an expired subscription without deducting a session', async (t) => {
  const app = await fixture(t);
  const memberToken = await app.login('member', 'Member123!');
  const qrToken = app.db.prepare('SELECT qr_token FROM gyms WHERE id = ?').get('demo-gym').qr_token;
  const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString().slice(0, 10);
  app.db.prepare('UPDATE subscriptions SET end_date = ? WHERE id = ?').run(yesterday, 'demo-subscription');

  const result = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: qrToken }
  });
  assert.equal(result.status, 409);
  assert.equal(result.data.approved, false);
  assert.match(result.data.reason, /منتهي/);
  assert.equal(app.db.prepare('SELECT remaining_sessions FROM subscriptions WHERE id = ?')
    .get('demo-subscription').remaining_sessions, 12);
});

test('tenant isolation, role checks, and member quota are enforced', async (t) => {
  const app = await fixture(t);
  const adminToken = await app.login('admin', 'Admin123!');
  const createdGym = await app.request('/api/admin/gyms', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'نادي الاختبار',
      owner_name: 'صاحب الاختبار',
      owner_username: 'owner-two',
      owner_password: 'OwnerTwo123!',
      max_members: 1,
      billing_cycle: 'monthly',
      subscription_price: 500
    }
  });
  assert.equal(createdGym.status, 201);
  const otherOwner = await app.login('owner-two', 'OwnerTwo123!');
  const createdPlan = await app.request('/api/plans', {
    method: 'POST', token: otherOwner,
    body: { name: 'باقة تجريبية', duration_days: 30, total_sessions: 8, price: 250 }
  });
  assert.equal(createdPlan.status, 201);
  const createdMember = await app.request('/api/members', {
    method: 'POST', token: otherOwner,
    body: {
      name: 'متدرب النادي الثاني', username: 'member-two', password: 'MemberTwo123!',
      plan_id: createdPlan.data.plan.id
    }
  });
  assert.equal(createdMember.status, 201);
  assert.equal(createdMember.data.member.gym_id, createdGym.data.gym.id);

  const firstOwner = await app.login('owner', 'Owner123!');
  const isolatedMembers = await app.request('/api/members', { token: firstOwner });
  assert.equal(isolatedMembers.data.members.length, 1);
  assert.equal(isolatedMembers.data.members[0].name, 'محمد المتدرب');
  const crossTenantRead = await app.request(`/api/members/${createdMember.data.member.id}/workouts`, {
    token: await app.login('member', 'Member123!')
  });
  assert.equal(crossTenantRead.status, 404);

  const receptionist = await app.login('reception', 'Reception123!');
  const forbiddenReport = await app.request('/api/reports/financial', { token: receptionist });
  assert.equal(forbiddenReport.status, 403);
  const forbiddenAdmin = await app.request('/api/admin/gyms', { token: firstOwner });
  assert.equal(forbiddenAdmin.status, 403);

  const overQuota = await app.request('/api/members', {
    method: 'POST', token: otherOwner,
    body: {
      name: 'متدرب إضافي', username: 'member-over-quota', password: 'MemberOver123!',
      plan_id: createdPlan.data.plan.id
    }
  });
  assert.equal(overQuota.status, 409);
  assert.match(overQuota.data.error, /الحد الأقصى/);
});

test('suspending a gym blocks its tenant users from protected APIs', async (t) => {
  const app = await fixture(t);
  const adminToken = await app.login('admin', 'Admin123!');
  const ownerToken = await app.login('owner', 'Owner123!');
  const suspension = await app.request('/api/admin/gyms/demo-gym', {
    method: 'PATCH', token: adminToken, body: { status: 'suspended' }
  });
  assert.equal(suspension.status, 200);
  const dashboard = await app.request('/api/dashboard', { token: ownerToken });
  assert.equal(dashboard.status, 403);
});

test('super-admin dashboard reports platform subscription and quota KPIs', async (t) => {
  const app = await fixture(t);
  const result = await app.request('/api/dashboard', {
    token: await app.login('admin', 'Admin123!')
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.stats.gyms, 1);
  assert.equal(result.data.stats.active_gyms, 1);
  assert.equal(result.data.stats.suspended_gyms, 0);
  assert.equal(result.data.stats.members, 1);
  for (const metric of ['gyms_near_quota', 'total_plan_revenue', 'monthly_plan_revenue']) {
    assert.equal(typeof result.data.stats[metric], 'number');
  }
});

test('trainers manage member plans, members file complaints, and owners see financial reports', async (t) => {
  const app = await fixture(t);
  const trainerToken = await app.login('trainer', 'Trainer123!');
  const memberToken = await app.login('member', 'Member123!');
  const ownerToken = await app.login('owner', 'Owner123!');

  const workout = await app.request('/api/members/demo-member/workouts', {
    method: 'POST', token: trainerToken,
    body: {
      title: 'خطة القوة',
      notes: 'ثلاثة أيام أسبوعيًا',
      exercises: [{ exercise_id: 'demo-exercise', sets: 3, reps: '١٠' }]
    }
  });
  assert.equal(workout.status, 201);
  const memberWorkout = await app.request('/api/members/demo-member/workouts', { token: memberToken });
  assert.equal(memberWorkout.data.workouts[0].exercises[0].name, 'Goblet Squat');
  const memberPlanEdit = await app.request(`/api/workouts/${workout.data.workout.id}`, {
    method: 'PATCH', token: memberToken, body: { title: 'Changed by member' }
  });
  assert.equal(memberPlanEdit.status, 403);

  const nutrition = await app.request('/api/members/demo-member/nutrition', {
    method: 'POST', token: trainerToken,
    body: { title: 'خطة غذائية', content: 'وجبات متوازنة يوميًا' }
  });
  assert.equal(nutrition.status, 201);
  const memberNutrition = await app.request('/api/members/demo-member/nutrition', { token: memberToken });
  assert.equal(memberNutrition.data.nutrition_plans[0].title, 'خطة غذائية');

  const complaint = await app.request('/api/complaints', {
    method: 'POST', token: memberToken, body: { message: 'أحتاج إلى مساعدة' }
  });
  assert.equal(complaint.status, 201);
  const resolution = await app.request(`/api/complaints/${complaint.data.complaint.id}`, {
    method: 'PATCH', token: ownerToken,
    body: { status: 'resolved', response: 'تمت المعالجة' }
  });
  assert.equal(resolution.data.complaint.status, 'resolved');

  const report = await app.request('/api/reports/financial', { token: ownerToken });
  assert.equal(report.status, 200);
  assert.equal(report.data.revenue, 600);
});

test('weekly package limits, food macros, workout templates, and member set logs are tenant scoped', async (t) => {
  const app = await fixture(t);
  const ownerToken = await app.login('owner', 'Owner123!');
  const trainerToken = await app.login('trainer', 'Trainer123!');
  const memberToken = await app.login('member', 'Member123!');
  const receptionist = await app.login('reception', 'Reception123!');

  const weeklyPlan = await app.request('/api/plans', {
    method: 'POST', token: ownerToken,
    body: { name: 'ثلاثة أيام أسبوعيًا', duration_days: 30, sessions_per_week: 2, price: 350 }
  });
  assert.equal(weeklyPlan.status, 201);
  const renewal = await app.request('/api/members/demo-member/subscriptions', {
    method: 'POST', token: receptionist,
    body: { plan_id: weeklyPlan.data.plan.id }
  });
  assert.equal(renewal.status, 201);
  const gymQr = app.db.prepare('SELECT qr_token FROM gyms WHERE id = ?').get('demo-gym').qr_token;
  const firstScan = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gymQr }
  });
  assert.equal(firstScan.status, 200);
  const oneWeekAgo = new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString();
  app.db.prepare('UPDATE checkins SET checked_in_at = ?').run(oneWeekAgo);
  const secondScan = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gymQr }
  });
  assert.equal(secondScan.status, 200);
  const weekWindow = new Date(Date.now() - 60 * 60_000).toISOString();
  app.db.prepare('UPDATE checkins SET checked_in_at = ?').run(weekWindow);
  const weeklyLimit = await app.request('/api/check-in', {
    method: 'POST', token: memberToken, body: { qr_token: gymQr }
  });
  assert.equal(weeklyLimit.status, 409);
  assert.match(weeklyLimit.data.reason, /أيام الحضور/);

  const food = await app.request('/api/foods', {
    method: 'POST', token: trainerToken,
    body: { name: 'شوفان', serving_label: '50g', calories: 190, protein: 6, carbs: 33, fats: 3.5 }
  });
  assert.equal(food.status, 201);
  const diet = await app.request('/api/members/demo-member/nutrition', {
    method: 'POST', token: trainerToken,
    body: {
      title: 'خطة الوجبات',
      meals: [{
        meal_type: 'breakfast', title: 'الإفطار',
        items: [{ food_id: food.data.food.id, quantity: 2, alternative_food_id: 'demo-food-rice' }]
      }]
    }
  });
  assert.equal(diet.status, 201);
  assert.equal(diet.data.nutrition_plan.daily_totals.calories, 380);
  const memberDiet = await app.request('/api/members/demo-member/nutrition', { token: memberToken });
  assert.equal(memberDiet.data.nutrition_plans[0].meals[0].items[0].alternative_food_name, 'أرز مطبوخ');

  const template = await app.request('/api/workout-templates', {
    method: 'POST', token: trainerToken,
    body: {
      title: 'قوة أساسية',
      exercises: [{
        exercise_id: 'demo-exercise', day_label: 'اليوم الأول', sets: 2,
        reps: '٨', rest_seconds: 45, target_weight: 20
      }]
    }
  });
  assert.equal(template.status, 201);
  const applied = await app.request(`/api/workout-templates/${template.data.template.id}/apply`, {
    method: 'POST', token: trainerToken, body: { member_id: 'demo-member' }
  });
  assert.equal(applied.status, 201);
  const memberWorkout = await app.request('/api/members/demo-member/workouts', { token: memberToken });
  const workoutExercise = memberWorkout.data.workouts[0].exercises[0];
  assert.equal(workoutExercise.rest_seconds, 45);

  const loggedSet = await app.request(`/api/workouts/${applied.data.workout.id}/exercises/${workoutExercise.id}/log`, {
    method: 'POST', token: memberToken, body: { set_number: 1, reps_completed: 8, weight: 20 }
  });
  assert.equal(loggedSet.status, 201);
  const updatedWorkout = await app.request('/api/members/demo-member/workouts', { token: memberToken });
  assert.equal(updatedWorkout.data.workouts[0].exercises[0].logs.length, 1);
  assert.deepEqual(
    (({ set_number, reps_completed, weight }) => ({ set_number, reps_completed, weight }))(
      updatedWorkout.data.workouts[0].exercises[0].logs[0]
    ),
    { set_number: 1, reps_completed: 8, weight: 20 }
  );
  const persistedLog = {
    ...app.db.prepare(`SELECT gym_id, member_id, reps_completed, weight
      FROM workout_logs WHERE gym_id = ? AND member_id = ? AND workout_exercise_id = ?`)
      .get('demo-gym', 'demo-member', workoutExercise.id)
  };
  assert.deepEqual(persistedLog, {
    gym_id: 'demo-gym', member_id: 'demo-member', reps_completed: 8, weight: 20
  });
});

test('gym catalogs are bilingual, gym scoped, and use only the vetted male visual', async (t) => {
  const app = await fixture(t);
  const trainer = await app.login('trainer', 'Trainer123!');
  const exercises = await app.request('/api/exercises', { token: trainer });
  const muscleGroups = new Set(exercises.data.exercises.map((exercise) => exercise.muscle_group_en));
  for (const group of ['Chest', 'Back', 'Shoulders', 'Biceps', 'Triceps', 'Legs', 'Core']) {
    assert.ok(muscleGroups.has(group), `expected seeded ${group} exercises`);
  }
  assert.ok(exercises.data.exercises.every((exercise) =>
    exercise.name_en && exercise.instructions_en && exercise.image_url === '/assets/male-athlete.svg'));

  const foods = await app.request('/api/foods/catalog', { token: trainer });
  assert.equal(foods.data.external_status, 'local_only');
  assert.ok(foods.data.local.length >= 20);
  assert.ok(foods.data.local.every((food) => food.name_ar && food.name_en && food.serving_weight_g > 0));

  const newGym = await app.request('/api/admin/gyms', {
    method: 'POST', token: await app.login('admin', 'Admin123!'),
    body: {
      name: 'نادي الكتالوج', owner_name: 'مالك', owner_username: 'catalog-owner',
      owner_password: 'CatalogOwner123!', max_members: 10, billing_cycle: 'monthly'
    }
  });
  assert.equal(newGym.status, 201);
  const secondOwner = await app.login('catalog-owner', 'CatalogOwner123!');
  const secondCatalog = await app.request('/api/foods', { token: secondOwner });
  assert.ok(secondCatalog.data.foods.length >= 20);
  assert.ok(secondCatalog.data.foods.every((food) => food.gym_id === newGym.data.gym.id));
});

test('USDA and wger catalogs import normalized data without accepting remote exercise images', async (t) => {
  const mockFetch = async (input) => {
    const url = new URL(input);
    if (url.hostname === 'api.nal.usda.gov' && url.pathname.endsWith('/foods/search')) {
      return new Response(JSON.stringify({
        foods: [{
          fdcId: 555, description: 'Chicken breast, grilled',
          foodNutrients: [
            { nutrientId: 1008, value: 165 }, { nutrientId: 1003, value: 31 },
            { nutrientId: 1005, value: 0 }, { nutrientId: 1004, value: 3.6 }
          ]
        }]
      }), { status: 200 });
    }
    if (url.hostname === 'api.nal.usda.gov' && url.pathname.endsWith('/food/555')) {
      return new Response(JSON.stringify({
        fdcId: 555, description: 'Chicken breast, grilled',
        foodNutrients: [
          { nutrientId: 1008, amount: 165 }, { nutrientId: 1003, amount: 31 },
          { nutrientId: 1005, amount: 0 }, { nutrientId: 1004, amount: 3.6 }
        ]
      }), { status: 200 });
    }
    if (url.hostname === 'wger.de' && url.pathname.endsWith('/exerciseinfo/')) {
      return new Response(JSON.stringify({
        results: [{
          id: 77, translations: [{ language: 2, name: 'Male-only safe exercise', description: 'Perform a controlled rep.' }],
          muscles: [{ name_en: 'Chest' }], equipment: [{ name: 'Dumbbell' }],
          license: { short_name: 'CC-BY-SA 4', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
          license_author: 'wger contributor',
          images: [{ image: 'https://unverified.example/female-photo.jpg' }]
        }]
      }), { status: 200 });
    }
    if (url.hostname === 'wger.de' && url.pathname.endsWith('/exerciseinfo/77/')) {
      return new Response(JSON.stringify({
        id: 77, translations: [{ language: 2, name: 'Male-only safe exercise', description: 'Perform a controlled rep.' }],
        muscles: [{ name_en: 'Chest' }], equipment: [{ name: 'Dumbbell' }],
        license: { short_name: 'CC-BY-SA 4', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
        license_author: 'wger contributor',
        images: [{ image: 'https://unverified.example/female-photo.jpg' }]
      }), { status: 200 });
    }
    throw new Error(`Unexpected external URL: ${url}`);
  };
  const app = await fixture(t, { usdaApiKey: 'test-key', fetchImpl: mockFetch });
  const trainer = await app.login('trainer', 'Trainer123!');

  const usdaSearch = await app.request('/api/foods/catalog?q=chicken', { token: trainer });
  assert.equal(usdaSearch.data.external_status, 'available');
  assert.equal(usdaSearch.data.external[0].calories, 165);
  const importedFood = await app.request('/api/foods/import', {
    method: 'POST', token: trainer, body: { source_id: '555' }
  });
  assert.equal(importedFood.status, 201);
  assert.equal(importedFood.data.food.source, 'usda');
  assert.equal(importedFood.data.food.protein, 31);

  const exerciseSearch = await app.request('/api/exercise-catalog?q=controlled', { token: trainer });
  assert.equal(exerciseSearch.data.external_status, 'available');
  assert.equal(exerciseSearch.data.external.length, 1);
  const importedExercise = await app.request('/api/exercises/import', {
    method: 'POST', token: trainer, body: { source_id: '77' }
  });
  assert.equal(importedExercise.status, 201);
  assert.equal(importedExercise.data.exercise.image_url, '/assets/male-athlete.svg');
  const stored = app.db.prepare(`SELECT image_url, source, source_license, source_license_url, source_author
    FROM exercises WHERE gym_id = ? AND id = ?`)
    .get('demo-gym', importedExercise.data.exercise.id);
  assert.equal(stored.image_url, '/assets/male-athlete.svg');
  assert.equal(stored.source, 'wger');
  assert.equal(stored.source_license, 'CC-BY-SA 4');
  assert.equal(stored.source_license_url, 'https://creativecommons.org/licenses/by-sa/4.0/');
  assert.equal(stored.source_author, 'wger contributor');
});

test('nutrition plans calculate gram-based alternatives and daily target progress inputs', async (t) => {
  const app = await fixture(t);
  const trainer = await app.login('trainer', 'Trainer123!');
  const member = await app.login('member', 'Member123!');
  const created = await app.request('/api/members/demo-member/nutrition', {
    method: 'POST', token: trainer,
    body: {
      title: 'Meal targets', target_calories: 1800, target_protein: 120,
      target_carbs: 200, target_fats: 60,
      meals: [{
        meal_type: 'breakfast', title: 'Breakfast',
        items: [{
          food_id: 'demo-food-chicken', alternative_food_id: 'demo-food-rice',
          quantity: 1, quantity_g: 150
        }]
      }]
    }
  });
  assert.equal(created.status, 201);
  const view = await app.request('/api/members/demo-member/nutrition', { token: member });
  const plan = view.data.nutrition_plans[0];
  assert.equal(plan.daily_totals.calories, 247.5);
  assert.equal(plan.daily_totals.protein, 46.5);
  assert.equal(plan.daily_targets.calories, 1800);
  assert.equal(plan.meals[0].items[0].alternative_totals.calories, 195);
});

test('external catalog outages preserve usable local food and exercise catalogs', async (t) => {
  const app = await fixture(t, {
    usdaApiKey: 'configured-test-key',
    fetchImpl: async () => { throw new Error('simulated network outage'); }
  });
  const trainer = await app.login('trainer', 'Trainer123!');
  const foods = await app.request('/api/foods/catalog?q=banana', { token: trainer });
  assert.equal(foods.data.external_status, 'unavailable');
  assert.ok(foods.data.local.some((food) => food.name_en === 'Banana'));

  const exercises = await app.request('/api/exercise-catalog?q=press', { token: trainer });
  assert.equal(exercises.data.external_status, 'unavailable');
  assert.ok(exercises.data.local.some((exercise) => exercise.name_en.includes('Press')));

  const member = await app.login('member', 'Member123!');
  assert.equal((await app.request('/api/exercises', { token: member })).status, 200);
});

test('trainers can read and update assigned members workout and nutrition plans', async (t) => {
  const app = await fixture(t);
  const trainer = await app.login('trainer', 'Trainer123!');
  const workout = await app.request('/api/members/demo-member/workouts', {
    method: 'POST', token: trainer,
    body: {
      title: 'Strength block',
      exercises: [{ exercise_id: 'demo-exercise', day_label: 'Day 1', sets: 4, reps: '8', rest_seconds: 90 }]
    }
  });
  const workoutId = workout.data.workout.id;
  assert.equal((await app.request('/api/members/demo-member/workouts', { token: trainer })).status, 200);
  const workoutUpdate = await app.request(`/api/workouts/${workoutId}`, {
    method: 'PATCH', token: trainer, body: { title: 'Updated strength block' }
  });
  assert.equal(workoutUpdate.status, 200);
  assert.equal(workoutUpdate.data.workout.title, 'Updated strength block');

  const nutrition = await app.request('/api/members/demo-member/nutrition', {
    method: 'POST', token: trainer,
    body: { title: 'Daily plan', content: 'Balanced meals', target_calories: 2100 }
  });
  const nutritionId = nutrition.data.nutrition_plan.id;
  assert.equal((await app.request('/api/members/demo-member/nutrition', { token: trainer })).status, 200);
  const nutritionUpdate = await app.request(`/api/nutrition/${nutritionId}`, {
    method: 'PATCH', token: trainer, body: { title: 'Updated daily plan', target_protein: 140 }
  });
  assert.equal(nutritionUpdate.status, 200);
  assert.equal(nutritionUpdate.data.nutrition_plan.title, 'Updated daily plan');
  assert.equal(nutritionUpdate.data.nutrition_plan.daily_targets.protein, 140);
});

test('store checkout decrements stock atomically, rejects shortages, and remains tenant scoped', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const receptionist = await app.login('reception', 'Reception123!');
  const created = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: {
      name_ar: 'بروتين', name_en: 'Protein', category: 'supplements',
      selling_price: 100, cost_price: 60, stock_quantity: 3, low_stock_threshold: 1
    }
  });
  assert.equal(created.status, 201);
  const productId = created.data.product.id;
  const sale = await app.request('/api/store/sales', {
    method: 'POST', token: receptionist,
    signal: AbortSignal.timeout(5000),
    body: { payment_method: 'cash', member_id: 'demo-member', paid_amount: 150,
      items: [{ product_id: productId, quantity: 2 }] }
  });
  assert.equal(sale.status, 201);
  assert.equal(sale.data.sale.total, 200);
  assert.equal(sale.data.sale.paid_amount, 150);
  assert.equal(sale.data.sale.remaining_amount, 50);
  assert.equal(sale.data.sale.items.length, 1);
  assert.equal(app.db.prepare('SELECT stock_quantity FROM store_products WHERE gym_id = ? AND id = ?')
    .get('demo-gym', productId).stock_quantity, 1);
  const debt = app.db.prepare(`SELECT source_type, total_amount, paid_amount, remaining_amount
    FROM member_debts WHERE gym_id = ? AND store_sale_id = ?`).get('demo-gym', sale.data.sale.id);
  assert.equal(debt.source_type, 'store');
  assert.equal(debt.total_amount, 200);
  assert.equal(debt.paid_amount, 150);
  assert.equal(debt.remaining_amount, 50);
  const sales = await app.request('/api/store/sales', { token: owner });
  assert.equal(sales.status, 200);
  assert.ok(sales.data.sales.some((item) => item.id === sale.data.sale.id));
  const insufficient = await app.request('/api/store/sales', {
    method: 'POST', token: receptionist,
    body: { payment_method: 'card', items: [{ product_id: productId, quantity: 2 }] }
  });
  assert.equal(insufficient.status, 409);
  assert.equal(app.db.prepare('SELECT stock_quantity FROM store_products WHERE gym_id = ? AND id = ?')
    .get('demo-gym', productId).stock_quantity, 1);

  const admin = await app.login('admin', 'Admin123!');
  await app.request('/api/admin/gyms', {
    method: 'POST', token: admin,
    body: {
      name: 'Other Gym', owner_name: 'Other Owner', owner_username: 'other-owner',
      owner_password: 'OtherOwner123!', max_members: 10, billing_cycle: 'monthly', subscription_price: 0
    }
  });
  const otherOwner = await app.login('other-owner', 'OtherOwner123!');
  assert.deepEqual((await app.request('/api/store/products', { token: otherOwner })).data.products, []);
  const crossTenantSale = await app.request('/api/store/sales', {
    method: 'POST', token: otherOwner,
    body: { payment_method: 'cash', items: [{ product_id: productId, quantity: 1 }] }
  });
  assert.equal(crossTenantSale.status, 404);
});

test('leave approvals, payroll, and financial reports include tenant operating costs', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const receptionist = await app.login('reception', 'Reception123!');
  const month = new Date().toISOString().slice(0, 7);
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString().slice(0, 10);
  await app.request('/api/users/demo-reception', {
    method: 'PATCH', token: owner,
    body: { base_salary: 1000, commission_rate: 10, pay_cycle: 'monthly' }
  });
  const leave = await app.request('/api/leaves', {
    method: 'POST', token: receptionist,
    body: {
      leave_type: 'annual', start_date: `${month}-10`, end_date: `${month}-11`, reason: 'Family event'
    }
  });
  assert.equal(leave.status, 201);
  const approved = await app.request(`/api/leaves/${leave.data.request.id}`, {
    method: 'PATCH', token: owner, body: { status: 'approved' }
  });
  assert.equal(approved.data.request.status, 'approved');

  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: {
      name_ar: 'مشروب', name_en: 'Drink', category: 'drinks',
      selling_price: 100, cost_price: 60, stock_quantity: 5
    }
  });
  await app.request('/api/store/sales', {
    method: 'POST', token: receptionist,
    body: { payment_method: 'instapay_transfer', items: [{ product_id: product.data.product.id, quantity: 1 }] }
  });
  await app.request('/api/payroll/adjustments', {
    method: 'POST', token: owner,
    body: { staff_id: 'demo-reception', month, adjustment_type: 'bonus', amount: 50, description: 'Performance' }
  });
  await app.request('/api/payroll/adjustments', {
    method: 'POST', token: owner,
    body: { staff_id: 'demo-reception', month, adjustment_type: 'deduction', amount: 20, description: 'Absence' }
  });
  const payroll = await app.request(`/api/payroll?month=${month}`, { token: owner });
  const receptionistPayroll = payroll.data.payroll.find((row) => row.id === 'demo-reception');
  assert.equal(receptionistPayroll.net_amount, 1040);
  assert.equal(receptionistPayroll.payment_status, 'pending');
  const paid = await app.request('/api/payroll/demo-reception/pay', {
    method: 'POST', token: owner, body: { month }
  });
  assert.equal(paid.data.payroll.payment_status, 'paid');

  await app.request('/api/expenses', {
    method: 'POST', token: owner,
    body: { category: 'rent', description: 'Monthly rent', amount: 50, expense_date: `${month}-12` }
  });
  const report = await app.request(`/api/reports/financial?from=${month}-01&to=${monthEnd}`, { token: owner });
  assert.equal(report.status, 200);
  assert.equal(report.data.revenue, 700);
  assert.equal(report.data.expense_breakdown.staff_payroll, 1040);
  assert.equal(report.data.expense_breakdown.operating_expenses, 50);
  assert.equal(report.data.expense_breakdown.store_cogs, 60);
  assert.equal(report.data.net_profit, -450);
});

test('subscription freeze blocks check-in and unfreeze extends expiry by the frozen duration', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const member = await app.login('member', 'Member123!');
  const before = app.db.prepare('SELECT end_date FROM subscriptions WHERE gym_id = ? AND id = ?')
    .get('demo-gym', 'demo-subscription').end_date;
  const frozen = await app.request('/api/members/demo-member/freeze', {
    method: 'POST', token: owner, body: { days: 7, reason: 'Travel' }
  });
  assert.equal(frozen.status, 200);
  assert.equal(frozen.data.subscription.status, 'frozen');
  assert.equal(frozen.data.subscription.freeze_days, 7);
  assert.equal(frozen.data.subscription.freeze_reason, 'Travel');
  const qrToken = app.db.prepare('SELECT qr_token FROM gyms WHERE id = ?').get('demo-gym').qr_token;
  const blocked = await app.request('/api/check-in', {
    method: 'POST', token: member, body: { qr_token: qrToken }
  });
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.reason, /مجمد/);
  const resumed = await app.request('/api/members/demo-member/unfreeze', { method: 'POST', token: owner });
  assert.equal(resumed.status, 200);
  const after = app.db.prepare('SELECT end_date, frozen_at FROM subscriptions WHERE gym_id = ? AND id = ?')
    .get('demo-gym', 'demo-subscription');
  const expected = new Date(`${before}T00:00:00Z`);
  expected.setUTCDate(expected.getUTCDate() + 7);
  assert.equal(after.end_date, expected.toISOString().slice(0, 10));
  assert.equal(after.frozen_at, null);
});

test('supplier invoices atomically increase stock and track partial payments', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const created = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'مصل', name_en: 'Whey', category: 'supplements',
      selling_price: 100, cost_price: 50, stock_quantity: 2 }
  });
  const supplier = await app.request('/api/suppliers', {
    method: 'POST', token: owner, body: { name: 'Local supplier', phone: '+201234567890' }
  });
  assert.equal(supplier.status, 201);
  const invoice = await app.request('/api/supplier-purchases', {
    method: 'POST', token: owner, body: {
      supplier_id: supplier.data.supplier.id, paid_amount: 20,
      items: [{ product_id: created.data.product.id, quantity: 3, unit_cost: 40 }]
    }
  });
  assert.equal(invoice.status, 201);
  assert.equal(invoice.data.purchase.total_amount, 120);
  assert.equal(invoice.data.purchase.remaining_amount, 100);
  assert.equal(app.db.prepare('SELECT stock_quantity FROM store_products WHERE gym_id = ? AND id = ?')
    .get('demo-gym', created.data.product.id).stock_quantity, 5);
  const payment = await app.request(`/api/supplier-purchases/${invoice.data.purchase.id}/payments`, {
    method: 'POST', token: owner, body: { amount: 25, note: 'Part payment' }
  });
  assert.equal(payment.status, 200);
  assert.equal(payment.data.purchase.paid_amount, 45);
  assert.equal(payment.data.purchase.remaining_amount, 75);
});

test('member storefront orders deduct stock and create debt with a deadline', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const member = await app.login('member', 'Member123!');
  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'مشروب', name_en: 'Drink', category: 'drinks',
      selling_price: 30, cost_price: 10, stock_quantity: 4 }
  });
  const dueDate = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const order = await app.request('/api/store/orders', {
    method: 'POST', token: member, body: {
      items: [{ product_id: product.data.product.id, quantity: 2 }],
      paid_amount: 20, due_date: dueDate
    }
  });
  assert.equal(order.status, 201);
  assert.equal(order.data.sale.total, 60);
  assert.equal(order.data.sale.remaining_amount, 40);
  assert.equal(app.db.prepare('SELECT stock_quantity FROM store_products WHERE gym_id = ? AND id = ?')
    .get('demo-gym', product.data.product.id).stock_quantity, 2);
  const debts = await app.request('/api/members/demo-member/debts', { token: member });
  assert.equal(debts.data.debts[0].source_type, 'store');
  assert.equal(debts.data.debts[0].remaining_amount, 40);
  assert.equal(debts.data.debts[0].due_date, dueDate);
  const settlement = await app.request(`/api/debts/${debts.data.debts[0].id}/payments`, {
    method: 'POST', token: member, body: { amount: 40 }
  });
  assert.equal(settlement.status, 403);
  const paymentRequest = await app.request(`/api/debts/${debts.data.debts[0].id}/payment-requests`, {
    method: 'POST', token: member, body: { amount: 40, payment_method: 'cash' }
  });
  assert.equal(paymentRequest.status, 201);
  const approved = await app.request(`/api/payment-requests/${paymentRequest.data.payment_request.id}`, {
    method: 'PATCH', token: owner, body: { status: 'approved' }
  });
  assert.equal(approved.status, 200);
  assert.equal((await app.request(`/api/members/demo-member/debts`, { token: member }))
    .data.debts.find((debt) => debt.id === debts.data.debts[0].id).status, 'paid');
});

test('phone and account credentials can be updated with role and tenant checks', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const reception = await app.login('reception', 'Reception123!');
  const memberUpdate = await app.request('/api/members/demo-member', {
    method: 'PATCH', token: reception,
    body: { username: 'member-updated', password: 'MemberUpdated123!', phone: '+201234567890' }
  });
  assert.equal(memberUpdate.status, 200);
  assert.equal(memberUpdate.data.member.username, 'member-updated');
  assert.equal(memberUpdate.data.member.phone, '+201234567890');
  assert.equal((await app.login('member-updated', 'MemberUpdated123!')).length > 0, true);
  assert.equal((await app.request('/api/auth/login', {
    method: 'POST', body: { username: 'member-updated', password: 'Member123!' }
  })).status, 401);
  const weakPassword = await app.request('/api/members/demo-member', {
    method: 'PATCH', token: reception, body: { password: 'short' }
  });
  assert.equal(weakPassword.status, 400);
  assert.equal((await app.login('member-updated', 'MemberUpdated123!')).length > 0, true);

  const staff = await app.request('/api/users', {
    method: 'POST', token: owner,
    body: { name: 'New trainer', username: 'new-trainer', password: 'TrainerNew123!',
      phone: '+201112223333', role: 'trainer' }
  });
  assert.equal(staff.status, 201);
  const update = await app.request(`/api/users/${staff.data.user.id}`, {
    method: 'PATCH', token: owner,
    body: { username: 'trainer-updated', password: 'TrainerUpdated123!', phone: '+201111111111' }
  });
  assert.equal(update.status, 200);
  assert.equal(update.data.user.phone, '+201111111111');
  assert.equal((await app.login('trainer-updated', 'TrainerUpdated123!')).length > 0, true);
  assert.equal((await app.request('/api/users/demo-trainer', {
    method: 'PATCH', token: reception, body: { username: 'not-allowed' }
  })).status, 403);
});

test('localized WhatsApp reminders provide a direct link and record sent status', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const receptionist = await app.login('reception', 'Reception123!');
  await app.request('/api/members/demo-member', {
    method: 'PATCH', token: receptionist, body: { phone: '+20 (123) 456-7890' }
  });
  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'ماء', name_en: 'Water', category: 'drinks',
      selling_price: 25, cost_price: 5, stock_quantity: 2 }
  });
  const dueDate = new Date().toISOString().slice(0, 10);
  const order = await app.request('/api/store/orders', {
    method: 'POST', token: await app.login('member', 'Member123!'),
    body: { items: [{ product_id: product.data.product.id, quantity: 1 }],
      paid_amount: 0, due_date: dueDate }
  });
  const debtId = app.db.prepare(`SELECT id FROM member_debts WHERE gym_id = ?
    AND store_sale_id = ?`).get('demo-gym', order.data.sale.id).id;
  const list = await app.request(`/api/reminders?before=${dueDate}&lang=en`, { token: receptionist });
  const reminder = list.data.reminders.find((item) => item.debt_id === debtId);
  assert.ok(reminder);
  assert.match(reminder.message, /Hello/);
  assert.match(reminder.whatsapp_url, /^https:\/\/wa\.me\/201234567890\?text=/);
  const logged = await app.request('/api/reminders/log', {
    method: 'POST', token: receptionist,
    body: { member_id: 'demo-member', debt_id: debtId, reminder_type: reminder.reminder_type }
  });
  assert.equal(logged.status, 201);
  const refreshed = await app.request(`/api/reminders?before=${dueDate}&lang=en`, { token: receptionist });
  assert.ok(refreshed.data.reminders.find((item) => item.debt_id === debtId).sent_at);
});

test('referral bonuses activate on full subscription payment and redeem against store orders', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  await app.request('/api/referrals/settings', {
    method: 'PATCH', token: owner,
    body: { enabled: true, bonus_amount: 100, reward_mode: 'store', activation_rule: 'full_payment' }
  });
  const plans = await app.request('/api/plans', { token: owner });
  const plan = plans.data.plans[0];
  const dueDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const created = await app.request('/api/members', {
    method: 'POST', token: owner, body: {
      name: 'Referred member', username: 'referred-member', password: 'Referred123!',
      plan_id: plan.id, referred_by_member_id: 'demo-member',
      paid_amount: 0, due_date: dueDate
    }
  });
  assert.equal(created.status, 201);
  const member = await app.login('referred-member', 'Referred123!');
  const empty = await app.request('/api/referrals/mine', { token: await app.login('member', 'Member123!') });
  assert.equal(empty.data.balance.length, 0);
  const debt = (await app.request(`/api/members/${created.data.member.id}/debts`, { token: member })).data.debts[0];
  const paymentRequest = await app.request(`/api/debts/${debt.id}/payment-requests`, {
    method: 'POST', token: member, body: {
      amount: debt.remaining_amount, payment_method: 'cash'
    }
  });
  assert.equal(paymentRequest.status, 201);
  const paid = await app.request(`/api/payment-requests/${paymentRequest.data.payment_request.id}`, {
    method: 'PATCH', token: owner, body: { status: 'approved' }
  });
  assert.equal(paid.status, 200);
  const referrer = await app.request('/api/referrals/mine', { token: await app.login('member', 'Member123!') });
  assert.equal(referrer.data.balance[0].balance, 100);

  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'وجبة', name_en: 'Snack', category: 'snacks',
      selling_price: 100, cost_price: 20, stock_quantity: 3 }
  });
  const redeemed = await app.request('/api/store/orders', {
    method: 'POST', token: await app.login('member', 'Member123!'),
    body: { items: [{ product_id: product.data.product.id, quantity: 1 }],
      paid_amount: 0, apply_referral_credit: true }
  });
  assert.equal(redeemed.status, 201);
  assert.equal(redeemed.data.sale.referral_credit, 100);
  const balance = await app.request('/api/referrals/mine', { token: await app.login('member', 'Member123!') });
  assert.equal(balance.data.balance[0].balance, 0);
});

test('viewing member debts repeatedly never records or settles a payment', async (t) => {
  const app = await fixture(t);
  const member = await app.login('member', 'Member123!');
  app.db.prepare(`INSERT INTO member_debts
    (id, gym_id, member_id, source_type, subscription_id, total_amount, paid_amount,
      remaining_amount, due_date)
    VALUES (?, ?, ?, 'subscription', ?, 1000, 0, 1000, date('now', '+30 day'))`)
    .run('refresh-debt-1000', 'demo-gym', 'demo-member', 'demo-subscription');

  for (let reload = 0; reload < 3; reload += 1) {
    const response = await app.request('/api/members/demo-member/debts', { token: member });
    assert.equal(response.status, 200);
    assert.equal(response.data.debts.find((debt) => debt.id === 'refresh-debt-1000').remaining_amount, 1000);
  }
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM debt_payments WHERE debt_id = ?')
    .get('refresh-debt-1000').count, 0);
  const missingAmount = await app.request('/api/debts/refresh-debt-1000/payment-requests', {
    method: 'POST', token: member, body: { payment_method: 'cash' }
  });
  assert.equal(missingAmount.status, 400);
  assert.equal(app.db.prepare('SELECT paid_amount FROM member_debts WHERE gym_id = ? AND id = ?')
    .get('demo-gym', 'refresh-debt-1000').paid_amount, 0);
  const payment = await app.request('/api/debts/refresh-debt-1000/payment-requests', {
    method: 'POST', token: member, body: { amount: 300, payment_method: 'cash' }
  });
  assert.equal(payment.status, 201);
  assert.equal(payment.data.payment_request.status, 'pending');
  assert.equal(app.db.prepare('SELECT paid_amount, remaining_amount FROM member_debts WHERE gym_id = ? AND id = ?')
    .get('demo-gym', 'refresh-debt-1000').remaining_amount, 1000);
  assert.equal((await app.request('/api/debts/refresh-debt-1000/payments', {
    method: 'POST', token: member, body: { amount: 300 }
  })).status, 403);
});

test('payment requests are approval-gated, atomic, and isolated with their receipt images by gym', async (t) => {
  const app = await fixture(t);
  const member = await app.login('member', 'Member123!');
  const owner = await app.login('owner', 'Owner123!');
  const receptionist = await app.login('reception', 'Reception123!');
  const admin = await app.login('admin', 'Admin123!');
  app.db.prepare(`INSERT INTO member_debts
    (id, gym_id, member_id, source_type, subscription_id, total_amount, paid_amount,
      remaining_amount, due_date)
    VALUES ('approval-debt', 'demo-gym', 'demo-member', 'subscription',
      'demo-subscription', 1000, 0, 1000, date('now', '+10 day'))`).run();

  const pngData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
  const request = await app.request('/api/debts/approval-debt/payment-requests', {
    method: 'POST', token: member,
    body: {
      amount: 300, payment_method: 'vodafone_cash',
      transfer_reference: 'TX-123', receipt_data: pngData
    }
  });
  assert.equal(request.status, 201);
  assert.equal(request.data.payment_request.status, 'pending');
  assert.equal(request.data.due_date, app.db.prepare('SELECT due_date FROM member_debts WHERE id = ?')
    .get('approval-debt').due_date);
  assert.equal(app.db.prepare('SELECT remaining_amount FROM member_debts WHERE gym_id = ? AND id = ?')
    .get('demo-gym', 'approval-debt').remaining_amount, 1000);
  assert.equal((await app.request(`/api/debts/approval-debt/payment-requests`, {
    method: 'POST', token: member,
    body: { amount: 1, payment_method: 'cash', receipt_data: 'data:image/svg+xml;base64,PHN2Zz4=' }
  })).status, 400);
  assert.equal((await app.request('/api/debts/approval-debt/payment-requests', {
    method: 'POST', token: member,
    body: { amount: 1, payment_method: 'cash', receipt_data: pngData.replace('image/png', 'image/jpeg') }
  })).status, 400);
  const oversizedReceipt = `data:image/png;base64,${Buffer.alloc(512 * 1024 + 1).toString('base64')}`;
  assert.equal((await app.request('/api/debts/approval-debt/payment-requests', {
    method: 'POST', token: member,
    body: { amount: 1, payment_method: 'cash', receipt_data: oversizedReceipt }
  })).status, 400);
  assert.equal((await app.request(`/api/payment-requests/${request.data.payment_request.id}`, {
    method: 'PATCH', token: member, body: { status: 'approved' }
  })).status, 403);

  const receiptResponse = await fetch(
    `http://127.0.0.1:${app.server.address().port}${request.data.payment_request.receipt_url}`,
    { headers: { authorization: `Bearer ${owner}` } }
  );
  assert.equal(receiptResponse.status, 200);
  assert.equal(receiptResponse.headers.get('content-type'), 'image/png');
  assert.match(receiptResponse.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(Buffer.from(await receiptResponse.arrayBuffer()), Buffer.from(pngData.split(',')[1], 'base64'));

  const rejected = await app.request(`/api/payment-requests/${request.data.payment_request.id}`, {
    method: 'PATCH', token: receptionist,
    body: { status: 'rejected', rejection_reason: 'Reference needs clarification' }
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.payment_request.status, 'rejected');
  assert.equal(rejected.data.payment_request.rejection_reason, 'Reference needs clarification');
  assert.equal(app.db.prepare('SELECT paid_amount, remaining_amount FROM member_debts WHERE id = ?')
    .get('approval-debt').remaining_amount, 1000);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM debt_payments WHERE debt_id = ?')
    .get('approval-debt').count, 0);

  const secondRequest = await app.request('/api/debts/approval-debt/payment-requests', {
    method: 'POST', token: member, body: { amount: 300, payment_method: 'instapay' }
  });
  const approved = await app.request(`/api/payment-requests/${secondRequest.data.payment_request.id}`, {
    method: 'PATCH', token: owner, body: { status: 'approved' }
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.data.payment_request.status, 'approved');
  assert.deepEqual({ ...app.db.prepare(`SELECT paid_amount, remaining_amount, status
    FROM member_debts WHERE gym_id = ? AND id = ?`).get('demo-gym', 'approval-debt') }, {
    paid_amount: 300, remaining_amount: 700, status: 'open'
  });
  assert.deepEqual({ ...app.db.prepare(`SELECT gym_id, debt_id, member_id, amount, note
    FROM debt_payments WHERE gym_id = ? AND debt_id = ?`).get('demo-gym', 'approval-debt') }, {
    gym_id: 'demo-gym',
    debt_id: 'approval-debt',
    member_id: 'demo-member',
    amount: 300,
    note: 'Approved instapay'
  });
  assert.equal((await app.request(`/api/payment-requests/${secondRequest.data.payment_request.id}`, {
    method: 'PATCH', token: receptionist, body: { status: 'approved' }
  })).status, 409);

  const createdGym = await app.request('/api/admin/gyms', {
    method: 'POST', token: admin,
    body: {
      name: 'Isolated Gym', owner_name: 'Other Owner',
      owner_username: 'payment-owner-other', owner_password: 'OtherOwner123!',
      max_members: 5, billing_cycle: 'monthly', subscription_price: 500
    }
  });
  const otherOwner = await app.login('payment-owner-other', 'OtherOwner123!');
  const otherPlan = await app.request('/api/plans', {
    method: 'POST', token: otherOwner,
    body: { name: 'Other plan', duration_days: 30, price: 500 }
  });
  const otherMember = await app.request('/api/members', {
    method: 'POST', token: otherOwner,
    body: {
      name: 'Other member', username: 'payment-member-other', password: 'OtherMember123!',
      plan_id: otherPlan.data.plan.id, paid_amount: 0
    }
  });
  const otherMemberToken = await app.login('payment-member-other', 'OtherMember123!');
  const otherDebt = (await app.request(`/api/members/${otherMember.data.member.id}/debts`, {
    token: otherMemberToken
  })).data.debts[0];
  const otherRequest = await app.request(`/api/debts/${otherDebt.id}/payment-requests`, {
    method: 'POST', token: otherMemberToken,
    body: { amount: 10, payment_method: 'cash', receipt_data: pngData }
  });
  assert.equal(otherRequest.status, 201);
  const ownQueue = await app.request('/api/payment-requests', { token: owner });
  const otherQueue = await app.request('/api/payment-requests', { token: otherOwner });
  assert.ok(ownQueue.data.requests.some((item) => item.id === request.data.payment_request.id));
  assert.ok(ownQueue.data.requests.every((item) => item.gym_id === 'demo-gym'));
  assert.deepEqual(otherQueue.data.requests.map((item) => item.id), [otherRequest.data.payment_request.id]);
  const otherReceiptUrl = otherQueue.data.requests[0].receipt_url;
  assert.ok(otherReceiptUrl);
  const otherReceipt = await fetch(
    `http://127.0.0.1:${app.server.address().port}${otherReceiptUrl}`,
    { headers: { authorization: `Bearer ${otherOwner}` } }
  );
  assert.equal(otherReceipt.status, 200);
  assert.equal((await fetch(
    `http://127.0.0.1:${app.server.address().port}${otherReceiptUrl}`,
    { headers: { authorization: `Bearer ${owner}` } }
  )).status, 404);
  assert.equal((await app.request(`/api/debts/${otherDebt.id}/payment-requests`, {
    method: 'POST', token: member,
    body: { amount: 1, payment_method: 'cash' }
  })).status, 404);
  assert.equal(createdGym.status, 201);
});

test('supplier account payments allocate across invoices and expose debit or credit balances', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'ماء', name_en: 'Water', category: 'drinks',
      selling_price: 10, cost_price: 5, stock_quantity: 0 }
  });
  const supplier = await app.request('/api/suppliers', {
    method: 'POST', token: owner, body: { name: 'Account supplier' }
  });
  const createInvoice = (quantity) => app.request('/api/supplier-purchases', {
    method: 'POST', token: owner, body: {
      supplier_id: supplier.data.supplier.id,
      items: [{ product_id: product.data.product.id, quantity, unit_cost: 50 }]
    }
  });
  const first = await createInvoice(2);
  const second = await createInvoice(1);
  app.db.prepare('UPDATE supplier_purchases SET created_at = ? WHERE gym_id = ? AND id = ?')
    .run('2020-01-01 00:00:00', 'demo-gym', first.data.purchase.id);
  const initial = await app.request('/api/suppliers', { token: owner });
  const initialAccount = initial.data.suppliers.find((item) => item.id === supplier.data.supplier.id);
  assert.equal(initialAccount.balance, 150);
  assert.equal(initialAccount.balance_status, 'debtor');

  const partial = await app.request(`/api/suppliers/${supplier.data.supplier.id}/payments`, {
    method: 'POST', token: owner, body: { amount: 120, note: 'Account payment' }
  });
  assert.equal(partial.status, 201);
  assert.equal(partial.data.balance, 30);
  assert.equal(partial.data.balance_status, 'debtor');
  assert.equal(app.db.prepare('SELECT remaining_amount FROM supplier_purchases WHERE gym_id = ? AND id = ?')
    .get('demo-gym', first.data.purchase.id).remaining_amount, 0);
  assert.equal(app.db.prepare('SELECT remaining_amount FROM supplier_purchases WHERE gym_id = ? AND id = ?')
    .get('demo-gym', second.data.purchase.id).remaining_amount, 30);

  const overpayment = await app.request(`/api/suppliers/${supplier.data.supplier.id}/payments`, {
    method: 'POST', token: owner, body: { amount: 40 }
  });
  assert.equal(overpayment.data.balance, -10);
  assert.equal(overpayment.data.balance_status, 'creditor');
  const payments = app.db.prepare(`SELECT gym_id, supplier_id, supplier_purchase_id, amount
    FROM supplier_payments WHERE supplier_id = ?`).all(supplier.data.supplier.id);
  assert.equal(payments.reduce((sum, item) => sum + item.amount, 0), 160);
  assert.ok(payments.every((item) => item.gym_id === 'demo-gym'));
  assert.ok(payments.some((item) => item.supplier_purchase_id === null));
});

test('staff updates validate and persist role, salary, and commission changes', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const staff = await app.request('/api/users', {
    method: 'POST', token: owner, body: {
      name: 'Flexible staff', username: 'flexible-staff', password: 'Flexible123!',
      role: 'trainer', base_salary: 1000, commission_rate: 5
    }
  });
  const updated = await app.request(`/api/users/${staff.data.user.id}`, {
    method: 'PATCH', token: owner,
    body: { role: 'receptionist', base_salary: 1500, commission_rate: 12.5 }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.user.role, 'receptionist');
  const compensation = app.db.prepare(`SELECT base_salary, commission_rate FROM staff_compensation
    WHERE gym_id = ? AND staff_id = ?`).get('demo-gym', staff.data.user.id);
  assert.equal(compensation.base_salary, 1500);
  assert.equal(compensation.commission_rate, 12.5);
  const roleChange = await app.request(`/api/users/${staff.data.user.id}`, {
    method: 'PATCH', token: owner, body: { role: 'trainer', commission_rate: 8 }
  });
  assert.equal(roleChange.status, 200);
  assert.equal(roleChange.data.user.role, 'trainer');
  const invalidRole = await app.request(`/api/users/${staff.data.user.id}`, {
    method: 'PATCH', token: owner, body: { role: 'owner' }
  });
  assert.equal(invalidRole.status, 400);
});

test('staff QR scans record gym-scoped check-in and check-out timestamps', async (t) => {
  const app = await fixture(t);
  const trainer = await app.login('trainer', 'Trainer123!');
  const receptionist = await app.login('reception', 'Reception123!');
  const qrToken = app.db.prepare('SELECT qr_token FROM gyms WHERE id = ?').get('demo-gym').qr_token;
  const invalid = await app.request('/api/staff/attendance/scan', {
    method: 'POST', token: trainer, body: { qr_token: 'not-this-gym' }
  });
  assert.equal(invalid.status, 403);
  const checkedIn = await app.request('/api/staff/attendance/scan', {
    method: 'POST', token: trainer, body: { qr_token: qrToken }
  });
  assert.equal(checkedIn.status, 201);
  assert.equal(checkedIn.data.action, 'check_in');
  assert.ok(checkedIn.data.attendance.checked_in_at);
  assert.equal(checkedIn.data.attendance.checked_out_at, null);
  const checkedOut = await app.request('/api/staff/attendance/scan', {
    method: 'POST', token: trainer, body: { qr_token: qrToken }
  });
  assert.equal(checkedOut.status, 200);
  assert.equal(checkedOut.data.action, 'check_out');
  assert.ok(checkedOut.data.attendance.checked_out_at);

  const receptionistCheckIn = await app.request('/api/staff/attendance/scan', {
    method: 'POST', token: receptionist, body: { qr_token: qrToken }
  });
  assert.equal(receptionistCheckIn.status, 201);
  const log = await app.request('/api/staff/attendance', { token: receptionist });
  assert.equal(log.status, 200);
  assert.equal(log.data.attendance.length, 2);
  assert.ok(log.data.attendance.every((item) => item.gym_id === 'demo-gym'));

  await app.request('/api/admin/gyms', {
    method: 'POST', token: await app.login('admin', 'Admin123!'),
    body: { name: 'Other Gym', owner_name: 'Other Owner', owner_username: 'other-owner',
      owner_password: 'OtherOwner123!', max_members: 10, billing_cycle: 'monthly', subscription_price: 0 }
  });
  const otherOwner = await app.login('other-owner', 'OtherOwner123!');
  const isolated = await app.request('/api/staff/attendance', { token: otherOwner });
  assert.deepEqual(isolated.data.attendance, []);
});

test('trainers can purchase store items on account with stock deduction and tenant scoping', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const trainer = await app.login('trainer', 'Trainer123!');
  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'وجبة', name_en: 'Snack', category: 'snacks',
      selling_price: 30, cost_price: 10, stock_quantity: 3 }
  });
  assert.equal((await app.request('/api/store/products', { token: trainer })).status, 200);
  const order = await app.request('/api/store/orders', {
    method: 'POST', token: trainer, body: {
      items: [{ product_id: product.data.product.id, quantity: 2 }], paid_amount: 10
    }
  });
  assert.equal(order.status, 201);
  assert.equal(order.data.sale.total, 60);
  assert.equal(order.data.sale.remaining_amount, 50);
  assert.equal(app.db.prepare('SELECT stock_quantity FROM store_products WHERE gym_id = ? AND id = ?')
    .get('demo-gym', product.data.product.id).stock_quantity, 1);
  const storedSale = app.db.prepare(`SELECT buyer_staff_id, remaining_amount FROM store_sales
    WHERE gym_id = ? AND id = ?`).get('demo-gym', order.data.sale.id);
  assert.equal(storedSale.buyer_staff_id, 'demo-trainer');
  assert.equal(storedSale.remaining_amount, 50);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS count FROM member_debts WHERE gym_id = ? AND store_sale_id = ?')
    .get('demo-gym', order.data.sale.id).count, 0);
});

test('store discounts lower net sales and trainer incentives use discounted totals', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const receptionist = await app.login('reception', 'Reception123!');
  await app.request('/api/users/demo-trainer', {
    method: 'PATCH', token: owner,
    body: { base_salary: 0, commission_rate: 20 }
  });
  const product = await app.request('/api/store/products', {
    method: 'POST', token: owner,
    body: { name_ar: 'مكمل', name_en: 'Supplement', category: 'supplements',
      selling_price: 100, cost_price: 50, stock_quantity: 3 }
  });
  const memberOrder = await app.request('/api/store/sales', {
    method: 'POST', token: receptionist, body: {
      member_id: 'demo-member', salesperson_id: 'demo-trainer', discount_percent: 10,
      items: [{ product_id: product.data.product.id, quantity: 1 }]
    }
  });
  assert.equal(memberOrder.status, 201);
  assert.equal(memberOrder.data.sale.subtotal, 100);
  assert.equal(memberOrder.data.sale.discount_amount, 10);
  assert.equal(memberOrder.data.sale.total, 90);
  assert.equal(memberOrder.data.sale.items[0].line_total, 90);
  const trainerOrder = await app.request('/api/store/sales', {
    method: 'POST', token: receptionist, body: {
      buyer_staff_id: 'demo-trainer', salesperson_id: 'demo-trainer', discount_amount: 5,
      items: [{ product_id: product.data.product.id, quantity: 1 }]
    }
  });
  assert.equal(trainerOrder.data.sale.total, 95);
  const tooLargeDiscount = await app.request('/api/store/sales', {
    method: 'POST', token: receptionist, body: {
      discount_amount: 101, items: [{ product_id: product.data.product.id, quantity: 1 }]
    }
  });
  assert.equal(tooLargeDiscount.status, 400);

  const month = new Date().toISOString().slice(0, 7);
  const payroll = await app.request(`/api/payroll?month=${month}`, { token: owner });
  assert.equal(payroll.data.payroll.find((item) => item.id === 'demo-trainer').commissions, 37);
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString().slice(0, 10);
  const report = await app.request(`/api/reports/financial?from=${month}-01&to=${lastDay}`, { token: owner });
  assert.equal(report.data.revenue_breakdown.store_sales, 185);
});

test('platform plan offers persist, validate, and can be cleared', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  const created = await app.request('/api/admin/platform-plans', {
    method: 'POST', token: admin, body: {
      name: 'Discounted plan', price: 1000, offer_price: 750,
      billing_cycle: 'monthly', duration_days: 30, max_active_members: 50, features: {}
    }
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.plan.price, 1000);
  assert.equal(created.data.plan.offer_price, 750);

  const publicPlans = await app.request('/api/public/plans');
  assert.equal(publicPlans.status, 200);
  const publicPlan = publicPlans.data.plans.find((plan) => plan.id === created.data.plan.id);
  assert.equal(publicPlan.offer_price, 750);

  const invalid = await app.request(`/api/admin/platform-plans/${created.data.plan.id}`, {
    method: 'PATCH', token: admin, body: { offer_price: 1200 }
  });
  assert.equal(invalid.status, 400);

  const cleared = await app.request(`/api/admin/platform-plans/${created.data.plan.id}`, {
    method: 'PATCH', token: admin, body: { offer_price: null }
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.plan.offer_price, null);
});

test('platform plan feature flags block member and trainer APIs with upgrade metadata', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  const created = await app.request('/api/admin/platform-plans', {
    method: 'POST', token: admin, body: {
      name: 'Staff only', price: 500, billing_cycle: 'monthly', duration_days: 30,
      max_active_members: 0, features: {
        staff_management: true, payroll_and_leaves: true, trainer_accounts: false,
        member_accounts: false, store_pos: false, suppliers: false, qr_attendance: false,
        financial_reports: false, complaints: false
      }
    }
  });
  assert.equal(created.status, 201);
  app.db.prepare('UPDATE gyms SET platform_plan_id = ?, max_members = 0 WHERE id = ?')
    .run(created.data.plan.id, 'demo-gym');
  const owner = await app.login('owner', 'Owner123!');
  const members = await app.request('/api/members', { token: owner });
  assert.equal(members.status, 403);
  assert.equal(members.data.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(members.data.feature, 'member_accounts');
  const staff = await app.request('/api/users', { token: owner });
  assert.equal(staff.status, 200);
  const trainer = await app.request('/api/users', {
    method: 'POST', token: owner, body: {
      name: 'New trainer', username: 'limited-trainer', password: 'TrainerLimited123!',
      role: 'trainer'
    }
  });
  assert.equal(trainer.status, 403);
  assert.equal(trainer.data.code, 'PLAN_UPGRADE_REQUIRED');
  assert.equal(trainer.data.feature, 'trainer_accounts');
  const report = await app.request('/api/reports/financial', { token: owner });
  assert.equal(report.status, 403);
  assert.equal(report.data.feature, 'financial_reports');
});

test('active-member quota ignores expired and frozen subscription history', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  const created = await app.request('/api/admin/platform-plans', {
    method: 'POST', token: admin, body: {
      name: 'One active member', price: 100, billing_cycle: 'monthly', duration_days: 30,
      max_active_members: 1, features: { member_accounts: true }
    }
  });
  assert.equal(created.status, 201);
  app.db.prepare('UPDATE gyms SET platform_plan_id = ?, max_members = 1 WHERE id = ?')
    .run(created.data.plan.id, 'demo-gym');
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  app.db.prepare('UPDATE subscriptions SET end_date = ? WHERE gym_id = ? AND id = ?')
    .run(yesterday, 'demo-gym', 'demo-subscription');
  const owner = await app.login('owner', 'Owner123!');
  const addFirst = (username) => app.request('/api/members', {
    method: 'POST', token: owner, body: {
      name: username, username, password: 'ActiveMember123!', plan_id: 'demo-plan'
    }
  });
  const first = await addFirst('quota-active-one');
  assert.equal(first.status, 201);
  const overQuota = await addFirst('quota-active-two');
  assert.equal(overQuota.status, 409);
  assert.equal(overQuota.data.code, 'ACTIVE_MEMBER_QUOTA_EXCEEDED');
  const freeze = await app.request(`/api/members/${first.data.member.id}/freeze`, {
    method: 'POST', token: owner, body: { days: 3, reason: 'Quota check' }
  });
  assert.equal(freeze.status, 200);
  const afterFreeze = await addFirst('quota-active-two');
  assert.equal(afterFreeze.status, 201);
  const blockedUnfreeze = await app.request(`/api/members/${first.data.member.id}/unfreeze`, {
    method: 'POST', token: owner
  });
  assert.equal(blockedUnfreeze.status, 409);
  assert.equal(blockedUnfreeze.data.code, 'ACTIVE_MEMBER_QUOTA_EXCEEDED');
});

test('public registration provisions trials and returns a paid WhatsApp handoff', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  const plansForValidation = await app.request('/api/public/plans');
  const trialPlanForValidation = plansForValidation.data.plans.find((plan) => plan.id === 'free-trial');
  const missingTrialPhone = await app.request('/api/public/register', {
    method: 'POST',
    body: { gym_name: 'Missing Phone Trial', owner_name: 'Owner', username: 'missing-phone-trial',
      password: 'TrialOwner123!', platform_plan_id: trialPlanForValidation.id, language: 'en' }
  });
  assert.equal(missingTrialPhone.status, 400);
  const invalidPaidPhone = await app.request('/api/public/register', {
    method: 'POST',
    body: { gym_name: 'Invalid Phone Paid', owner_name: 'Owner', username: 'invalid-phone-paid',
      password: 'PaidOwner123!', owner_phone: 'abc', platform_plan_id: 'starter-staff', language: 'en' }
  });
  assert.equal(invalidPaidPhone.status, 400);
  const settings = await app.request('/api/admin/settings', {
    method: 'PATCH', token: admin, body: {
      trial_days: 10, trial_unlocks_all: true, whatsapp_contact: '01042475134',
      messenger_fallback_url: 'https://m.me/wepsolution'
    }
  });
  assert.equal(settings.status, 200);
  const plans = await app.request('/api/public/plans');
  const trialPlan = plans.data.plans.find((plan) => plan.id === 'free-trial');
  const trial = await app.request('/api/public/register', {
    method: 'POST', body: {
      gym_name: 'Trial Gym', owner_name: 'Trial Owner', username: 'trial-owner',
      password: 'TrialOwner123!', owner_phone: '+201012345678', platform_plan_id: trialPlan.id, language: 'en'
    }
  });
  assert.equal(trial.status, 201);
  assert.equal(trial.data.trial, true);
  assert.equal(trial.data.capabilities.member_accounts, true);
  assert.equal(trial.data.renewal.days_remaining, 10);
  assert.equal((await app.request('/api/dashboard', { token: trial.data.token })).status, 200);

  const paid = await app.request('/api/public/register', {
    method: 'POST', body: {
      gym_name: 'Paid Gym', owner_name: 'Paid Owner', username: 'paid-owner',
      password: 'PaidOwner123!', owner_phone: '+201098765432', platform_plan_id: 'starter-staff', language: 'en'
    }
  });
  assert.equal(paid.status, 201);
  assert.equal(paid.data.trial, false);
  const handoff = new URL(paid.data.whatsapp_url);
  assert.equal(handoff.pathname, '/201042475134');
  assert.match(handoff.searchParams.get('text'), /Paid Gym/);
  assert.match(handoff.searchParams.get('text'), /paid-owner/);
  assert.match(handoff.searchParams.get('text'), /PaidOwner123!/);
  assert.match(handoff.searchParams.get('text'), /Starter Staff & Payroll/);
  assert.match(handoff.searchParams.get('text'), /201098765432/);
  assert.equal(paid.data.messenger_url, 'https://m.me/wepsolution');
  assert.equal(app.db.prepare(`SELECT status FROM signup_orders WHERE owner_username = ?`)
    .get('paid-owner').status, 'pending');
  assert.equal(app.db.prepare(`SELECT status FROM gyms WHERE name = ?`).get('Paid Gym').status, 'suspended');
  assert.equal(app.db.prepare(`SELECT owner_phone FROM gyms WHERE name = ?`).get('Trial Gym').owner_phone, '+201012345678');
  assert.equal(app.db.prepare(`SELECT phone FROM users WHERE username = ?`).get('trial-owner').phone, '+201012345678');
});

test('expired subscriptions preserve reads, block every mutation, and return renewal details', async (t) => {
  const app = await fixture(t);
  const owner = await app.login('owner', 'Owner123!');
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  app.db.prepare('UPDATE gyms SET renewal_date = ? WHERE id = ?').run(yesterday, 'demo-gym');
  const read = await app.request('/api/members', { token: owner });
  assert.equal(read.status, 200);
  const session = await app.request('/api/auth/me', { token: owner });
  assert.equal(session.data.renewal.expired, true);
  assert.equal(session.data.renewal.whatsapp_url, 'https://wa.me/201042475134');
  for (const [method, body] of [
    ['POST', { name: 'blocked package', duration_days: 30 }],
    ['PUT', { name: 'blocked' }],
    ['PATCH', { phone: '+201234567890' }],
    ['DELETE', undefined]
  ]) {
    const response = await app.request('/api/members/demo-member', { method, token: owner, body });
    assert.equal(response.status, 403);
    assert.equal(response.data.code, 'SUBSCRIPTION_EXPIRED');
    assert.equal(response.data.whatsapp_url, 'https://wa.me/201042475134');
    assert.match(response.data.error, /wep solution/);
  }
});

test('starter-staff is protected and ordinary plans delete after reassignment', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  app.db.prepare("UPDATE gyms SET platform_plan_id = 'starter-staff' WHERE id = 'demo-gym'").run();
  const protectedStarter = await app.request('/api/admin/platform-plans/starter-staff', {
    method: 'DELETE', token: admin
  });
  assert.equal(protectedStarter.status, 409);
  assert.match(protectedStarter.data.error, /محمي/);

  app.db.prepare("UPDATE gyms SET platform_plan_id = 'growth' WHERE id = 'demo-gym'").run();
  const growthBlocked = await app.request('/api/admin/platform-plans/growth', {
    method: 'DELETE', token: admin
  });
  assert.equal(growthBlocked.status, 409);
  app.db.prepare("UPDATE gyms SET platform_plan_id = 'scale' WHERE id = 'demo-gym'").run();
  const deletedGrowth = await app.request('/api/admin/platform-plans/growth', {
    method: 'DELETE', token: admin
  });
  assert.equal(deletedGrowth.status, 200);
  assert.equal(app.db.prepare('SELECT 1 FROM platform_plans WHERE id = ?').get('growth'), undefined);
});

test('super admin gym deletion cascades tenant-scoped records', async (t) => {
  const app = await fixture(t);
  const admin = await app.login('admin', 'Admin123!');
  const response = await app.request('/api/admin/gyms/demo-gym', {
    method: 'DELETE', token: admin
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.deleted, true);
  assert.equal(app.db.prepare('SELECT 1 FROM gyms WHERE id = ?').get('demo-gym'), undefined);
  assert.equal(app.db.prepare('SELECT 1 FROM users WHERE gym_id = ?').get('demo-gym'), undefined);
  assert.equal(app.db.prepare('SELECT 1 FROM plans WHERE gym_id = ?').get('demo-gym'), undefined);
});
