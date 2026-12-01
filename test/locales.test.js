import assert from 'node:assert/strict';
import test from 'node:test';
import { localeDirection, localeText, locales } from '../public/locales.js';

test('locale resources provide instant language direction and essential role labels', () => {
  assert.equal(localeDirection('ar'), 'rtl');
  assert.equal(localeDirection('en'), 'ltr');
  assert.equal(localeText('تسجيل الدخول', 'en'), 'Sign in');
  assert.equal(localeText('تسجيل الدخول', 'ar'), 'تسجيل الدخول');
  assert.equal(localeText('اسم الباقة', 'en'), 'Package name');
  assert.equal(localeText('باني الخطط والقوالب', 'en'), 'Plan & template builder');
  assert.equal(localeText('تمرين اليوم', 'en'), "Today's workout");
  assert.equal(localeText('Day 1 — Push', 'ar'), 'اليوم الأول — دفع');
  assert.equal(localeText('Push / Pull / Legs', 'ar'), 'دفع / سحب / أرجل');
  assert.equal(localeText('الحصة', 'en'), 'serving');
  assert.equal(localeText('متن غير معروف', 'en'), 'متن غير معروف');
  assert.ok(Object.keys(locales.en.messages).length > 100);
});
