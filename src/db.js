import { randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedTenantCatalog } from './catalog.js';

const demoAccounts = [
  ['admin', 'Admin123!', 'مدير المنصة', 'super_admin', null],
  ['owner', 'Owner123!', 'أحمد صاحب الجيم', 'owner', 'demo-gym'],
  ['reception', 'Reception123!', 'موظف الاستقبال', 'receptionist', 'demo-gym'],
  ['trainer', 'Trainer123!', 'كابتن التدريب', 'trainer', 'demo-gym'],
  ['member', 'Member123!', 'محمد المتدرب', 'member', 'demo-gym']
];

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `${salt.toString('base64url')}.${hash.toString('base64url')}`;
}

export function verifyPassword(password, passwordHash) {
  const [saltText, hashText] = passwordHash.split('.');
  if (!saltText || !hashText) return false;
  const expected = Buffer.from(hashText, 'base64url');
  const actual = scryptSync(password, Buffer.from(saltText, 'base64url'), expected.length);
  return actual.length === expected.length && actual.equals(expected);
}

export function createDatabase(
  path = process.env.DB_PATH || 'data/gym.sqlite',
  { seedDemo = process.env.NODE_ENV !== 'production' } = {}
) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS gyms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_phone TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      subscription_start TEXT NOT NULL,
      billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
      subscription_price REAL NOT NULL DEFAULT 0 CHECK (subscription_price >= 0),
      renewal_date TEXT NOT NULL,
      max_members INTEGER NOT NULL CHECK (max_members >= 0),
      qr_token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS platform_plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL DEFAULT '',
      name_en TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
      billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      max_active_members INTEGER CHECK (max_active_members IS NULL OR max_active_members >= 0),
      is_trial INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1)),
      featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      features TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS signup_orders (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      platform_plan_id TEXT NOT NULL REFERENCES platform_plans(id),
      owner_username TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'activated', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS platform_transactions (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
      category TEXT NOT NULL,
      gross_amount REAL NOT NULL CHECK (gross_amount >= 0),
      commission_rate REAL NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
      commission_amount REAL NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
      commission_recipient_id TEXT,
      commission_recipient_name TEXT,
      net_after_commission REAL NOT NULL DEFAULT 0 CHECK (net_after_commission >= 0),
      currency TEXT NOT NULL DEFAULT 'EGP',
      occurred_at TEXT NOT NULL,
      gym_id TEXT REFERENCES gyms(id) ON DELETE SET NULL,
      notes TEXT NOT NULL DEFAULT '',
      receipt_ref TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS platform_split_rules (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('partner', 'staff', 'reinvestment', 'reserve', 'custom')),
      percentage REAL NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS platform_transaction_splits (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES platform_transactions(id) ON DELETE CASCADE,
      rule_id TEXT REFERENCES platform_split_rules(id) ON DELETE SET NULL,
      label TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      percentage REAL NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      amount REAL NOT NULL CHECK (amount >= 0)
    );
    CREATE TABLE IF NOT EXISTS platform_payouts (
      id TEXT PRIMARY KEY,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('sales_rep', 'partner', 'staff', 'reinvestment', 'reserve', 'custom')),
      recipient_name TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      period_month TEXT NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_platform_transactions_occurred ON platform_transactions(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_platform_transactions_type ON platform_transactions(type, occurred_at);
    CREATE INDEX IF NOT EXISTS idx_platform_transaction_splits_tx ON platform_transaction_splits(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_platform_payouts_period ON platform_payouts(period_month, recipient_name);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      gym_id TEXT REFERENCES gyms(id),
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('super_admin', 'owner', 'receptionist', 'trainer', 'member')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      CHECK ((role = 'super_admin' AND gym_id IS NULL) OR (role != 'super_admin' AND gym_id IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      name TEXT NOT NULL,
      duration_days INTEGER NOT NULL CHECK (duration_days > 0),
      total_sessions INTEGER CHECK (total_sessions IS NULL OR total_sessions > 0),
      sessions_per_week INTEGER CHECK (sessions_per_week IS NULL OR sessions_per_week > 0),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      user_id TEXT NOT NULL,
      assigned_trainer_id TEXT,
      referred_by_member_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      UNIQUE (gym_id, user_id),
      FOREIGN KEY (gym_id, user_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, assigned_trainer_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      total_sessions INTEGER CHECK (total_sessions IS NULL OR total_sessions > 0),
      remaining_sessions INTEGER CHECK (remaining_sessions IS NULL OR remaining_sessions >= 0),
      sessions_per_week INTEGER CHECK (sessions_per_week IS NULL OR sessions_per_week > 0),
      kind TEXT NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'renewal')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, plan_id) REFERENCES plans(gym_id, id),
      CHECK ((total_sessions IS NULL AND remaining_sessions IS NULL) OR
             (total_sessions IS NOT NULL AND remaining_sessions IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      subscription_id TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, subscription_id) REFERENCES subscriptions(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS staff_attendance (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      staff_id TEXT NOT NULL,
      checked_in_at TEXT NOT NULL DEFAULT (datetime('now')),
      checked_out_at TEXT,
      FOREIGN KEY (gym_id, staff_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS checkins (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      subscription_id TEXT NOT NULL,
      checked_in_at TEXT NOT NULL,
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, subscription_id) REFERENCES subscriptions(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS checkin_attempts (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT,
      member_name TEXT NOT NULL,
      approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
      reason TEXT NOT NULL,
      package_name TEXT,
      remaining_sessions INTEGER,
      sessions_per_week INTEGER,
      expiry_date TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL DEFAULT '',
      name_en TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL,
      instructions_en TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      muscle_group TEXT NOT NULL DEFAULT '',
      muscle_group_en TEXT NOT NULL DEFAULT '',
      equipment TEXT NOT NULL DEFAULT '',
      equipment_en TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT 'beginner',
      tips TEXT NOT NULL DEFAULT '',
      tips_en TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      source_id TEXT,
      source_license TEXT NOT NULL DEFAULT '',
      source_license_url TEXT NOT NULL DEFAULT '',
      source_author TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS exercise_alternatives (
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      exercise_id TEXT NOT NULL,
      alternative_id TEXT NOT NULL,
      PRIMARY KEY (gym_id, exercise_id, alternative_id),
      FOREIGN KEY (gym_id, exercise_id) REFERENCES exercises(gym_id, id),
      FOREIGN KEY (gym_id, alternative_id) REFERENCES exercises(gym_id, id),
      CHECK (exercise_id != alternative_id)
    );
    CREATE TABLE IF NOT EXISTS workout_plans (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      trainer_id TEXT NOT NULL,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, trainer_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS workout_exercises (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      workout_plan_id TEXT NOT NULL,
      exercise_id TEXT NOT NULL,
      day_label TEXT NOT NULL DEFAULT 'Day 1',
      sets INTEGER NOT NULL CHECK (sets > 0),
      reps TEXT NOT NULL,
      rest_seconds INTEGER NOT NULL DEFAULT 60 CHECK (rest_seconds >= 0),
      target_weight REAL CHECK (target_weight IS NULL OR target_weight >= 0),
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, workout_plan_id) REFERENCES workout_plans(gym_id, id),
      FOREIGN KEY (gym_id, exercise_id) REFERENCES exercises(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS workout_logs (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      workout_exercise_id TEXT NOT NULL,
      session_date TEXT NOT NULL,
      set_number INTEGER NOT NULL CHECK (set_number > 0),
      reps_completed INTEGER NOT NULL CHECK (reps_completed > 0),
      weight REAL NOT NULL DEFAULT 0 CHECK (weight >= 0),
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, workout_exercise_id) REFERENCES workout_exercises(gym_id, id),
      UNIQUE (gym_id, member_id, workout_exercise_id, session_date, set_number)
    );
    CREATE TABLE IF NOT EXISTS workout_templates (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      trainer_id TEXT NOT NULL,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, trainer_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS template_exercises (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      template_id TEXT NOT NULL,
      exercise_id TEXT NOT NULL,
      day_label TEXT NOT NULL DEFAULT 'Day 1',
      sets INTEGER NOT NULL CHECK (sets > 0),
      reps TEXT NOT NULL,
      rest_seconds INTEGER NOT NULL DEFAULT 60 CHECK (rest_seconds >= 0),
      target_weight REAL CHECK (target_weight IS NULL OR target_weight >= 0),
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (gym_id, template_id) REFERENCES workout_templates(gym_id, id),
      FOREIGN KEY (gym_id, exercise_id) REFERENCES exercises(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS nutrition_plans (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      trainer_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      target_calories REAL CHECK (target_calories IS NULL OR target_calories >= 0),
      target_protein REAL CHECK (target_protein IS NULL OR target_protein >= 0),
      target_carbs REAL CHECK (target_carbs IS NULL OR target_carbs >= 0),
      target_fats REAL CHECK (target_fats IS NULL OR target_fats >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, trainer_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS foods (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      name TEXT NOT NULL,
      name_ar TEXT NOT NULL DEFAULT '',
      name_en TEXT NOT NULL DEFAULT '',
      serving_label TEXT NOT NULL DEFAULT 'serving',
      serving_weight_g REAL NOT NULL DEFAULT 100 CHECK (serving_weight_g > 0),
      calories REAL NOT NULL DEFAULT 0 CHECK (calories >= 0),
      protein REAL NOT NULL DEFAULT 0 CHECK (protein >= 0),
      carbs REAL NOT NULL DEFAULT 0 CHECK (carbs >= 0),
      fats REAL NOT NULL DEFAULT 0 CHECK (fats >= 0),
      source TEXT NOT NULL DEFAULT 'manual',
      source_id TEXT,
      UNIQUE (gym_id, id),
      UNIQUE (gym_id, name)
    );
    CREATE TABLE IF NOT EXISTS nutrition_meals (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      nutrition_plan_id TEXT NOT NULL,
      meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
      title TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, nutrition_plan_id) REFERENCES nutrition_plans(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS nutrition_items (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      meal_id TEXT NOT NULL,
      food_id TEXT NOT NULL,
      alternative_food_id TEXT,
      quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
      quantity_g REAL CHECK (quantity_g IS NULL OR quantity_g > 0),
      notes TEXT NOT NULL DEFAULT '',
      FOREIGN KEY (gym_id, meal_id) REFERENCES nutrition_meals(gym_id, id),
      FOREIGN KEY (gym_id, food_id) REFERENCES foods(gym_id, id),
      FOREIGN KEY (gym_id, alternative_food_id) REFERENCES foods(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
      response TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS store_products (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      name_ar TEXT NOT NULL,
      name_en TEXT NOT NULL,
      category TEXT NOT NULL,
      selling_price REAL NOT NULL CHECK (selling_price >= 0),
      cost_price REAL NOT NULL CHECK (cost_price >= 0),
      stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
      low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS store_sales (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT,
      created_by TEXT NOT NULL,
      buyer_staff_id TEXT,
      salesperson_id TEXT,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'instapay_transfer', 'card')),
      total REAL NOT NULL CHECK (total >= 0),
      subtotal REAL NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
      discount_amount REAL NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
      discount_percent REAL NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
      paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
      remaining_amount REAL NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, buyer_staff_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, salesperson_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS store_sale_items (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      sale_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price REAL NOT NULL CHECK (unit_price >= 0),
      unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
      line_total REAL NOT NULL CHECK (line_total >= 0),
      FOREIGN KEY (gym_id, sale_id) REFERENCES store_sales(gym_id, id),
      FOREIGN KEY (gym_id, product_id) REFERENCES store_products(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS staff_compensation (
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      staff_id TEXT NOT NULL,
      base_salary REAL NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
      commission_rate REAL NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
      pay_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (pay_cycle IN ('monthly', 'biweekly', 'weekly')),
      bonus_rules TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (gym_id, staff_id),
      FOREIGN KEY (gym_id, staff_id) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS leave_requests (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      staff_id TEXT NOT NULL,
      leave_type TEXT NOT NULL CHECK (leave_type IN ('annual', 'sick', 'casual')),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, staff_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, reviewed_by) REFERENCES users(gym_id, id),
      CHECK (end_date >= start_date)
    );
    CREATE TABLE IF NOT EXISTS payroll_adjustments (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      staff_id TEXT NOT NULL,
      payroll_month TEXT NOT NULL,
      adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('bonus', 'deduction', 'commission')),
      amount REAL NOT NULL CHECK (amount >= 0),
      description TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, staff_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS payroll_payments (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      staff_id TEXT NOT NULL,
      payroll_month TEXT NOT NULL,
      base_salary REAL NOT NULL CHECK (base_salary >= 0),
      commissions REAL NOT NULL CHECK (commissions >= 0),
      bonuses REAL NOT NULL CHECK (bonuses >= 0),
      deductions REAL NOT NULL CHECK (deductions >= 0),
      net_amount REAL NOT NULL CHECK (net_amount >= 0),
      paid_by TEXT NOT NULL,
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, staff_id, payroll_month),
      FOREIGN KEY (gym_id, staff_id) REFERENCES users(gym_id, id),
      FOREIGN KEY (gym_id, paid_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS operating_expenses (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount >= 0),
      expense_date TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, created_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS subscription_freezes (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      subscription_id TEXT NOT NULL,
      freeze_days INTEGER NOT NULL CHECK (freeze_days > 0),
      reason TEXT NOT NULL,
      frozen_at TEXT NOT NULL DEFAULT (datetime('now')),
      resumed_at TEXT,
      FOREIGN KEY (gym_id, subscription_id) REFERENCES subscriptions(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS supplier_purchases (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      supplier_id TEXT NOT NULL,
      total_amount REAL NOT NULL CHECK (total_amount >= 0),
      paid_amount REAL NOT NULL CHECK (paid_amount >= 0),
      remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, supplier_id) REFERENCES suppliers(gym_id, id),
      CHECK (paid_amount + remaining_amount = total_amount)
    );
    CREATE TABLE IF NOT EXISTS supplier_purchase_items (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      supplier_purchase_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
      line_total REAL NOT NULL CHECK (line_total >= 0),
      FOREIGN KEY (gym_id, supplier_purchase_id) REFERENCES supplier_purchases(gym_id, id),
      FOREIGN KEY (gym_id, product_id) REFERENCES store_products(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS supplier_payments (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      supplier_purchase_id TEXT,
      supplier_id TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, supplier_purchase_id) REFERENCES supplier_purchases(gym_id, id),
      FOREIGN KEY (gym_id, supplier_id) REFERENCES suppliers(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS member_debts (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('subscription', 'store')),
      subscription_id TEXT,
      store_sale_id TEXT,
      total_amount REAL NOT NULL CHECK (total_amount >= 0),
      paid_amount REAL NOT NULL CHECK (paid_amount >= 0),
      remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'overdue', 'paid')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, subscription_id) REFERENCES subscriptions(gym_id, id),
      FOREIGN KEY (gym_id, store_sale_id) REFERENCES store_sales(gym_id, id),
      CHECK (paid_amount + remaining_amount = total_amount),
      CHECK ((source_type = 'subscription' AND subscription_id IS NOT NULL AND store_sale_id IS NULL) OR
             (source_type = 'store' AND store_sale_id IS NOT NULL AND subscription_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS debt_payments (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      debt_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      paid_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, debt_id) REFERENCES member_debts(gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS payment_requests (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      debt_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_method TEXT NOT NULL CHECK (
        payment_method IN ('vodafone_cash', 'instapay', 'cash', 'other')
      ),
      transfer_reference TEXT NOT NULL DEFAULT '',
      receipt_mime TEXT CHECK (
        receipt_mime IS NULL OR receipt_mime IN ('image/png', 'image/jpeg', 'image/webp')
      ),
      receipt_data BLOB,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (gym_id, id),
      FOREIGN KEY (gym_id, debt_id) REFERENCES member_debts(gym_id, id),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, reviewed_by) REFERENCES users(gym_id, id),
      CHECK ((receipt_mime IS NULL AND receipt_data IS NULL) OR
             (receipt_mime IS NOT NULL AND receipt_data IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS debt_reminder_logs (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      debt_id TEXT,
      subscription_id TEXT,
      reminder_type TEXT NOT NULL CHECK (reminder_type IN ('debt', 'overdue', 'subscription')),
      sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      sent_by TEXT NOT NULL,
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, debt_id) REFERENCES member_debts(gym_id, id),
      FOREIGN KEY (gym_id, subscription_id) REFERENCES subscriptions(gym_id, id),
      FOREIGN KEY (gym_id, sent_by) REFERENCES users(gym_id, id)
    );
    CREATE TABLE IF NOT EXISTS gym_referral_settings (
      gym_id TEXT PRIMARY KEY REFERENCES gyms(id),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
      bonus_amount REAL NOT NULL DEFAULT 0 CHECK (bonus_amount >= 0),
      reward_mode TEXT NOT NULL DEFAULT 'subscription' CHECK (reward_mode IN ('subscription', 'store')),
      activation_rule TEXT NOT NULL DEFAULT 'first_payment'
        CHECK (activation_rule IN ('first_payment', 'full_payment'))
    );
    CREATE TABLE IF NOT EXISTS referral_transactions (
      id TEXT PRIMARY KEY,
      gym_id TEXT NOT NULL REFERENCES gyms(id),
      member_id TEXT NOT NULL,
      referred_member_id TEXT,
      transaction_type TEXT NOT NULL CHECK (transaction_type IN ('earned', 'redeemed')),
      reward_mode TEXT NOT NULL CHECK (reward_mode IN ('subscription', 'store')),
      amount REAL NOT NULL CHECK (amount > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (gym_id, member_id) REFERENCES members(gym_id, id),
      FOREIGN KEY (gym_id, referred_member_id) REFERENCES members(gym_id, id)
    );
    CREATE INDEX IF NOT EXISTS idx_supplier_purchases_balance ON supplier_purchases(gym_id, remaining_amount);
    CREATE INDEX IF NOT EXISTS idx_member_debts_member ON member_debts(gym_id, member_id, status, due_date);
    CREATE INDEX IF NOT EXISTS idx_payment_requests_review
      ON payment_requests(gym_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_debt_reminder_logs ON debt_reminder_logs(gym_id, sent_at);
    CREATE INDEX IF NOT EXISTS idx_members_gym ON members(gym_id);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_member ON subscriptions(gym_id, member_id, end_date);
    CREATE INDEX IF NOT EXISTS idx_checkins_occupancy ON checkins(gym_id, checked_in_at);
    CREATE INDEX IF NOT EXISTS idx_attempts_recent ON checkin_attempts(gym_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_complaints_gym ON complaints(gym_id, status);
    CREATE INDEX IF NOT EXISTS idx_payments_gym ON payments(gym_id, paid_at);
    CREATE INDEX IF NOT EXISTS idx_workout_logs_member ON workout_logs(gym_id, member_id, session_date);
    CREATE INDEX IF NOT EXISTS idx_store_products_stock ON store_products(gym_id, stock_quantity);
    CREATE INDEX IF NOT EXISTS idx_store_sales_date ON store_sales(gym_id, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_attendance_open
      ON staff_attendance(gym_id, staff_id) WHERE checked_out_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_staff_attendance_log
      ON staff_attendance(gym_id, checked_in_at);
    CREATE INDEX IF NOT EXISTS idx_leave_requests_staff ON leave_requests(gym_id, staff_id, start_date);
    CREATE INDEX IF NOT EXISTS idx_payroll_adjustments_month ON payroll_adjustments(gym_id, payroll_month, staff_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON operating_expenses(gym_id, expense_date);
  `);
  const payoutSql = db.prepare(`SELECT sql FROM sqlite_master
    WHERE type='table' AND name='platform_payouts'`).get()?.sql || '';
  if (payoutSql && !payoutSql.includes("'custom'")) {
    db.exec(`CREATE TABLE platform_payouts_migrated (
        id TEXT PRIMARY KEY,
        recipient_type TEXT NOT NULL CHECK (recipient_type IN ('sales_rep', 'partner', 'staff', 'reinvestment', 'reserve', 'custom')),
        recipient_name TEXT NOT NULL,
        amount REAL NOT NULL CHECK (amount >= 0),
        period_month TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        paid_at TEXT NOT NULL DEFAULT (datetime('now')),
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL
      );
      INSERT INTO platform_payouts_migrated
        (id,recipient_type,recipient_name,amount,period_month,period_start,period_end,paid_at,notes,created_by)
      SELECT id,recipient_type,recipient_name,amount,period_month,period_start,period_end,paid_at,notes,created_by
      FROM platform_payouts;
      DROP TABLE platform_payouts;
      ALTER TABLE platform_payouts_migrated RENAME TO platform_payouts;
      CREATE INDEX IF NOT EXISTS idx_platform_payouts_period ON platform_payouts(period_month, recipient_name);`);
  }
  const workoutColumns = db.prepare('PRAGMA table_info(workout_exercises)').all();
  const planColumns = db.prepare('PRAGMA table_info(plans)').all();
  const gymColumns = db.prepare('PRAGMA table_info(gyms)').all();
  for (const [column, definition] of [
    ['owner_phone', "TEXT NOT NULL DEFAULT ''"],
    ['platform_plan_id', 'TEXT'],
    ['is_trial', 'INTEGER NOT NULL DEFAULT 0'],
    ['trial_end', 'TEXT'],
    ['platform_plan_features', 'TEXT']
  ]) {
    if (!gymColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE gyms ADD COLUMN ${column} ${definition}`);
    }
  }
  const platformPlanColumns = db.prepare('PRAGMA table_info(platform_plans)').all();
  for (const [column, definition] of [
    ['name_ar', "TEXT NOT NULL DEFAULT ''"],
    ['name_en', "TEXT NOT NULL DEFAULT ''"],
    ['featured', 'INTEGER NOT NULL DEFAULT 0'],
    ['sort_order', 'INTEGER NOT NULL DEFAULT 0'],
    ['offer_price', 'REAL']
  ]) {
    if (!platformPlanColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE platform_plans ADD COLUMN ${column} ${definition}`);
    }
  }
  db.exec(`UPDATE platform_plans SET name_ar = name WHERE name_ar = '';
    UPDATE platform_plans SET name_en = name WHERE name_en = '';
    UPDATE gyms SET platform_plan_features = (
      SELECT features FROM platform_plans WHERE platform_plans.id = gyms.platform_plan_id
    ) WHERE platform_plan_id IS NOT NULL AND (platform_plan_features IS NULL OR platform_plan_features = '')`);
  if (!planColumns.some((column) => column.name === 'sessions_per_week')) {
    db.exec('ALTER TABLE plans ADD COLUMN sessions_per_week INTEGER');
  }
  if (!planColumns.some((column) => column.name === 'status')) {
    db.exec("ALTER TABLE plans ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  const subscriptionColumns = db.prepare('PRAGMA table_info(subscriptions)').all();
  for (const [column, definition] of [
    ['frozen_at', 'TEXT'],
    ['frozen_until', 'TEXT'],
    ['freeze_days', 'INTEGER'],
    ['freeze_reason', "TEXT NOT NULL DEFAULT ''"]
  ]) {
    if (!subscriptionColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE subscriptions ADD COLUMN ${column} ${definition}`);
    }
  }
  if (!subscriptionColumns.some((column) => column.name === 'sessions_per_week')) {
    db.exec('ALTER TABLE subscriptions ADD COLUMN sessions_per_week INTEGER');
  }
  if (!subscriptionColumns.some((column) => column.name === 'kind')) {
    db.exec("ALTER TABLE subscriptions ADD COLUMN kind TEXT NOT NULL DEFAULT 'renewal'");
    db.exec(`UPDATE subscriptions SET kind = 'new' WHERE id IN (
      SELECT s.id FROM subscriptions s WHERE s.rowid = (
        SELECT MIN(first.rowid) FROM subscriptions first
        WHERE first.gym_id = s.gym_id AND first.member_id = s.member_id
      )
    )`);
  }
  const exerciseColumns = db.prepare('PRAGMA table_info(exercises)').all();
  for (const [column, definition] of [
    ['name_ar', "TEXT NOT NULL DEFAULT ''"],
    ['name_en', "TEXT NOT NULL DEFAULT ''"],
    ['instructions_en', "TEXT NOT NULL DEFAULT ''"],
    ['muscle_group', "TEXT NOT NULL DEFAULT ''"],
    ['muscle_group_en', "TEXT NOT NULL DEFAULT ''"],
    ['equipment', "TEXT NOT NULL DEFAULT ''"],
    ['equipment_en', "TEXT NOT NULL DEFAULT ''"],
    ['level', "TEXT NOT NULL DEFAULT 'beginner'"],
    ['tips', "TEXT NOT NULL DEFAULT ''"],
    ['tips_en', "TEXT NOT NULL DEFAULT ''"],
    ['source', "TEXT NOT NULL DEFAULT 'manual'"],
    ['source_id', 'TEXT'],
    ['source_license', "TEXT NOT NULL DEFAULT ''"],
    ['source_license_url', "TEXT NOT NULL DEFAULT ''"],
    ['source_author', "TEXT NOT NULL DEFAULT ''"]
  ]) {
    if (!exerciseColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE exercises ADD COLUMN ${column} ${definition}`);
    }
  }
  const foodColumns = db.prepare('PRAGMA table_info(foods)').all();
  for (const [column, definition] of [
    ['name_ar', "TEXT NOT NULL DEFAULT ''"],
    ['name_en', "TEXT NOT NULL DEFAULT ''"],
    ['serving_weight_g', 'REAL NOT NULL DEFAULT 100'],
    ['source', "TEXT NOT NULL DEFAULT 'manual'"],
    ['source_id', 'TEXT']
  ]) {
    if (!foodColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE foods ADD COLUMN ${column} ${definition}`);
    }
  }
  const nutritionPlanColumns = db.prepare('PRAGMA table_info(nutrition_plans)').all();
  for (const column of ['target_calories', 'target_protein', 'target_carbs', 'target_fats']) {
    if (!nutritionPlanColumns.some((item) => item.name === column)) {
      db.exec(`ALTER TABLE nutrition_plans ADD COLUMN ${column} REAL`);
    }
  }
  const nutritionItemColumns = db.prepare('PRAGMA table_info(nutrition_items)').all();
  if (!nutritionItemColumns.some((item) => item.name === 'quantity_g')) {
    db.exec('ALTER TABLE nutrition_items ADD COLUMN quantity_g REAL');
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_food_source
    ON foods(gym_id, source, source_id) WHERE source_id IS NOT NULL`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_exercise_source
    ON exercises(gym_id, source, source_id) WHERE source_id IS NOT NULL`);
  db.exec(`UPDATE exercises SET image_url = '/assets/male-athlete.svg'
    WHERE image_url IS NULL OR image_url != '/assets/male-athlete.svg'`);
  db.exec(`UPDATE exercises SET name_ar = name WHERE name_ar = '';
    UPDATE exercises SET name_en = name WHERE name_en = '';
    UPDATE exercises SET instructions_en = instructions WHERE instructions_en = '';
    UPDATE exercises SET muscle_group_en = muscle_group WHERE muscle_group_en = '';
    UPDATE exercises SET equipment_en = equipment WHERE equipment_en = '';
    UPDATE exercises SET tips_en = tips WHERE tips_en = '';
    UPDATE foods SET name_ar = name WHERE name_ar = '';
    UPDATE foods SET name_en = name WHERE name_en = '';`);
  const attemptColumns = db.prepare('PRAGMA table_info(checkin_attempts)').all();
  if (!attemptColumns.some((column) => column.name === 'package_name')) {
    db.exec('ALTER TABLE checkin_attempts ADD COLUMN package_name TEXT');
  }
  if (!attemptColumns.some((column) => column.name === 'remaining_sessions')) {
    db.exec('ALTER TABLE checkin_attempts ADD COLUMN remaining_sessions INTEGER');
  }
  if (!attemptColumns.some((column) => column.name === 'sessions_per_week')) {
    db.exec('ALTER TABLE checkin_attempts ADD COLUMN sessions_per_week INTEGER');
  }
  if (!attemptColumns.some((column) => column.name === 'expiry_date')) {
    db.exec('ALTER TABLE checkin_attempts ADD COLUMN expiry_date TEXT');
  }
  if (!workoutColumns.some((column) => column.name === 'day_label')) {
    db.exec("ALTER TABLE workout_exercises ADD COLUMN day_label TEXT NOT NULL DEFAULT 'Day 1'");
  }
  if (!workoutColumns.some((column) => column.name === 'rest_seconds')) {
    db.exec('ALTER TABLE workout_exercises ADD COLUMN rest_seconds INTEGER NOT NULL DEFAULT 60');
  }
  if (!workoutColumns.some((column) => column.name === 'target_weight')) {
    db.exec('ALTER TABLE workout_exercises ADD COLUMN target_weight REAL');
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((column) => column.name === 'status')) {
    db.exec(`ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
      CHECK (status IN ('active', 'inactive'))`);
  }
  if (!userColumns.some((column) => column.name === 'phone')) {
    db.exec("ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
  }
  const memberColumns = db.prepare('PRAGMA table_info(members)').all();
  if (!memberColumns.some((column) => column.name === 'referred_by_member_id')) {
    db.exec('ALTER TABLE members ADD COLUMN referred_by_member_id TEXT');
  }
  const saleColumns = db.prepare('PRAGMA table_info(store_sales)').all();
  if (!saleColumns.some((column) => column.name === 'subtotal')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN subtotal REAL NOT NULL DEFAULT 0');
    db.exec('UPDATE store_sales SET subtotal = total');
  }
  if (!saleColumns.some((column) => column.name === 'discount_amount')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0');
  }
  if (!saleColumns.some((column) => column.name === 'discount_percent')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN discount_percent REAL NOT NULL DEFAULT 0');
  }
  if (!saleColumns.some((column) => column.name === 'buyer_staff_id')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN buyer_staff_id TEXT');
  }
  if (!saleColumns.some((column) => column.name === 'salesperson_id')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN salesperson_id TEXT');
  }
  if (!saleColumns.some((column) => column.name === 'paid_amount')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0');
    db.exec('UPDATE store_sales SET paid_amount = total');
  }
  if (!saleColumns.some((column) => column.name === 'remaining_amount')) {
    db.exec('ALTER TABLE store_sales ADD COLUMN remaining_amount REAL NOT NULL DEFAULT 0');
  }
  const supplierPaymentColumns = db.prepare('PRAGMA table_info(supplier_payments)').all();
  if (supplierPaymentColumns.find((column) => column.name === 'supplier_purchase_id')?.notnull) {
    db.exec(`CREATE TABLE supplier_payments_migrated (
        id TEXT PRIMARY KEY,
        gym_id TEXT NOT NULL REFERENCES gyms(id),
        supplier_purchase_id TEXT,
        supplier_id TEXT NOT NULL,
        amount REAL NOT NULL CHECK (amount > 0),
        note TEXT NOT NULL DEFAULT '',
        paid_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (gym_id, supplier_purchase_id) REFERENCES supplier_purchases(gym_id, id),
        FOREIGN KEY (gym_id, supplier_id) REFERENCES suppliers(gym_id, id)
      );
      INSERT INTO supplier_payments_migrated
        (id, gym_id, supplier_purchase_id, supplier_id, amount, note, paid_at)
        SELECT id, gym_id, supplier_purchase_id, supplier_id, amount, note, paid_at
        FROM supplier_payments;
      DROP TABLE supplier_payments;
      ALTER TABLE supplier_payments_migrated RENAME TO supplier_payments;`);
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_exercises_gym_id
    ON workout_exercises(gym_id, id)`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_nutrition_plans_gym_id
    ON nutrition_plans(gym_id, id)`);
  const fullFeatures = {
    staff_management: true,
    payroll_leaves_advances_deductions: true,
    member_records_and_billing: true,
    trainer_accounts: true,
    member_accounts: true,
    qr_attendance: true,
    store_pos: true,
    suppliers: true,
    expenses: true,
    workout_nutrition: true,
    complaints: true,
    financial_reports: true
  };
  const tier1Features = {
    ...fullFeatures,
    trainer_accounts: false,
    member_accounts: false,
    qr_attendance: false,
    store_pos: false,
    suppliers: false,
    workout_nutrition: false,
    complaints: false
  };
  const tier2Features = { ...tier1Features, trainer_accounts: true, member_accounts: true };
  const presets = [
    ['free-trial', 'Free Trial', 'التجربة المجانية', 'Free Trial', 0, 'monthly', 7, null, 1, 1, 0, fullFeatures],
    ['starter-staff', 'Starter Staff & Payroll', 'الفئة 1 - التشغيل والموظفون', 'Tier 1 - Operations & Staff', 500, 'monthly', 30, 0, 0, 0, 1, tier1Features],
    ['growth', 'Tier 2 - Growth', 'الفئة 2 - النمو', 'Tier 2 - Growth', 900, 'monthly', 30, 50, 0, 1, 2, tier2Features],
    ['scale', 'Tier 3 - Scale', 'الفئة 3 - التوسع', 'Tier 3 - Scale', 1500, 'monthly', 30, 100, 0, 0, 3, { ...tier2Features, qr_attendance: true, store_pos: true, suppliers: true, expenses: true, workout_nutrition: true, complaints: true, financial_reports: true }]
  ];
  const insertPreset = db.prepare(`INSERT OR IGNORE INTO platform_plans
    (id, name, name_ar, name_en, price, billing_cycle, duration_days, max_active_members,
     is_trial, featured, sort_order, features)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const [id, name, nameAr, nameEn, price, cycle, duration, quota, trial, featured, sortOrder, features] of presets) {
    insertPreset.run(id, name, nameAr, nameEn, price, cycle, duration, quota, trial, featured, sortOrder, JSON.stringify(features));
  }
  const defaultSettings = [
    ['trial_days', '7'],
    ['trial_unlocks_all', 'true'],
    ['whatsapp_contact', '01042475134'],
    ['messenger_fallback_url', ''],
    ['whatsapp_message_template', 'مرحبًا، أرغب في تسجيل {gym_name} للحساب {username} بكلمة المرور {password} وخطة {plan_name}.'],
    ['show_wep_solution_contact', 'true']
  ];
  const insertSetting = db.prepare('INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)');
  for (const setting of defaultSettings) insertSetting.run(...setting);
  if (seedDemo) seedDatabase(db);
  for (const gym of db.prepare('SELECT id FROM gyms').all()) {
    seedTenantCatalog(db, gym.id);
  }
  db.prepare(`UPDATE exercises SET name = ?, name_ar = ?, name_en = ?, instructions = ?,
      instructions_en = ?, muscle_group = ?, muscle_group_en = ?, equipment = ?, equipment_en = ?,
      level = ?, tips = ?, tips_en = ?
    WHERE gym_id = 'demo-gym' AND id = 'demo-exercise'
      AND name = 'القرفصاء بالبار' AND source = 'manual'`)
    .run('Goblet Squat', 'قرفصاء الكأس بالدمبل', 'Goblet Squat',
      'أمسك الدمبل أمام الصدر وانزل بثبات إلى القرفصاء ثم ادفع الأرض للعودة.',
      'Hold a dumbbell at your chest, squat with control, then drive through the floor.',
      'الأرجل', 'Legs', 'دمبل', 'dumbbell', 'beginner',
      'أبقِ الجذع منتصبًا والركبتين بمحاذاة أصابع القدم.',
      'Keep your torso upright and knees tracking over your toes.');
  db.exec(`UPDATE exercises SET image_url = '/assets/male-athlete.svg'
    WHERE image_url IS NULL OR image_url != '/assets/male-athlete.svg';
    UPDATE exercises SET name_ar = name WHERE name_ar = '';
    UPDATE exercises SET name_en = name WHERE name_en = '';
    UPDATE exercises SET instructions_en = instructions WHERE instructions_en = '';
    UPDATE exercises SET muscle_group_en = muscle_group WHERE muscle_group_en = '';
    UPDATE exercises SET equipment_en = equipment WHERE equipment_en = '';
    UPDATE exercises SET tips_en = tips WHERE tips_en = '';
    UPDATE foods SET name_ar = name WHERE name_ar = '';
    UPDATE foods SET name_en = name WHERE name_en = '';`);
  return db;
}

function seedDatabase(db) {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) return;

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const renewal = new Date(now);
  renewal.setUTCFullYear(renewal.getUTCFullYear() + 1);
  const renewalDate = renewal.toISOString().slice(0, 10);
  const gymId = 'demo-gym';
  const planId = 'demo-plan';
  const ownerId = 'demo-owner';
  const receptionId = 'demo-reception';
  const trainerId = 'demo-trainer';
  const memberUserId = 'demo-member-user';
  const memberId = 'demo-member';
  const subscriptionId = 'demo-subscription';
  const gymQr = randomBytes(32).toString('base64url');
  const passwordFor = (username) => demoAccounts.find(([login]) => login === username)[1];

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT INTO gyms (id, name, status, subscription_start, billing_cycle, subscription_price,
      renewal_date, max_members, qr_token) VALUES (?, ?, 'active', ?, 'annual', 12000, ?, 100, ?)`)
      .run(gymId, 'نادي القوة الرياضي', today, renewalDate, gymQr);
    const insertUser = db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, role)
      VALUES (?, ?, ?, ?, ?, ?)`);
    for (const [username, , name, role, tenant] of demoAccounts) {
      const userId = role === 'super_admin' ? 'demo-admin' :
        role === 'owner' ? ownerId :
        role === 'receptionist' ? receptionId :
        role === 'trainer' ? trainerId : memberUserId;
      insertUser.run(userId, tenant, username, hashPassword(passwordFor(username)), name, role);
    }
    db.prepare(`INSERT INTO plans (id, gym_id, name, duration_days, total_sessions, price)
      VALUES (?, ?, ?, 30, 12, 600)`).run(planId, gymId, 'اشتراك ١٢ حصة');
    db.prepare(`INSERT INTO members (id, gym_id, user_id, assigned_trainer_id)
      VALUES (?, ?, ?, ?)`).run(memberId, gymId, memberUserId, trainerId);
    const expiry = new Date(now);
    expiry.setUTCDate(expiry.getUTCDate() + 30);
    db.prepare(`INSERT INTO subscriptions (id, gym_id, member_id, plan_id, start_date, end_date,
      total_sessions, remaining_sessions) VALUES (?, ?, ?, ?, ?, ?, 12, 12)`)
      .run(subscriptionId, gymId, memberId, planId, today, expiry.toISOString().slice(0, 10));
    db.prepare(`INSERT INTO payments (id, gym_id, member_id, subscription_id, amount)
      VALUES (?, ?, ?, ?, 600)`).run('demo-payment', gymId, memberId, subscriptionId);
    db.prepare(`INSERT INTO exercises
      (id, gym_id, name, name_ar, name_en, instructions, instructions_en, image_url,
        muscle_group, muscle_group_en, equipment, equipment_en, level, tips, tips_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'demo-exercise', gymId, 'Goblet Squat', 'قرفصاء الكأس بالدمبل', 'Goblet Squat',
      'أمسك الدمبل أمام الصدر وانزل بثبات إلى القرفصاء ثم ادفع الأرض للعودة.',
      'Hold a dumbbell at your chest, squat with control, then drive through the floor.',
      '/assets/male-athlete.svg', 'الأرجل', 'Legs', 'دمبل', 'dumbbell', 'beginner',
      'أبقِ الجذع منتصبًا والركبتين بمحاذاة أصابع القدم.',
      'Keep your torso upright and knees tracking over your toes.'
    );
    const insertFood = db.prepare(`INSERT INTO foods
      (id, gym_id, name, name_ar, name_en, serving_label, serving_weight_g, calories,
        protein, carbs, fats, source, source_id)
      VALUES (?, ?, ?, ?, ?, ?, 100, ?, ?, ?, ?, 'curated', ?)`);
    insertFood.run('demo-food-chicken', gymId, 'صدر دجاج مشوي', 'صدر دجاج مشوي',
      'Grilled chicken breast', '١٠٠ غرام', 165, 31, 0, 3.6, 'grilled-chicken');
    insertFood.run('demo-food-rice', gymId, 'أرز مطبوخ', 'أرز مطبوخ',
      'Cooked rice', '١٠٠ غرام', 130, 2.7, 28, 0.3, 'demo-white-rice');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
