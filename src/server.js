import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { seedTenantCatalog } from './catalog.js';
import { createDatabase, hashPassword, verifyPassword } from './db.js';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
const publicDirectory = resolve(moduleDirectory, '..', 'public');
const roles = {
  super_admin: 'مدير المنصة',
  owner: 'صاحب الجيم',
  receptionist: 'الاستقبال',
  trainer: 'المدرب',
  member: 'المتدرب'
};
const qrCooldownMinutes = 30;
const occupancyMinutes = 90;
const exerciseVisualPath = '/assets/male-athlete.svg';
const paymentReceiptLimit = 512 * 1024;
const paymentMethods = ['vodafone_cash', 'instapay', 'cash', 'other'];

class HttpError extends Error {
  constructor(status, message, retryAfter = null, metadata = {}) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.metadata = metadata;
  }
}

const fail = (status, message, retryAfter = null, metadata = {}) => {
  throw new HttpError(status, message, retryAfter, metadata);
};

function id() {
  return randomBytes(16).toString('hex');
}

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

function requiredText(value, label, maxLength = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    fail(400, `يرجى إدخال ${label} بشكل صحيح`);
  }
  return value.trim();
}

function requiredPhone(value, language = 'ar') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(400, language === 'en' ? 'Owner phone number is required' : 'رقم هاتف صاحب الجيم مطلوب');
  }
  validPhone(value);
  const digitCount = value.replace(/\D/g, '').length;
  if (digitCount < 7 || digitCount > 15) {
    fail(400, language === 'en' ? 'Invalid owner phone number' : 'رقم هاتف صاحب الجيم غير صحيح');
  }
  return value.trim();
}

function positiveNumber(value, label, allowZero = false) {
  const number = Number(value);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) {
    fail(400, `قيمة ${label} غير صحيحة`);
  }
  return number;
}

function toCents(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) fail(400, `قيمة ${label} غير صحيحة`);
  const cents = Math.round((number + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(cents)) fail(400, `قيمة ${label} كبيرة جدًا`);
  return cents;
}

function fromCents(cents) {
  return cents / 100;
}

function percentCents(baseCents, percentage) {
  const rate = Number(percentage);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail(400, 'النسبة غير صحيحة');
  return Math.round(baseCents * rate / 100);
}

function validMonth(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) &&
    Number(value.slice(5, 7)) >= 1 && Number(value.slice(5, 7)) <= 12 &&
    validDate(`${value}-01`);
}

function optionalOfferPrice(value, basePrice) {
  if (value === undefined || value === null || value === '') return null;
  const offerPrice = positiveNumber(value, 'سعر العرض', true);
  if (offerPrice >= basePrice) fail(400, 'يجب أن يكون سعر العرض أقل من السعر الأساسي');
  return roundMoney(offerPrice);
}

function effectivePlanPrice(plan) {
  const basePrice = Number(plan.price);
  const offerPrice = plan.offer_price === null || plan.offer_price === undefined
    ? null : Number(plan.offer_price);
  return offerPrice !== null && Number.isFinite(offerPrice) && offerPrice >= 0 && offerPrice < basePrice
    ? offerPrice : basePrice;
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validStrongSecret(secret) {
  return typeof secret === 'string' && Buffer.byteLength(secret, 'utf8') >= 32 &&
    new Set(secret).size >= 12 && !/^(.{1,4})\1+$/.test(secret);
}

function validateProductionEnvironment(environment) {
  if (!validStrongSecret(environment.TOKEN_SECRET)) {
    throw new Error('Production requires a strong TOKEN_SECRET of at least 32 bytes');
  }
  let publicUrl;
  try {
    publicUrl = new URL(environment.PUBLIC_URL);
  } catch {
    throw new Error('Production requires PUBLIC_URL to be a valid HTTPS URL');
  }
  if (publicUrl.protocol !== 'https:' || !publicUrl.hostname ||
      publicUrl.username || publicUrl.password) {
    throw new Error('Production requires PUBLIC_URL to use HTTPS');
  }
}

function paymentReceipt(dataUrl) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === '') return null;
  if (typeof dataUrl !== 'string') fail(400, 'صورة الإيصال غير صحيحة');
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || match[2].length % 4 !== 0) fail(400, 'نوع صورة الإيصال غير مدعوم');
  const data = Buffer.from(match[2], 'base64');
  if (data.toString('base64') !== match[2]) fail(400, 'ترميز صورة الإيصال غير صحيح');
  if (!data.length || data.length > paymentReceiptLimit) fail(400, 'حجم صورة الإيصال أكبر من المسموح');
  const signatures = {
    'image/png': validPngReceipt(data),
    'image/jpeg': validJpegReceipt(data),
    'image/webp': data.subarray(0, 4).toString() === 'RIFF' &&
      data.subarray(8, 12).toString() === 'WEBP' && validWebpReceipt(data)
  };
  if (!signatures[match[1]]) fail(400, 'محتوى صورة الإيصال لا يطابق نوع الملف');
  return { mime: match[1], data };
}

function validPngReceipt(data) {
  if (!data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  let offset = 8;
  let hasHeader = false;
  let hasImageData = false;
  while (offset + 12 <= data.length) {
    const chunkLength = data.readUInt32BE(offset);
    const chunkType = data.subarray(offset + 4, offset + 8).toString('ascii');
    const end = offset + 12 + chunkLength;
    if (end > data.length) return false;
    if (!hasHeader) {
      if (chunkType !== 'IHDR' || chunkLength !== 13) return false;
      hasHeader = true;
    }
    if (chunkType === 'IDAT') hasImageData = true;
    if (chunkType === 'IEND') return chunkLength === 0 && hasImageData && end === data.length;
    offset = end;
  }
  return false;
}

function validJpegReceipt(data) {
  if (data.length < 12 || data[0] !== 0xff || data[1] !== 0xd8 ||
      data[data.length - 2] !== 0xff || data[data.length - 1] !== 0xd9) return false;
  let offset = 2;
  while (offset + 4 <= data.length) {
    if (data[offset] !== 0xff) return false;
    while (data[offset] === 0xff) offset += 1;
    const marker = data[offset++];
    if (marker === 0xda) {
      return offset + 2 <= data.length && offset + data.readUInt16BE(offset) <= data.length - 2;
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 ||
        (marker >= 0xd0 && marker <= 0xd7)) return false;
    if (offset + 2 > data.length) return false;
    const segmentLength = data.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > data.length) return false;
    offset += segmentLength;
  }
  return false;
}

function validWebpReceipt(data) {
  if (data.length < 20 || data.readUInt32LE(4) !== data.length - 8) return false;
  const allowedChunks = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP', 'EXIF', 'XMP ']);
  let offset = 12;
  let hasImage = false;
  while (offset + 8 <= data.length) {
    const chunkType = data.subarray(offset, offset + 4).toString('ascii');
    const chunkLength = data.readUInt32LE(offset + 4);
    const end = offset + 8 + chunkLength + (chunkLength % 2);
    if (!allowedChunks.has(chunkType) || end > data.length) return false;
    if (['VP8 ', 'VP8L', 'ANMF'].includes(chunkType)) hasImage = true;
    offset = end;
  }
  return hasImage && offset === data.length;
}

function positiveInteger(value, label) {
  const number = positiveNumber(value, label);
  if (!Number.isInteger(number)) fail(400, `يجب أن تكون قيمة ${label} عددًا صحيحًا`);
  return number;
}

function nonnegativeInteger(value, label) {
  const number = positiveNumber(value, label, true);
  if (!Number.isInteger(number)) fail(400, `يجب أن تكون قيمة ${label} عددًا صحيحًا`);
  return number;
}

function nutritionValue(food, nutrientId) {
  const nutrient = food.foodNutrients?.find((item) =>
    Number(item.nutrientId ?? item.nutrient?.id) === nutrientId);
  const value = Number(nutrient?.value ?? nutrient?.amount ?? 0);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function mapUsdaFood(food) {
  const name = typeof food.description === 'string' ? food.description.trim() : '';
  const calories = nutritionValue(food, 1008);
  const protein = nutritionValue(food, 1003);
  const carbs = nutritionValue(food, 1005);
  const fats = nutritionValue(food, 1004);
  return {
    source_id: String(food.fdcId),
    name_en: name,
    name_ar: name,
    serving_label: '100 g',
    serving_weight_g: 100,
    calories,
    protein,
    carbs,
    fats,
    source: 'usda'
  };
}

function mapWgerExercise(exercise) {
  const base = exercise.exercise_base || exercise;
  const translations = Array.isArray(exercise.translations) ? exercise.translations :
    Array.isArray(base.translations) ? base.translations : [];
  const translation = translations.find((item) =>
    Number(typeof item.language === 'object' ? item.language.id : item.language) === 2) ||
    translations.find((item) => item.name || item.description) || {};
  const name = String(translation.name || base.name || exercise.name || '').trim();
  const description = String(translation.description || base.description || exercise.description || '').trim();
  if (!name || !description) return null;
  const muscles = Array.isArray(exercise.muscles) ? exercise.muscles :
    Array.isArray(base.muscles) ? base.muscles : [];
  const equipment = Array.isArray(exercise.equipment) ? exercise.equipment :
    Array.isArray(base.equipment) ? base.equipment : [];
  const category = exercise.category?.name || base.category?.name || '';
  let sourceLicenseUrl = '';
  try {
    const licenseUrl = new URL(exercise.license?.url || '');
    if (licenseUrl.protocol === 'https:') sourceLicenseUrl = licenseUrl.href;
  } catch {
    sourceLicenseUrl = '';
  }
  return {
    source_id: String(exercise.id),
    name_en: name,
    name_ar: name,
    instructions_en: description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
    muscle_group_en: muscles.map((item) => item.name_en || item.name).filter(Boolean).join(', ') || category,
    equipment_en: equipment.map((item) => item.name).filter(Boolean).join(', '),
    level: 'beginner',
    source: 'wger',
    source_license: exercise.license?.short_name || '',
    source_license_url: sourceLicenseUrl,
    source_author: exercise.license_author || '',
    image_url: exerciseVisualPath
  };
}

function runTransaction(db, callback) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function createToken(user, secret) {
  const payload = Buffer.from(JSON.stringify({
    sub: user.id,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12
  })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function authenticateToken(token, secret) {
  if (typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let actual;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.exp > Math.floor(Date.now() / 1000) ? data : null;
  } catch {
    return null;
  }
}

function userView(user) {
  return {
    id: user.id,
    gym_id: user.gym_id,
    username: user.username,
    name: user.name,
    phone: user.phone || '',
    role: user.role,
    status: user.status,
    role_name: roles[user.role]
  };
}

function requireRole(user, allowed) {
  if (!allowed.includes(user.role)) fail(403, 'ليست لديك صلاحية لتنفيذ هذا الإجراء');
}

function memberForUser(db, user) {
  const member = db.prepare('SELECT * FROM members WHERE gym_id = ? AND user_id = ?')
    .get(user.gym_id, user.id);
  if (!member) fail(404, 'بيانات المتدرب غير موجودة');
  return member;
}

function scopedMember(db, user, memberId, allowed = ['owner', 'receptionist']) {
  requireRole(user, [...allowed, 'owner']);
  const member = db.prepare(`
    SELECT m.*, u.name, u.username, u.id AS account_id, u.gym_id
    FROM members m JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
    WHERE m.gym_id = ? AND m.id = ?
  `).get(user.gym_id, memberId);
  if (!member) fail(404, 'المتدرب غير موجود');
  if (user.role === 'trainer' && member.assigned_trainer_id !== user.id) {
    fail(404, 'المتدرب غير موجود');
  }
  if (user.role === 'member' && member.user_id !== user.id) {
    fail(404, 'المتدرب غير موجود');
  }
  return member;
}

function requireStaffMember(db, user, memberId) {
  const member = scopedMember(db, user, memberId, ['owner', 'receptionist', 'trainer', 'member']);
  if (user.role === 'trainer' && member.assigned_trainer_id !== user.id) {
    fail(404, 'المتدرب غير موجود');
  }
  if (user.role === 'member' && member.user_id !== user.id) {
    fail(404, 'المتدرب غير موجود');
  }
  return member;
}

function latestSubscription(db, gymId, memberId) {
  return db.prepare(`
    SELECT s.*, p.name AS plan_name
    FROM subscriptions s JOIN plans p ON p.gym_id = s.gym_id AND p.id = s.plan_id
    WHERE s.gym_id = ? AND s.member_id = ?
    ORDER BY s.end_date DESC, s.created_at DESC LIMIT 1
  `).get(gymId, memberId);
}

function subscriptionView(subscription) {
  if (!subscription) return null;
  return {
    ...subscription,
    status: subscription.frozen_at ? 'frozen' : subscription.status,
    active: subscription.status === 'active' &&
      subscription.start_date <= new Date().toISOString().slice(0, 10) &&
      subscription.end_date >= new Date().toISOString().slice(0, 10)
  };
}

function validPhone(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || value.length > 40 || !/^[+()\d\s.-]+$/.test(value)) {
    fail(400, 'رقم الهاتف غير صحيح');
  }
  return value.trim();
}

function referralBalance(db, gymId, memberId, rewardMode) {
  return db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN transaction_type = 'earned' THEN amount ELSE -amount END), 0) AS balance
    FROM referral_transactions
    WHERE gym_id = ? AND member_id = ? AND reward_mode = ?`)
    .get(gymId, memberId, rewardMode).balance;
}

function addReferralReward(db, gymId, memberId, referredMemberId, paidAmount, totalAmount) {
  const referrer = db.prepare(`SELECT referred_by_member_id FROM members
    WHERE gym_id = ? AND id = ?`).get(gymId, memberId);
  if (!referrer?.referred_by_member_id) return;
  if (db.prepare(`SELECT 1 FROM referral_transactions WHERE gym_id = ? AND referred_member_id = ?
    AND transaction_type = 'earned'`).get(gymId, referredMemberId)) return;
  const settings = db.prepare('SELECT * FROM gym_referral_settings WHERE gym_id = ?').get(gymId);
  if (!settings?.enabled || settings.bonus_amount <= 0 ||
      (settings.activation_rule === 'full_payment' && paidAmount < totalAmount) ||
      (settings.activation_rule === 'first_payment' && paidAmount <= 0)) return;
  db.prepare(`INSERT INTO referral_transactions
    (id, gym_id, member_id, referred_member_id, transaction_type, reward_mode, amount)
    VALUES (?, ?, ?, ?, 'earned', ?, ?)`)
    .run(id(), gymId, referrer.referred_by_member_id, referredMemberId, settings.reward_mode, settings.bonus_amount);
}

function validateCredentials(body) {
  const username = requiredText(body.username, 'اسم المستخدم', 64);
  const password = requiredText(body.password, 'كلمة المرور', 200);
  return { username, password };
}

function checkGymActive(db, gymId) {
  const gym = db.prepare('SELECT id, status FROM gyms WHERE id = ?').get(gymId);
  if (!gym || gym.status !== 'active') fail(403, 'الجيم غير نشط حاليًا');
  return gym;
}

const platformFeatureKeys = [
  'staff_management', 'payroll_leaves_advances_deductions', 'member_records_and_billing',
  'trainer_accounts', 'member_accounts', 'qr_attendance', 'store_pos', 'suppliers',
  'expenses', 'workout_nutrition', 'complaints', 'financial_reports'
];

function platformSettings(db) {
  return Object.fromEntries(db.prepare('SELECT key, value FROM platform_settings').all()
    .map(({ key, value }) => [key, value]));
}

function gymCapabilities(db, gymId) {
  const gym = db.prepare(`SELECT g.platform_plan_id, g.platform_plan_features, g.is_trial, g.trial_end, p.features
    FROM gyms g LEFT JOIN platform_plans p ON p.id = g.platform_plan_id WHERE g.id = ?`)
    .get(gymId);
  if (!gym?.platform_plan_id) {
    return Object.fromEntries(platformFeatureKeys.map((feature) => [feature, true]));
  }
  const features = JSON.parse(gym.platform_plan_features || gym.features || '{}');
  if (features.payroll_leaves_advances_deductions === undefined && features.payroll_and_leaves !== undefined) {
    features.payroll_leaves_advances_deductions = features.payroll_and_leaves;
  }
  if (features.member_records_and_billing === undefined && features.member_accounts !== undefined) {
    features.member_records_and_billing = features.member_accounts;
  }
  const settings = platformSettings(db);
  const activeTrial = Boolean(gym.is_trial && gym.trial_end >= new Date().toISOString().slice(0, 10));
  if (activeTrial && settings.trial_unlocks_all === 'true') {
    return Object.fromEntries(platformFeatureKeys.map((feature) => [feature, true]));
  }
  return Object.fromEntries(platformFeatureKeys.map((feature) => [feature, features[feature] === true]));
}

function requireFeature(db, user, features) {
  if (user.role === 'super_admin') return;
  const capabilities = gymCapabilities(db, user.gym_id);
  for (const feature of features) {
    if (!capabilities[feature]) {
      const reportedFeature = feature === 'member_records_and_billing' && !capabilities.member_accounts
        ? 'member_accounts' : feature;
      fail(403, 'هذه الميزة غير متاحة في خطتك؛ يرجى الترقية',
        null, { code: 'PLAN_UPGRADE_REQUIRED', feature: reportedFeature, upgrade_required: true });
    }
  }
}

function activeMemberCount(db, gymId) {
  return db.prepare(`SELECT COUNT(DISTINCT m.id) AS count FROM members m
    JOIN subscriptions s ON s.gym_id = m.gym_id AND s.member_id = m.id
    WHERE m.gym_id = ? AND s.status = 'active' AND s.frozen_at IS NULL
      AND s.start_date <= date('now') AND s.end_date >= date('now')
      AND s.id = (SELECT latest.id FROM subscriptions latest
        WHERE latest.gym_id = s.gym_id AND latest.member_id = s.member_id
        ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)`)
    .get(gymId).count;
}

function memberHasActiveSubscription(db, gymId, memberId) {
  return db.prepare(`SELECT 1 FROM subscriptions s
    WHERE s.gym_id = ? AND s.member_id = ? AND s.status = 'active' AND s.frozen_at IS NULL
      AND s.start_date <= date('now') AND s.end_date >= date('now')
      AND s.id = (SELECT latest.id FROM subscriptions latest
        WHERE latest.gym_id = s.gym_id AND latest.member_id = s.member_id
        ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)`)
    .get(gymId, memberId);
}

function requiredFeaturesForPath(pathname) {
  const groups = [
    [/^\/api\/members(?:\/|$)|^\/api\/plans(?:\/|$)|^\/api\/checkins|^\/api\/check-in$|^\/api\/reception\/manual-check-in$|^\/api\/payment-requests|^\/api\/debts|^\/api\/renewals|^\/api\/referrals|^\/api\/reminders/, ['member_records_and_billing']],
    [/^\/api\/users(?:\/|$)/, ['staff_management']],
    [/^\/api\/staff\/attendance/, ['staff_management']],
    [/^\/api\/(?:leaves|payroll)(?:\/|$)/, ['staff_management', 'payroll_leaves_advances_deductions']],
    [/^\/api\/store(?:\/|$)/, ['store_pos']],
    [/^\/api\/(?:suppliers|supplier-purchases|supplier-payments)(?:\/|$)/, ['suppliers']],
    [/^\/api\/(?:reception\/qr|occupancy|checkins|check-in)/, ['qr_attendance']],
    [/^\/api\/reports\/financial$/, ['financial_reports']],
    [/^\/api\/expenses(?:\/|$)/, ['expenses']],
    [/^\/api\/complaints(?:\/|$)/, ['complaints']],
    [/^\/api\/(?:exercises|exercise-catalog|workout-templates|foods|nutrition)(?:\/|$)/, ['workout_nutrition', 'trainer_accounts']]
  ];
  return groups.flatMap(([pattern, features]) => pattern.test(pathname) ? features : []);
}

function tenantRenewal(db, gymId) {
  const gym = db.prepare(`SELECT g.renewal_date, g.is_trial, g.trial_end, p.name AS plan_name
    FROM gyms g LEFT JOIN platform_plans p ON p.id = g.platform_plan_id WHERE g.id = ?`)
    .get(gymId);
  const today = new Date().toISOString().slice(0, 10);
  const daysRemaining = Math.ceil((Date.parse(`${gym.renewal_date}T00:00:00Z`) -
    Date.parse(`${today}T00:00:00Z`)) / 86400000);
  const contact = (platformSettings(db).whatsapp_contact || '01042475134').replace(/\D/g, '');
  const whatsappNumber = contact.startsWith('0') ? `20${contact.slice(1)}` : contact;
  return {
    renewal_date: gym.renewal_date,
    days_remaining: daysRemaining,
    expired: gym.renewal_date < today,
    is_trial: Boolean(gym.is_trial),
    trial_end: gym.trial_end,
    plan_name: gym.plan_name,
    whatsapp_url: `https://wa.me/${whatsappNumber}`
  };
}

function ensureMemberQuota(db, gymId) {
  const gym = db.prepare(`SELECT g.max_members, g.platform_plan_id, p.max_active_members, p.features
    FROM gyms g LEFT JOIN platform_plans p ON p.id = g.platform_plan_id WHERE g.id = ?`)
    .get(gymId);
  const planFeatures = gym.platform_plan_id ? JSON.parse(gym.features || '{}') : null;
  const limit = !gym.platform_plan_id ? gym.max_members :
    gym.max_active_members === null && planFeatures.member_accounts ? null : gym.max_active_members ?? 0;
  const count = activeMemberCount(db, gymId);
  if (limit === 0 || (limit !== null && count >= limit)) {
    fail(409, 'تم الوصول إلى الحد الأقصى للأعضاء النشطين؛ يرجى ترقية الخطة',
      null, { code: 'ACTIVE_MEMBER_QUOTA_EXCEEDED', feature: 'member_accounts',
        upgrade_required: true, max_active_members: limit, active_members: count });
  }
}

function recordCheckIn(db, gymId, member, memberName) {
  const now = new Date();
  const timestamp = now.toISOString();
  const day = timestamp.slice(0, 10);
  return runTransaction(db, () => {
    const reject = (reason) => {
      db.prepare(`INSERT INTO checkin_attempts
        (id, gym_id, member_id, member_name, approved, reason, created_at)
        VALUES (?, ?, ?, ?, 0, ?, ?)`)
        .run(id(), gymId, member.id, memberName, reason, timestamp);
      return { approved: false, reason, member_name: memberName };
    };
    if (member.gym_status !== 'active') return reject('الجيم متوقف حاليًا');
    if (member.user_status && member.user_status !== 'active') return reject('حساب المتدرب غير نشط');
    const subscription = latestSubscription(db, gymId, member.id);
    if (subscription?.frozen_at) return reject('الاشتراك مجمد حاليًا');
    if (!subscription || subscription.status !== 'active' ||
        subscription.start_date > day || subscription.end_date < day) {
      return reject('الاشتراك منتهي أو غير نشط');
    }
    if (subscription.remaining_sessions !== null && subscription.remaining_sessions <= 0) {
      return reject('لا توجد حصص متبقية في الباقة');
    }
    if (subscription.sessions_per_week !== null) {
      const weekCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60_000).toISOString();
      const weeklyCheckins = db.prepare(`SELECT COUNT(*) AS count FROM checkins
        WHERE gym_id = ? AND member_id = ? AND subscription_id = ? AND checked_in_at >= ?`)
        .get(gymId, member.id, subscription.id, weekCutoff).count;
      if (weeklyCheckins >= subscription.sessions_per_week) return reject('تم استنفاد عدد أيام الحضور المسموح بها هذا الأسبوع');
    }
    const cutoff = new Date(now.getTime() - qrCooldownMinutes * 60_000).toISOString();
    const duplicate = db.prepare(`SELECT 1 FROM checkins
      WHERE gym_id = ? AND member_id = ? AND checked_in_at >= ? LIMIT 1`)
      .get(gymId, member.id, cutoff);
    if (duplicate) return reject('تم تسجيل حضورك بالفعل خلال آخر ٣٠ دقيقة');
    if (subscription.remaining_sessions !== null) {
      const update = db.prepare(`UPDATE subscriptions SET remaining_sessions = remaining_sessions - 1
        WHERE gym_id = ? AND id = ? AND remaining_sessions > 0`)
        .run(gymId, subscription.id);
      if (update.changes !== 1) return reject('لا توجد حصص متبقية في الباقة');
    }
    db.prepare(`INSERT INTO checkins (id, gym_id, member_id, subscription_id, checked_in_at)
      VALUES (?, ?, ?, ?, ?)`).run(id(), gymId, member.id, subscription.id, timestamp);
    const updated = db.prepare(`SELECT remaining_sessions, total_sessions, sessions_per_week, end_date
      FROM subscriptions WHERE gym_id = ? AND id = ?`)
      .get(gymId, subscription.id);
    db.prepare(`INSERT INTO checkin_attempts
      (id, gym_id, member_id, member_name, approved, reason, package_name, remaining_sessions,
        sessions_per_week, expiry_date, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`)
      .run(id(), gymId, member.id, memberName, 'تم تسجيل الحضور بنجاح',
        subscription.plan_name, updated.remaining_sessions, updated.sessions_per_week, updated.end_date, timestamp);
    return {
      approved: true,
      member_name: memberName,
      plan_name: subscription.plan_name,
      remaining_sessions: updated.remaining_sessions,
      total_sessions: updated.total_sessions,
      sessions_per_week: updated.sessions_per_week,
      expiry_date: updated.end_date,
      checked_in_at: timestamp
    };
  });
}

