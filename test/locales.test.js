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
  assert.equal(localeText('نقطة البيع', 'en'), 'Point of sale');
  assert.equal(localeText('الراتب الأساسي', 'en'), 'Base salary');
  assert.equal(localeText('ملفات الرواتب والعمولات', 'en'), 'Payroll & commission profiles');
  assert.equal(localeText(
    'يُحدد الراتب الأساسي ودورة الدفع الأجر الثابت، وتُضاف عمولات المبيعات والمكافآت وتُطرح الخصومات ضمن مستحقات الشهر المحدد.',
    'en'
  ), "Base salary and pay cycle set fixed pay; sales commissions and bonuses are added, deductions are subtracted, and the result is the selected month's net payable.");
  assert.equal(localeText('تجديدات مستحقة خلال ٧ أيام', 'en'), 'Renewals due within 7 days');
  assert.equal(localeText('متابعة التجديدات والحصص المنخفضة', 'en'), 'Renewal & low-session follow-ups');
  assert.equal(localeText('شاهد قائمة تشغيل البرنامج', 'en'), 'Explore the program playlist');
  assert.equal(localeText('مشاهدة القائمة على YouTube', 'en'), 'Watch the playlist on YouTube');
  assert.equal(localeText('فيديوهات البرنامج', 'en'), 'Program Videos / Guide');
  assert.equal(localeText('دليل المزايا', 'en'), 'Feature Guide');
  assert.equal(localeText('pending', 'en'), 'Pending');
  assert.equal(localeText('approved', 'en'), 'Approved');
  assert.equal(localeText('rejected', 'en'), 'Rejected');
  assert.equal(localeText('vodafone_cash', 'en'), 'Vodafone Cash');
  assert.equal(localeText('تم إرسال طلب الدفع للمراجعة', 'en'), 'Payment request submitted for review');
  assert.equal(localeText('تحديث بيانات دخول العضو', 'en'), 'Update member login credentials');
  assert.equal(localeText('تجميد الاشتراك', 'en'), 'Freeze membership');
  assert.equal(localeText('ابدأ الآن / تسجيل الدخول', 'en'), 'Get started / Sign in');
  assert.equal(localeText('الماليات', 'en'), 'Financials');
  assert.equal(localeText('الباقات والاشتراكات', 'en'), 'Packages & subscriptions');
  assert.equal(localeText('الموظفون والرواتب والإجازات', 'en'), 'Staff, payroll & leave');
  assert.equal(localeText('الجيمات والحصص', 'en'), 'Gyms & quotas');
  assert.equal(localeText('إضافة منتج للسلة', 'en'), 'Add product to cart');
  assert.equal(localeText('مكملات', 'en'), 'Supplements');
  assert.equal(localeText('إيصال بيع المتجر', 'en'), 'Store sale receipt');
  assert.equal(localeText('انتهى اشتراكك. حسابك في وضع القراءة فقط.', 'en'),
    'Your subscription has expired. Your account is read-only.');
  assert.equal(localeText('للتجديد تواصل مع wep solution عبر واتساب.', 'en'),
    'To renew, contact wep solution on WhatsApp.');
  assert.equal(localeText('تجربة مجانية', 'en'), 'Free trial');
  assert.equal(localeText('حسابات الأعضاء', 'en'), 'Member accounts');
  assert.equal(localeText('حسابات الأعضاء', 'ar'), 'حسابات الأعضاء');
  assert.equal(localeDirection('ar'), 'rtl');
  assert.equal(localeDirection('en'), 'ltr');
  assert.equal(localeText('debtor', 'en'), 'Debtor (gym owes supplier)');
  assert.equal(localeText('creditor', 'ar'), 'دائن لدى المورد');
  assert.equal(localeText('الإجمالي بعد الخصم', 'en'), 'Net total');
  assert.equal(localeText('حضور الموظفين', 'en'), 'Staff attendance');
  assert.equal(localeText('لنجهّز مساحة ناديك', 'en'), "Let's set up your gym");
  assert.equal(localeText('خصوصية كل نادٍ محفوظة. تجربة واحدة، فريق كامل.', 'en'),
    "Every gym's data stays private. One experience for your whole team.");
  assert.equal(localeText('متن غير معروف', 'en'), 'متن غير معروف');
  assert.ok(Object.keys(locales.en.messages).length > 100);
});