function insertWorkoutExercise(db, gymId, planId, exerciseId, entry) {
  const restSeconds = Number(entry.rest_seconds ?? 60);
  if (!Number.isInteger(restSeconds) || restSeconds < 0) fail(400, 'مدة الراحة غير صحيحة');
  const targetWeight = entry.target_weight === undefined || entry.target_weight === '' ||
    entry.target_weight === null ? null : positiveNumber(entry.target_weight, 'الوزن المستهدف', true);
  db.prepare(`INSERT INTO workout_exercises
    (id, gym_id, workout_plan_id, exercise_id, day_label, sets, reps, rest_seconds, target_weight, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id(), gymId, planId, exerciseId,
      typeof entry.day_label === 'string' && entry.day_label.trim() ? entry.day_label.trim().slice(0, 100) : 'Day 1',
      positiveInteger(entry.sets, 'عدد الجولات'), requiredText(entry.reps, 'عدد التكرارات', 100),
      restSeconds, targetWeight, typeof entry.notes === 'string' ? entry.notes.slice(0, 500) : '');
}

function updateExerciseAlternatives(db, gymId, exerciseId, alternatives) {
  if (alternatives === undefined) return;
  if (!Array.isArray(alternatives)) fail(400, 'قائمة التمارين البديلة غير صحيحة');
  db.prepare('DELETE FROM exercise_alternatives WHERE gym_id = ? AND exercise_id = ?')
    .run(gymId, exerciseId);
  for (const alternativeId of new Set(alternatives)) {
    if (alternativeId === exerciseId) fail(400, 'لا يمكن اختيار التمرين نفسه كبديل');
    const alternative = db.prepare('SELECT id FROM exercises WHERE gym_id = ? AND id = ?')
      .get(gymId, alternativeId);
    if (!alternative) fail(400, 'التمرين البديل غير موجود في هذا الجيم');
    db.prepare(`INSERT INTO exercise_alternatives (gym_id, exercise_id, alternative_id)
      VALUES (?, ?, ?)`).run(gymId, exerciseId, alternativeId);
  }
}

function nutritionPlanView(db, gymId, plan) {
  const meals = db.prepare(`SELECT * FROM nutrition_meals
    WHERE gym_id = ? AND nutrition_plan_id = ? ORDER BY sort_order, id`)
    .all(gymId, plan.id).map((meal) => {
      const items = db.prepare(`SELECT ni.id, ni.quantity, ni.quantity_g, ni.notes,
          f.id AS food_id, f.name AS food_name, f.name_ar AS food_name_ar, f.name_en AS food_name_en,
          f.serving_label, f.serving_weight_g, f.calories, f.protein, f.carbs, f.fats,
          af.id AS alternative_food_id, af.name AS alternative_food_name,
          af.name_ar AS alternative_food_name_ar, af.name_en AS alternative_food_name_en,
          af.calories AS alternative_calories, af.protein AS alternative_protein,
          af.carbs AS alternative_carbs, af.fats AS alternative_fats
        FROM nutrition_items ni JOIN foods f ON f.gym_id = ni.gym_id AND f.id = ni.food_id
        LEFT JOIN foods af ON af.gym_id = ni.gym_id AND af.id = ni.alternative_food_id
        WHERE ni.gym_id = ? AND ni.meal_id = ? ORDER BY ni.id`)
        .all(gymId, meal.id).map((item) => {
          const multiplier = item.quantity_g === null
            ? item.quantity * item.serving_weight_g / 100
            : item.quantity_g / 100;
          return {
            ...item,
            multiplier,
            calories_total: item.calories * multiplier,
            protein_total: item.protein * multiplier,
            carbs_total: item.carbs * multiplier,
            fats_total: item.fats * multiplier,
            alternative_totals: item.alternative_food_id ? {
              calories: item.alternative_calories * multiplier,
              protein: item.alternative_protein * multiplier,
              carbs: item.alternative_carbs * multiplier,
              fats: item.alternative_fats * multiplier
            } : null
          };
        });
      const totals = items.reduce((sum, item) => ({
        calories: sum.calories + item.calories_total,
        protein: sum.protein + item.protein_total,
        carbs: sum.carbs + item.carbs_total,
        fats: sum.fats + item.fats_total
      }), { calories: 0, protein: 0, carbs: 0, fats: 0 });
      return { ...meal, items, totals };
    });
  const dailyTotals = meals.reduce((sum, meal) => ({
    calories: sum.calories + meal.totals.calories,
    protein: sum.protein + meal.totals.protein,
    carbs: sum.carbs + meal.totals.carbs,
    fats: sum.fats + meal.totals.fats
  }), { calories: 0, protein: 0, carbs: 0, fats: 0 });
  return {
    ...plan,
    meals,
    daily_totals: dailyTotals,
    daily_targets: {
      calories: plan.target_calories,
      protein: plan.target_protein,
      carbs: plan.target_carbs,
      fats: plan.target_fats
    }
  };
}

function insertNutritionMeals(db, gymId, nutritionPlanId, meals) {
  if (!Array.isArray(meals)) fail(400, 'قائمة الوجبات غير صحيحة');
  const allowedMeals = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
  meals.forEach((meal, index) => {
    if (!allowedMeals.has(meal.meal_type)) fail(400, 'نوع الوجبة غير صحيح');
    const mealId = id();
    db.prepare(`INSERT INTO nutrition_meals (id, gym_id, nutrition_plan_id, meal_type, title, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(mealId, gymId, nutritionPlanId, meal.meal_type,
        requiredText(meal.title || meal.meal_type, 'اسم الوجبة', 100), index);
    if (!Array.isArray(meal.items)) fail(400, 'قائمة الأطعمة غير صحيحة');
    for (const item of meal.items) {
      const food = db.prepare('SELECT id FROM foods WHERE gym_id = ? AND id = ?')
        .get(gymId, item.food_id);
      if (!food) fail(400, 'الطعام غير موجود في مكتبة هذا الجيم');
      const alternativeId = item.alternative_food_id || null;
      if (alternativeId && !db.prepare('SELECT id FROM foods WHERE gym_id = ? AND id = ?')
        .get(gymId, alternativeId)) fail(400, 'الطعام البديل غير موجود في مكتبة هذا الجيم');
      db.prepare(`INSERT INTO nutrition_items
        (id, gym_id, meal_id, food_id, alternative_food_id, quantity, quantity_g, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id(), gymId, mealId, food.id, alternativeId,
          positiveNumber(item.quantity ?? 1, 'الكمية'),
          item.quantity_g === undefined || item.quantity_g === null || item.quantity_g === ''
            ? null : positiveNumber(item.quantity_g, 'وزن الحصة بالجرام'),
          typeof item.notes === 'string' ? item.notes.slice(0, 500) : '');
    }
  });
}

export function createApp(options = {}) {
  const production = process.env.NODE_ENV === 'production';
  if (production) validateProductionEnvironment(process.env);
  const db = options.db || createDatabase(options.dbPath, {
    seedDemo: options.seedDemo ?? process.env.NODE_ENV !== 'production'
  });
  const secret = production ? process.env.TOKEN_SECRET :
    options.tokenSecret || process.env.TOKEN_SECRET || 'local-development-secret-change-before-deploy';
  const publicUrl = production ? process.env.PUBLIC_URL : options.publicUrl ?? process.env.PUBLIC_URL;
  const usdaApiKey = options.usdaApiKey ?? process.env.USDA_API_KEY;
  const fetchExternal = options.fetchImpl || globalThis.fetch;
  const rateLimits = {
    loginIp: { limit: 20, windowMs: 15 * 60_000 },
    loginAccount: { limit: 8, windowMs: 15 * 60_000 },
    signupIp: { limit: 10, windowMs: 60 * 60_000 },
    attendanceIp: { limit: 60, windowMs: 5 * 60_000 },
    attendanceAccount: { limit: 30, windowMs: 5 * 60_000 },
    receiptIp: { limit: 15, windowMs: 15 * 60_000 },
    receiptAccount: { limit: 10, windowMs: 15 * 60_000 },
    ...options.rateLimits
  };
  const rateLimitBuckets = new Map();
  let lastRateLimitSweep = 0;
  let wgerCatalogCache;
  let wgerCatalogCachePartial = false;
  let wgerCatalogCacheExpires = 0;
  let wgerCatalogLoading;

  async function loadWgerCatalog() {
    if (wgerCatalogCache && wgerCatalogCacheExpires > Date.now()) {
      return { exercises: wgerCatalogCache, partial: wgerCatalogCachePartial };
    }
    if (wgerCatalogLoading) return wgerCatalogLoading;
    wgerCatalogLoading = (async () => {
      const requestPage = async (offset) => {
        const externalUrl = new URL('https://wger.de/api/v2/exerciseinfo/');
        externalUrl.searchParams.set('limit', '100');
        externalUrl.searchParams.set('language', '2');
        externalUrl.searchParams.set('offset', String(offset));
        const upstream = await fetchExternal(externalUrl, { signal: AbortSignal.timeout(15000) });
        if (!upstream.ok) throw new Error(`wger responded ${upstream.status}`);
        return upstream.json();
      };
      const firstPage = await requestPage(0);
      const count = Number(firstPage.count) || (firstPage.results || []).length;
      const pageCount = Math.min(10, Math.ceil(count / 100));
      const pages = [firstPage];
      const offsets = Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => (index + 1) * 100);
      const pageResults = await Promise.allSettled(offsets.map(requestPage));
      let partial = count > pageCount * 100;
      for (const result of pageResults) {
        if (result.status === 'fulfilled') pages.push(result.value);
        else partial = true;
      }
      wgerCatalogCache = pages.flatMap((page) => page.results || [])
        .map(mapWgerExercise).filter(Boolean);
      wgerCatalogCachePartial = partial;
      wgerCatalogCacheExpires = Date.now() + 15 * 60_000;
      return { exercises: wgerCatalogCache, partial };
    })();
    try {
      return await wgerCatalogLoading;
    } finally {
      wgerCatalogLoading = undefined;
    }
  }

  function ensureStarterTemplates(gymId, trainerId) {
    const starters = [
      {
        title: 'Push / Pull / Legs',
        notes: 'Three-day split for balanced weekly training.',
        days: [
          ['Day 1 — Push', ['chest-press', 'shoulder-press', 'triceps-pushdown']],
          ['Day 2 — Pull', ['back-row', 'back-cable-row', 'biceps-curl']],
          ['Day 3 — Legs', ['legs-squat', 'legs-machine-press', 'core-plank']]
        ]
      },
      {
        title: 'Full Body — 3 Day',
        notes: 'Repeat the full-body session on three non-consecutive days.',
        days: [
          ['Day 1', ['chest-dumbbell-press', 'back-row', 'legs-squat', 'core-plank']],
          ['Day 2', ['chest-push-up', 'back-dumbbell-row', 'legs-machine-press', 'shoulder-press']],
          ['Day 3', ['chest-press', 'back-cable-row', 'legs-bodyweight-squat', 'triceps-pushdown']]
        ]
      },
      {
        title: 'Upper / Lower — 4 Day',
        notes: 'Alternate upper- and lower-body sessions across four training days.',
        days: [
          ['Day 1 — Upper', ['chest-press', 'back-row', 'shoulder-press', 'biceps-curl']],
          ['Day 2 — Lower', ['legs-squat', 'legs-machine-press', 'core-plank']],
          ['Day 3 — Upper', ['chest-dumbbell-press', 'back-cable-row', 'triceps-pushdown']],
          ['Day 4 — Lower', ['legs-bodyweight-squat', 'core-cable-crunch', 'core-dead-bug']]
        ]
      }
    ];
    const hasTemplate = db.prepare(`SELECT 1 FROM workout_templates
      WHERE gym_id = ? AND trainer_id = ? AND title = ?`);
    const getExercise = db.prepare(`SELECT id FROM exercises
      WHERE gym_id = ? AND source = 'curated' AND source_id = ?`);
    const insertTemplate = db.prepare(`INSERT INTO workout_templates
      (id, gym_id, trainer_id, title, notes) VALUES (?, ?, ?, ?, ?)`);
    const insertExercise = db.prepare(`INSERT INTO template_exercises
      (id, gym_id, template_id, exercise_id, day_label, sets, reps, rest_seconds, notes)
      VALUES (?, ?, ?, ?, ?, 3, '8-12', 60, '')`);
    runTransaction(db, () => {
      for (const starter of starters) {
        if (hasTemplate.get(gymId, trainerId, starter.title)) continue;
        const exercises = starter.days.flatMap(([day, keys]) =>
          keys.map((key) => ({ day, exercise: getExercise.get(gymId, key) })))
          .filter((entry) => entry.exercise);
        if (!exercises.length) continue;
        const templateId = id();
        insertTemplate.run(templateId, gymId, trainerId, starter.title, starter.notes);
        for (const entry of exercises) {
          insertExercise.run(id(), gymId, templateId, entry.exercise.id, entry.day);
        }
      }
    });
  }

  const bootstrapUsername = process.env.BOOTSTRAP_ADMIN_USERNAME;
  const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (Boolean(bootstrapUsername) !== Boolean(bootstrapPassword)) {
    throw new Error('يجب ضبط BOOTSTRAP_ADMIN_USERNAME و BOOTSTRAP_ADMIN_PASSWORD معًا');
  }
  if (bootstrapUsername && bootstrapPassword && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    if (bootstrapPassword.length < 12) throw new Error('يجب أن تتكون كلمة مرور مدير المنصة من ١٢ حرفًا على الأقل');
    db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, role)
      VALUES (?, NULL, ?, ?, ?, 'super_admin')`)
      .run(id(), bootstrapUsername, hashPassword(bootstrapPassword), 'مدير المنصة');
  }
  if (process.env.NODE_ENV === 'production' && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    throw new Error('أنشئ مدير المنصة أولًا عبر BOOTSTRAP_ADMIN_USERNAME و BOOTSTRAP_ADMIN_PASSWORD');
  }

  async function sendJson(response, status, data) {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    });
    response.end(JSON.stringify(data));
  }

  async function readBody(request) {
    let raw = '';
    for await (const chunk of request) {
      raw += chunk;
      if (raw.length > 1024 * 1024) fail(413, 'حجم الطلب أكبر من المسموح');
    }
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      fail(400, 'صيغة البيانات غير صحيحة');
    }
  }

  function applyRateLimit(name, key) {
    const config = rateLimits[name];
    if (!config || !Number.isInteger(config.limit) || config.limit < 1 ||
        !Number.isInteger(config.windowMs) || config.windowMs < 1) {
      throw new Error(`Invalid rate-limit configuration: ${name}`);
    }
    const now = Date.now();
    if (now - lastRateLimitSweep > 60_000) {
      for (const [bucketKey, bucket] of rateLimitBuckets) {
        if (bucket.resetAt <= now) rateLimitBuckets.delete(bucketKey);
      }
      lastRateLimitSweep = now;
    }
    const bucketKey = `${name}:${key}`;
    let bucket = rateLimitBuckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      if (rateLimitBuckets.size >= 50_000) {
        for (const oldestKey of rateLimitBuckets.keys()) {
          rateLimitBuckets.delete(oldestKey);
          if (rateLimitBuckets.size < 40_000) break;
        }
      }
      bucket = { count: 0, resetAt: now + config.windowMs };
      rateLimitBuckets.set(bucketKey, bucket);
    }
    bucket.count += 1;
    if (bucket.count > config.limit) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      fail(429, 'تم تجاوز عدد المحاولات المسموح. أعد المحاولة لاحقًا.', retryAfter);
    }
  }

  function rateLimitRule(method, pathname) {
    if (method !== 'POST') return null;
    if (pathname === '/api/public/register') return { ip: 'signupIp' };
    if (pathname === '/api/auth/login') {
      return { ip: 'loginIp', account: 'loginAccount', accountKind: 'username' };
    }
    if (['/api/check-in', '/api/staff/attendance/scan', '/api/reception/manual-check-in']
      .includes(pathname)) {
      return { ip: 'attendanceIp', account: 'attendanceAccount', accountKind: 'user' };
    }
    if (/^\/api\/debts\/[^/]+\/payment-requests$/.test(pathname)) {
      return { ip: 'receiptIp', account: 'receiptAccount', accountKind: 'user' };
    }
    return null;
  }

  function authorizedUser(request) {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
    const claims = authenticateToken(token, secret);
    if (!claims) fail(401, 'يرجى تسجيل الدخول أولًا');
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(claims.sub);
    if (!user) fail(401, 'جلسة الدخول غير صالحة');
    if (user.status !== 'active') fail(403, 'تم إيقاف هذا الحساب؛ يرجى التواصل مع إدارة الجيم');
    if (user.role !== 'super_admin') checkGymActive(db, user.gym_id);
    return user;
  }

  function payrollSummary(gymId, month) {
    const start = `${month}-01`;
    const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
      .toISOString().slice(0, 10);
    const staff = db.prepare(`SELECT u.id, u.name, u.role,
        COALESCE(c.base_salary, 0) AS base_salary,
        COALESCE(c.commission_rate, 0) AS commission_rate,
        COALESCE(c.pay_cycle, 'monthly') AS pay_cycle,
        COALESCE(c.bonus_rules, '') AS bonus_rules
      FROM users u LEFT JOIN staff_compensation c ON c.gym_id = u.gym_id AND c.staff_id = u.id
      WHERE u.gym_id = ? AND u.role IN ('receptionist', 'trainer') AND u.status = 'active'
      ORDER BY u.name`).all(gymId);
    return staff.map((item) => {
      const storeSales = db.prepare(`SELECT COALESCE(SUM(s.total), 0) AS total FROM store_sales s
        JOIN users creator ON creator.gym_id = s.gym_id AND creator.id = s.created_by
        WHERE s.gym_id = ? AND
          (s.salesperson_id = ? OR (s.salesperson_id IS NULL AND s.buyer_staff_id IS NULL
            AND creator.id = ? AND creator.role IN ('receptionist', 'trainer')))
          AND substr(s.created_at, 1, 10) BETWEEN ? AND ?`)
        .get(gymId, item.id, item.id, start, end).total;
      const adjustments = db.prepare(`SELECT adjustment_type, SUM(amount) AS total
        FROM payroll_adjustments WHERE gym_id = ? AND staff_id = ? AND payroll_month = ?
        GROUP BY adjustment_type`).all(gymId, item.id, month);
      const amountFor = (type) => adjustments.find((row) => row.adjustment_type === type)?.total || 0;
      const commissions = storeSales * item.commission_rate / 100 + amountFor('commission');
      const bonuses = amountFor('bonus');
      const deductions = amountFor('deduction');
      const payment = db.prepare(`SELECT id, net_amount, paid_at FROM payroll_payments
        WHERE gym_id = ? AND staff_id = ? AND payroll_month = ?`).get(gymId, item.id, month);
      return {
        ...item, commissions, bonuses, deductions,
        net_amount: item.base_salary + commissions + bonuses - deductions,
        payment_status: payment ? 'paid' : 'pending',
        payment
      };
    });
  }

  function validPayrollMonth(month) {
    return typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) &&
      Number(month.slice(5, 7)) >= 1 && Number(month.slice(5, 7)) <= 12 &&
      validDate(`${month}-01`);
  }

  async function handleApi(request, response, url) {
    const method = request.method;
    const pathname = url.pathname;
    const rateLimit = rateLimitRule(method, pathname);
    if (rateLimit) applyRateLimit(rateLimit.ip, request.socket.remoteAddress || 'unknown');
    const body = method === 'POST' || method === 'PATCH' ? await readBody(request) : {};

    if (method === 'POST' && pathname === '/api/auth/login') {
      const { username, password } = validateCredentials(body);
      applyRateLimit(rateLimit.account, username.toLocaleLowerCase('en-US'));
      const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!user || !verifyPassword(password, user.password_hash)) fail(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
      if (user.status !== 'active') fail(403, 'تم إيقاف هذا الحساب؛ يرجى التواصل مع إدارة الجيم');
      if (user.role !== 'super_admin') checkGymActive(db, user.gym_id);
      return sendJson(response, 200, {
        token: createToken(user, secret),
        user: userView(user),
        ...(user.role === 'super_admin' ? {} : {
          renewal: tenantRenewal(db, user.gym_id),
          capabilities: gymCapabilities(db, user.gym_id)
        })
      });
    }

    if (method === 'GET' && pathname === '/api/health') {
      try {
        const health = db.prepare('SELECT 1 AS connected').get();
        if (health.connected !== 1) throw new Error('Database connectivity check failed');
        return sendJson(response, 200, { status: 'ok', database: 'ok' });
      } catch {
        console.error('Health check could not reach the database');
        return sendJson(response, 503, { status: 'unavailable', database: 'unavailable' });
      }
    }

    if (method === 'GET' && pathname === '/api/public/plans') {
      const settings = platformSettings(db);
      const plans = db.prepare(`SELECT id, name, name_ar, name_en, price, offer_price, billing_cycle, duration_days,
          max_active_members, is_trial, featured, sort_order, features
        FROM platform_plans WHERE status = 'active' ORDER BY sort_order, is_trial DESC, price, name`)
        .all().map((plan) => ({ ...plan, features: JSON.parse(plan.features) }));
      return sendJson(response, 200, {
        plans,
        settings: {
          trial_days: Number(settings.trial_days),
          trial_unlocks_all: settings.trial_unlocks_all === 'true',
          whatsapp_contact: settings.whatsapp_contact,
          messenger_fallback_url: settings.messenger_fallback_url,
          whatsapp_message_template: settings.whatsapp_message_template,
          show_wep_solution_contact: settings.show_wep_solution_contact === 'true'
        }
      });
    }

    if (method === 'POST' && pathname === '/api/public/register') {
      const gymName = requiredText(body.gym_name, 'اسم الجيم');
      const ownerName = requiredText(body.owner_name || gymName, 'اسم صاحب الجيم');
      const ownerPhone = requiredPhone(body.owner_phone ?? body.phone, body.language);
      const { username, password } = validateCredentials(body);
      if (password.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
      const plan = db.prepare(`SELECT * FROM platform_plans WHERE id = ? AND status = 'active'`)
        .get(body.platform_plan_id);
      if (!plan) fail(400, 'اختر خطة متاحة');
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
        fail(409, 'اسم المستخدم مستخدم بالفعل');
      }
      const settings = platformSettings(db);
      const today = new Date().toISOString().slice(0, 10);
      const trial = plan.is_trial === 1;
      const duration = trial ? positiveInteger(settings.trial_days, 'مدة التجربة') : plan.duration_days;
      const renewal = addDays(today, duration);
      const effectivePrice = effectivePlanPrice(plan);
      const gymId = id();
      const ownerId = id();
      const contact = (settings.whatsapp_contact || '01042475134').replace(/\D/g, '');
      const whatsappNumber = contact.startsWith('0') ? `20${contact.slice(1)}` : contact;
      const configuredTemplate = settings.whatsapp_message_template;
      const defaultTemplate = body.language === 'en'
        ? 'Hello, I registered {gym_name} for {plan_name}. Username: {username}. Password: {password}. Please activate my account.'
        : 'مرحبًا، سجلت {gym_name} على خطة {plan_name}. اسم المستخدم: {username}. كلمة المرور: {password}. يرجى تفعيل حسابي.';
      const message = (configuredTemplate || defaultTemplate)
        .replaceAll('{gym_name}', gymName)
        .replaceAll('{plan_name}', plan.name)
        .replaceAll('{username}', username)
       .replaceAll('{password}', password)
       .replaceAll('{owner_phone}', ownerPhone);
      const phoneLine = body.language === 'en'
        ? `Owner phone: ${ownerPhone}`
        : `هاتف صاحب الجيم: ${ownerPhone}`;
      const priceLine = body.language === 'en'
        ? `Effective plan price: ${effectivePrice}`
        : `سعر الخطة الفعلي: ${effectivePrice}`;
      const finalMessage = `${message}\n${phoneLine}\n${priceLine}`;
      const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(finalMessage)}`;
      const messengerUrl = settings.messenger_fallback_url || null;
      runTransaction(db, () => {
        db.prepare(`INSERT INTO gyms (id, name, status, subscription_start, billing_cycle,
          subscription_price, renewal_date, max_members, qr_token, platform_plan_id, is_trial, trial_end,
          platform_plan_features, owner_phone)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(gymId, gymName, trial ? 'active' : 'suspended', today,
            plan.billing_cycle, effectivePrice, renewal, plan.max_active_members ?? 0,
           randomBytes(32).toString('base64url'), plan.id, trial ? 1 : 0, trial ? renewal : null, plan.features, ownerPhone);
        db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, phone, role)
          VALUES (?, ?, ?, ?, ?, ?, 'owner')`)
          .run(ownerId, gymId, username, hashPassword(password), ownerName, ownerPhone);
        if (!trial) {
          db.prepare(`INSERT INTO signup_orders (id, gym_id, platform_plan_id, owner_username)
            VALUES (?, ?, ?, ?)`).run(id(), gymId, plan.id, username);
        }
        seedTenantCatalog(db, gymId);
      });
      if (trial) {
        const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(ownerId);
        return sendJson(response, 201, {
          trial: true,
          token: createToken(owner, secret),
          user: userView(owner),
          capabilities: gymCapabilities(db, gymId),
          renewal: tenantRenewal(db, gymId)
        });
      }
      return sendJson(response, 201, {
        trial: false,
        order_status: 'pending',
        whatsapp_url: whatsappUrl,
        messenger_url: messengerUrl,
        gym_name: gymName,
        username,
        plan_name: plan.name
      });
    }

    const user = authorizedUser(request);
    if (user.role !== 'super_admin' && method !== 'GET' && method !== 'HEAD' &&
        method !== 'OPTIONS' && pathname !== '/api/auth/logout') {
      const renewal = tenantRenewal(db, user.gym_id);
      if (renewal.expired) {
        fail(403, 'انتهى اشتراك الجيم. للتجديد تواصل مع wep solution عبر واتساب.',
          null, { code: 'SUBSCRIPTION_EXPIRED', renewal, whatsapp_url: renewal.whatsapp_url });
      }
    }
    if (user.role !== 'super_admin') {
      const features = requiredFeaturesForPath(pathname);
      if (user.role === 'member' && features.includes('trainer_accounts')) {
        features.splice(features.indexOf('trainer_accounts'), 1, 'member_accounts');
      }
      requireFeature(db, user, [...new Set(features)]);
    }
    if (rateLimit?.accountKind === 'user') {
      applyRateLimit(rateLimit.account, user.id);
    }
    if (method === 'GET' && pathname === '/api/auth/me') {
      return sendJson(response, 200, {
        user: userView(user),
        ...(user.role === 'super_admin' ? {} : {
          renewal: tenantRenewal(db, user.gym_id),
          capabilities: gymCapabilities(db, user.gym_id)
        })
      });
    }

    if (method === 'GET' && pathname === '/api/admin/platform-plans') {
      requireRole(user, ['super_admin']);
      const plans = db.prepare('SELECT * FROM platform_plans ORDER BY sort_order, created_at, name').all()
        .map((plan) => ({ ...plan, features: JSON.parse(plan.features) }));
      return sendJson(response, 200, { plans });
    }
    if (method === 'POST' && pathname === '/api/admin/platform-plans') {
      requireRole(user, ['super_admin']);
      const name = requiredText(body.name ?? body.name_ar ?? body.name_en, 'اسم الخطة');
      const nameAr = typeof body.name_ar === 'string' ? body.name_ar : name;
      const nameEn = typeof body.name_en === 'string' ? body.name_en : name;
      const billingCycle = body.billing_cycle || 'monthly';
      if (!['monthly', 'annual'].includes(billingCycle)) fail(400, 'دورة الفوترة غير صحيحة');
      const duration = positiveInteger(body.duration_days, 'مدة الخطة');
      const price = positiveNumber(body.price ?? 0, 'سعر الخطة', true);
      const offerPrice = optionalOfferPrice(body.offer_price, price);
      const quota = body.max_active_members === '' || body.max_active_members === null ||
        body.max_active_members === undefined ? null :
        nonnegativeInteger(body.max_active_members, 'حد الأعضاء النشطين');
      const features = body.features || {};
      if (typeof features !== 'object' || Array.isArray(features) ||
          platformFeatureKeys.some((key) => features[key] !== undefined && typeof features[key] !== 'boolean')) {
        fail(400, 'إعدادات مزايا الخطة غير صحيحة');
      }
      if (features.member_records_and_billing === undefined && features.member_accounts !== undefined) {
        features.member_records_and_billing = features.member_accounts;
      }
      if (features.payroll_leaves_advances_deductions === undefined && features.payroll_and_leaves !== undefined) {
        features.payroll_leaves_advances_deductions = features.payroll_and_leaves;
      }
      const planId = id();
      db.prepare(`INSERT INTO platform_plans
        (id, name, name_ar, name_en, price, offer_price, billing_cycle, duration_days, max_active_members,
         is_trial, featured, sort_order, features)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(planId, name, nameAr, nameEn, price, offerPrice, billingCycle, duration, quota, body.is_trial ? 1 : 0,
          body.featured ? 1 : 0, nonnegativeInteger(body.sort_order ?? 0, 'ترتيب الخطة'),
          JSON.stringify(Object.fromEntries(platformFeatureKeys.map((key) => [key, features[key] === true]))));
      const plan = db.prepare('SELECT * FROM platform_plans WHERE id = ?').get(planId);
      return sendJson(response, 201, { plan: { ...plan, features: JSON.parse(plan.features) } });
    }
    if (method === 'POST' && pathname === '/api/admin/platform-plans/reorder') {
      requireRole(user, ['super_admin']);
      if (!Array.isArray(body.ids)) fail(400, 'ترتيب الخطط غير صحيح');
      const update = db.prepare('UPDATE platform_plans SET sort_order = ? WHERE id = ?');
      body.ids.forEach((planId, index) => update.run(index, planId));
      return sendJson(response, 200, { ok: true });
    }
    const platformPlanEdit = pathname.match(/^\/api\/admin\/platform-plans\/([^/]+)$/);
    if (method === 'DELETE' && platformPlanEdit) {
      requireRole(user, ['super_admin']);
      const planId = decodeURIComponent(platformPlanEdit[1]);
      const plan = db.prepare('SELECT * FROM platform_plans WHERE id = ?').get(planId);
      if (!plan) fail(404, 'خطة المنصة غير موجودة');
      if (plan.is_trial === 1 || planId === 'free-trial' || planId === 'starter-staff') {
        fail(409, 'هذه الخطة محمية ومستخدمة افتراضيًا بواسطة النظام ولا يمكن حذفها');
      }

      const quoteIdentifier = (value) => `"${String(value).replaceAll('"', '""')}"`;
      const references = [];
      const gymReferenceCount = db.prepare(
        'SELECT COUNT(*) AS count FROM gyms WHERE platform_plan_id = ?'
      ).get(planId)?.count || 0;
      if (gymReferenceCount > 0) references.push(`gyms.platform_plan_id (${gymReferenceCount})`);
      const tables = db.prepare(`
        SELECT name FROM sqlite_schema
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      `).all();
      for (const { name: tableName } of tables) {
        if (tableName === 'gyms') continue;
        const foreignKeys = db.prepare(`PRAGMA foreign_key_list(${quoteIdentifier(tableName)})`).all();
        for (const foreignKey of foreignKeys) {
          if (foreignKey.table !== 'platform_plans' || foreignKey.to !== 'id') continue;
          const fromColumn = foreignKey.from;
          if (!fromColumn) continue;
          const count = db.prepare(
            `SELECT COUNT(*) AS count FROM ${quoteIdentifier(tableName)}
             WHERE ${quoteIdentifier(fromColumn)} = ?`
          ).get(planId)?.count || 0;
          if (count > 0) references.push(`${tableName}.${fromColumn} (${count})`);
        }
      }
      const settingReference = db.prepare(
        `SELECT key FROM platform_settings
         WHERE value = ? OR value LIKE '%' || ? || '%' LIMIT 1`
      ).get(planId, planId);
      if (settingReference) references.push(`platform_settings.${settingReference.key}`);
      if (references.length > 0) {
        fail(409, `لا يمكن حذف الخطة لوجود سجلات أو إعدادات تشير إليها: ${references.join('، ')}`);
      }
      try {
        db.exec('BEGIN IMMEDIATE');
        db.prepare('DELETE FROM platform_plans WHERE id = ?').run(planId);
        db.exec('COMMIT');
      } catch (error) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        fail(409, `لا يمكن حذف الخطة لقيود مرتبطة بها: ${error instanceof Error ? error.message : 'SQLite constraint violation'}`);
      }
      return sendJson(response, 200, { ok: true });
    }
    if (method === 'PATCH' && platformPlanEdit) {
      requireRole(user, ['super_admin']);
      const planId = decodeURIComponent(platformPlanEdit[1]);
      const plan = db.prepare('SELECT * FROM platform_plans WHERE id = ?').get(planId);
      if (!plan) fail(404, 'خطة المنصة غير موجودة');
      const features = body.features === undefined ? JSON.parse(plan.features) : body.features;
      if (!features || typeof features !== 'object' || Array.isArray(features) ||
          platformFeatureKeys.some((key) => features[key] !== undefined && typeof features[key] !== 'boolean')) {
        fail(400, 'إعدادات مزايا الخطة غير صحيحة');
      }
      if (features.member_records_and_billing === undefined && features.member_accounts !== undefined) {
        features.member_records_and_billing = features.member_accounts;
      }
      if (features.payroll_leaves_advances_deductions === undefined && features.payroll_and_leaves !== undefined) {
        features.payroll_leaves_advances_deductions = features.payroll_and_leaves;
      }
      const name = body.name === undefined ? plan.name : requiredText(body.name, 'اسم الخطة');
      const nameAr = body.name_ar === undefined ? plan.name_ar || plan.name : requiredText(body.name_ar, 'اسم الخطة بالعربية');
      const nameEn = body.name_en === undefined ? plan.name_en || plan.name : requiredText(body.name_en, 'Plan English name');
      const price = body.price === undefined ? plan.price : positiveNumber(body.price, 'سعر الخطة', true);
      const offerPrice = body.offer_price === undefined
        ? plan.offer_price
        : optionalOfferPrice(body.offer_price, price);
      const cycle = body.billing_cycle ?? plan.billing_cycle;
      const duration = body.duration_days === undefined ? plan.duration_days :
        positiveInteger(body.duration_days, 'مدة الخطة');
      const quota = body.max_active_members === undefined ? plan.max_active_members :
        body.max_active_members === null || body.max_active_members === '' ? null :
          nonnegativeInteger(body.max_active_members, 'حد الأعضاء النشطين');
      const isTrial = body.is_trial === undefined ? plan.is_trial : body.is_trial ? 1 : 0;
      const status = body.status ?? plan.status;
      const featured = body.featured === undefined ? plan.featured : body.featured ? 1 : 0;
      const sortOrder = body.sort_order === undefined ? plan.sort_order : nonnegativeInteger(body.sort_order, 'ترتيب الخطة');
      if (!['monthly', 'annual'].includes(cycle) || !['active', 'inactive'].includes(status)) {
        fail(400, 'دورة الفوترة أو حالة الخطة غير صحيحة');
      }
      db.prepare(`UPDATE platform_plans SET name = ?, name_ar = ?, name_en = ?, price = ?, offer_price = ?, billing_cycle = ?, duration_days = ?,
        max_active_members = ?, is_trial = ?, featured = ?, sort_order = ?, features = ?, status = ? WHERE id = ?`)
        .run(name, nameAr, nameEn, price, offerPrice, cycle, duration, quota, isTrial, featured, sortOrder,
          JSON.stringify(Object.fromEntries(platformFeatureKeys.map((key) => [key, features[key] === true]))),
          status, planId);
      if (body.apply_to === 'existing') {
        if (body.confirm_existing !== true) fail(400, 'تأكيد تطبيق التغييرات على الجيمات الموجودة مطلوب');
        db.prepare(`UPDATE gyms SET platform_plan_features = ?
          WHERE platform_plan_id = ?`).run(db.prepare('SELECT features FROM platform_plans WHERE id = ?').get(planId).features, planId);
      }
      const updated = db.prepare('SELECT * FROM platform_plans WHERE id = ?').get(planId);
      return sendJson(response, 200, { plan: { ...updated, features: JSON.parse(updated.features) } });
    }
    const financeBase = '/api/admin/platform-finance';
    if (pathname === `${financeBase}/transactions` && ['GET', 'POST'].includes(method)) {
      requireRole(user, ['super_admin']);
      if (method === 'GET') {
        const rows = db.prepare(`SELECT * FROM platform_transactions
          ORDER BY occurred_at DESC, created_at DESC`).all();
        return sendJson(response, 200, { transactions: rows });
      }
      const type = body.type;
      if (!['income', 'expense'].includes(type)) fail(400, 'نوع المعاملة غير صحيح');
      const category = requiredText(body.category, 'تصنيف المعاملة');
      const grossCents = toCents(body.gross_amount, 'المبلغ الإجمالي');
      const rate = type === 'income' ? Number(body.commission_rate ?? 0) : 0;
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail(400, 'نسبة العمولة غير صحيحة');
      const commissionCents = type === 'income' ? percentCents(grossCents, rate) : 0;
      const afterCents = grossCents - commissionCents;
      const occurredAt = body.occurred_at || new Date().toISOString().slice(0, 10);
      if (!validDate(occurredAt.slice(0, 10))) fail(400, 'تاريخ المعاملة غير صحيح');
      const recipientId = body.commission_recipient_id ? String(body.commission_recipient_id) : null;
      const recipientName = body.commission_recipient_name ? requiredText(body.commission_recipient_name, 'اسم المستحق') : null;
      const txId = id();
      runTransaction(db, () => {
        db.prepare(`INSERT INTO platform_transactions
          (id,type,category,gross_amount,commission_rate,commission_amount,commission_recipient_id,
           commission_recipient_name,net_after_commission,currency,occurred_at,gym_id,notes,receipt_ref,created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(txId, type, category, fromCents(grossCents), rate, fromCents(commissionCents),
            recipientId, recipientName, fromCents(afterCents), body.currency || 'EGP',
            occurredAt, body.gym_id || null, String(body.notes || ''), String(body.receipt_ref || ''), user.id);
        if (type === 'income') {
          const rules = db.prepare(`SELECT * FROM platform_split_rules
            WHERE is_active = 1 ORDER BY sort_order, updated_at, id`).all();
          const insert = db.prepare(`INSERT INTO platform_transaction_splits
            (id,transaction_id,rule_id,label,recipient_name,percentage,amount) VALUES (?, ?, ?, ?, ?, ?, ?)`);
          for (const rule of rules) {
            insert.run(id(), txId, rule.id, rule.label, rule.recipient_name, rule.percentage,
              fromCents(percentCents(afterCents, rule.percentage)));
          }
        }
      });
      return sendJson(response, 201, { transaction: db.prepare('SELECT * FROM platform_transactions WHERE id = ?').get(txId) });
    }
    const financeTxEdit = pathname.match(/^\/api\/admin\/platform-finance\/transactions\/([^/]+)$/);
    if (financeTxEdit && ['PATCH', 'DELETE'].includes(method)) {
      requireRole(user, ['super_admin']);
      const txId = decodeURIComponent(financeTxEdit[1]);
      const existing = db.prepare('SELECT * FROM platform_transactions WHERE id = ?').get(txId);
      if (!existing) fail(404, 'المعاملة غير موجودة');
      if (method === 'DELETE') {
        runTransaction(db, () => db.prepare('DELETE FROM platform_transactions WHERE id = ?').run(txId));
        return sendJson(response, 200, { ok: true });
      }
      const type = body.type ?? existing.type;
      if (!['income', 'expense'].includes(type)) fail(400, 'نوع المعاملة غير صحيح');
      const grossCents = body.gross_amount === undefined ? toCents(existing.gross_amount, 'المبلغ الإجمالي') :
        toCents(body.gross_amount, 'المبلغ الإجمالي');
      const rate = body.commission_rate === undefined ? existing.commission_rate : Number(body.commission_rate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail(400, 'نسبة العمولة غير صحيحة');
      const commissionCents = type === 'income' ? percentCents(grossCents, rate) : 0;
      const afterCents = grossCents - commissionCents;
      const occurredAt = body.occurred_at ?? existing.occurred_at;
      const calculationChanged = (body.type !== undefined && body.type !== existing.type) ||
        (body.gross_amount !== undefined && Number(body.gross_amount) !== existing.gross_amount) ||
        (body.commission_rate !== undefined && Number(body.commission_rate) !== existing.commission_rate);
      if (!validDate(String(occurredAt).slice(0, 10))) fail(400, 'تاريخ المعاملة غير صحيح');
      runTransaction(db, () => {
        db.prepare(`UPDATE platform_transactions SET type=?,category=?,gross_amount=?,commission_rate=?,
          commission_amount=?,commission_recipient_id=?,commission_recipient_name=?,net_after_commission=?,
          currency=?,occurred_at=?,gym_id=?,notes=?,receipt_ref=? WHERE id=?`)
          .run(type, body.category === undefined ? existing.category : requiredText(body.category, 'تصنيف المعاملة'),
            fromCents(grossCents), type === 'income' ? rate : 0, fromCents(commissionCents),
            body.commission_recipient_id === undefined ? existing.commission_recipient_id : body.commission_recipient_id || null,
            body.commission_recipient_name === undefined ? existing.commission_recipient_name :
              body.commission_recipient_name ? requiredText(body.commission_recipient_name, 'اسم المستحق') : null,
            fromCents(afterCents), body.currency ?? existing.currency, occurredAt,
            body.gym_id === undefined ? existing.gym_id : body.gym_id || null,
            body.notes === undefined ? existing.notes : String(body.notes),
            body.receipt_ref === undefined ? existing.receipt_ref : String(body.receipt_ref), txId);
        if (calculationChanged) db.prepare('DELETE FROM platform_transaction_splits WHERE transaction_id = ?').run(txId);
        if (calculationChanged && type === 'income') {
          const rules = db.prepare(`SELECT * FROM platform_split_rules
            WHERE is_active = 1 ORDER BY sort_order, updated_at, id`).all();
          const insert = db.prepare(`INSERT INTO platform_transaction_splits
            (id,transaction_id,rule_id,label,recipient_name,percentage,amount) VALUES (?, ?, ?, ?, ?, ?, ?)`);
          for (const rule of rules) insert.run(id(), txId, rule.id, rule.label, rule.recipient_name,
            rule.percentage, fromCents(percentCents(afterCents, rule.percentage)));
        }
      });
      return sendJson(response, 200, { transaction: db.prepare('SELECT * FROM platform_transactions WHERE id = ?').get(txId) });
    }
    if (pathname === `${financeBase}/split-rules` && ['GET', 'POST'].includes(method)) {
      requireRole(user, ['super_admin']);
      if (method === 'GET') {
        const rules = db.prepare('SELECT * FROM platform_split_rules ORDER BY sort_order, updated_at, id').all();
        const activeSum = rules.filter((r) => r.is_active).reduce((sum, r) => sum + r.percentage, 0);
        return sendJson(response, 200, { rules, active_percentage_sum: activeSum,
          warning: Math.abs(activeSum - 100) > 0.000001 ? 'مجموع النسب النشطة لا يساوي 100%' : null });
      }
      const percentage = Number(body.percentage);
      if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) fail(400, 'النسبة غير صحيحة');
      const ruleId = id();
      db.prepare(`INSERT INTO platform_split_rules
        (id,label,recipient_name,recipient_type,percentage,is_active,sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(ruleId, requiredText(body.label, 'اسم القاعدة'),
        requiredText(body.recipient_name, 'اسم المستحق'), body.recipient_type || 'custom',
        percentage, body.is_active === false ? 0 : 1, Number(body.sort_order || 0));
      return sendJson(response, 201, { rule: db.prepare('SELECT * FROM platform_split_rules WHERE id = ?').get(ruleId) });
    }
    const financeRuleEdit = pathname.match(/^\/api\/admin\/platform-finance\/split-rules\/([^/]+)$/);
    if (financeRuleEdit && ['PATCH', 'DELETE'].includes(method)) {
      requireRole(user, ['super_admin']);
      const ruleId = decodeURIComponent(financeRuleEdit[1]);
      const existing = db.prepare('SELECT * FROM platform_split_rules WHERE id = ?').get(ruleId);
      if (!existing) fail(404, 'قاعدة التوزيع غير موجودة');
      if (method === 'DELETE') {
        db.prepare('DELETE FROM platform_split_rules WHERE id = ?').run(ruleId);
        return sendJson(response, 200, { ok: true });
      }
      const percentage = body.percentage === undefined ? existing.percentage : Number(body.percentage);
      if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) fail(400, 'النسبة غير صحيحة');
      const recipientType = body.recipient_type ?? existing.recipient_type;
      if (!['partner', 'staff', 'reinvestment', 'reserve', 'custom'].includes(recipientType)) fail(400, 'نوع المستحق غير صحيح');
      db.prepare(`UPDATE platform_split_rules SET label=?,recipient_name=?,recipient_type=?,percentage=?,
        is_active=?,sort_order=?,updated_at=datetime('now') WHERE id=?`).run(
        body.label === undefined ? existing.label : requiredText(body.label, 'اسم القاعدة'),
        body.recipient_name === undefined ? existing.recipient_name : requiredText(body.recipient_name, 'اسم المستحق'),
        recipientType, percentage, body.is_active === undefined ? existing.is_active : body.is_active ? 1 : 0,
        body.sort_order === undefined ? existing.sort_order : Number(body.sort_order || 0), ruleId);
      return sendJson(response, 200, { rule: db.prepare('SELECT * FROM platform_split_rules WHERE id = ?').get(ruleId) });
    }
    if (pathname === `${financeBase}/summary` && method === 'GET') {
      requireRole(user, ['super_admin']);
      const month = url.searchParams.get('month');
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      if (month && !validMonth(month)) fail(400, 'الشهر غير صحيح');
      if (!month && (!validDate(from) || !validDate(to) || from > to)) fail(400, 'نطاق التاريخ غير صحيح');
      const start = month ? `${month}-01` : from;
      const end = month ? new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
        .toISOString().slice(0, 10) : to;
      const incomes = db.prepare(`SELECT COALESCE(SUM(gross_amount),0) gross,
        COALESCE(SUM(commission_amount),0) commission,
        COALESCE(SUM(net_after_commission),0) after_commission
        FROM platform_transactions WHERE type='income' AND substr(occurred_at,1,10) BETWEEN ? AND ?`)
        .get(start, end);
      const expenses = db.prepare(`SELECT category, COALESCE(SUM(gross_amount),0) amount
        FROM platform_transactions WHERE type='expense' AND substr(occurred_at,1,10) BETWEEN ? AND ?
        GROUP BY category ORDER BY amount DESC`).all(start, end);
      const expenseTotal = expenses.reduce((sum, row) => sum + row.amount, 0);
      const netPool = Math.max(0, incomes.after_commission - expenseTotal);
      const deficit = incomes.after_commission - expenseTotal < 0;
      const historicalSplitAmounts = db.prepare(`SELECT s.label,s.recipient_name,
          COALESCE(SUM(s.amount),0) amount FROM platform_transaction_splits s
        JOIN platform_transactions t ON t.id=s.transaction_id
        WHERE t.type='income' AND substr(t.occurred_at,1,10) BETWEEN ? AND ?
        GROUP BY s.label,s.recipient_name`).all(start, end);
      const historicalAfter = incomes.after_commission;
      const rules = historicalSplitAmounts.length > 0 ? historicalSplitAmounts.map((r) => ({
        label: r.label, recipient_name: r.recipient_name,
        recipient_type: 'custom', percentage: historicalAfter > 0 ? r.amount / historicalAfter * 100 : 0
      })) : db.prepare(`SELECT * FROM platform_split_rules WHERE is_active=1
        ORDER BY sort_order,updated_at,id`).all();
      const activeSum = rules.reduce((sum, r) => sum + r.percentage, 0);
      const splitRows = rules.map((rule) => ({
        recipient_type: rule.recipient_type, recipient_name: rule.recipient_name,
        label: rule.label, percentage: rule.percentage,
        owed: netPool * rule.percentage / 100
      }));
      const payouts = db.prepare(`SELECT recipient_type,recipient_name,SUM(amount) paid
        FROM platform_payouts WHERE period_month=? GROUP BY recipient_type,recipient_name`)
        .all(month || `${start}_${end}`);
      const commissions = db.prepare(`SELECT commission_recipient_name recipient_name,
        COALESCE(SUM(commission_amount),0) owed FROM platform_transactions
        WHERE type='income' AND commission_amount>0 AND substr(occurred_at,1,10) BETWEEN ? AND ?
        GROUP BY commission_recipient_name`).all(start, end);
      const recipientRows = [
        ...commissions.map((r) => ({ recipient_type: 'sales_rep', recipient_name: r.recipient_name || 'غير محدد',
          label: 'عمولة مبيعات', owed: r.owed, paid: payouts.find((p) => p.recipient_type === 'sales_rep' &&
            p.recipient_name === (r.recipient_name || 'غير محدد'))?.paid || 0 })),
        ...splitRows.map((r) => ({ ...r, paid: payouts.find((p) => p.recipient_type === r.recipient_type &&
          p.recipient_name === r.recipient_name)?.paid || 0 }))
      ].map((r) => ({ ...r, remaining: Math.max(0, r.owed - r.paid) }));
      return sendJson(response, 200, { period: { start, end, month }, gross_inflows: incomes.gross,
        accrued_commissions: incomes.commission, post_commission_inflows: incomes.after_commission,
        expenses: expenseTotal, expense_breakdown: expenses, net_pool: netPool, deficit,
        active_percentage_sum: activeSum, warning: Math.abs(activeSum - 100) > 0.000001 ?
          'مجموع النسب النشطة لا يساوي 100%' : null, recipients: recipientRows });
    }
    if (pathname === `${financeBase}/settlements/pay` && method === 'POST') {
      requireRole(user, ['super_admin']);
      const month = body.period_month;
      if (!validMonth(month)) fail(400, 'الشهر غير صحيح');
      if (!Array.isArray(body.recipients) || !body.recipients.length) fail(400, 'المستحقون مطلوبون');
      const start = `${month}-01`;
      const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
        .toISOString().slice(0, 10);
      runTransaction(db, () => {
        const insert = db.prepare(`INSERT INTO platform_payouts
          (id,recipient_type,recipient_name,amount,period_month,period_start,period_end,notes,created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const r of body.recipients) {
          const amountCents = toCents(r.amount, 'المبلغ المدفوع');
          if (!['sales_rep', 'partner', 'staff', 'reinvestment', 'reserve', 'custom'].includes(r.recipient_type))
            fail(400, 'نوع المستحق غير صحيح');
          if (amountCents <= 0) fail(400, 'المبلغ المدفوع يجب أن يكون أكبر من صفر');
          insert.run(id(), r.recipient_type, requiredText(r.recipient_name, 'اسم المستحق'),
            fromCents(amountCents), month, start, end, String(r.notes || ''), user.id);
        }
      });
      return sendJson(response, 201, { ok: true });
    }
    if (pathname === `${financeBase}/export.csv` && method === 'GET') {
      requireRole(user, ['super_admin']);
      const month = url.searchParams.get('month');
      if (url.searchParams.get('statement') === '1') {
        const start = `${month}-01`;
        const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
          .toISOString().slice(0, 10);
        const commissions = db.prepare(`SELECT commission_recipient_name recipient_name,
          COALESCE(SUM(commission_amount),0) owed FROM platform_transactions
          WHERE type='income' AND commission_amount>0 AND substr(occurred_at,1,10) BETWEEN ? AND ?
          GROUP BY commission_recipient_name`).all(start, end);
        const rules = db.prepare(`SELECT recipient_type,recipient_name,label,percentage
          FROM platform_split_rules WHERE is_active=1 ORDER BY sort_order`).all();
        const after = db.prepare(`SELECT COALESCE(SUM(net_after_commission),0) total
          FROM platform_transactions WHERE type='income' AND substr(occurred_at,1,10) BETWEEN ? AND ?`)
          .get(start, end).total;
        const expenses = db.prepare(`SELECT COALESCE(SUM(gross_amount),0) total
          FROM platform_transactions WHERE type='expense' AND substr(occurred_at,1,10) BETWEEN ? AND ?`)
          .get(start, end).total;
        const netPool = Math.max(0, after - expenses);
        const rows = [
          ...commissions.map((r) => ({ recipient_type: 'sales_rep', recipient_name: r.recipient_name || 'غير محدد',
            label: 'عمولة مبيعات', owed: r.owed })),
          ...rules.map((r) => ({ ...r, owed: netPool * r.percentage / 100 }))
        ];
        const payouts = db.prepare(`SELECT recipient_type,recipient_name,SUM(amount) paid
          FROM platform_payouts WHERE period_month=? GROUP BY recipient_type,recipient_name`).all(month);
        const csv = ['recipient_type,recipient_name,label,owed,paid,remaining',
          ...rows.map((r) => {
            const paid = payouts.find((p) => p.recipient_type === r.recipient_type &&
              p.recipient_name === r.recipient_name)?.paid || 0;
            return [r.recipient_type,r.recipient_name,r.label || '',r.owed,paid,Math.max(0,r.owed-paid)]
              .map((v) => `"${String(v).replaceAll('"','""')}"`).join(',');
          })].join('\n');
        response.writeHead(200, { 'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="platform-statement-${month}.csv"` });
        response.end(csv);
        return;
      }
      const rows = month ? db.prepare(`SELECT * FROM platform_transactions
        WHERE substr(occurred_at,1,7)=? ORDER BY occurred_at`).all(month) :
        db.prepare('SELECT * FROM platform_transactions ORDER BY occurred_at').all();
      const csv = ['id,type,category,gross_amount,commission_rate,commission_amount,commission_recipient_name,net_after_commission,occurred_at',
        ...rows.map((r) => [r.id,r.type,r.category,r.gross_amount,r.commission_rate,r.commission_amount,
          r.commission_recipient_name || '',r.net_after_commission,r.occurred_at].map((v) =>
            `"${String(v).replaceAll('"','""')}"`).join(','))].join('\n');
      response.writeHead(200, { 'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="platform-finance-${month || 'all'}.csv"` });
      response.end(csv);
      return;
    }
    if (pathname === '/api/admin/settings' && method === 'GET') {
      requireRole(user, ['super_admin']);
      const settings = platformSettings(db);
      return sendJson(response, 200, {
        trial_days: Number(settings.trial_days),
        trial_unlocks_all: settings.trial_unlocks_all === 'true',
        whatsapp_contact: settings.whatsapp_contact,
        messenger_fallback_url: settings.messenger_fallback_url,
        whatsapp_message_template: settings.whatsapp_message_template,
        show_wep_solution_contact: settings.show_wep_solution_contact === 'true'
      });
    }
    if (pathname === '/api/admin/settings' && method === 'PATCH') {
      requireRole(user, ['super_admin']);
      const settings = platformSettings(db);
      const next = {
        trial_days: body.trial_days === undefined ? settings.trial_days :
          String(positiveInteger(body.trial_days, 'مدة التجربة')),
        trial_unlocks_all: body.trial_unlocks_all === undefined ? settings.trial_unlocks_all :
          typeof body.trial_unlocks_all === 'boolean' ? String(body.trial_unlocks_all) :
            fail(400, 'إعداد فتح مزايا التجربة غير صحيح'),
        whatsapp_contact: body.whatsapp_contact === undefined ? settings.whatsapp_contact :
          requiredText(body.whatsapp_contact, 'رقم واتساب', 40),
        messenger_fallback_url: body.messenger_fallback_url === undefined ?
          settings.messenger_fallback_url : body.messenger_fallback_url,
        whatsapp_message_template: body.whatsapp_message_template === undefined ?
          settings.whatsapp_message_template : String(body.whatsapp_message_template),
        show_wep_solution_contact: body.show_wep_solution_contact === undefined ?
          settings.show_wep_solution_contact : String(Boolean(body.show_wep_solution_contact))
      };
      if (!/^[+()\d\s.-]+$/.test(next.whatsapp_contact)) fail(400, 'رقم واتساب غير صحيح');
      if (typeof next.messenger_fallback_url !== 'string') fail(400, 'رابط ماسنجر غير صحيح');
      if (next.messenger_fallback_url) {
        let fallback;
        try { fallback = new URL(next.messenger_fallback_url); } catch { fail(400, 'رابط ماسنجر غير صحيح'); }
        if (fallback.protocol !== 'https:') fail(400, 'يجب أن يستخدم رابط ماسنجر بروتوكول HTTPS');
      }
      const update = db.prepare(`INSERT INTO platform_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      for (const [key, value] of Object.entries(next)) update.run(key, value);
      return sendJson(response, 200, {
        trial_days: Number(next.trial_days),
        trial_unlocks_all: next.trial_unlocks_all === 'true',
        whatsapp_contact: next.whatsapp_contact,
        messenger_fallback_url: next.messenger_fallback_url,
        whatsapp_message_template: next.whatsapp_message_template,
        show_wep_solution_contact: next.show_wep_solution_contact === 'true'
      });
    }

    if (method === 'GET' && pathname === '/api/admin/gyms') {
      requireRole(user, ['super_admin']);
      const gyms = db.prepare(`
        SELECT g.*, p.name AS platform_plan_name, p.max_active_members,
          (SELECT COUNT(DISTINCT m.id) FROM members m
            JOIN subscriptions s ON s.gym_id = m.gym_id AND s.member_id = m.id
            WHERE m.gym_id = g.id AND s.status = 'active' AND s.frozen_at IS NULL
              AND s.start_date <= date('now') AND s.end_date >= date('now')
              AND s.id = (SELECT latest.id FROM subscriptions latest
                WHERE latest.gym_id = s.gym_id AND latest.member_id = s.member_id
                ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)) AS active_member_count,
              (SELECT so.status FROM signup_orders so WHERE so.gym_id = g.id
                ORDER BY so.created_at DESC LIMIT 1) AS signup_order_status,
          CAST(julianday(g.renewal_date) - julianday(date('now')) AS INTEGER) AS renewal_days
        FROM gyms g LEFT JOIN platform_plans p ON p.id = g.platform_plan_id ORDER BY g.created_at DESC
      `).all();
      return sendJson(response, 200, { gyms });
    }
    if (method === 'POST' && pathname === '/api/admin/gyms') {
      requireRole(user, ['super_admin']);
      const gymId = id();
      const gymName = requiredText(body.name, 'اسم الجيم');
      const ownerUsername = requiredText(body.owner_username, 'اسم مستخدم صاحب الجيم', 64);
      const ownerPassword = requiredText(body.owner_password, 'كلمة مرور صاحب الجيم', 200);
      if (ownerPassword.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
      const platformPlan = body.platform_plan_id ?
        db.prepare("SELECT * FROM platform_plans WHERE id = ? AND status = 'active'").get(body.platform_plan_id) : null;
      if (body.platform_plan_id && !platformPlan) fail(400, 'خطة المنصة غير متاحة');
      const cycle = body.billing_cycle || platformPlan?.billing_cycle || 'monthly';
      if (!['monthly', 'annual'].includes(cycle)) fail(400, 'دورة الفوترة غير صحيحة');
      const today = new Date().toISOString().slice(0, 10);
      const start = body.subscription_start || today;
      const trial = Boolean(platformPlan?.is_trial);
      const duration = trial ? Number(platformSettings(db).trial_days) :
        platformPlan?.duration_days || (cycle === 'annual' ? 365 : 30);
      const renewal = body.renewal_date || addDays(start, duration);
      if (!validDate(start) || !validDate(renewal) || renewal < start) fail(400, 'تواريخ الاشتراك غير صحيحة');
      const maxMembers = platformPlan ? platformPlan.max_active_members ?? 0 :
        positiveInteger(body.max_members, 'حد المتدربين');
      const price = positiveNumber(body.subscription_price ?? platformPlan?.price ?? 0, 'سعر الاشتراك', true);
      const ownerId = id();
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(ownerUsername)) {
        fail(409, 'اسم المستخدم مستخدم بالفعل');
      }
      runTransaction(db, () => {
        db.prepare(`INSERT INTO gyms (id, name, status, subscription_start, billing_cycle,
          subscription_price, renewal_date, max_members, qr_token, platform_plan_id, is_trial, trial_end,
          platform_plan_features)
          VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(gymId, gymName, start, cycle, price, renewal, maxMembers,
            randomBytes(32).toString('base64url'), platformPlan?.id || null, trial ? 1 : 0,
            trial ? renewal : null, platformPlan?.features || null);
        db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, role)
          VALUES (?, ?, ?, ?, ?, 'owner')`)
          .run(ownerId, gymId, ownerUsername, hashPassword(ownerPassword),
            requiredText(body.owner_name || gymName, 'اسم صاحب الجيم'));
        seedTenantCatalog(db, gymId);
      });
      return sendJson(response, 201, { gym: db.prepare('SELECT * FROM gyms WHERE id = ?').get(gymId) });
    }

    const gymEdit = pathname.match(/^\/api\/admin\/gyms\/([^/]+)$/);
    if (method === 'DELETE' && gymEdit) {
      requireRole(user, ['super_admin']);
      const gymId = decodeURIComponent(gymEdit[1]);
      const gym = db.prepare('SELECT id, name FROM gyms WHERE id = ?').get(gymId);
      if (!gym) fail(404, 'الجيم غير موجود');
      const gymTables = db.prepare(`
        SELECT name FROM sqlite_schema
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
      `).all().map((row) => row.name).filter((tableName) => {
        const identifier = tableName.replaceAll('"', '""');
        return db.prepare(`PRAGMA table_info("${identifier}")`).all()
          .some((column) => column.name === 'gym_id');
      });
      if (!gymTables.includes('gyms')) gymTables.push('gyms');
      db.exec('PRAGMA foreign_keys = OFF');
      try {
        runTransaction(db, () => {
          for (const tableName of gymTables) {
            const identifier = tableName.replaceAll('"', '""');
            if (tableName === 'gyms') db.prepare('DELETE FROM gyms WHERE id = ?').run(gymId);
            else db.prepare(`DELETE FROM "${identifier}" WHERE gym_id = ?`).run(gymId);
          }
        });
      } finally {
        db.exec('PRAGMA foreign_keys = ON');
      }
      return sendJson(response, 200, { deleted: true, gym_id: gymId, name: gym.name });
    }
    if (method === 'PATCH' && gymEdit) {
      requireRole(user, ['super_admin']);
      const gymId = decodeURIComponent(gymEdit[1]);
      const gym = db.prepare('SELECT * FROM gyms WHERE id = ?').get(gymId);
      if (!gym) fail(404, 'الجيم غير موجود');
      const status = body.status ?? gym.status;
      const start = body.subscription_start ?? gym.subscription_start;
      const renewal = body.renewal_date ?? gym.renewal_date;
      const nextPlanId = body.platform_plan_id === undefined ? gym.platform_plan_id : body.platform_plan_id;
      const platformPlan = nextPlanId ?
        db.prepare('SELECT * FROM platform_plans WHERE id = ?').get(nextPlanId) : null;
      if (nextPlanId && !platformPlan) fail(400, 'خطة المنصة غير موجودة');
      const cycle = body.billing_cycle ?? platformPlan?.billing_cycle ?? gym.billing_cycle;
      const price = body.subscription_price ?? platformPlan?.price ?? gym.subscription_price;
      const quota = body.max_members ?? (body.platform_plan_id !== undefined && platformPlan ?
        platformPlan.max_active_members ?? 0 : gym.max_members);
      if (!['active', 'suspended'].includes(status) || !['monthly', 'annual'].includes(cycle)) {
        fail(400, 'حالة الجيم أو دورة الفوترة غير صحيحة');
      }
      if (!validDate(start) || !validDate(renewal) || renewal < start) fail(400, 'تواريخ الاشتراك غير صحيحة');
      const nextQuota = platformPlan && body.max_members === undefined ?
        platformPlan.max_active_members ?? 0 : positiveInteger(quota, 'حد المتدربين');
      db.prepare(`UPDATE gyms SET name = ?, status = ?, subscription_start = ?, billing_cycle = ?,
        subscription_price = ?, renewal_date = ?, max_members = ?, platform_plan_id = ?,
        is_trial = ?, trial_end = ? WHERE id = ?`)
        .run(body.name === undefined ? gym.name : requiredText(body.name, 'اسم الجيم'),
          status, start, cycle, positiveNumber(price, 'سعر الاشتراك', true),
          renewal, nextQuota, nextPlanId, platformPlan?.is_trial ? 1 : 0,
          platformPlan?.is_trial ? renewal : null, gymId);
      if (status === 'active') {
        db.prepare(`UPDATE signup_orders SET status = 'activated'
          WHERE gym_id = ? AND status = 'pending'`).run(gymId);
      }
      return sendJson(response, 200, { gym: db.prepare('SELECT * FROM gyms WHERE id = ?').get(gymId) });
    }

    if (method === 'GET' && pathname === '/api/plans') {
      requireRole(user, ['owner', 'receptionist', 'member']);
      const plans = user.role === 'owner'
        ? db.prepare('SELECT * FROM plans WHERE gym_id = ? ORDER BY created_at DESC').all(user.gym_id)
        : db.prepare("SELECT * FROM plans WHERE gym_id = ? AND status = 'active' ORDER BY created_at DESC").all(user.gym_id);
      return sendJson(response, 200, { plans });
    }
    if (method === 'POST' && pathname === '/api/plans') {
      requireRole(user, ['owner']);
      const duration = positiveInteger(body.duration_days, 'مدة الباقة');
      const sessions = body.total_sessions === undefined || body.total_sessions === null || body.total_sessions === '' ? null :
        positiveInteger(body.total_sessions, 'عدد الحصص');
      const sessionsPerWeek = body.sessions_per_week === undefined || body.sessions_per_week === null ||
        body.sessions_per_week === '' ? null : positiveInteger(body.sessions_per_week, 'عدد الحصص الأسبوعية');
      if (sessions !== null && sessionsPerWeek !== null) fail(400, 'اختر عدد حصص إجماليًا أو حدًا أسبوعيًا، وليس كليهما');
      const planId = id();
      db.prepare(`INSERT INTO plans (id, gym_id, name, duration_days, total_sessions, sessions_per_week, price)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(planId, user.gym_id, requiredText(body.name, 'اسم الباقة'), duration, sessions, sessionsPerWeek,
          positiveNumber(body.price ?? 0, 'سعر الباقة', true));
      return sendJson(response, 201, {
        plan: db.prepare('SELECT * FROM plans WHERE gym_id = ? AND id = ?').get(user.gym_id, planId)
      });
    }
    const planEdit = pathname.match(/^\/api\/plans\/([^/]+)$/);
    if (method === 'PATCH' && planEdit) {
      requireRole(user, ['owner']);
      const planId = decodeURIComponent(planEdit[1]);
      const plan = db.prepare('SELECT * FROM plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, planId);
      if (!plan) fail(404, 'الباقة غير موجودة');
      const name = body.name === undefined ? plan.name : requiredText(body.name, 'اسم الباقة');
      const duration = body.duration_days === undefined ? plan.duration_days :
        positiveInteger(body.duration_days, 'مدة الباقة');
      const sessions = body.total_sessions === undefined ? plan.total_sessions :
        body.total_sessions === null ? null : positiveInteger(body.total_sessions, 'عدد الحصص');
      const sessionsPerWeek = body.sessions_per_week === undefined ? plan.sessions_per_week :
        body.sessions_per_week === null ? null : positiveInteger(body.sessions_per_week, 'عدد الحصص الأسبوعية');
      if (sessions !== null && sessionsPerWeek !== null) fail(400, 'اختر عدد حصص إجماليًا أو حدًا أسبوعيًا، وليس كليهما');
      const price = body.price === undefined ? plan.price : positiveNumber(body.price, 'سعر الباقة', true);
      const status = body.status ?? plan.status;
      if (!['active', 'inactive'].includes(status)) fail(400, 'حالة الباقة غير صحيحة');
      db.prepare(`UPDATE plans SET name = ?, duration_days = ?, total_sessions = ?, sessions_per_week = ?, price = ?, status = ?
        WHERE gym_id = ? AND id = ?`).run(name, duration, sessions, sessionsPerWeek, price, status, user.gym_id, planId);
      return sendJson(response, 200, { plan: { id: planId, name, duration_days: duration,
        total_sessions: sessions, sessions_per_week: sessionsPerWeek, price, status } });
    }

    if (method === 'GET' && pathname === '/api/users') {
      requireRole(user, ['owner']);
      const trainerEnabled = gymCapabilities(db, user.gym_id).trainer_accounts;
      const users = db.prepare(`SELECT u.id, u.gym_id, u.username, u.name, u.phone, u.role, u.status, u.created_at,
          COALESCE(c.base_salary, 0) AS base_salary, COALESCE(c.commission_rate, 0) AS commission_rate,
          COALESCE(c.pay_cycle, 'monthly') AS pay_cycle, COALESCE(c.bonus_rules, '') AS bonus_rules
        FROM users u LEFT JOIN staff_compensation c ON c.gym_id = u.gym_id AND c.staff_id = u.id
        WHERE u.gym_id = ? AND u.role IN ('owner', 'receptionist', 'trainer')
          AND (? = 1 OR u.role != 'trainer') ORDER BY u.created_at`)
        .all(user.gym_id, trainerEnabled ? 1 : 0);
      return sendJson(response, 200, { users });
    }
    if (method === 'POST' && pathname === '/api/users') {
      requireRole(user, ['owner']);
      const role = body.role;
      if (!['receptionist', 'trainer'].includes(role)) fail(400, 'الدور الوظيفي غير صحيح');
      if (role === 'trainer') requireFeature(db, user, ['trainer_accounts']);
      const { username, password } = validateCredentials(body);
      if (password.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
      const phone = validPhone(body.phone);
      const userId = id();
      try {
        const hasCompensation = ['base_salary', 'commission_rate', 'pay_cycle', 'bonus_rules']
          .some((key) => body[key] !== undefined);
        const payCycle = body.pay_cycle || 'monthly';
        const salary = positiveNumber(body.base_salary ?? 0, 'الراتب الأساسي', true);
        const commissionRate = positiveNumber(body.commission_rate ?? 0, 'نسبة العمولة', true);
        if (!['monthly', 'biweekly', 'weekly'].includes(payCycle) || commissionRate > 100) {
          fail(400, 'بيانات التعويض أو دورة الدفع غير صحيحة');
        }
        runTransaction(db, () => {
          db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, phone, role)
            VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(userId, user.gym_id, username, hashPassword(password),
              requiredText(body.name, 'الاسم'), phone, role);
          if (hasCompensation) db.prepare(`INSERT INTO staff_compensation
            (gym_id, staff_id, base_salary, commission_rate, pay_cycle, bonus_rules)
            VALUES (?, ?, ?, ?, ?, ?)`).run(user.gym_id, userId, salary, commissionRate,
            payCycle, typeof body.bonus_rules === 'string' ? body.bonus_rules.slice(0, 1000) : '');
        });
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) fail(409, 'اسم المستخدم مستخدم بالفعل');
        throw error;
      }
      return sendJson(response, 201, {
        user: userView(db.prepare('SELECT * FROM users WHERE id = ? AND gym_id = ?').get(userId, user.gym_id))
      });
    }
    const staffEdit = pathname.match(/^\/api\/users\/([^/]+)$/);
    if (method === 'PATCH' && staffEdit) {
      requireRole(user, ['owner']);
      const staffId = decodeURIComponent(staffEdit[1]);
      const staff = db.prepare(`SELECT * FROM users WHERE gym_id = ? AND id = ?
        AND role IN ('receptionist', 'trainer')`).get(user.gym_id, staffId);
      if (!staff) fail(404, 'حساب الموظف غير موجود');
      const name = body.name === undefined ? staff.name : requiredText(body.name, 'الاسم');
      const username = body.username === undefined ? staff.username :
        requiredText(body.username, 'اسم المستخدم', 64);
      if (username !== staff.username && db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
        fail(409, 'اسم المستخدم مستخدم بالفعل');
      }
      const phone = body.phone === undefined ? staff.phone : validPhone(body.phone);
      const status = body.status === undefined ? staff.status : body.status;
      const role = body.role === undefined ? staff.role : body.role;
      if (!['active', 'inactive'].includes(status)) fail(400, 'حالة الحساب غير صحيحة');
      if (!['receptionist', 'trainer'].includes(role)) fail(400, 'الدور الوظيفي غير صحيح');
      if (role === 'trainer') requireFeature(db, user, ['trainer_accounts']);
      let passwordHash = staff.password_hash;
      if (body.password !== undefined) {
        const password = requiredText(body.password, 'كلمة المرور', 200);
        if (password.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
        passwordHash = hashPassword(password);
      }
      const updatesCompensation = ['base_salary', 'commission_rate', 'pay_cycle', 'bonus_rules']
        .some((key) => body[key] !== undefined);
      let compensation;
      if (updatesCompensation) {
        const current = db.prepare('SELECT * FROM staff_compensation WHERE gym_id = ? AND staff_id = ?')
          .get(user.gym_id, staffId);
        const payCycle = body.pay_cycle ?? current?.pay_cycle ?? 'monthly';
        const commissionRate = body.commission_rate === undefined ?
          current?.commission_rate ?? 0 : positiveNumber(body.commission_rate, 'نسبة العمولة', true);
        const salary = body.base_salary === undefined ? current?.base_salary ?? 0 :
          positiveNumber(body.base_salary, 'الراتب الأساسي', true);
        const bonusRules = body.bonus_rules === undefined ? current?.bonus_rules ?? '' :
          typeof body.bonus_rules === 'string' ? body.bonus_rules.slice(0, 1000) :
            fail(400, 'قواعد المكافآت غير صحيحة');
        if (!['monthly', 'biweekly', 'weekly'].includes(payCycle) || commissionRate > 100) {
          fail(400, 'بيانات التعويض أو دورة الدفع غير صحيحة');
        }
        compensation = { salary, commissionRate, payCycle, bonusRules };
      }
      runTransaction(db, () => {
        db.prepare(`UPDATE users SET name = ?, username = ?, phone = ?, status = ?, role = ?, password_hash = ?
          WHERE gym_id = ? AND id = ?`)
          .run(name, username, phone, status, role, passwordHash, user.gym_id, staffId);
        if (compensation) {
        db.prepare(`INSERT INTO staff_compensation
          (gym_id, staff_id, base_salary, commission_rate, pay_cycle, bonus_rules)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (gym_id, staff_id) DO UPDATE SET base_salary = excluded.base_salary,
            commission_rate = excluded.commission_rate, pay_cycle = excluded.pay_cycle,
            bonus_rules = excluded.bonus_rules`)
          .run(user.gym_id, staffId, compensation.salary, compensation.commissionRate,
            compensation.payCycle, compensation.bonusRules);
        }
      });
      return sendJson(response, 200, {
        user: userView(db.prepare('SELECT * FROM users WHERE gym_id = ? AND id = ?').get(user.gym_id, staffId))
      });
    }

    if (method === 'GET' && pathname === '/api/members') {
      requireRole(user, ['owner', 'receptionist', 'trainer', 'member']);
      let members;
      if (user.role === 'member') {
        const member = memberForUser(db, user);
        members = [memberSummary(db, user.gym_id, member.id)];
      } else if (user.role === 'trainer') {
        members = db.prepare(`SELECT m.id, m.gym_id, m.user_id, m.assigned_trainer_id, u.name, u.username
          FROM members m JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
          WHERE m.gym_id = ? AND m.assigned_trainer_id = ? ORDER BY u.name`)
          .all(user.gym_id, user.id).map((member) => memberSummary(db, user.gym_id, member.id));
      } else {
        members = db.prepare(`SELECT m.id, m.gym_id, m.user_id, m.assigned_trainer_id, u.name, u.username
          FROM members m JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
          WHERE m.gym_id = ? ORDER BY m.created_at DESC`)
          .all(user.gym_id).map((member) => memberSummary(db, user.gym_id, member.id));
      }
      return sendJson(response, 200, { members });
    }
    if (method === 'POST' && pathname === '/api/members') {
      requireRole(user, ['owner', 'receptionist']);
      const { username, password } = validateCredentials(body);
      if (password.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
      const phone = validPhone(body.phone);
      const plan = db.prepare('SELECT * FROM plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, body.plan_id);
      if (!plan) fail(404, 'الباقة غير موجودة');
      if (plan.status !== 'active') fail(409, 'هذه الباقة غير متاحة للتسجيل حاليًا');
      const start = body.start_date || new Date().toISOString().slice(0, 10);
      if (!validDate(start)) fail(400, 'تاريخ بداية الاشتراك غير صحيح');
      const end = body.end_date || addDays(start, plan.duration_days);
      if (!validDate(end) || end < start) fail(400, 'تاريخ انتهاء الاشتراك غير صحيح');
      const sessions = body.total_sessions === undefined ? plan.total_sessions :
        body.total_sessions === null ? null : positiveInteger(body.total_sessions, 'عدد الحصص');
      const paidAmount = positiveNumber(body.paid_amount ?? plan.price, 'المبلغ المدفوع', true);
      if (paidAmount > plan.price) fail(400, 'المبلغ المدفوع أكبر من سعر الاشتراك');
      const dueDate = body.due_date || addDays(new Date().toISOString().slice(0, 10), 30);
      if (!validDate(dueDate)) fail(400, 'تاريخ استحقاق الدين غير صحيح');
      const referrerId = body.referred_by_member_id || null;
      if (referrerId && !db.prepare('SELECT 1 FROM members WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, referrerId)) fail(400, 'العضو المحيل غير موجود في هذا الجيم');
      const memberId = id();
      const accountId = id();
      const subId = id();
      try {
        runTransaction(db, () => {
          ensureMemberQuota(db, user.gym_id);
          db.prepare(`INSERT INTO users (id, gym_id, username, password_hash, name, phone, role)
            VALUES (?, ?, ?, ?, ?, ?, 'member')`)
            .run(accountId, user.gym_id, username, hashPassword(password),
              requiredText(body.name, 'اسم المتدرب'), phone);
          const trainerId = body.assigned_trainer_id || null;
          if (trainerId) {
            requireFeature(db, user, ['trainer_accounts']);
            const trainer = db.prepare(`SELECT id FROM users WHERE gym_id = ? AND id = ? AND role = 'trainer'`)
              .get(user.gym_id, trainerId);
            if (!trainer) fail(400, 'المدرب المحدد غير موجود في هذا الجيم');
          }
          db.prepare(`INSERT INTO members (id, gym_id, user_id, assigned_trainer_id, referred_by_member_id)
            VALUES (?, ?, ?, ?, ?)`)
            .run(memberId, user.gym_id, accountId, trainerId, referrerId);
          const sessionsPerWeek = body.total_sessions === undefined ? plan.sessions_per_week : null;
          db.prepare(`INSERT INTO subscriptions (id, gym_id, member_id, plan_id, start_date, end_date,
            total_sessions, remaining_sessions, sessions_per_week, kind)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`)
            .run(subId, user.gym_id, memberId, plan.id, start, end, sessions, sessions, sessionsPerWeek);
          db.prepare(`INSERT INTO payments (id, gym_id, member_id, subscription_id, amount)
            VALUES (?, ?, ?, ?, ?)`).run(id(), user.gym_id, memberId, subId, paidAmount);
          if (paidAmount < plan.price) {
            db.prepare(`INSERT INTO member_debts (id, gym_id, member_id, source_type, subscription_id,
              total_amount, paid_amount, remaining_amount, due_date)
              VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?)`)
              .run(id(), user.gym_id, memberId, subId, plan.price, paidAmount,
                plan.price - paidAmount, dueDate);
          }
          addReferralReward(db, user.gym_id, memberId, memberId, paidAmount, plan.price);
        });
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) fail(409, 'اسم المستخدم مستخدم بالفعل');
        throw error;
      }
      return sendJson(response, 201, { member: memberSummary(db, user.gym_id, memberId) });
    }

    const memberEdit = pathname.match(/^\/api\/members\/([^/]+)$/);
    if (method === 'PATCH' && memberEdit) {
      requireRole(user, ['owner', 'receptionist']);
      const memberId = decodeURIComponent(memberEdit[1]);
      const member = scopedMember(db, user, memberId, ['owner', 'receptionist']);
      const account = db.prepare('SELECT * FROM users WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, member.user_id);
      const username = body.username === undefined ? account.username :
        requiredText(body.username, 'اسم المستخدم', 64);
      const phone = body.phone === undefined ? account.phone : validPhone(body.phone);
      let passwordHash = account.password_hash;
      if (body.password !== undefined) {
        const password = requiredText(body.password, 'كلمة المرور', 200);
        if (password.length < 8) fail(400, 'يجب أن تتكون كلمة المرور من ٨ أحرف على الأقل');
        passwordHash = hashPassword(password);
      }
      if (username !== account.username &&
          db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
        fail(409, 'اسم المستخدم مستخدم بالفعل');
      }
      const trainerId = body.assigned_trainer_id === undefined
        ? member.assigned_trainer_id : body.assigned_trainer_id || null;
      if (user.role !== 'owner' && body.assigned_trainer_id !== undefined) {
        fail(403, 'ليست لديك صلاحية لتغيير المدرب');
      }
      if (trainerId) {
        requireFeature(db, user, ['trainer_accounts']);
        const trainer = db.prepare(`SELECT id FROM users
          WHERE gym_id = ? AND id = ? AND role = 'trainer'`).get(user.gym_id, trainerId);
        if (!trainer) fail(400, 'المدرب المحدد غير موجود في هذا الجيم');
      }
      runTransaction(db, () => {
        db.prepare('UPDATE members SET assigned_trainer_id = ? WHERE gym_id = ? AND id = ?')
          .run(trainerId, user.gym_id, memberId);
        db.prepare('UPDATE users SET username = ?, phone = ?, password_hash = ? WHERE gym_id = ? AND id = ?')
          .run(username, phone, passwordHash, user.gym_id, member.user_id);
      });
      return sendJson(response, 200, { member: memberSummary(db, user.gym_id, memberId) });
    }

    const memberSubscription = pathname.match(/^\/api\/members\/([^/]+)\/subscriptions$/);
    if (method === 'POST' && memberSubscription) {
      requireRole(user, ['owner', 'receptionist']);
      const memberId = decodeURIComponent(memberSubscription[1]);
      scopedMember(db, user, memberId);
      const plan = db.prepare('SELECT * FROM plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, body.plan_id);
      if (!plan) fail(404, 'الباقة غير موجودة');
      if (plan.status !== 'active') fail(409, 'هذه الباقة غير متاحة للتجديد حاليًا');
      const start = body.start_date || new Date().toISOString().slice(0, 10);
      if (!validDate(start)) fail(400, 'تاريخ بداية الاشتراك غير صحيح');
      const end = body.end_date || addDays(start, plan.duration_days);
      if (!validDate(end) || end < start) fail(400, 'تاريخ انتهاء الاشتراك غير صحيح');
      const sessions = body.total_sessions === undefined ? plan.total_sessions :
        body.total_sessions === null ? null : positiveInteger(body.total_sessions, 'عدد الحصص');
      const paymentAmount = positiveNumber(body.amount ?? plan.price, 'المبلغ', true);
      if (paymentAmount > plan.price) fail(400, 'المبلغ المدفوع أكبر من سعر الاشتراك');
      const settings = db.prepare('SELECT * FROM gym_referral_settings WHERE gym_id = ?').get(user.gym_id);
      const availableCredit = settings?.reward_mode === 'subscription'
        ? referralBalance(db, user.gym_id, memberId, 'subscription') : 0;
      const referralCredit = body.apply_referral_credit
        ? Math.min(availableCredit, plan.price - paymentAmount)
        : 0;
      const paidTotal = paymentAmount + referralCredit;
      const dueDate = body.due_date || addDays(new Date().toISOString().slice(0, 10), 30);
      if (!validDate(dueDate)) fail(400, 'تاريخ استحقاق الدين غير صحيح');
      const subId = id();
      runTransaction(db, () => {
        const currentlyActive = memberHasActiveSubscription(db, user.gym_id, memberId);
        if (!currentlyActive) ensureMemberQuota(db, user.gym_id);
        const sessionsPerWeek = body.total_sessions === undefined ? plan.sessions_per_week : null;
        db.prepare(`INSERT INTO subscriptions (id, gym_id, member_id, plan_id, start_date, end_date,
          total_sessions, remaining_sessions, sessions_per_week, kind)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'renewal')`)
          .run(subId, user.gym_id, memberId, plan.id, start, end, sessions, sessions, sessionsPerWeek);
        db.prepare(`INSERT INTO payments (id, gym_id, member_id, subscription_id, amount)
          VALUES (?, ?, ?, ?, ?)`)
          .run(id(), user.gym_id, memberId, subId,
            paymentAmount);
        if (paidTotal < plan.price) {
          db.prepare(`INSERT INTO member_debts (id, gym_id, member_id, source_type, subscription_id,
            total_amount, paid_amount, remaining_amount, due_date)
            VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?)`)
            .run(id(), user.gym_id, memberId, subId, plan.price, paidTotal,
              plan.price - paidTotal, dueDate);
        }
        if (referralCredit > 0) db.prepare(`INSERT INTO referral_transactions
          (id, gym_id, member_id, transaction_type, reward_mode, amount)
          VALUES (?, ?, ?, 'redeemed', 'subscription', ?)`)
          .run(id(), user.gym_id, memberId, referralCredit);
      });
      return sendJson(response, 201, {
        subscription: latestSubscription(db, user.gym_id, memberId),
        payment: { amount: paymentAmount, referral_credit: referralCredit, remaining_amount: plan.price - paidTotal }
      });
    }

    const memberFreeze = pathname.match(/^\/api\/members\/([^/]+)\/freeze$/);
    if (method === 'POST' && memberFreeze) {
      requireRole(user, ['owner', 'receptionist']);
      const memberId = decodeURIComponent(memberFreeze[1]);
      scopedMember(db, user, memberId, ['owner', 'receptionist']);
      const subscription = latestSubscription(db, user.gym_id, memberId);
      const today = new Date().toISOString().slice(0, 10);
      if (!subscription || subscription.status !== 'active' ||
          subscription.start_date > today || subscription.end_date < today) {
        fail(409, 'لا يوجد اشتراك نشط لتجميده');
      }
      if (subscription.frozen_at) fail(409, 'الاشتراك مجمد بالفعل');
      const days = positiveInteger(body.days, 'عدد أيام التجميد');
      const reason = requiredText(body.reason, 'سبب التجميد', 1000);
      const frozenAt = new Date().toISOString();
      const frozenUntil = addDays(today, days);
      const freezeId = id();
      runTransaction(db, () => {
        db.prepare(`UPDATE subscriptions SET frozen_at = ?, frozen_until = ?, freeze_days = ?,
          freeze_reason = ? WHERE gym_id = ? AND id = ?`)
          .run(frozenAt, frozenUntil, days, reason, user.gym_id, subscription.id);
        db.prepare(`INSERT INTO subscription_freezes
          (id, gym_id, subscription_id, freeze_days, reason, frozen_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(freezeId, user.gym_id, subscription.id, days, reason, frozenAt);
      });
      return sendJson(response, 200, {
        subscription: subscriptionView(latestSubscription(db, user.gym_id, memberId))
      });
    }

    const memberUnfreeze = pathname.match(/^\/api\/members\/([^/]+)\/unfreeze$/);
    if (method === 'POST' && memberUnfreeze) {
      requireRole(user, ['owner', 'receptionist']);
      const memberId = decodeURIComponent(memberUnfreeze[1]);
      scopedMember(db, user, memberId, ['owner', 'receptionist']);
      const subscription = latestSubscription(db, user.gym_id, memberId);
      if (!subscription?.frozen_at || !subscription.freeze_days) fail(409, 'الاشتراك غير مجمد');
      const extendedEndDate = addDays(subscription.end_date, subscription.freeze_days);
      runTransaction(db, () => {
        ensureMemberQuota(db, user.gym_id);
        db.prepare(`UPDATE subscriptions SET end_date = ?, frozen_at = NULL, frozen_until = NULL,
          freeze_days = NULL, freeze_reason = '' WHERE gym_id = ? AND id = ?`)
          .run(extendedEndDate, user.gym_id, subscription.id);
        db.prepare(`UPDATE subscription_freezes SET resumed_at = datetime('now')
          WHERE gym_id = ? AND subscription_id = ? AND resumed_at IS NULL`)
          .run(user.gym_id, subscription.id);
      });
      return sendJson(response, 200, {
        subscription: subscriptionView(latestSubscription(db, user.gym_id, memberId))
      });
    }

    if (method === 'GET' && pathname === '/api/renewals') {
      requireRole(user, ['owner', 'receptionist']);
      const from = new Date().toISOString().slice(0, 10);
      const until = addDays(from, 7);
      const renewals = db.prepare(`
        SELECT u.name, m.id AS member_id, s.id AS subscription_id, s.end_date, s.remaining_sessions,
          p.name AS plan_name
        FROM subscriptions s JOIN members m ON m.gym_id = s.gym_id AND m.id = s.member_id
        JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        JOIN plans p ON p.gym_id = s.gym_id AND p.id = s.plan_id
        WHERE s.gym_id = ? AND s.status = 'active' AND s.end_date BETWEEN ? AND ?
        ORDER BY s.end_date
      `).all(user.gym_id, from, until);
      return sendJson(response, 200, { renewals });
    }

    if (method === 'GET' && pathname === '/api/reception/qr') {
      requireRole(user, ['owner', 'receptionist']);
      const gym = db.prepare('SELECT id, name, qr_token FROM gyms WHERE id = ?').get(user.gym_id);
      const origin = publicUrl || `http://${request.headers.host || `localhost:${process.env.PORT || 3000}`}`;
      const checkInUrl = `${origin}/check-in?token=${encodeURIComponent(gym.qr_token)}`;
      const qrCode = await QRCode.toDataURL(checkInUrl, { errorCorrectionLevel: 'M', margin: 2, width: 256 });
      return sendJson(response, 200, { qr_code: qrCode, check_in_url: checkInUrl, gym_name: gym.name });
    }

    if (method === 'POST' && pathname === '/api/check-in') {
      requireRole(user, ['member']);
      const qrToken = requiredText(body.qr_token, 'رمز الاستقبال', 2000);
      const gym = db.prepare('SELECT id, status FROM gyms WHERE qr_token = ?').get(qrToken);
      if (!gym || gym.id !== user.gym_id) fail(403, 'رمز الاستقبال لا يتبع جيمك');
      const member = memberForUser(db, user);
      member.gym_status = gym.status;
      member.user_status = user.status;
      const result = recordCheckIn(db, user.gym_id, member, user.name);
      return sendJson(response, result.approved ? 200 : 409, result);
    }

    if (method === 'POST' && pathname === '/api/staff/attendance/scan') {
      requireRole(user, ['trainer', 'receptionist']);
      const qrToken = requiredText(body.qr_token, 'رمز الاستقبال', 2000);
      const gym = db.prepare('SELECT id FROM gyms WHERE qr_token = ?').get(qrToken);
      if (!gym || gym.id !== user.gym_id) fail(403, 'رمز الاستقبال لا يتبع جيمك');
      const attendance = runTransaction(db, () => {
        const openAttendance = db.prepare(`SELECT * FROM staff_attendance
          WHERE gym_id = ? AND staff_id = ? AND checked_out_at IS NULL
          ORDER BY checked_in_at DESC LIMIT 1`).get(user.gym_id, user.id);
        if (openAttendance) {
          db.prepare(`UPDATE staff_attendance SET checked_out_at = datetime('now')
            WHERE gym_id = ? AND id = ? AND checked_out_at IS NULL`)
            .run(user.gym_id, openAttendance.id);
          return {
            status: 200,
            action: 'check_out',
            row: db.prepare('SELECT * FROM staff_attendance WHERE gym_id = ? AND id = ?')
              .get(user.gym_id, openAttendance.id)
          };
        }
        const attendanceId = id();
        db.prepare(`INSERT INTO staff_attendance (id, gym_id, staff_id)
          VALUES (?, ?, ?)`).run(attendanceId, user.gym_id, user.id);
        return {
          status: 201,
          action: 'check_in',
          row: db.prepare('SELECT * FROM staff_attendance WHERE gym_id = ? AND id = ?')
            .get(user.gym_id, attendanceId)
        };
      });
      return sendJson(response, attendance.status, {
        action: attendance.action,
        attendance: attendance.row
      });
    }

    if (method === 'GET' && pathname === '/api/staff/attendance') {
      requireRole(user, ['owner', 'receptionist', 'trainer']);
      const attendance = user.role === 'owner' || user.role === 'receptionist'
        ? db.prepare(`SELECT a.*, u.name AS staff_name, u.role AS staff_role
            FROM staff_attendance a JOIN users u ON u.gym_id = a.gym_id AND u.id = a.staff_id
            WHERE a.gym_id = ? ORDER BY a.checked_in_at DESC LIMIT 200`).all(user.gym_id)
        : db.prepare(`SELECT a.*, u.name AS staff_name, u.role AS staff_role
            FROM staff_attendance a JOIN users u ON u.gym_id = a.gym_id AND u.id = a.staff_id
            WHERE a.gym_id = ? AND a.staff_id = ? ORDER BY a.checked_in_at DESC LIMIT 100`)
          .all(user.gym_id, user.id);
      return sendJson(response, 200, { attendance });
    }

    if (method === 'POST' && pathname === '/api/reception/manual-check-in') {
      requireRole(user, ['owner', 'receptionist']);
      const member = db.prepare(`SELECT m.id, u.name AS member_name, u.status AS user_status,
          g.status AS gym_status
        FROM members m JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        JOIN gyms g ON g.id = m.gym_id
        WHERE m.gym_id = ? AND m.id = ?`)
        .get(user.gym_id, requiredText(body.member_id, 'المتدرب'));
      if (!member) fail(404, 'المتدرب غير موجود');
      const result = recordCheckIn(db, user.gym_id, member, member.member_name);
      return sendJson(response, result.approved ? 200 : 409, result);
    }

    if (method === 'GET' && pathname === '/api/occupancy') {
      requireRole(user, ['owner', 'receptionist', 'trainer', 'member']);
      const cutoff = new Date(Date.now() - occupancyMinutes * 60_000).toISOString();
      const occupancy = db.prepare(`SELECT COUNT(*) AS count FROM checkins
        WHERE gym_id = ? AND checked_in_at >= ?`).get(user.gym_id, cutoff).count;
      return sendJson(response, 200, { occupancy, window_minutes: occupancyMinutes });
    }

    if (method === 'GET' && pathname === '/api/checkins/mine') {
      requireRole(user, ['member']);
      const member = memberForUser(db, user);
      const checkins = db.prepare(`SELECT c.id, c.checked_in_at, p.name AS plan_name
        FROM checkins c JOIN subscriptions s
          ON s.gym_id = c.gym_id AND s.id = c.subscription_id
        JOIN plans p ON p.gym_id = s.gym_id AND p.id = s.plan_id
        WHERE c.gym_id = ? AND c.member_id = ?
        ORDER BY c.checked_in_at DESC LIMIT 20`).all(user.gym_id, member.id);
      return sendJson(response, 200, { checkins });
    }

    if (method === 'GET' && pathname === '/api/checkins/recent') {
      requireRole(user, ['owner', 'receptionist']);
      const after = url.searchParams.get('after') || new Date(Date.now() - 24 * 60 * 60_000).toISOString();
      const attempts = db.prepare(`SELECT id, member_name, approved, reason, package_name,
          remaining_sessions, sessions_per_week, expiry_date, created_at
        FROM checkin_attempts WHERE gym_id = ? AND created_at > ?
        ORDER BY created_at DESC LIMIT 50`).all(user.gym_id, after);
      return sendJson(response, 200, { attempts });
    }

    if (method === 'GET' && pathname === '/api/exercise-catalog') {
      requireRole(user, ['owner', 'trainer']);
      const query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase();
      const local = db.prepare(`SELECT id, name, name_ar, name_en, muscle_group, muscle_group_en,
          equipment, equipment_en, level, source
        FROM exercises WHERE gym_id = ? ORDER BY name LIMIT 100`).all(user.gym_id);
      if (query.length < 2) {
        return sendJson(response, 200, { local, external: [], external_status: 'query_required' });
      }
      try {
        const { exercises: catalog, partial } = await loadWgerCatalog();
        const licensed = catalog.filter((exercise) => exercise.source_license);
        const nameMatches = licensed.filter((exercise) =>
          exercise.name_en.toLocaleLowerCase().includes(query));
        const nameMatchIds = new Set(nameMatches.map((exercise) => exercise.source_id));
        const detailMatches = licensed.filter((exercise) =>
          !nameMatchIds.has(exercise.source_id) &&
          `${exercise.instructions_en} ${exercise.muscle_group_en} ${exercise.equipment_en}`
            .toLocaleLowerCase().includes(query));
        const external = [...nameMatches, ...detailMatches].slice(0, 20);
        return sendJson(response, 200, { local, external, external_status: partial ? 'partial' : 'available' });
      } catch (error) {
        console.warn('wger exercise lookup unavailable:', error.message);
        return sendJson(response, 200, { local, external: [], external_status: 'unavailable' });
      }
    }

    if (method === 'POST' && pathname === '/api/exercises/import') {
      requireRole(user, ['owner', 'trainer']);
      const sourceId = String(positiveInteger(body.source_id, 'معرف التمرين'));
      const existing = db.prepare(`SELECT id FROM exercises
        WHERE gym_id = ? AND source = 'wger' AND source_id = ?`).get(user.gym_id, sourceId);
      if (existing) return sendJson(response, 200, { exercise: existing, already_imported: true });
      try {
        const upstream = await fetchExternal(
          `https://wger.de/api/v2/exerciseinfo/${encodeURIComponent(sourceId)}/`,
          { signal: AbortSignal.timeout(6000) }
        );
        if (!upstream.ok) fail(502, 'تعذر تحميل التمرين من مكتبة wger');
        const external = mapWgerExercise(await upstream.json());
        if (!external) fail(422, 'بيانات التمرين الخارجي غير مكتملة');
        if (!external.source_license || !external.source_license_url) {
          fail(422, 'بيانات ترخيص التمرين الخارجي غير مكتملة');
        }
        const exerciseId = id();
        db.prepare(`INSERT INTO exercises
          (id, gym_id, name, name_ar, name_en, instructions, instructions_en, image_url,
            muscle_group, muscle_group_en, equipment, equipment_en, level, source, source_id,
            source_license, source_license_url, source_author)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'wger', ?, ?, ?, ?)`)
          .run(exerciseId, user.gym_id, external.name_en, external.name_ar, external.name_en,
            external.instructions_en, external.instructions_en, exerciseVisualPath,
            external.muscle_group_en, external.muscle_group_en,
            external.equipment_en, external.equipment_en, external.level, sourceId,
            external.source_license, external.source_license_url, external.source_author);
        return sendJson(response, 201, { exercise: { id: exerciseId, ...external } });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        console.warn('wger exercise import unavailable:', error.message);
        fail(502, 'تعذر الاتصال بمكتبة التمارين؛ استخدم مكتبة الجيم المحفوظة');
      }
    }

    if (method === 'GET' && pathname === '/api/exercises') {
      requireRole(user, ['owner', 'receptionist', 'trainer', 'member']);
      const exercises = db.prepare('SELECT * FROM exercises WHERE gym_id = ? ORDER BY name')
        .all(user.gym_id).map((exercise) => ({
          ...exercise,
          alternatives: db.prepare(`SELECT e.id, e.name, e.name_ar, e.name_en FROM exercise_alternatives a
            JOIN exercises e ON e.gym_id = a.gym_id AND e.id = a.alternative_id
            WHERE a.gym_id = ? AND a.exercise_id = ? ORDER BY e.name`)
            .all(user.gym_id, exercise.id)
        }));
      return sendJson(response, 200, { exercises });
    }
    if (method === 'POST' && pathname === '/api/exercises') {
      requireRole(user, ['owner', 'trainer']);
      const exerciseId = id();
      const level = body.level || 'beginner';
      if (!['beginner', 'intermediate', 'advanced'].includes(level)) fail(400, 'مستوى التمرين غير صحيح');
      runTransaction(db, () => {
        db.prepare(`INSERT INTO exercises
          (id, gym_id, name, name_ar, name_en, instructions, instructions_en, image_url,
            muscle_group, muscle_group_en, equipment, equipment_en, level, tips, tips_en)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(exerciseId, user.gym_id, requiredText(body.name, 'اسم التمرين'),
            requiredText(body.name_ar || body.name, 'اسم التمرين'),
            typeof body.name_en === 'string' ? body.name_en.slice(0, 200) : body.name,
            requiredText(body.instructions, 'شرح التمرين', 5000),
            typeof body.instructions_en === 'string' ? body.instructions_en.slice(0, 5000) : body.instructions,
            exerciseVisualPath,
            typeof body.muscle_group === 'string' ? body.muscle_group.slice(0, 100) : '',
            typeof body.muscle_group_en === 'string' ? body.muscle_group_en.slice(0, 100) : '',
            typeof body.equipment === 'string' ? body.equipment.slice(0, 100) : '',
            typeof body.equipment_en === 'string' ? body.equipment_en.slice(0, 100) : '',
            level, typeof body.tips === 'string' ? body.tips.slice(0, 2000) : '',
            typeof body.tips_en === 'string' ? body.tips_en.slice(0, 2000) : '');
        updateExerciseAlternatives(db, user.gym_id, exerciseId, body.alternatives);
      });
      return sendJson(response, 201, {
        exercise: db.prepare('SELECT * FROM exercises WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, exerciseId)
      });
    }
    const exerciseEdit = pathname.match(/^\/api\/exercises\/([^/]+)$/);
    if (method === 'PATCH' && exerciseEdit) {
      requireRole(user, ['owner', 'trainer']);
      const exerciseId = decodeURIComponent(exerciseEdit[1]);
      const exercise = db.prepare('SELECT * FROM exercises WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, exerciseId);
      if (!exercise) fail(404, 'التمرين غير موجود');
      const name = body.name === undefined ? exercise.name : requiredText(body.name, 'اسم التمرين');
      const instructions = body.instructions === undefined ? exercise.instructions :
        requiredText(body.instructions, 'شرح التمرين', 5000);
      const imageUrl = exerciseVisualPath;
      const level = body.level ?? exercise.level;
      if (!['beginner', 'intermediate', 'advanced'].includes(level)) fail(400, 'مستوى التمرين غير صحيح');
      const muscleGroup = body.muscle_group ?? exercise.muscle_group;
      const muscleGroupEn = body.muscle_group_en ?? exercise.muscle_group_en;
      const equipment = body.equipment ?? exercise.equipment;
      const equipmentEn = body.equipment_en ?? exercise.equipment_en;
      const tips = body.tips ?? exercise.tips;
      const tipsEn = body.tips_en ?? exercise.tips_en;
      const nameAr = body.name_ar ?? exercise.name_ar;
      const nameEn = body.name_en ?? exercise.name_en;
      const instructionsEn = body.instructions_en ?? exercise.instructions_en;
      runTransaction(db, () => {
        db.prepare(`UPDATE exercises SET name = ?, instructions = ?, image_url = ?,
          name_ar = ?, name_en = ?, instructions_en = ?, muscle_group = ?, muscle_group_en = ?,
          equipment = ?, equipment_en = ?, level = ?, tips = ?, tips_en = ?
          WHERE gym_id = ? AND id = ?`)
          .run(name, instructions, imageUrl, nameAr, nameEn, instructionsEn, muscleGroup,
            muscleGroupEn, equipment, equipmentEn, level, tips, tipsEn, user.gym_id, exerciseId);
        if (body.alternatives !== undefined) updateExerciseAlternatives(db, user.gym_id, exerciseId, body.alternatives);
      });
      return sendJson(response, 200, { exercise: { id: exerciseId, name, instructions,
        image_url: imageUrl, muscle_group: muscleGroup, muscle_group_en: muscleGroupEn,
        equipment, equipment_en: equipmentEn, level, tips } });
    }
    if (method === 'DELETE' && exerciseEdit) {
      requireRole(user, ['owner']);
      const exerciseId = decodeURIComponent(exerciseEdit[1]);
      const result = db.prepare('DELETE FROM exercises WHERE gym_id = ? AND id = ?')
        .run(user.gym_id, exerciseId);
      if (!result.changes) fail(404, 'التمرين غير موجود');
      return sendJson(response, 200, { deleted: true });
    }

    if (method === 'GET' && pathname === '/api/workout-templates') {
      requireRole(user, ['owner', 'trainer']);
      if (user.role === 'trainer') ensureStarterTemplates(user.gym_id, user.id);
      const templates = user.role === 'owner'
        ? db.prepare('SELECT * FROM workout_templates WHERE gym_id = ? ORDER BY created_at DESC')
          .all(user.gym_id)
        : db.prepare('SELECT * FROM workout_templates WHERE gym_id = ? AND trainer_id = ? ORDER BY created_at DESC')
          .all(user.gym_id, user.id);
      return sendJson(response, 200, { templates: templates.map((template) => ({
        ...template,
        exercises: db.prepare(`SELECT te.*, e.name AS exercise_name FROM template_exercises te
          JOIN exercises e ON e.gym_id = te.gym_id AND e.id = te.exercise_id
          WHERE te.gym_id = ? AND te.template_id = ? ORDER BY te.day_label, te.id`)
          .all(user.gym_id, template.id)
      })) });
    }
    if (method === 'POST' && pathname === '/api/workout-templates') {
      requireRole(user, ['owner', 'trainer']);
      const templateId = id();
      const exercises = Array.isArray(body.exercises) ? body.exercises : [];
      runTransaction(db, () => {
        db.prepare(`INSERT INTO workout_templates (id, gym_id, trainer_id, title, notes)
          VALUES (?, ?, ?, ?, ?)`)
          .run(templateId, user.gym_id, user.id, requiredText(body.title, 'اسم القالب'),
            typeof body.notes === 'string' ? body.notes.slice(0, 5000) : '');
        for (const entry of exercises) {
          const exercise = db.prepare('SELECT id FROM exercises WHERE gym_id = ? AND id = ?')
            .get(user.gym_id, entry.exercise_id);
          if (!exercise) fail(400, 'التمرين غير موجود في مكتبة هذا الجيم');
          const restSeconds = Number(entry.rest_seconds ?? 60);
          if (!Number.isInteger(restSeconds) || restSeconds < 0) fail(400, 'مدة الراحة غير صحيحة');
          db.prepare(`INSERT INTO template_exercises
            (id, gym_id, template_id, exercise_id, day_label, sets, reps, rest_seconds, target_weight, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id(), user.gym_id, templateId, exercise.id,
              typeof entry.day_label === 'string' ? entry.day_label.slice(0, 100) : 'Day 1',
              positiveInteger(entry.sets, 'عدد الجولات'), requiredText(entry.reps, 'عدد التكرارات', 100),
              restSeconds, entry.target_weight === undefined || entry.target_weight === null ||
                entry.target_weight === '' ? null : positiveNumber(entry.target_weight, 'الوزن المستهدف', true),
              typeof entry.notes === 'string' ? entry.notes.slice(0, 500) : '');
        }
      });
      return sendJson(response, 201, { template: { id: templateId, title: body.title } });
    }
    const templateApply = pathname.match(/^\/api\/workout-templates\/([^/]+)\/apply$/);
    if (method === 'POST' && templateApply) {
      requireRole(user, ['owner', 'trainer']);
      const templateId = decodeURIComponent(templateApply[1]);
      const template = db.prepare('SELECT * FROM workout_templates WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, templateId);
      if (!template || (user.role === 'trainer' && template.trainer_id !== user.id)) {
        fail(404, 'قالب التدريب غير موجود');
      }
      const member = requireStaffMember(db, user, requiredText(body.member_id, 'المتدرب'));
      const workoutId = id();
      runTransaction(db, () => {
        db.prepare(`INSERT INTO workout_plans (id, gym_id, member_id, trainer_id, title, notes)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(workoutId, user.gym_id, member.id, user.id, template.title, template.notes);
        const exercises = db.prepare(`SELECT * FROM template_exercises
          WHERE gym_id = ? AND template_id = ?`).all(user.gym_id, templateId);
        for (const entry of exercises) {
          insertWorkoutExercise(db, user.gym_id, workoutId, entry.exercise_id, entry);
        }
      });
      return sendJson(response, 201, { workout: { id: workoutId, title: template.title } });
    }

    if (method === 'GET' && pathname === '/api/foods/catalog') {
      requireRole(user, ['owner', 'trainer', 'member']);
      const query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase();
      const local = db.prepare('SELECT * FROM foods WHERE gym_id = ? ORDER BY name')
        .all(user.gym_id).filter((food) =>
          !query || `${food.name} ${food.name_ar} ${food.name_en}`.toLocaleLowerCase().includes(query));
      if (!query || !usdaApiKey) {
        return sendJson(response, 200, {
          local,
          external: [],
          external_status: usdaApiKey ? 'query_required' : 'local_only'
        });
      }
      try {
        const searchUrl = new URL('https://api.nal.usda.gov/fdc/v1/foods/search');
        searchUrl.searchParams.set('api_key', usdaApiKey);
        searchUrl.searchParams.set('query', url.searchParams.get('q'));
        searchUrl.searchParams.set('pageSize', '12');
        searchUrl.searchParams.set('dataType', 'Foundation,SR Legacy');
        const upstream = await fetchExternal(searchUrl, { signal: AbortSignal.timeout(6000) });
        if (!upstream.ok) throw new Error(`USDA responded ${upstream.status}`);
        const payload = await upstream.json();
        const external = (payload.foods || []).map(mapUsdaFood)
          .filter((food) => food.name_en && food.source_id);
        return sendJson(response, 200, { local, external, external_status: 'available' });
      } catch (error) {
        console.warn('USDA food lookup unavailable:', error.message);
        return sendJson(response, 200, { local, external: [], external_status: 'unavailable' });
      }
    }

    if (method === 'POST' && pathname === '/api/foods/import') {
      requireRole(user, ['owner', 'trainer']);
      if (!usdaApiKey) fail(503, 'ابحث محليًا أو اضبط مفتاح USDA للاستيراد الخارجي');
      const sourceId = String(positiveInteger(body.source_id, 'معرف الطعام'));
      const existing = db.prepare(`SELECT id, name, name_ar, name_en FROM foods
        WHERE gym_id = ? AND source = 'usda' AND source_id = ?`).get(user.gym_id, sourceId);
      if (existing) return sendJson(response, 200, { food: existing, already_imported: true });
      try {
        const upstream = await fetchExternal(
          `https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(sourceId)}?api_key=${encodeURIComponent(usdaApiKey)}`,
          { signal: AbortSignal.timeout(6000) }
        );
        if (!upstream.ok) fail(502, 'تعذر تحميل بيانات الطعام من USDA');
        const food = mapUsdaFood(await upstream.json());
        if (!food.name_en || !(food.calories || food.protein || food.carbs || food.fats)) {
          fail(422, 'بيانات المغذيات الخارجية غير مكتملة');
        }
        const foodId = id();
        db.prepare(`INSERT INTO foods (id, gym_id, name, name_ar, name_en, serving_label,
          serving_weight_g, calories, protein, carbs, fats, source, source_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'usda', ?)`)
          .run(foodId, user.gym_id, food.name_en, food.name_ar, food.name_en, food.serving_label,
            food.serving_weight_g, food.calories, food.protein, food.carbs, food.fats, sourceId);
        return sendJson(response, 201, { food: db.prepare('SELECT * FROM foods WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, foodId) });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        console.warn('USDA food import unavailable:', error.message);
        fail(502, 'تعذر الاتصال بقاعدة USDA؛ استخدم الأطعمة المحفوظة محليًا');
      }
    }

    if (method === 'GET' && pathname === '/api/foods') {
      requireRole(user, ['owner', 'trainer', 'member']);
      return sendJson(response, 200, {
        foods: db.prepare('SELECT * FROM foods WHERE gym_id = ? ORDER BY name').all(user.gym_id)
      });
    }
    if (method === 'POST' && pathname === '/api/foods') {
      requireRole(user, ['owner', 'trainer']);
      const foodId = id();
      const nameAr = body.name_ar || body.name;
      const nameEn = body.name_en || body.name;
      db.prepare(`INSERT INTO foods (id, gym_id, name, name_ar, name_en, serving_label,
        serving_weight_g, calories, protein, carbs, fats)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(foodId, user.gym_id, requiredText(nameAr, 'اسم الطعام'),
          requiredText(nameAr, 'اسم الطعام'), requiredText(nameEn, 'اسم الطعام'),
          requiredText(body.serving_label || 'serving', 'وحدة الحصة', 50),
          positiveNumber(body.serving_weight_g ?? 100, 'وزن الحصة بالجرام'),
          positiveNumber(body.calories ?? 0, 'السعرات', true),
          positiveNumber(body.protein ?? 0, 'البروتين', true),
          positiveNumber(body.carbs ?? 0, 'الكربوهيدرات', true),
          positiveNumber(body.fats ?? 0, 'الدهون', true));
      return sendJson(response, 201, {
        food: db.prepare('SELECT * FROM foods WHERE gym_id = ? AND id = ?').get(user.gym_id, foodId)
      });
    }

    const workouts = pathname.match(/^\/api\/members\/([^/]+)\/workouts$/);
    if (workouts && method === 'GET') {
      const member = requireStaffMember(db, user, decodeURIComponent(workouts[1]));
      const plans = db.prepare(`SELECT * FROM workout_plans
        WHERE gym_id = ? AND member_id = ? ORDER BY created_at DESC`)
        .all(user.gym_id, member.id).map((plan) => ({
          ...plan,
          exercises: db.prepare(`SELECT we.*, e.name, e.name_ar, e.name_en, e.instructions,
              e.instructions_en, e.image_url, e.muscle_group, e.muscle_group_en
            FROM workout_exercises we JOIN exercises e
              ON e.gym_id = we.gym_id AND e.id = we.exercise_id
            WHERE we.gym_id = ? AND we.workout_plan_id = ?`)
              .all(user.gym_id, plan.id).map((entry) => ({
                ...entry,
                alternatives: db.prepare(`SELECT e.id, e.name, e.name_ar, e.name_en,
                    e.instructions, e.instructions_en FROM exercise_alternatives a
                  JOIN exercises e ON e.gym_id = a.gym_id AND e.id = a.alternative_id
                  WHERE a.gym_id = ? AND a.exercise_id = ?`)
                  .all(user.gym_id, entry.exercise_id),
                logs: db.prepare(`SELECT set_number, reps_completed, weight, completed_at FROM workout_logs
                  WHERE gym_id = ? AND member_id = ? AND workout_exercise_id = ? AND session_date = date('now')
                  ORDER BY set_number`).all(user.gym_id, member.id, entry.id),
                completed_logs: db.prepare(`SELECT session_date, set_number, reps_completed, weight, completed_at
                  FROM workout_logs WHERE gym_id = ? AND member_id = ? AND workout_exercise_id = ?
                  ORDER BY session_date DESC, set_number`).all(user.gym_id, member.id, entry.id)
              }))
        }));
      return sendJson(response, 200, { workouts: plans });
    }
    if (workouts && method === 'POST') {
      requireRole(user, ['owner', 'trainer']);
      const member = requireStaffMember(db, user, decodeURIComponent(workouts[1]));
      const title = requiredText(body.title, 'عنوان الخطة');
      const planId = id();
      const exercises = Array.isArray(body.exercises) ? body.exercises : [];
      runTransaction(db, () => {
        db.prepare(`INSERT INTO workout_plans (id, gym_id, member_id, trainer_id, title, notes)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(planId, user.gym_id, member.id, user.id, title,
            typeof body.notes === 'string' ? body.notes.slice(0, 5000) : '');
        for (const entry of exercises) {
          const exercise = db.prepare('SELECT id FROM exercises WHERE gym_id = ? AND id = ?')
            .get(user.gym_id, entry.exercise_id);
          if (!exercise) fail(400, 'تأكد من اختيار تمرين تابع لهذا الجيم');
          insertWorkoutExercise(db, user.gym_id, planId, exercise.id, entry);
        }
      });
      return sendJson(response, 201, { workout: { id: planId, title } });
    }
    const workoutEdit = pathname.match(/^\/api\/workouts\/([^/]+)$/);
    if (method === 'PATCH' && workoutEdit) {
      requireRole(user, ['owner', 'trainer']);
      const workoutId = decodeURIComponent(workoutEdit[1]);
      const workout = db.prepare('SELECT * FROM workout_plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, workoutId);
      if (!workout) fail(404, 'خطة التدريب غير موجودة');
      if (user.role === 'trainer') {
        const member = db.prepare('SELECT assigned_trainer_id FROM members WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, workout.member_id);
        if (member?.assigned_trainer_id !== user.id) fail(404, 'خطة التدريب غير موجودة');
      }
      const title = body.title === undefined ? workout.title : requiredText(body.title, 'عنوان الخطة');
      const notes = body.notes === undefined ? workout.notes :
        (typeof body.notes === 'string' ? body.notes.slice(0, 5000) : fail(400, 'الملاحظات غير صحيحة'));
      runTransaction(db, () => {
        db.prepare('UPDATE workout_plans SET title = ?, notes = ? WHERE gym_id = ? AND id = ?')
          .run(title, notes, user.gym_id, workoutId);
        if (body.exercises !== undefined) {
          if (!Array.isArray(body.exercises)) fail(400, 'قائمة التمارين غير صحيحة');
          db.prepare('DELETE FROM workout_exercises WHERE gym_id = ? AND workout_plan_id = ?')
            .run(user.gym_id, workoutId);
          for (const entry of body.exercises) {
            const exercise = db.prepare('SELECT id FROM exercises WHERE gym_id = ? AND id = ?')
              .get(user.gym_id, entry.exercise_id);
            if (!exercise) fail(400, 'تأكد من اختيار تمرين تابع لهذا الجيم');
            insertWorkoutExercise(db, user.gym_id, workoutId, exercise.id, entry);
          }
        }
      });
      return sendJson(response, 200, { workout: { id: workoutId, title, notes } });
    }
    const workoutLog = pathname.match(/^\/api\/workouts\/([^/]+)\/exercises\/([^/]+)\/log$/);
    if (method === 'POST' && workoutLog) {
      requireRole(user, ['member']);
      const member = memberForUser(db, user);
      const planId = decodeURIComponent(workoutLog[1]);
      const exerciseId = decodeURIComponent(workoutLog[2]);
      const exercise = db.prepare(`SELECT we.* FROM workout_exercises we
        JOIN workout_plans wp ON wp.gym_id = we.gym_id AND wp.id = we.workout_plan_id
        WHERE we.gym_id = ? AND wp.member_id = ? AND wp.id = ? AND we.id = ?`)
        .get(user.gym_id, member.id, planId, exerciseId);
      if (!exercise) fail(404, 'تمرين الخطة غير موجود');
      const setNumber = positiveInteger(body.set_number, 'رقم الجولة');
      const reps = positiveInteger(body.reps_completed, 'عدد التكرارات');
      const weight = positiveNumber(body.weight ?? 0, 'الوزن', true);
      if (setNumber > exercise.sets) fail(400, 'رقم الجولة أكبر من عدد الجولات المحدد');
      db.prepare(`INSERT INTO workout_logs
        (id, gym_id, member_id, workout_exercise_id, session_date, set_number, reps_completed, weight)
        VALUES (?, ?, ?, ?, date('now'), ?, ?, ?)
        ON CONFLICT (gym_id, member_id, workout_exercise_id, session_date, set_number)
        DO UPDATE SET reps_completed = excluded.reps_completed, weight = excluded.weight,
          completed_at = datetime('now')`)
        .run(id(), user.gym_id, member.id, exercise.id, setNumber, reps, weight);
      return sendJson(response, 201, { saved: true, set_number: setNumber, reps_completed: reps, weight });
    }

    const nutrition = pathname.match(/^\/api\/members\/([^/]+)\/nutrition$/);
    if (nutrition && method === 'GET') {
      const member = requireStaffMember(db, user, decodeURIComponent(nutrition[1]));
      const plans = db.prepare(`SELECT * FROM nutrition_plans
        WHERE gym_id = ? AND member_id = ? ORDER BY updated_at DESC`)
        .all(user.gym_id, member.id);
      return sendJson(response, 200, {
        nutrition_plans: plans.map((plan) => nutritionPlanView(db, user.gym_id, plan))
      });
    }
    if (nutrition && method === 'POST') {
      requireRole(user, ['owner', 'trainer']);
      const member = requireStaffMember(db, user, decodeURIComponent(nutrition[1]));
      const planId = id();
      const target = (field, label) => body[field] === undefined || body[field] === null || body[field] === ''
        ? null : positiveNumber(body[field], label, true);
      runTransaction(db, () => {
        db.prepare(`INSERT INTO nutrition_plans (id, gym_id, member_id, trainer_id, title, content,
          target_calories, target_protein, target_carbs, target_fats)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(planId, user.gym_id, member.id, user.id, requiredText(body.title, 'عنوان الخطة الغذائية'),
            typeof body.content === 'string' ? body.content.slice(0, 10000) : '',
            target('target_calories', 'الهدف اليومي للسعرات'),
            target('target_protein', 'هدف البروتين'),
            target('target_carbs', 'هدف الكربوهيدرات'),
            target('target_fats', 'هدف الدهون'));
        if (body.meals !== undefined) insertNutritionMeals(db, user.gym_id, planId, body.meals);
      });
      const plan = db.prepare('SELECT * FROM nutrition_plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, planId);
      return sendJson(response, 201, { nutrition_plan: nutritionPlanView(db, user.gym_id, plan) });
    }
    const nutritionEdit = pathname.match(/^\/api\/nutrition\/([^/]+)$/);
    if (method === 'PATCH' && nutritionEdit) {
      requireRole(user, ['owner', 'trainer', 'member']);
      const planId = decodeURIComponent(nutritionEdit[1]);
      const plan = db.prepare('SELECT * FROM nutrition_plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, planId);
      if (!plan) fail(404, 'الخطة الغذائية غير موجودة');
      if (user.role === 'trainer') {
        const member = db.prepare('SELECT assigned_trainer_id FROM members WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, plan.member_id);
        if (member?.assigned_trainer_id !== user.id) fail(404, 'الخطة الغذائية غير موجودة');
      }
      if (user.role === 'member' && memberForUser(db, user).id !== plan.member_id) {
        fail(404, 'الخطة الغذائية غير موجودة');
      }
      const title = body.title === undefined ? plan.title : requiredText(body.title, 'عنوان الخطة الغذائية');
      const content = body.content === undefined ? plan.content :
        typeof body.content === 'string' ? body.content.slice(0, 10000) : fail(400, 'محتوى الخطة غير صحيح');
      const targets = ['target_calories', 'target_protein', 'target_carbs', 'target_fats']
        .map((field) => body[field] === undefined ? plan[field] :
          body[field] === null || body[field] === '' ? null : positiveNumber(body[field], 'هدف المغذيات', true));
      runTransaction(db, () => {
        db.prepare(`UPDATE nutrition_plans SET title = ?, content = ?, target_calories = ?,
          target_protein = ?, target_carbs = ?, target_fats = ?, updated_at = datetime('now')
          WHERE gym_id = ? AND id = ?`)
          .run(title, content, ...targets, user.gym_id, planId);
        if (body.meals !== undefined) {
          if (!Array.isArray(body.meals)) fail(400, 'قائمة الوجبات غير صحيحة');
          const mealIds = db.prepare('SELECT id FROM nutrition_meals WHERE gym_id = ? AND nutrition_plan_id = ?')
            .all(user.gym_id, planId).map((meal) => meal.id);
          for (const mealId of mealIds) {
            db.prepare('DELETE FROM nutrition_items WHERE gym_id = ? AND meal_id = ?').run(user.gym_id, mealId);
          }
          db.prepare('DELETE FROM nutrition_meals WHERE gym_id = ? AND nutrition_plan_id = ?')
            .run(user.gym_id, planId);
          insertNutritionMeals(db, user.gym_id, planId, body.meals);
        }
      });
      const updatedPlan = db.prepare('SELECT * FROM nutrition_plans WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, planId);
      return sendJson(response, 200, { nutrition_plan: nutritionPlanView(db, user.gym_id, updatedPlan) });
    }

    if (method === 'GET' && pathname === '/api/store/products') {
      requireRole(user, ['owner', 'receptionist', 'trainer', 'member']);
      const products = db.prepare(`SELECT * FROM store_products
        WHERE gym_id = ? ORDER BY category, name_en`).all(user.gym_id);
      return sendJson(response, 200, { products });
    }
    if (method === 'GET' && pathname === '/api/store/trainers') {
      requireFeature(db, user, ['trainer_accounts']);
      requireRole(user, ['owner', 'receptionist']);
      const trainers = db.prepare(`SELECT id, name FROM users WHERE gym_id = ?
        AND role = 'trainer' AND status = 'active' ORDER BY name`).all(user.gym_id);
      return sendJson(response, 200, { trainers });
    }

    if (pathname === '/api/suppliers' && method === 'GET') {
      requireRole(user, ['owner', 'receptionist']);
      const suppliers = db.prepare(`SELECT s.*,
        COALESCE((SELECT SUM(p.total_amount) FROM supplier_purchases p
          WHERE p.gym_id = s.gym_id AND p.supplier_id = s.id), 0) -
        COALESCE((SELECT SUM(pay.amount) FROM supplier_payments pay
          WHERE pay.gym_id = s.gym_id AND pay.supplier_id = s.id), 0) AS balance
        FROM suppliers s WHERE s.gym_id = ? ORDER BY s.name`).all(user.gym_id)
        .map((supplier) => {
          const balance = roundMoney(supplier.balance);
          return {
            ...supplier,
            balance,
            balance_status: balance > 0 ? 'debtor' : balance < 0 ? 'creditor' : 'settled'
          };
        });
      return sendJson(response, 200, { suppliers });
    }
    if (pathname === '/api/suppliers' && method === 'POST') {
      requireRole(user, ['owner', 'receptionist']);
      const supplierId = id();
      db.prepare(`INSERT INTO suppliers (id, gym_id, name, phone, notes)
        VALUES (?, ?, ?, ?, ?)`).run(supplierId, user.gym_id,
        requiredText(body.name, 'اسم المورد', 200), validPhone(body.phone),
        typeof body.notes === 'string' ? body.notes.slice(0, 2000) : '');
      return sendJson(response, 201, {
        supplier: db.prepare('SELECT * FROM suppliers WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, supplierId)
      });
    }
    const supplierEdit = pathname.match(/^\/api\/suppliers\/([^/]+)$/);
    if (method === 'PATCH' && supplierEdit) {
      requireRole(user, ['owner', 'receptionist']);
      const supplierId = decodeURIComponent(supplierEdit[1]);
      const supplier = db.prepare('SELECT * FROM suppliers WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, supplierId);
      if (!supplier) fail(404, 'المورد غير موجود');
      const name = body.name === undefined ? supplier.name : requiredText(body.name, 'اسم المورد', 200);
      const phone = body.phone === undefined ? supplier.phone : validPhone(body.phone);
      const notes = body.notes === undefined ? supplier.notes :
        typeof body.notes === 'string' ? body.notes.slice(0, 2000) : fail(400, 'الملاحظات غير صحيحة');
      db.prepare('UPDATE suppliers SET name = ?, phone = ?, notes = ? WHERE gym_id = ? AND id = ?')
        .run(name, phone, notes, user.gym_id, supplierId);
      return sendJson(response, 200, {
        supplier: db.prepare('SELECT * FROM suppliers WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, supplierId)
      });
    }
    const supplierAccountPayments = pathname.match(/^\/api\/suppliers\/([^/]+)\/payments$/);
    if (method === 'POST' && supplierAccountPayments) {
      requireRole(user, ['owner', 'receptionist']);
      const supplierId = decodeURIComponent(supplierAccountPayments[1]);
      const amount = roundMoney(positiveNumber(body.amount, 'المبلغ المدفوع'));
      if (amount <= 0) fail(400, 'المبلغ المدفوع أقل من الحد الأدنى');
      runTransaction(db, () => {
        const supplier = db.prepare('SELECT id FROM suppliers WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, supplierId);
        if (!supplier) fail(404, 'المورد غير موجود');
        let unallocated = roundMoney(amount);
        const openPurchases = db.prepare(`SELECT id, remaining_amount FROM supplier_purchases
          WHERE gym_id = ? AND supplier_id = ? AND remaining_amount > 0
          ORDER BY created_at, id`).all(user.gym_id, supplierId);
        for (const purchase of openPurchases) {
          if (unallocated <= 0) break;
          const allocation = roundMoney(Math.min(unallocated, purchase.remaining_amount));
          db.prepare(`UPDATE supplier_purchases SET paid_amount = paid_amount + ?,
            remaining_amount = remaining_amount - ? WHERE gym_id = ? AND id = ?`)
            .run(allocation, allocation, user.gym_id, purchase.id);
          db.prepare(`INSERT INTO supplier_payments
            (id, gym_id, supplier_purchase_id, supplier_id, amount, note)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run(id(), user.gym_id, purchase.id, supplierId, allocation,
              typeof body.note === 'string' ? body.note.slice(0, 1000) : '');
          unallocated = roundMoney(Math.max(0, unallocated - allocation));
        }
        if (unallocated > 0) {
          db.prepare(`INSERT INTO supplier_payments
            (id, gym_id, supplier_purchase_id, supplier_id, amount, note)
            VALUES (?, ?, NULL, ?, ?, ?)`)
            .run(id(), user.gym_id, supplierId, unallocated,
              typeof body.note === 'string' ? body.note.slice(0, 1000) : '');
        }
      });
      const balance = roundMoney(db.prepare(`SELECT
        COALESCE((SELECT SUM(total_amount) FROM supplier_purchases
          WHERE gym_id = ? AND supplier_id = ?), 0) -
        COALESCE((SELECT SUM(amount) FROM supplier_payments
          WHERE gym_id = ? AND supplier_id = ?), 0) AS balance`)
        .get(user.gym_id, supplierId, user.gym_id, supplierId).balance);
      return sendJson(response, 201, {
        balance,
        balance_status: balance > 0 ? 'debtor' : balance < 0 ? 'creditor' : 'settled'
      });
    }
    if (pathname === '/api/supplier-purchases' && method === 'GET') {
      requireRole(user, ['owner', 'receptionist']);
      const purchases = db.prepare(`SELECT p.*, s.name AS supplier_name FROM supplier_purchases p
        JOIN suppliers s ON s.gym_id = p.gym_id AND s.id = p.supplier_id
        WHERE p.gym_id = ? ORDER BY p.created_at DESC LIMIT 100`).all(user.gym_id);
      return sendJson(response, 200, { purchases });
    }
    if (pathname === '/api/supplier-purchases' && method === 'POST') {
      requireRole(user, ['owner', 'receptionist']);
      if (!Array.isArray(body.items) || body.items.length === 0) fail(400, 'أضف منتجًا واحدًا على الأقل');
      const supplierId = requiredText(body.supplier_id, 'المورد');
      if (!db.prepare('SELECT 1 FROM suppliers WHERE gym_id = ? AND id = ?').get(user.gym_id, supplierId)) {
        fail(404, 'المورد غير موجود');
      }
      const paymentAmount = positiveNumber(body.paid_amount ?? 0, 'المبلغ المدفوع', true);
      const purchaseId = id();
      const purchase = runTransaction(db, () => {
        const items = new Map();
        for (const item of body.items) {
          const productId = requiredText(item.product_id, 'المنتج');
          const quantity = positiveInteger(item.quantity, 'الكمية');
          const unitCost = positiveNumber(item.unit_cost, 'سعر التكلفة', true);
          const existing = items.get(productId);
          items.set(productId, {
            quantity: quantity + (existing?.quantity || 0),
            unitCost,
            lineTotal: (quantity + (existing?.quantity || 0)) * unitCost
          });
        }
        let total = 0;
        const resolved = [...items].map(([productId, item]) => {
          const product = db.prepare('SELECT id FROM store_products WHERE gym_id = ? AND id = ?')
            .get(user.gym_id, productId);
          if (!product) fail(404, 'المنتج غير موجود');
          total += item.lineTotal;
          return { productId, ...item };
        });
        if (paymentAmount > total) fail(400, 'المبلغ المدفوع أكبر من إجمالي الفاتورة');
        db.prepare(`INSERT INTO supplier_purchases
          (id, gym_id, supplier_id, total_amount, paid_amount, remaining_amount, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(purchaseId, user.gym_id, supplierId, total, paymentAmount, total - paymentAmount,
            typeof body.notes === 'string' ? body.notes.slice(0, 2000) : '');
        const updateStock = db.prepare(`UPDATE store_products SET stock_quantity = stock_quantity + ?,
          cost_price = ?, updated_at = datetime('now') WHERE gym_id = ? AND id = ?`);
        const insertItem = db.prepare(`INSERT INTO supplier_purchase_items
          (id, gym_id, supplier_purchase_id, product_id, quantity, unit_cost, line_total)
          VALUES (?, ?, ?, ?, ?, ?, ?)`);
        for (const item of resolved) {
          updateStock.run(item.quantity, item.unitCost, user.gym_id, item.productId);
          insertItem.run(id(), user.gym_id, purchaseId, item.productId, item.quantity,
            item.unitCost, item.lineTotal);
        }
        if (paymentAmount > 0) db.prepare(`INSERT INTO supplier_payments
          (id, gym_id, supplier_purchase_id, supplier_id, amount, note)
          VALUES (?, ?, ?, ?, ?, ?)`).run(id(), user.gym_id, purchaseId, supplierId,
          paymentAmount, 'Initial invoice payment');
        return { id: purchaseId, total_amount: total, paid_amount: paymentAmount,
          remaining_amount: total - paymentAmount };
      });
      return sendJson(response, 201, { purchase });
    }
    const supplierPayment = pathname.match(/^\/api\/supplier-purchases\/([^/]+)\/payments$/);
    if (method === 'POST' && supplierPayment) {
      requireRole(user, ['owner', 'receptionist']);
      const purchaseId = decodeURIComponent(supplierPayment[1]);
      const amount = positiveNumber(body.amount, 'المبلغ المدفوع');
      runTransaction(db, () => {
        const purchase = db.prepare(`SELECT * FROM supplier_purchases WHERE gym_id = ? AND id = ?`)
          .get(user.gym_id, purchaseId);
        if (!purchase) fail(404, 'فاتورة المورد غير موجودة');
        if (amount > purchase.remaining_amount) fail(400, 'المبلغ أكبر من الرصيد المتبقي');
        db.prepare(`UPDATE supplier_purchases SET paid_amount = paid_amount + ?,
          remaining_amount = remaining_amount - ? WHERE gym_id = ? AND id = ?`)
          .run(amount, amount, user.gym_id, purchaseId);
        db.prepare(`INSERT INTO supplier_payments
          (id, gym_id, supplier_purchase_id, supplier_id, amount, note)
          VALUES (?, ?, ?, ?, ?, ?)`).run(id(), user.gym_id, purchaseId, purchase.supplier_id,
          amount, typeof body.note === 'string' ? body.note.slice(0, 1000) : '');
      });
      return sendJson(response, 200, {
        purchase: db.prepare('SELECT * FROM supplier_purchases WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, purchaseId)
      });
    }

    if (pathname === '/api/referrals/settings' && method === 'GET') {
      requireRole(user, ['owner']);
      const settings = db.prepare('SELECT * FROM gym_referral_settings WHERE gym_id = ?')
        .get(user.gym_id) || { gym_id: user.gym_id, enabled: 0, bonus_amount: 0,
          reward_mode: 'subscription', activation_rule: 'first_payment' };
      return sendJson(response, 200, { settings });
    }
    if (pathname === '/api/referrals/settings' && method === 'PATCH') {
      requireRole(user, ['owner']);
      const current = db.prepare('SELECT * FROM gym_referral_settings WHERE gym_id = ?')
        .get(user.gym_id) || { enabled: 0, bonus_amount: 0, reward_mode: 'subscription',
          activation_rule: 'first_payment' };
      const settings = {
        enabled: body.enabled === undefined ? current.enabled : body.enabled ? 1 : 0,
        bonus_amount: body.bonus_amount === undefined ? current.bonus_amount :
          positiveNumber(body.bonus_amount, 'قيمة المكافأة', true),
        reward_mode: body.reward_mode ?? current.reward_mode,
        activation_rule: body.activation_rule ?? current.activation_rule
      };
      if (!['subscription', 'store'].includes(settings.reward_mode) ||
          !['first_payment', 'full_payment'].includes(settings.activation_rule)) {
        fail(400, 'إعدادات برنامج الإحالة غير صحيحة');
      }
      db.prepare(`INSERT INTO gym_referral_settings
        (gym_id, enabled, bonus_amount, reward_mode, activation_rule)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (gym_id) DO UPDATE SET enabled = excluded.enabled,
          bonus_amount = excluded.bonus_amount, reward_mode = excluded.reward_mode,
          activation_rule = excluded.activation_rule`)
        .run(user.gym_id, settings.enabled, settings.bonus_amount,
          settings.reward_mode, settings.activation_rule);
      return sendJson(response, 200, { settings: { gym_id: user.gym_id, ...settings } });
    }
    if (pathname === '/api/referrals/mine' && method === 'GET') {
      requireRole(user, ['member']);
      const memberId = memberForUser(db, user).id;
      const balance = db.prepare(`SELECT reward_mode,
        SUM(CASE WHEN transaction_type = 'earned' THEN amount ELSE -amount END) AS balance
        FROM referral_transactions WHERE gym_id = ? AND member_id = ? GROUP BY reward_mode`)
        .all(user.gym_id, memberId);
      const transactions = db.prepare(`SELECT * FROM referral_transactions
        WHERE gym_id = ? AND member_id = ? ORDER BY created_at DESC`)
        .all(user.gym_id, memberId);
      return sendJson(response, 200, { balance, transactions });
    }

    const memberDebts = pathname.match(/^\/api\/members\/([^/]+)\/debts$/);
    if (method === 'GET' && memberDebts) {
      const member = requireStaffMember(db, user, decodeURIComponent(memberDebts[1]));
      db.prepare(`UPDATE member_debts SET status = 'overdue'
        WHERE gym_id = ? AND member_id = ? AND remaining_amount > 0 AND due_date < date('now')`)
        .run(user.gym_id, member.id);
      db.prepare(`UPDATE member_debts SET status = 'open'
        WHERE gym_id = ? AND member_id = ? AND remaining_amount > 0 AND due_date >= date('now')`)
        .run(user.gym_id, member.id);
      const debts = db.prepare(`SELECT * FROM member_debts WHERE gym_id = ? AND member_id = ?
        ORDER BY CASE status WHEN 'overdue' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, due_date`)
        .all(user.gym_id, member.id).map((debt) => ({
          ...debt,
          payments: db.prepare(`SELECT amount, note, paid_at FROM debt_payments
            WHERE gym_id = ? AND debt_id = ? ORDER BY paid_at DESC`)
            .all(user.gym_id, debt.id),
          payment_requests: db.prepare(`SELECT id, amount, payment_method, transfer_reference, status,
              rejection_reason, reviewed_at, created_at, receipt_mime,
              CASE WHEN receipt_data IS NULL THEN NULL
                ELSE '/api/payment-requests/' || id || '/receipt' END AS receipt_url
            FROM payment_requests WHERE gym_id = ? AND debt_id = ?
            ORDER BY created_at DESC`).all(user.gym_id, debt.id)
        }));
      return sendJson(response, 200, { debts });
    }
    if (method === 'POST' && /^\/api\/debts\/[^/]+\/payment-requests$/.test(pathname)) {
      requireRole(user, ['member']);
      const debtId = decodeURIComponent(pathname.split('/')[3]);
      const member = memberForUser(db, user);
      const debt = db.prepare(`SELECT * FROM member_debts
        WHERE gym_id = ? AND id = ? AND member_id = ?`)
        .get(user.gym_id, debtId, member.id);
      if (!debt) fail(404, 'الدين غير موجود');
      if (debt.remaining_amount <= 0 || debt.status === 'paid') fail(409, 'لا يوجد مبلغ مستحق لهذا الدين');
      const submittedAmount = positiveNumber(body.amount, 'المبلغ المطلوب');
      const amount = roundMoney(submittedAmount);
      if (amount !== submittedAmount) fail(400, 'يجب ألا يتجاوز المبلغ منزلتين عشريتين');
      if (amount > debt.remaining_amount) fail(400, 'المبلغ أكبر من الرصيد المتبقي');
      if (!paymentMethods.includes(body.payment_method)) fail(400, 'طريقة الدفع غير صحيحة');
      const transferReference = typeof body.transfer_reference === 'string'
        ? body.transfer_reference.trim().slice(0, 200) : '';
      const receipt = paymentReceipt(body.receipt_data);
      const requestId = id();
      db.prepare(`INSERT INTO payment_requests
        (id, gym_id, debt_id, member_id, amount, payment_method, transfer_reference,
          receipt_mime, receipt_data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(requestId, user.gym_id, debt.id, member.id, amount, body.payment_method,
          transferReference, receipt?.mime ?? null, receipt?.data ?? null);
      return sendJson(response, 201, {
        payment_request: db.prepare(`SELECT id, gym_id, debt_id, member_id, amount, payment_method,
            transfer_reference, status, created_at, receipt_mime,
            CASE WHEN receipt_data IS NULL THEN NULL
              ELSE '/api/payment-requests/' || id || '/receipt' END AS receipt_url
          FROM payment_requests WHERE gym_id = ? AND id = ?`).get(user.gym_id, requestId),
        due_date: debt.due_date
      });
    }
    if (method === 'GET' && pathname === '/api/payment-requests') {
      requireRole(user, ['owner', 'receptionist']);
      const requests = db.prepare(`SELECT pr.id, pr.gym_id, pr.debt_id, pr.member_id, pr.amount,
          pr.payment_method, pr.transfer_reference, pr.status, pr.rejection_reason,
          pr.reviewed_at, pr.created_at, pr.receipt_mime,
          d.due_date, d.remaining_amount, d.source_type, u.name AS member_name,
          CASE WHEN pr.receipt_data IS NULL THEN NULL
            ELSE '/api/payment-requests/' || pr.id || '/receipt' END AS receipt_url
        FROM payment_requests pr
        JOIN member_debts d ON d.gym_id = pr.gym_id AND d.id = pr.debt_id
        JOIN members m ON m.gym_id = pr.gym_id AND m.id = pr.member_id
        JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        WHERE pr.gym_id = ? ORDER BY CASE pr.status WHEN 'pending' THEN 0 ELSE 1 END,
          pr.created_at DESC`).all(user.gym_id);
      return sendJson(response, 200, { requests });
    }
    const paymentReceiptRoute = pathname.match(/^\/api\/payment-requests\/([^/]+)\/receipt$/);
    if (method === 'GET' && paymentReceiptRoute) {
      const requestId = decodeURIComponent(paymentReceiptRoute[1]);
      const receipt = db.prepare(`SELECT member_id, receipt_mime, receipt_data FROM payment_requests
        WHERE gym_id = ? AND id = ?`).get(user.gym_id, requestId);
      if (!receipt?.receipt_data) fail(404, 'صورة الإيصال غير موجودة');
      if (user.role === 'member' && memberForUser(db, user).id !== receipt.member_id) {
        fail(404, 'صورة الإيصال غير موجودة');
      } else if (user.role !== 'member') {
        requireRole(user, ['owner', 'receptionist']);
      }
      const image = Buffer.from(receipt.receipt_data);
      response.writeHead(200, {
        'content-type': receipt.receipt_mime,
        'content-length': image.length,
        'content-disposition': `attachment; filename="receipt.${receipt.receipt_mime === 'image/jpeg' ? 'jpg' : receipt.receipt_mime.slice(6)}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox"
      });
      response.end(image);
      return;
    }
    const paymentRequestReview = pathname.match(/^\/api\/payment-requests\/([^/]+)$/);
    if (method === 'PATCH' && paymentRequestReview) {
      requireRole(user, ['owner', 'receptionist']);
      const requestId = decodeURIComponent(paymentRequestReview[1]);
      if (!['approved', 'rejected'].includes(body.status)) fail(400, 'قرار مراجعة الطلب غير صحيح');
      const rejectionReason = body.status === 'rejected' && typeof body.rejection_reason === 'string'
        ? body.rejection_reason.trim().slice(0, 1000) : '';
      const reviewed = runTransaction(db, () => {
        const paymentRequest = db.prepare(`SELECT * FROM payment_requests
          WHERE gym_id = ? AND id = ?`).get(user.gym_id, requestId);
        if (!paymentRequest) fail(404, 'طلب الدفع غير موجود');
        if (paymentRequest.status !== 'pending') fail(409, 'تمت مراجعة طلب الدفع بالفعل');
        if (body.status === 'approved') {
          const debt = db.prepare(`SELECT * FROM member_debts
            WHERE gym_id = ? AND id = ?`).get(user.gym_id, paymentRequest.debt_id);
          if (!debt || debt.remaining_amount < paymentRequest.amount) {
            fail(409, 'الرصيد المتبقي لا يكفي لاعتماد هذا الطلب');
          }
          const remaining = roundMoney(debt.remaining_amount - paymentRequest.amount);
          const paid = roundMoney(debt.paid_amount + paymentRequest.amount);
          db.prepare(`UPDATE member_debts SET paid_amount = ?, remaining_amount = ?,
            status = CASE WHEN ? = 0 THEN 'paid'
              WHEN due_date < date('now') THEN 'overdue' ELSE 'open' END
            WHERE gym_id = ? AND id = ?`)
            .run(paid, remaining, remaining, user.gym_id, debt.id);
          const note = [
            `Approved ${paymentRequest.payment_method}`,
            paymentRequest.transfer_reference && `Reference: ${paymentRequest.transfer_reference}`
          ].filter(Boolean).join(' · ');
          db.prepare(`INSERT INTO debt_payments (id, gym_id, debt_id, member_id, amount, note)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run(id(), user.gym_id, debt.id, paymentRequest.member_id, paymentRequest.amount, note);
          if (debt.source_type === 'subscription') {
            addReferralReward(db, user.gym_id, debt.member_id,
              debt.member_id, paid, debt.total_amount);
          }
        }
        db.prepare(`UPDATE payment_requests SET status = ?, rejection_reason = ?,
          reviewed_by = ?, reviewed_at = datetime('now')
          WHERE gym_id = ? AND id = ? AND status = 'pending'`)
          .run(body.status, rejectionReason, user.id, user.gym_id, requestId);
        return db.prepare(`SELECT id, status, rejection_reason, reviewed_at
          FROM payment_requests WHERE gym_id = ? AND id = ?`).get(user.gym_id, requestId);
      });
      return sendJson(response, 200, { payment_request: reviewed });
    }
    const debtEdit = pathname.match(/^\/api\/debts\/([^/]+)$/);
    if (method === 'PATCH' && debtEdit) {
      requireRole(user, ['owner', 'receptionist', 'trainer']);
      const debtId = decodeURIComponent(debtEdit[1]);
      const debt = db.prepare('SELECT * FROM member_debts WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, debtId);
      if (!debt) fail(404, 'الدين غير موجود');
      requireStaffMember(db, user, debt.member_id);
      if (!validDate(body.due_date)) fail(400, 'تاريخ استحقاق الدين غير صحيح');
      db.prepare(`UPDATE member_debts SET due_date = ?,
        status = CASE WHEN remaining_amount = 0 THEN 'paid'
          WHEN ? < date('now') THEN 'overdue' ELSE 'open' END
        WHERE gym_id = ? AND id = ?`)
        .run(body.due_date, body.due_date, user.gym_id, debtId);
      return sendJson(response, 200, {
        debt: db.prepare('SELECT * FROM member_debts WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, debtId)
      });
    }
    const debtPayment = pathname.match(/^\/api\/debts\/([^/]+)\/payments$/);
    if (method === 'POST' && debtPayment) {
      requireRole(user, ['owner', 'receptionist']);
      const debtId = decodeURIComponent(debtPayment[1]);
      const amount = positiveNumber(body.amount, 'المبلغ المدفوع');
      const debt = db.prepare('SELECT * FROM member_debts WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, debtId);
      if (!debt) fail(404, 'الدين غير موجود');
      if (amount > debt.remaining_amount) fail(400, 'المبلغ أكبر من الرصيد المتبقي');
      runTransaction(db, () => {
        const remaining = debt.remaining_amount - amount;
        db.prepare(`UPDATE member_debts SET paid_amount = paid_amount + ?, remaining_amount = ?,
          status = CASE WHEN ? = 0 THEN 'paid'
            WHEN due_date < date('now') THEN 'overdue' ELSE 'open' END
          WHERE gym_id = ? AND id = ?`)
          .run(amount, remaining, remaining, user.gym_id, debtId);
        db.prepare(`INSERT INTO debt_payments (id, gym_id, debt_id, member_id, amount, note)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(id(), user.gym_id, debtId, debt.member_id, amount,
            typeof body.note === 'string' ? body.note.slice(0, 1000) : '');
        if (debt.source_type === 'subscription') {
          addReferralReward(db, user.gym_id, debt.member_id, debt.member_id,
            debt.paid_amount + amount, debt.total_amount);
        }
      });
      return sendJson(response, 201, {
        debt: db.prepare('SELECT * FROM member_debts WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, debtId)
      });
    }

    if (pathname === '/api/reminders' && method === 'GET') {
      requireRole(user, ['owner', 'receptionist']);
      const before = url.searchParams.get('before') || addDays(new Date().toISOString().slice(0, 10), 7);
      if (!validDate(before)) fail(400, 'تاريخ التذكير غير صحيح');
      const isEnglish = url.searchParams.get('lang') === 'en';
      const debts = db.prepare(`SELECT d.id AS debt_id, d.member_id, d.due_date, d.remaining_amount,
          d.status, u.name AS member_name, u.phone
        FROM member_debts d JOIN members m ON m.gym_id = d.gym_id AND m.id = d.member_id
        JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        WHERE d.gym_id = ? AND d.remaining_amount > 0 AND
          (d.due_date <= ? OR d.due_date < date('now')) ORDER BY d.due_date`)
        .all(user.gym_id, before);
      const expirations = db.prepare(`SELECT s.id AS subscription_id, s.member_id, s.end_date AS due_date,
          u.name AS member_name, u.phone
        FROM subscriptions s JOIN members m ON m.gym_id = s.gym_id AND m.id = s.member_id
        JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        WHERE s.gym_id = ? AND s.status = 'active' AND s.frozen_at IS NULL
          AND s.end_date BETWEEN date('now') AND ? AND s.id = (
            SELECT latest.id FROM subscriptions latest WHERE latest.gym_id = s.gym_id
              AND latest.member_id = s.member_id
            ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)
        ORDER BY s.end_date`).all(user.gym_id, before);
      const reminders = [...debts.map((debt) => ({
        ...debt, reminder_type: debt.status === 'overdue' || debt.due_date < new Date().toISOString().slice(0, 10)
          ? 'overdue' : 'debt'
      })), ...expirations.map((item) => ({ ...item, reminder_type: 'subscription' }))];
      const logs = db.prepare(`SELECT * FROM debt_reminder_logs WHERE gym_id = ?`)
        .all(user.gym_id);
      for (const reminder of reminders) {
        reminder.sent_at = logs.find((log) => log.member_id === reminder.member_id &&
          log.reminder_type === reminder.reminder_type &&
          (reminder.debt_id ? log.debt_id === reminder.debt_id : log.subscription_id === reminder.subscription_id))?.sent_at || null;
        const message = reminder.reminder_type === 'subscription'
          ? (isEnglish
            ? `Hello ${reminder.member_name}, your gym subscription expires on ${reminder.due_date}. Please contact reception to renew.`
            : `مرحبًا ${reminder.member_name}، ينتهي اشتراكك في ${reminder.due_date}. يرجى التواصل مع الاستقبال للتجديد.`)
          : (isEnglish
            ? `Hello ${reminder.member_name}, your payment of ${reminder.remaining_amount} is ${reminder.reminder_type === 'overdue' ? 'overdue' : `due by ${reminder.due_date}`}. Please contact reception.`
            : `مرحبًا ${reminder.member_name}، ${reminder.reminder_type === 'overdue' ? 'لديك رصيد متأخر' : `يستحق عليك سداد مبلغ قبل ${reminder.due_date}`} بقيمة ${reminder.remaining_amount}. يرجى التواصل مع الاستقبال.`);
        reminder.message = message;
        reminder.whatsapp_url = reminder.phone
          ? `https://wa.me/${reminder.phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`
          : null;
      }
      return sendJson(response, 200, { reminders, before });
    }
    if (pathname === '/api/reminders/log' && method === 'POST') {
      requireRole(user, ['owner', 'receptionist']);
      const type = body.reminder_type;
      if (!['debt', 'overdue', 'subscription'].includes(type)) fail(400, 'نوع التذكير غير صحيح');
      const memberId = requiredText(body.member_id, 'المتدرب');
      if (!db.prepare('SELECT 1 FROM members WHERE gym_id = ? AND id = ?').get(user.gym_id, memberId)) {
        fail(404, 'المتدرب غير موجود');
      }
      const debtId = body.debt_id || null;
      const subscriptionId = body.subscription_id || null;
      if ((type === 'subscription' && (!subscriptionId || debtId)) ||
          (type !== 'subscription' && (!debtId || subscriptionId))) fail(400, 'بيانات التذكير غير مكتملة');
      db.prepare(`INSERT INTO debt_reminder_logs
        (id, gym_id, member_id, debt_id, subscription_id, reminder_type, sent_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id(), user.gym_id, memberId, debtId, subscriptionId, type, user.id);
      return sendJson(response, 201, { logged: true });
    }

    if (method === 'POST' && pathname === '/api/store/products') {
      requireRole(user, ['owner', 'receptionist']);
      const productId = id();
      db.prepare(`INSERT INTO store_products
        (id, gym_id, name_ar, name_en, category, selling_price, cost_price, stock_quantity, low_stock_threshold)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(productId, user.gym_id, requiredText(body.name_ar, 'الاسم العربي', 200),
          requiredText(body.name_en, 'الاسم الإنجليزي', 200), requiredText(body.category, 'التصنيف', 100),
          positiveNumber(body.selling_price, 'سعر البيع', true),
          positiveNumber(body.cost_price, 'سعر التكلفة', true),
          nonnegativeInteger(body.stock_quantity ?? 0, 'المخزون'),
          nonnegativeInteger(body.low_stock_threshold ?? 5, 'حد التنبيه'));
      return sendJson(response, 201, {
        product: db.prepare('SELECT * FROM store_products WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, productId)
      });
    }
    const storeProductEdit = pathname.match(/^\/api\/store\/products\/([^/]+)$/);
    if (method === 'PATCH' && storeProductEdit) {
      requireRole(user, ['owner', 'receptionist']);
      const productId = decodeURIComponent(storeProductEdit[1]);
      const product = db.prepare('SELECT * FROM store_products WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, productId);
      if (!product) fail(404, 'المنتج غير موجود');
      const nameAr = body.name_ar === undefined ? product.name_ar : requiredText(body.name_ar, 'الاسم العربي', 200);
      const nameEn = body.name_en === undefined ? product.name_en : requiredText(body.name_en, 'الاسم الإنجليزي', 200);
      const category = body.category === undefined ? product.category : requiredText(body.category, 'التصنيف', 100);
      const sellingPrice = body.selling_price === undefined ? product.selling_price :
        positiveNumber(body.selling_price, 'سعر البيع', true);
      const costPrice = body.cost_price === undefined ? product.cost_price :
        positiveNumber(body.cost_price, 'سعر التكلفة', true);
      const stock = body.stock_quantity === undefined ? product.stock_quantity :
        nonnegativeInteger(body.stock_quantity, 'المخزون');
      const threshold = body.low_stock_threshold === undefined ? product.low_stock_threshold :
        nonnegativeInteger(body.low_stock_threshold, 'حد التنبيه');
      db.prepare(`UPDATE store_products SET name_ar = ?, name_en = ?, category = ?, selling_price = ?,
        cost_price = ?, stock_quantity = ?, low_stock_threshold = ?, updated_at = datetime('now')
        WHERE gym_id = ? AND id = ?`)
        .run(nameAr, nameEn, category, sellingPrice, costPrice, stock, threshold, user.gym_id, productId);
      return sendJson(response, 200, {
        product: db.prepare('SELECT * FROM store_products WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, productId)
      });
    }
    if (method === 'GET' && pathname === '/api/store/sales') {
      requireRole(user, ['owner', 'receptionist']);
      const sales = db.prepare(`SELECT s.*, u.name AS cashier_name, m.id AS linked_member_id,
          mu.name AS member_name, bu.name AS buyer_staff_name
        FROM store_sales s JOIN users u ON u.gym_id = s.gym_id AND u.id = s.created_by
        LEFT JOIN members m ON m.gym_id = s.gym_id AND m.id = s.member_id
        LEFT JOIN users mu ON mu.gym_id = m.gym_id AND mu.id = m.user_id
        LEFT JOIN users bu ON bu.gym_id = s.gym_id AND bu.id = s.buyer_staff_id
        WHERE s.gym_id = ? ORDER BY s.created_at DESC LIMIT 50`).all(user.gym_id)
        .map((sale) => ({
          ...sale,
          items: db.prepare(`SELECT i.*, p.name_ar, p.name_en FROM store_sale_items i
            JOIN store_products p ON p.gym_id = i.gym_id AND p.id = i.product_id
            WHERE i.gym_id = ? AND i.sale_id = ?`).all(user.gym_id, sale.id)
        }));
      const topItems = db.prepare(`SELECT p.id, p.name_ar, p.name_en, SUM(i.quantity) AS quantity_sold,
          SUM(i.line_total) AS revenue
        FROM store_sale_items i JOIN store_products p
          ON p.gym_id = i.gym_id AND p.id = i.product_id
        WHERE i.gym_id = ? GROUP BY p.id ORDER BY quantity_sold DESC, revenue DESC LIMIT 5`)
        .all(user.gym_id);
      return sendJson(response, 200, { sales, top_items: topItems });
    }
    if (method === 'POST' && ['/api/store/sales', '/api/store/orders'].includes(pathname)) {
      requireRole(user, ['owner', 'receptionist', 'trainer', 'member']);
      if (!Array.isArray(body.items) || body.items.length === 0) fail(400, 'أضف منتجًا واحدًا على الأقل');
      const paymentMethod = body.payment_method || 'cash';
      if (!['cash', 'instapay_transfer', 'card'].includes(paymentMethod)) {
        fail(400, 'طريقة الدفع غير صحيحة');
      }
      const memberId = user.role === 'member' ? memberForUser(db, user).id :
        user.role === 'trainer' ? null :
          body.member_id ? requiredText(body.member_id, 'معرّف المتدرب') : null;
      const buyerStaffId = user.role === 'trainer' ? user.id :
        body.buyer_staff_id ? requiredText(body.buyer_staff_id, 'معرّف الموظف') : null;
      if (memberId && buyerStaffId) fail(400, 'حدد متدربًا أو موظفًا مشتريًا واحدًا فقط');
      if (buyerStaffId && !db.prepare(`SELECT 1 FROM users WHERE gym_id = ? AND id = ?
        AND role IN ('trainer', 'receptionist')`).get(user.gym_id, buyerStaffId)) {
        fail(404, 'حساب الموظف غير موجود');
      }
      let salespersonId = user.role === 'receptionist' ? user.id : null;
      if (user.role === 'trainer' && body.salesperson_id !== undefined) {
        fail(400, 'لا يمكن إسناد عمولة إلى طلب شراء شخصي');
      }
      if (user.role === 'member' && body.salesperson_id !== undefined) {
        fail(403, 'لا يمكن إسناد عمولة من حساب المتدرب');
      }
      if (user.role !== 'trainer' && body.salesperson_id) {
        salespersonId = requiredText(body.salesperson_id, 'المدرب');
        if (!db.prepare(`SELECT 1 FROM users WHERE gym_id = ? AND id = ?
          AND role = 'trainer' AND status = 'active'`).get(user.gym_id, salespersonId)) {
          fail(404, 'المدرب غير موجود');
        }
      }
      if (user.role === 'member' && (body.discount_percent !== undefined ||
          body.discount_amount !== undefined)) fail(403, 'لا يمكن تطبيق خصم على طلبك');
      if (user.role === 'trainer' && (body.discount_percent !== undefined ||
          body.discount_amount !== undefined)) fail(403, 'لا يمكن تطبيق خصم على طلب شراء شخصي');
      if (memberId && !db.prepare('SELECT 1 FROM members WHERE gym_id = ? AND id = ?').get(user.gym_id, memberId)) {
        fail(404, 'المتدرب غير موجود');
      }
      const requestedItems = new Map();
      for (const item of body.items) {
        const productId = requiredText(item.product_id, 'معرّف المنتج');
        const quantity = positiveInteger(item.quantity, 'الكمية');
        requestedItems.set(productId, (requestedItems.get(productId) || 0) + quantity);
      }
      const saleId = id();
      const sale = runTransaction(db, () => {
        const lines = [...requestedItems].map(([productId, quantity]) => {
          const product = db.prepare('SELECT * FROM store_products WHERE gym_id = ? AND id = ?')
            .get(user.gym_id, productId);
          if (!product) fail(404, 'المنتج غير موجود');
          if (product.stock_quantity < quantity) fail(409, 'المخزون غير كافٍ للمنتج المحدد');
          return { product, quantity, lineTotal: product.selling_price * quantity };
        });
        const subtotal = roundMoney(lines.reduce((sum, line) => sum + line.lineTotal, 0));
        if (body.discount_percent !== undefined && body.discount_amount !== undefined) {
          fail(400, 'حدد الخصم كنسبة أو كمبلغ وليس كليهما');
        }
        const discountPercent = body.discount_percent === undefined ? 0 :
          positiveNumber(body.discount_percent, 'نسبة الخصم', true);
        if (discountPercent > 100) fail(400, 'نسبة الخصم لا يمكن أن تتجاوز ١٠٠٪');
        const requestedDiscount = body.discount_amount === undefined
          ? subtotal * discountPercent / 100
          : positiveNumber(body.discount_amount, 'قيمة الخصم', true);
        if (requestedDiscount > subtotal) fail(400, 'قيمة الخصم أكبر من إجمالي الطلب');
        const total = roundMoney(subtotal - requestedDiscount);
        const discountAmount = roundMoney(subtotal - total);
        const paymentAmount = positiveNumber(body.paid_amount ?? total, 'المبلغ المدفوع', true);
        if (paymentAmount > total) fail(400, 'المبلغ المدفوع أكبر من إجمالي الطلب');
        const settings = db.prepare('SELECT * FROM gym_referral_settings WHERE gym_id = ?').get(user.gym_id);
        const availableCredit = memberId && settings?.reward_mode === 'store'
          ? referralBalance(db, user.gym_id, memberId, 'store') : 0;
        const referralCredit = memberId && body.apply_referral_credit
          ? Math.min(availableCredit, total - paymentAmount) : 0;
        const paidTotal = paymentAmount + referralCredit;
        const dueDate = body.due_date || addDays(new Date().toISOString().slice(0, 10), 30);
        if (!validDate(dueDate)) fail(400, 'تاريخ استحقاق الدين غير صحيح');
        db.prepare(`INSERT INTO store_sales
          (id, gym_id, member_id, created_by, buyer_staff_id, salesperson_id, payment_method,
            total, subtotal, discount_amount, discount_percent, paid_amount, remaining_amount)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(saleId, user.gym_id, memberId, user.id, buyerStaffId, salespersonId, paymentMethod,
            total, subtotal, discountAmount, discountPercent, paidTotal, total - paidTotal);
        const decrementStock = db.prepare(`UPDATE store_products SET stock_quantity = stock_quantity - ?,
          updated_at = datetime('now') WHERE gym_id = ? AND id = ? AND stock_quantity >= ?`);
        const insertLine = db.prepare(`INSERT INTO store_sale_items
          (id, gym_id, sale_id, product_id, quantity, unit_price, unit_cost, line_total)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
        let allocatedNet = 0;
        for (const [index, { product, quantity, lineTotal }] of lines.entries()) {
          const updated = decrementStock.run(quantity, user.gym_id, product.id, quantity);
          if (updated.changes !== 1) fail(409, 'المخزون غير كافٍ للمنتج المحدد');
          const netLineTotal = index === lines.length - 1
            ? roundMoney(total - allocatedNet)
            : subtotal ? roundMoney(lineTotal * total / subtotal) : 0;
          allocatedNet += netLineTotal;
          insertLine.run(id(), user.gym_id, saleId, product.id, quantity,
            product.selling_price, product.cost_price, netLineTotal);
        }
        if (memberId && paidTotal < total) {
          db.prepare(`INSERT INTO member_debts (id, gym_id, member_id, source_type, store_sale_id,
            total_amount, paid_amount, remaining_amount, due_date)
            VALUES (?, ?, ?, 'store', ?, ?, ?, ?, ?)`)
            .run(id(), user.gym_id, memberId, saleId, total, paidTotal, total - paidTotal, dueDate);
        }
        if (referralCredit > 0) db.prepare(`INSERT INTO referral_transactions
          (id, gym_id, member_id, transaction_type, reward_mode, amount)
          VALUES (?, ?, ?, 'redeemed', 'store', ?)`)
          .run(id(), user.gym_id, memberId, referralCredit);
        return { id: saleId, total, subtotal, discount_amount: discountAmount,
          discount_percent: discountPercent, paid_amount: paidTotal, remaining_amount: total - paidTotal,
          referral_credit: referralCredit, payment_method: paymentMethod };
      });
      sale.items = db.prepare(`SELECT i.quantity, i.unit_price, i.line_total, p.name_ar, p.name_en
        FROM store_sale_items i JOIN store_products p ON p.gym_id = i.gym_id AND p.id = i.product_id
        WHERE i.gym_id = ? AND i.sale_id = ?`).all(user.gym_id, sale.id);
      Object.assign(sale, db.prepare(`SELECT s.created_at, u.name AS cashier_name, mu.name AS member_name,
          bu.name AS buyer_staff_name
        FROM store_sales s JOIN users u ON u.gym_id = s.gym_id AND u.id = s.created_by
        LEFT JOIN members m ON m.gym_id = s.gym_id AND m.id = s.member_id
        LEFT JOIN users mu ON mu.gym_id = m.gym_id AND mu.id = m.user_id
        LEFT JOIN users bu ON bu.gym_id = s.gym_id AND bu.id = s.buyer_staff_id
        WHERE s.gym_id = ? AND s.id = ?`).get(user.gym_id, sale.id));
      return sendJson(response, 201, { sale });
    }

    if (method === 'GET' && pathname === '/api/leaves') {
      requireRole(user, ['owner', 'trainer', 'receptionist']);
      const ownerView = user.role === 'owner';
      const requests = db.prepare(`SELECT l.*, u.name AS staff_name, u.role AS staff_role
        FROM leave_requests l JOIN users u ON u.gym_id = l.gym_id AND u.id = l.staff_id
        WHERE l.gym_id = ? ${ownerView ? '' : 'AND l.staff_id = ?'}
        ORDER BY l.created_at DESC`)
        .all(...(ownerView ? [user.gym_id] : [user.gym_id, user.id]));
      const balances = ownerView ? db.prepare(`SELECT staff_id, leave_type,
          SUM(CAST(julianday(end_date) - julianday(start_date) AS INTEGER) + 1) AS days
        FROM leave_requests WHERE gym_id = ? AND status = 'approved'
        GROUP BY staff_id, leave_type`).all(user.gym_id) : [];
      return sendJson(response, 200, { requests, balances });
    }
    if (method === 'POST' && pathname === '/api/leaves') {
      requireRole(user, ['trainer', 'receptionist']);
      const leaveType = body.leave_type;
      if (!['annual', 'sick', 'casual'].includes(leaveType)) fail(400, 'نوع الإجازة غير صحيح');
      if (!validDate(body.start_date) || !validDate(body.end_date) || body.end_date < body.start_date) {
        fail(400, 'تاريخ الإجازة غير صحيح');
      }
      const requestId = id();
      db.prepare(`INSERT INTO leave_requests
        (id, gym_id, staff_id, leave_type, start_date, end_date, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(requestId, user.gym_id, user.id, leaveType, body.start_date, body.end_date,
          requiredText(body.reason, 'سبب الإجازة', 2000));
      return sendJson(response, 201, {
        request: db.prepare('SELECT * FROM leave_requests WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, requestId)
      });
    }
    const leaveReview = pathname.match(/^\/api\/leaves\/([^/]+)$/);
    if (method === 'PATCH' && leaveReview) {
      requireRole(user, ['owner']);
      const requestId = decodeURIComponent(leaveReview[1]);
      const requestRow = db.prepare('SELECT * FROM leave_requests WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, requestId);
      if (!requestRow) fail(404, 'طلب الإجازة غير موجود');
      if (!['approved', 'rejected'].includes(body.status)) fail(400, 'قرار الإجازة غير صحيح');
      if (requestRow.status !== 'pending') fail(409, 'تمت مراجعة طلب الإجازة بالفعل');
      db.prepare(`UPDATE leave_requests SET status = ?, reviewed_by = ?, reviewed_at = datetime('now')
        WHERE gym_id = ? AND id = ?`)
        .run(body.status, user.id, user.gym_id, requestId);
      return sendJson(response, 200, {
        request: db.prepare('SELECT * FROM leave_requests WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, requestId)
      });
    }
    if (method === 'GET' && pathname === '/api/payroll') {
      requireRole(user, ['owner']);
      const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      if (!validPayrollMonth(month)) fail(400, 'شهر الرواتب غير صحيح');
      return sendJson(response, 200, { month, payroll: payrollSummary(user.gym_id, month) });
    }
    if (method === 'POST' && pathname === '/api/payroll/adjustments') {
      requireRole(user, ['owner']);
      const month = body.month;
      if (!validPayrollMonth(month)) fail(400, 'شهر الرواتب غير صحيح');
      const staff = db.prepare(`SELECT id FROM users WHERE gym_id = ? AND id = ?
        AND role IN ('trainer', 'receptionist')`).get(user.gym_id, body.staff_id);
      if (!staff) fail(404, 'حساب الموظف غير موجود');
      if (!['bonus', 'deduction', 'commission'].includes(body.adjustment_type)) {
        fail(400, 'نوع تعديل الراتب غير صحيح');
      }
      const adjustmentId = id();
      db.prepare(`INSERT INTO payroll_adjustments
        (id, gym_id, staff_id, payroll_month, adjustment_type, amount, description, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(adjustmentId, user.gym_id, staff.id, month, body.adjustment_type,
          positiveNumber(body.amount, 'قيمة التعديل'), requiredText(body.description, 'وصف التعديل', 1000),
          user.id);
      return sendJson(response, 201, { payroll: payrollSummary(user.gym_id, month) });
    }
    const payrollPay = pathname.match(/^\/api\/payroll\/([^/]+)\/pay$/);
    if (method === 'POST' && payrollPay) {
      requireRole(user, ['owner']);
      const staffId = decodeURIComponent(payrollPay[1]);
      const month = body.month;
      if (!validPayrollMonth(month)) fail(400, 'شهر الرواتب غير صحيح');
      const row = payrollSummary(user.gym_id, month).find((item) => item.id === staffId);
      if (!row) fail(404, 'حساب الموظف غير موجود');
      if (row.payment_status === 'paid') fail(409, 'تم دفع راتب هذا الموظف لهذا الشهر بالفعل');
      if (row.net_amount < 0) fail(409, 'صافي الراتب لا يمكن أن يكون سالبًا');
      const paymentId = id();
      runTransaction(db, () => {
        db.prepare(`INSERT INTO payroll_payments
          (id, gym_id, staff_id, payroll_month, base_salary, commissions, bonuses, deductions, net_amount, paid_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(paymentId, user.gym_id, staffId, month, row.base_salary, row.commissions,
            row.bonuses, row.deductions, row.net_amount, user.id);
        db.prepare(`INSERT INTO operating_expenses
          (id, gym_id, category, description, amount, expense_date, created_by)
          VALUES (?, ?, 'staff_payroll', ?, ?, ?, ?)`)
          .run(id(), user.gym_id, `Payroll ${month}: ${row.name}`, row.net_amount,
            `${month}-01`, user.id);
      });
      return sendJson(response, 200, {
        payroll: payrollSummary(user.gym_id, month).find((item) => item.id === staffId)
      });
    }
    if (method === 'GET' && pathname === '/api/expenses') {
      requireRole(user, ['owner']);
      const expenses = db.prepare(`SELECT * FROM operating_expenses WHERE gym_id = ?
        ORDER BY expense_date DESC, created_at DESC LIMIT 200`).all(user.gym_id);
      return sendJson(response, 200, { expenses });
    }
    if (method === 'POST' && pathname === '/api/expenses') {
      requireRole(user, ['owner']);
      if (!['rent', 'utilities', 'maintenance', 'marketing', 'supplies', 'other'].includes(body.category)) {
        fail(400, 'تصنيف المصروف غير صحيح');
      }
      if (!validDate(body.expense_date)) fail(400, 'تاريخ المصروف غير صحيح');
      const expenseId = id();
      db.prepare(`INSERT INTO operating_expenses
        (id, gym_id, category, description, amount, expense_date, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(expenseId, user.gym_id, body.category, requiredText(body.description, 'وصف المصروف', 1000),
          positiveNumber(body.amount, 'المبلغ'), body.expense_date, user.id);
      return sendJson(response, 201, {
        expense: db.prepare('SELECT * FROM operating_expenses WHERE gym_id = ? AND id = ?')
          .get(user.gym_id, expenseId)
      });
    }

    if (method === 'GET' && pathname === '/api/complaints') {
      requireRole(user, ['owner', 'receptionist', 'member']);
      const complaints = user.role === 'member'
        ? db.prepare(`SELECT c.*, u.name AS member_name FROM complaints c
            JOIN members m ON m.gym_id = c.gym_id AND m.id = c.member_id
            JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
            WHERE c.gym_id = ? AND c.member_id = ? ORDER BY c.created_at DESC`)
          .all(user.gym_id, memberForUser(db, user).id)
        : db.prepare(`SELECT c.*, u.name AS member_name FROM complaints c
            JOIN members m ON m.gym_id = c.gym_id AND m.id = c.member_id
            JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
            WHERE c.gym_id = ? ORDER BY c.created_at DESC`).all(user.gym_id);
      return sendJson(response, 200, { complaints });
    }
    if (method === 'POST' && pathname === '/api/complaints') {
      requireRole(user, ['member']);
      const member = memberForUser(db, user);
      const complaintId = id();
      db.prepare(`INSERT INTO complaints (id, gym_id, member_id, created_by, message)
        VALUES (?, ?, ?, ?, ?)`).run(complaintId, user.gym_id, member.id, user.id,
          requiredText(body.message, 'تفاصيل الشكوى', 5000));
      return sendJson(response, 201, { complaint: { id: complaintId, status: 'open' } });
    }
    const complaintEdit = pathname.match(/^\/api\/complaints\/([^/]+)$/);
    if (method === 'PATCH' && complaintEdit) {
      requireRole(user, ['owner', 'receptionist']);
      const complaintId = decodeURIComponent(complaintEdit[1]);
      const complaint = db.prepare('SELECT * FROM complaints WHERE gym_id = ? AND id = ?')
        .get(user.gym_id, complaintId);
      if (!complaint) fail(404, 'الشكوى غير موجودة');
      const status = body.status ?? complaint.status;
      if (!['open', 'in_progress', 'resolved'].includes(status)) fail(400, 'حالة الشكوى غير صحيحة');
      const responseText = body.response === undefined ? complaint.response :
        requiredText(body.response, 'الرد', 3000);
      db.prepare('UPDATE complaints SET status = ?, response = ? WHERE gym_id = ? AND id = ?')
        .run(status, responseText, user.gym_id, complaintId);
      return sendJson(response, 200, { complaint: { id: complaintId, status, response: responseText } });
    }

    if (method === 'GET' && pathname === '/api/reports/financial') {
      requireRole(user, ['owner']);
      const today = new Date().toISOString().slice(0, 10);
      const month = today.slice(0, 7);
      const from = url.searchParams.get('from') || `${month}-01`;
      const to = url.searchParams.get('to') || today;
      if (!validDate(from) || !validDate(to) || from > to) fail(400, 'نطاق التقرير الزمني غير صحيح');
      const membershipRevenue = db.prepare(`SELECT COALESCE(SUM(p.amount), 0) AS total,
          COALESCE(SUM(CASE WHEN s.kind = 'new' THEN p.amount ELSE 0 END), 0) AS new_revenue,
          COALESCE(SUM(CASE WHEN s.kind = 'renewal' THEN p.amount ELSE 0 END), 0) AS renewal_revenue
        FROM payments p JOIN subscriptions s ON s.gym_id = p.gym_id AND s.id = p.subscription_id
        WHERE p.gym_id = ? AND substr(p.paid_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, from, to);
      const storeRevenue = db.prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM store_sales
        WHERE gym_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, from, to).total;
      const revenue = membershipRevenue.total + storeRevenue;
      const staffPayroll = db.prepare(`SELECT COALESCE(SUM(net_amount), 0) AS total
        FROM payroll_payments WHERE gym_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, from, to).total;
      const operatingExpenses = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
        FROM operating_expenses WHERE gym_id = ? AND category != 'staff_payroll'
          AND expense_date BETWEEN ? AND ?`).get(user.gym_id, from, to).total;
      const storeCogs = db.prepare(`SELECT COALESCE(SUM(i.quantity * i.unit_cost), 0) AS total
        FROM store_sale_items i JOIN store_sales s ON s.gym_id = i.gym_id AND s.id = i.sale_id
        WHERE i.gym_id = ? AND substr(s.created_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, from, to).total;
      const expenses = staffPayroll + operatingExpenses + storeCogs;
      const fromDate = new Date(`${from}T00:00:00Z`);
      const toDate = new Date(`${to}T00:00:00Z`);
      const periodDays = Math.round((toDate - fromDate) / 86_400_000) + 1;
      const previousTo = addDays(from, -1);
      const previousFrom = addDays(previousTo, -(periodDays - 1));
      const previousMembership = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM payments
        WHERE gym_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, previousFrom, previousTo).total;
      const previousStore = db.prepare(`SELECT COALESCE(SUM(total), 0) AS total FROM store_sales
        WHERE gym_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, previousFrom, previousTo).total;
      const previousRevenue = previousMembership + previousStore;
      const previousPayroll = db.prepare(`SELECT COALESCE(SUM(net_amount), 0) AS total
        FROM payroll_payments WHERE gym_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, previousFrom, previousTo).total;
      const previousOperating = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total
        FROM operating_expenses WHERE gym_id = ? AND category != 'staff_payroll'
          AND expense_date BETWEEN ? AND ?`).get(user.gym_id, previousFrom, previousTo).total;
      const previousCogs = db.prepare(`SELECT COALESCE(SUM(i.quantity * i.unit_cost), 0) AS total
        FROM store_sale_items i JOIN store_sales s ON s.gym_id = i.gym_id AND s.id = i.sale_id
        WHERE i.gym_id = ? AND substr(s.created_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, previousFrom, previousTo).total;
      const previousExpenses = previousPayroll + previousOperating + previousCogs;
      const activeMembers = activeMemberCount(db, user.gym_id);
      const expiringMembers = db.prepare(`SELECT COUNT(DISTINCT member_id) AS count FROM subscriptions
        WHERE gym_id = ? AND status = 'active' AND end_date BETWEEN date('now') AND date('now', '+7 day')`)
        .get(user.gym_id).count;
      const expiredMembers = db.prepare(`SELECT COUNT(DISTINCT member_id) AS count FROM subscriptions
        WHERE gym_id = ? AND end_date BETWEEN ? AND ?`).get(user.gym_id, from, to).count;
      const checkins = db.prepare(`SELECT COUNT(*) AS count FROM checkins
        WHERE gym_id = ? AND substr(checked_in_at, 1, 10) BETWEEN ? AND ?`)
        .get(user.gym_id, from, to).count;
      const subscriptionCounts = db.prepare(`SELECT kind, COUNT(*) AS count FROM subscriptions
        WHERE gym_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ? GROUP BY kind`)
        .all(user.gym_id, from, to);
      const expiringList = db.prepare(`SELECT m.id AS member_id, u.name, s.end_date, p.name AS plan_name
        FROM subscriptions s JOIN members m ON m.gym_id = s.gym_id AND m.id = s.member_id
        JOIN users u ON u.gym_id = m.gym_id AND u.id = m.user_id
        JOIN plans p ON p.gym_id = s.gym_id AND p.id = s.plan_id
        WHERE s.gym_id = ? AND s.status = 'active' AND s.end_date BETWEEN date('now') AND date('now', '+7 day')
        AND s.id = (SELECT latest.id FROM subscriptions latest WHERE latest.gym_id = s.gym_id
          AND latest.member_id = s.member_id ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)
        ORDER BY s.end_date`).all(user.gym_id);
      const topPackages = db.prepare(`SELECT p.id, p.name, COUNT(s.id) AS subscriptions,
          COALESCE(SUM(pay.amount), 0) AS revenue
        FROM subscriptions s JOIN plans p ON p.gym_id = s.gym_id AND p.id = s.plan_id
        LEFT JOIN payments pay ON pay.gym_id = s.gym_id AND pay.subscription_id = s.id
        WHERE s.gym_id = ? AND substr(s.created_at, 1, 10) BETWEEN ? AND ?
        GROUP BY p.id, p.name ORDER BY subscriptions DESC, revenue DESC LIMIT 5`)
        .all(user.gym_id, from, to);
      const checkinsByHour = db.prepare(`SELECT strftime('%H', checked_in_at) AS hour, COUNT(*) AS count
        FROM checkins WHERE gym_id = ? AND substr(checked_in_at, 1, 10) BETWEEN ? AND ?
        GROUP BY hour ORDER BY count DESC LIMIT 5`).all(user.gym_id, from, to);
      const complaints = db.prepare(`SELECT status, COUNT(*) AS count FROM complaints
        WHERE gym_id = ? GROUP BY status`).all(user.gym_id);
      const newSubscriptions = subscriptionCounts.find((row) => row.kind === 'new')?.count || 0;
      const renewedSubscriptions = subscriptionCounts.find((row) => row.kind === 'renewal')?.count || 0;
      const allSubscriptions = newSubscriptions + renewedSubscriptions;
      const renewalRate = allSubscriptions ? renewedSubscriptions / allSubscriptions * 100 : 0;
      return sendJson(response, 200, { period: { from, to }, revenue, expenses,
        net_profit: revenue - expenses,
        revenue_breakdown: { memberships: membershipRevenue.total, new_memberships: membershipRevenue.new_revenue,
          renewals: membershipRevenue.renewal_revenue, store_sales: storeRevenue },
        expense_breakdown: { staff_payroll: staffPayroll, operating_expenses: operatingExpenses, store_cogs: storeCogs },
        previous_period: { from: previousFrom, to: previousTo, revenue: previousRevenue,
          expenses: previousExpenses, net_profit: previousRevenue - previousExpenses },
        revenue_change: previousRevenue ? (revenue - previousRevenue) / previousRevenue * 100 : null,
        renewal_rate: renewalRate, expiring_members_list: expiringList,
        active_members: activeMembers,
        expiring_members: expiringMembers, expired_members: expiredMembers,
        checkins, new_subscriptions: newSubscriptions, renewed_subscriptions: renewedSubscriptions,
        top_packages: topPackages, peak_hours: checkinsByHour, complaints });
    }

    if (method === 'GET' && pathname === '/api/dashboard') {
      if (user.role === 'super_admin') {
        const stats = db.prepare(`SELECT COUNT(*) AS gyms,
          COALESCE(SUM(CASE WHEN gyms.status = 'active' THEN 1 ELSE 0 END), 0) AS active_gyms,
          COALESCE(SUM(CASE WHEN gyms.status = 'suspended' THEN 1 ELSE 0 END), 0) AS suspended_gyms,
          SUM(CASE WHEN gyms.renewal_date BETWEEN date('now') AND date('now', '+30 day') THEN 1 ELSE 0 END) AS expiring_gyms,
          COALESCE(SUM(CASE WHEN COALESCE(platform_plans.max_active_members, gyms.max_members) = 0 OR
            CAST((SELECT COUNT(DISTINCT m.id) FROM members m
              JOIN subscriptions s ON s.gym_id = m.gym_id AND s.member_id = m.id
              WHERE m.gym_id = gyms.id AND s.status = 'active' AND s.frozen_at IS NULL
                AND s.start_date <= date('now') AND s.end_date >= date('now')
                AND s.id = (SELECT latest.id FROM subscriptions latest
                  WHERE latest.gym_id = s.gym_id AND latest.member_id = s.member_id
                  ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)) AS REAL) /
              CASE WHEN platform_plan_id IS NOT NULL THEN COALESCE(platform_plans.max_active_members, 0)
                ELSE gyms.max_members END >= 0.9
            THEN 1 ELSE 0 END), 0) AS gyms_near_quota,
          COALESCE(SUM(subscription_price), 0) AS total_plan_revenue,
          COALESCE(SUM(CASE WHEN gyms.billing_cycle = 'monthly' THEN gyms.subscription_price
            ELSE subscription_price / 12 END), 0) AS monthly_plan_revenue,
          (SELECT COUNT(DISTINCT m.id) FROM members m
            JOIN subscriptions s ON s.gym_id = m.gym_id AND s.member_id = m.id
            WHERE s.status = 'active' AND s.frozen_at IS NULL
              AND s.start_date <= date('now') AND s.end_date >= date('now')
              AND s.id = (SELECT latest.id FROM subscriptions latest
                WHERE latest.gym_id = s.gym_id AND latest.member_id = s.member_id
                ORDER BY latest.end_date DESC, latest.created_at DESC LIMIT 1)) AS members
          FROM gyms LEFT JOIN platform_plans ON platform_plans.id = gyms.platform_plan_id`).get();
        return sendJson(response, 200, { role: user.role, stats });
      }
      const occupancy = db.prepare(`SELECT COUNT(*) AS count FROM checkins
        WHERE gym_id = ? AND checked_in_at >= ?`)
        .get(user.gym_id, new Date(Date.now() - occupancyMinutes * 60_000).toISOString()).count;
      if (user.role === 'member') {
        const member = memberForUser(db, user);
        const latest = subscriptionView(latestSubscription(db, user.gym_id, member.id));
        return sendJson(response, 200, { role: user.role, occupancy,
          subscription: latest, member_id: member.id,
          renewal: tenantRenewal(db, user.gym_id), capabilities: gymCapabilities(db, user.gym_id) });
      }
      if (user.role === 'trainer') {
        const assigned = db.prepare('SELECT COUNT(*) AS count FROM members WHERE gym_id = ? AND assigned_trainer_id = ?')
          .get(user.gym_id, user.id).count;
        return sendJson(response, 200, { role: user.role, occupancy, assigned_members: assigned,
          renewal: tenantRenewal(db, user.gym_id), capabilities: gymCapabilities(db, user.gym_id) });
      }
      const memberCount = activeMemberCount(db, user.gym_id);
      const renewals = db.prepare(`SELECT COUNT(*) AS count FROM subscriptions
        WHERE gym_id = ? AND status = 'active' AND end_date BETWEEN date('now') AND date('now', '+7 day')`)
        .get(user.gym_id).count;
      const openComplaints = db.prepare(`SELECT COUNT(*) AS count FROM complaints
        WHERE gym_id = ? AND status != 'resolved'`).get(user.gym_id).count;
      return sendJson(response, 200, { role: user.role, occupancy, member_count: memberCount,
        upcoming_renewals: renewals, open_complaints: openComplaints,
        renewal: tenantRenewal(db, user.gym_id), capabilities: gymCapabilities(db, user.gym_id) });
    }

    fail(404, 'المسار المطلوب غير موجود');
  }

  function memberSummary(database, gymId, memberId) {
    const member = database.prepare(`SELECT m.id, m.gym_id, m.assigned_trainer_id,
      m.referred_by_member_id, u.name, u.username, u.phone, u.id AS user_id FROM members m JOIN users u
      ON u.gym_id = m.gym_id AND u.id = m.user_id WHERE m.gym_id = ? AND m.id = ?`)
      .get(gymId, memberId);
    return { ...member, subscription: subscriptionView(latestSubscription(database, gymId, memberId)) };
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        await handleApi(request, response, url);
        return;
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        fail(405, 'طريقة الطلب غير مدعومة');
      }
      const pathname = url.pathname === '/check-in' ? '/index.html' :
        url.pathname === '/' ? '/index.html' : url.pathname;
      const publicFiles = new Map([
        ['/index.html', resolve(publicDirectory, 'index.html')],
        ['/app.js', resolve(publicDirectory, 'app.js')],
        ['/locales.js', resolve(publicDirectory, 'locales.js')],
        ['/style.css', resolve(publicDirectory, 'style.css')],
        ['/assets/male-athlete.svg', resolve(publicDirectory, 'assets', 'male-athlete.svg')],
        ['/vendor/html5-qrcode.min.js', resolve(moduleDirectory, '..', 'node_modules', 'html5-qrcode', 'html5-qrcode.min.js')]
      ]);
      const filePath = publicFiles.get(pathname);
      if (!filePath) fail(404, 'الصفحة غير موجودة');
      try {
        const content = await readFile(filePath);
        const type = pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' :
          pathname.endsWith('.css') ? 'text/css; charset=utf-8' :
          pathname.endsWith('.svg') ? 'image/svg+xml; charset=utf-8' : 'text/html; charset=utf-8';
        response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
        response.end(request.method === 'HEAD' ? undefined : content);
      } catch {
        fail(404, 'الصفحة غير موجودة');
      }
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        ...(error.retryAfter ? { 'retry-after': String(error.retryAfter) } : {})
      });
      response.end(JSON.stringify({
        error: status === 500 ? 'حدث خطأ غير متوقع' : error.message,
        ...(status === 500 ? {} : error.metadata || {})
      }));
    }
  });

  return { server, db };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { server } = createApp();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`Gym SaaS listening on http://localhost:${port}`));
}
