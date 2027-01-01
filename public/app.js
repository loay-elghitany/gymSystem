import { localeDirection, localeText, locales } from "./locales.js";

const ar = {
  title: "نظام إدارة الجيم",
  login: "تسجيل الدخول",
  username: "اسم المستخدم",
  password: "كلمة المرور",
  logout: "تسجيل الخروج",
  welcome: "مرحبًا",
  save: "حفظ",
  name: "الاسم",
  loading: "جارٍ التحميل...",
  networkError: "تعذر الاتصال بالخادم",
  roles: {
    super_admin: "مدير المنصة",
    owner: "صاحب الجيم",
    receptionist: "الاستقبال",
    trainer: "المدرب",
    member: "المتدرب"
  },
  complaintStatuses: {
    open: "مفتوحة",
    in_progress: "قيد المتابعة",
    resolved: "تم الحل"
  },
  messages: {
    success: "تمت العملية بنجاح",
    approved: "تم قبول الحضور",
    rejected: "لم يتم قبول الحضور"
  }
};
let currentFinanceRules = [];

const app = document.querySelector("#app");
const YOUTUBE_PLAYLIST_URL = "https://youtube.com/playlist?list=PLSEnQTFFLUwE&si=q3clO-hozHgoKRSc";
let language = localStorage.getItem("gym_language") || "ar";
let currentUser = null;
let currentCapabilities = {};
let currentRenewal = null;
let dashboard = null;
let theme = localStorage.getItem("gym_theme") || "light";
let currentFinancialReport = null;
let recentAttemptIds = new Set();
let pollTimer = null;
let restTimer = null;
let qrScanner = null;
let scanActive = false;
let pendingReceipt = null;
let publicPlans = [];
let publicBillingCycle = "monthly";
let publicPlatformSettings = null;
const paymentReceiptObjectUrls = [];

const token = () => localStorage.getItem("gym_token");
const t = (text) => localeText(text, language);
const hasFeature = (feature) => currentCapabilities[feature] !== false;
const featureLock = (feature) => `<div class="notice plan-lock" role="status">
  <strong>${localeText("هذه الميزة غير متاحة في خطتك", language)}</strong>
  <p>${localeText(featureLabels[feature] || feature, language)} ·
    ${localeText("تواصل مع wep solution لترقية خطتك.", language)}</p>
  <a class="button secondary" href="${esc(currentRenewal?.whatsapp_url || "https://wa.me/201042475134")}" target="_blank" rel="noopener noreferrer">
    ${localeText("تواصل عبر واتساب", language)}</a></div>`;

function activePlanOffer(plan) {
  const base = Number(plan.price);
  const offer = plan.offer_price === null || plan.offer_price === undefined ? null : Number(plan.offer_price);
  return Number.isFinite(offer) && offer >= 0 && offer < base ? offer : null;
}

function planPriceMarkup(plan) {
  if (plan.is_trial) return localeText("مجانًا", language);
  const offer = activePlanOffer(plan);
  if (offer === null) return money(plan.price);
  return `<span class="plan-original-price">${money(plan.price)}</span><strong class="plan-effective-price">${money(offer)}</strong>
  <span class="plan-offer-badge">${esc(localeText("عرض خاص", language))}</span>`;
}
const localized = (item, key) => item?.[`${key}_${language}`] || item?.[key] || "";
document.documentElement.dataset.theme = theme;
document.querySelector("#theme-color")?.setAttribute("content", theme === "dark" ? "#101820" : "#f3f6fa");
const number = (value) => Number(value || 0).toLocaleString(language === "ar" ? "ar-EG" : "en-US");
const esc = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const formatDate = (date) => date ? new Date(`${date}T00:00:00`).toLocaleDateString(language === "ar" ? "ar-EG" : "en-GB") : "—";
const money = (amount) => new Intl.NumberFormat(language === "ar" ? "ar-EG" : "en-GB", {
  style: "currency", currency: "EGP", maximumFractionDigits: 2
}).format(Number(amount || 0));

function localize(root = document) {
  const locale = locales[language] || locales.ar;
  document.documentElement.lang = language;
  document.documentElement.dir = localeDirection(language);
  document.title = localeText(ar.title, language);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const value = node.nodeValue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const translated = localeText(trimmed, language);
    if (translated !== trimmed) node.nodeValue = value.replace(trimmed, translated);
  }
  root.querySelectorAll?.("[placeholder], [aria-label], [title], [alt]").forEach((element) => {
    for (const attribute of ["placeholder", "aria-label", "title", "alt"]) {
      if (element.hasAttribute(attribute)) {
        element.setAttribute(attribute, localeText(element.getAttribute(attribute), language));
      }
    }
  });
}

function languageButton() {
  return `<button type="button" class="button secondary small language-toggle" id="language-toggle"
    aria-label="${language === "ar" ? "تغيير اللغة" : "Switch language"}">${language === "ar" ? "English" : "العربية"}</button>`;
}

function themeButton() {
  const label = theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن";
  return `<button type="button" class="button secondary small theme-toggle" id="theme-toggle"
    aria-label="${localeText(label, language)}">${theme === "dark" ? "☀" : "◐"}</button>`;
}

function bindThemeButton() {
  document.querySelector("#theme-toggle")?.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    localStorage.setItem("gym_theme", theme);
    document.documentElement.dataset.theme = theme;
    document.querySelector("#theme-color")?.setAttribute("content", theme === "dark" ? "#101820" : "#f3f6fa");
    const button = document.querySelector("#theme-toggle");
    if (button) {
      button.textContent = theme === "dark" ? "☀" : "◐";
      button.setAttribute("aria-label", localeText(theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن", language));
    }
  });
}

async function changeLanguage() {
  language = language === "ar" ? "en" : "ar";
  localStorage.setItem("gym_language", language);
  if (currentUser) await renderDashboard();
  else loginScreen();
}

function bindLanguageButton() {
  document.querySelector("#language-toggle")?.addEventListener("click", () => {
    changeLanguage().catch((error) => toast(error.message, true));
  });
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(token() ? { authorization: `Bearer ${token()}` } : {}),
      ...options.headers
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(localeText(result.error || ar.networkError, language));
    error.status = response.status;
    error.data = result;
    throw error;
  }
  return result;
}

function toast(message, error = false) {
  document.querySelector(".toast")?.remove();
  const item = document.createElement("div");
  item.className = `toast${error ? " error" : ""}`;
  item.setAttribute("role", "status");
  item.textContent = localeText(message, language);
  document.body.append(item);
  setTimeout(() => item.remove(), 4500);
}

const featureLabels = {
  staff_management: "إدارة الموظفين",
  payroll_leaves_advances_deductions: "الرواتب والإجازات والسلف والخصومات",
  member_records_and_billing: "سجل الأعضاء والفوترة",
  trainer_accounts: "حسابات المدربين",
  member_accounts: "حسابات الأعضاء",
  qr_attendance: "الحضور عبر QR",
  store_pos: "المتجر ونقطة البيع",
  suppliers: "الموردون",
  expenses: "المصروفات",
  workout_nutrition: "خطط التمارين والتغذية",
  complaints: "الشكاوى",
  financial_reports: "التقارير المالية"
};

function publicPlanCards(plans) {
  return plans.map((plan) => {
    const planName = localized(plan, "name") || plan.name;
    const features = plan.features || {};
    const summaries = {
      "free-trial": "ملخص التجربة المجانية",
      "starter-staff": "ملخص التشغيل والموظفين",
      growth: "ملخص خطة النمو",
      scale: "ملخص خطة التوسع"
    };
    const summary = localeText(summaries[plan.id] || "ملخص خطة مخصصة", language);
    const highlights = [];
    if (features.staff_management || features.payroll_leaves_advances_deductions) highlights.push(localeText("الموظفون والرواتب", language));
    if (features.member_records_and_billing) highlights.push(localeText("سجلات الأعضاء والاشتراكات", language));
    if (features.trainer_accounts || features.member_accounts) highlights.push(localeText("الحسابات والبوابات", language));
    if (features.qr_attendance) highlights.push(localeText("الحضور عبر QR", language));
    if (features.store_pos || features.suppliers) highlights.push(localeText("المتجر والموردون", language));
    if (features.workout_nutrition) highlights.push(localeText("التمارين والتغذية", language));
    if (features.financial_reports) highlights.push(localeText("التقارير المالية", language));
    const period = plan.is_trial ? localeText("7 أيام مجانية", language) :
      plan.billing_cycle === "annual" || plan.billing_cycle === "yearly" ? localeText("سنوي", language) : localeText("شهري", language);
    const badge = plan.is_trial ? localeText("تجربة مجانية", language) :
      plan.featured ? localeText("الأكثر اختيارًا", language) : "";
    return `<article class="plan-card${plan.featured || plan.is_trial ? " featured" : ""}" data-plan-id="${esc(plan.id)}" tabindex="0" role="button" aria-label="${esc(localeText("تفاصيل الخطة", language))}: ${esc(planName)}">
      <div class="plan-card-top">
        <h3>${esc(planName)}</h3>
        ${badge ? `<span class="plan-badge">${esc(badge)}</span>` : ""}
      </div>
      <div class="plan-price">${planPriceMarkup(plan)}
        <span>${esc(period)}</span></div>
      <p class="plan-summary">${esc(summary)}</p>
      <ul class="plan-capabilities">${highlights.slice(0, 5).map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
      <div class="plan-actions">
        <button type="button" class="button secondary" data-plan-details="${esc(plan.id)}">${localeText("التفاصيل", language)}</button>
        <button type="button" class="button" data-open-onboarding data-select-plan="${esc(plan.id)}">${localeText("اختيار الباقة", language)}</button>
      </div>
    </article>`;
  }).join("");
}

function planCapability(enabled, includedText = "متاح", excludedText = "غير متاح") {
  return enabled ? localeText(includedText, language) : localeText(excludedText, language);
}

function openPlanDetails(planId) {
  const plan = publicPlans.find((item) => item.id === planId);
  if (!plan) return;
  const dialog = document.querySelector("#plan-details-modal");
  const content = document.querySelector("#plan-details-content");
  if (!dialog || !content) return;
  const features = plan.features || {};
  const planName = localized(plan, "name") || plan.name;
  const cycle = plan.is_trial ? localeText("7 أيام مجانية", language) :
    plan.billing_cycle === "annual" || plan.billing_cycle === "yearly" ? localeText("سنوي", language) : localeText("شهري", language);
  const quota = plan.max_active_members === null ? localeText("سعة مخصصة", language) : number(plan.max_active_members);
  const staffEnabled = Boolean(features.staff_management || features.payroll_leaves_advances_deductions);
  const memberEnabled = Boolean(features.member_records_and_billing);
  content.innerHTML = `
    <button type="button" class="dialog-close" data-close-plan-details aria-label="${esc(localeText("إغلاق", language))}">×</button>
    <span class="eyebrow">${esc(localeText("تفاصيل الخطة", language))}</span>
    <h2 id="plan-details-title">${esc(planName)}</h2>
    <div class="plan-detail-meta">
      <div><span>${esc(localeText("السعر", language))}</span><strong>${planPriceMarkup(plan)}</strong></div>
      <div><span>${esc(localeText("دورة الفوترة", language))}</span><strong>${esc(cycle)}</strong></div>
      <div><span>${esc(localeText("مدة التجربة", language))}</span><strong>${plan.is_trial ? `${number(plan.duration_days)} ${localeText("يوم", language)}` : "—"}</strong></div>
      <div><span>${esc(localeText("حد الأعضاء النشطين", language))}</span><strong>${esc(quota)}</strong></div>
    </div>
    <div class="plan-detail-section">
      <h3>${esc(localeText("الموظفون والرواتب", language))}</h3>
      <p>${staffEnabled ? esc(localeText("staff_payroll_included", language)) : esc(localeText("staff_payroll_excluded", language))}</p>
      <span class="capability-status ${staffEnabled ? "included" : "excluded"}">${esc(planCapability(staffEnabled))}</span>
    </div>
    <div class="plan-detail-section">
      <h3>${esc(localeText("الأعضاء والاشتراكات", language))}</h3>
      <p>${memberEnabled ? esc(localeText("members_billing_included", language)) : esc(localeText("members_billing_excluded", language))}</p>
      <span class="capability-status ${memberEnabled ? "included" : "excluded"}">${esc(planCapability(memberEnabled))}</span>
    </div>
    <div class="plan-detail-section">
      <h3>${esc(localeText("حسابات المدربين والمتدربين", language))}</h3>
      <p>${esc(localeText("portal_trainer", language))}: <strong>${esc(planCapability(Boolean(features.trainer_accounts)))}</strong></p>
      <p>${esc(localeText("portal_member", language))}: <strong>${esc(planCapability(Boolean(features.member_accounts)))}</strong></p>
    </div>
    <div class="plan-detail-section">
      <h3>${esc(localeText("العمليات والإضافات", language))}</h3>
      <div class="plan-detail-capabilities">
        ${[
          ["QR_ATTENDANCE", "qr_attendance"],
          ["STORE_POS", "store_pos"],
          ["SUPPLIERS", "suppliers"],
          ["EXPENSES", "expenses"],
          ["WORKOUT_NUTRITION", "workout_nutrition"],
          ["COMPLAINTS", "complaints"],
          ["FINANCIAL_REPORTS", "financial_reports"]
        ].map(([label, feature]) => `<p><span>${esc(localeText(label, language))}</span><strong>${esc(planCapability(Boolean(features[feature])))}</strong></p>`).join("")}
      </div>
    </div>
    <div class="plan-detail-actions">
      <button type="button" class="button secondary" data-close-plan-details>${esc(localeText("إغلاق", language))}</button>
      <button type="button" class="button" data-continue-plan="${esc(plan.id)}">${esc(localeText("المتابعة بهذه الخطة", language))}</button>
    </div>`;
  content.querySelectorAll("[data-close-plan-details]").forEach((button) => button.addEventListener("click", () => dialog.close()));
  content.querySelector("[data-continue-plan]")?.addEventListener("click", async () => {
    dialog.close();
    try {
      await loadPublicPlanChoices(planId);
      document.querySelector("#onboarding-modal")?.showModal();
      requestAnimationFrame(() => {
        const planSelect = document.querySelector("#signup-plan");
        if (planSelect) {
          planSelect.value = planId;
          planSelect.scrollIntoView({ behavior: "smooth", block: "center" });
          planSelect.focus();
        }
      });
    } catch (error) {
      toast(error.message, true);
    }
  });
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function renderPublicPlans() {
  const trials = publicPlans.filter((plan) => plan.is_trial);
  const trialGrid = document.querySelector("[data-trial-plans]");
  if (trialGrid) {
    trialGrid.innerHTML = publicPlanCards(trials);
    trialGrid.hidden = trials.length === 0;
  }

  const monthlyCount = publicPlans.filter((plan) => !plan.is_trial && plan.billing_cycle === "monthly").length;
  const annualCount = publicPlans.filter((plan) => !plan.is_trial && (plan.billing_cycle === "annual" || plan.billing_cycle === "yearly")).length;
  document.querySelectorAll("[data-billing-cycle]").forEach((button) => {
    const count = button.dataset.billingCycle === "monthly" ? monthlyCount : annualCount;
    button.hidden = count === 0;
  });
  if (publicBillingCycle === "monthly" && monthlyCount === 0 && annualCount > 0) publicBillingCycle = "annual";
  if (publicBillingCycle === "annual" && annualCount === 0 && monthlyCount > 0) publicBillingCycle = "monthly";

  document.querySelectorAll("[data-billing-cycle]").forEach((button) => {
    const active = button.dataset.billingCycle === publicBillingCycle;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  const cyclePlans = publicPlans.filter((plan) => !plan.is_trial &&
    (plan.billing_cycle === publicBillingCycle || (publicBillingCycle === "annual" && plan.billing_cycle === "yearly")));
  const cards = document.querySelector("[data-public-plans]");
  if (cards) {
    cards.innerHTML = cyclePlans.length ? publicPlanCards(cyclePlans) :
      `<div class="empty billing-empty">${esc(localeText("لا توجد خطط متاحة في دورة الفوترة هذه", language))}</div>`;
  }
  bindPublicPlanButtons();
}

function bindPublicPlanButtons() {
  document.querySelectorAll("[data-open-onboarding]").forEach((button) => {
    if (button.dataset.signupBound === "true") return;
    button.dataset.signupBound = "true";
    button.addEventListener("click", async () => {
      try {
        await loadPublicPlanChoices(button.dataset.selectPlan);
        document.querySelector("#onboarding-modal")?.showModal();
      } catch (error) {
        toast(error.message, true);
      }
    });
  });
  document.querySelectorAll("[data-plan-details]").forEach((button) => {
    if (button.dataset.detailsBound === "true") return;
    button.dataset.detailsBound = "true";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      openPlanDetails(button.dataset.planDetails);
    });
  });
  document.querySelectorAll(".plan-card").forEach((card) => {
    if (card.dataset.cardDetailsBound === "true") return;
    card.dataset.cardDetailsBound = "true";
    const openFromCard = (event) => {
      if (event.target.closest("button, a")) return;
      openPlanDetails(card.dataset.planId);
    };
    card.addEventListener("click", openFromCard);
    card.addEventListener("keydown", (event) => {
      if (event.target.closest("button, a")) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openPlanDetails(card.dataset.planId);
      }
    });
  });
  const planDetailsDialog = document.querySelector("#plan-details-modal");
  if (planDetailsDialog && planDetailsDialog.dataset.backdropBound !== "true") {
    planDetailsDialog.dataset.backdropBound = "true";
    planDetailsDialog.addEventListener("click", (event) => {
      if (event.target === planDetailsDialog) planDetailsDialog.close();
    });
  }
}

async function loadPublicPlanChoices(selectedId) {
  const { plans, settings } = await api("/api/public/plans");
  publicPlans = plans;
  publicPlatformSettings = settings;
  renderFloatingWhatsApp();
  const select = document.querySelector("#signup-plan");
  if (select) {
    select.innerHTML = plans.map((plan) => `<option value="${esc(plan.id)}" ${plan.id === selectedId ? "selected" : ""}>
      ${esc(plan.name)} — ${plan.is_trial ? localeText("تجربة مجانية", language) : money(activePlanOffer(plan) ?? plan.price)}</option>`).join("");
  }
  renderPublicPlans();
}

function renderFloatingWhatsApp() {
  document.querySelector(".floating-whatsapp")?.remove();
  if (token()) return;
  const configured = String(publicPlatformSettings?.whatsapp_contact || "01042475134").replace(/\D/g, "");
  const whatsappNumber = configured.startsWith("0") ? `20${configured.slice(1)}` : configured;
  const inquiry = language === "ar"
    ? "مرحبًا، لدي استفسار عن منصة إدارة الجيم."
    : "Hello, I have an inquiry about the gym management platform.";
  const button = document.createElement("a");
  button.className = "floating-whatsapp";
  button.href = `https://wa.me/${whatsappNumber || "201042475134"}?text=${encodeURIComponent(inquiry)}`;
  button.target = "_blank";
  button.rel = "noopener noreferrer";
  button.innerHTML = `<span class="floating-whatsapp-icon" aria-hidden="true">◉</span><span>${esc(localeText("تواصل معنا", language))}</span>`;
  button.setAttribute("aria-label", localeText("تواصل معنا", language));
  document.body.append(button);
}

window.addEventListener("storage", (event) => {
  if (event.key === "gym-plan-order-revision" && !token()) {
    loadPublicPlanChoices().catch((error) => toast(error.message, true));
  }
});

function loginScreen() {
  app.innerHTML = `
    <main class="landing-shell">
      <header class="landing-nav">
        <a class="landing-brand" href="#landing-home"><span class="brand-mark">ج</span><span>${ar.title}</span></a>
        <nav class="landing-links" aria-label="روابط الصفحة">
          <a href="#landing-features">${localeText("المزايا", language)}</a>
          <a href="#landing-playlist">${localeText("دليل المزايا", language)}</a>
          <a href="#plans">${localeText("الباقات", language)}</a>
          <a class="landing-video-link" href="${esc(YOUTUBE_PLAYLIST_URL)}" target="_blank" rel="noopener noreferrer">
            ${localeText("فيديوهات البرنامج", language)} <span aria-hidden="true">↗</span></a>
        </nav>
        <div class="landing-tools">${themeButton()}${languageButton()}
          <button type="button" class="button secondary" data-open-login>${localeText("تسجيل الدخول", language)}</button>
          <button type="button" class="button landing-primary" data-create-account>${localeText("إنشاء حساب", language)}</button></div>
      </header>
      <section class="landing-hero" id="landing-home">
        <div class="landing-copy">
          <span class="eyebrow">إدارة رياضية بمستوى جديد</span>
          <h1>كل ما يحتاجه ناديك.<br><em>في منصة واحدة.</em></h1>
          <p>من تسجيل الدخول برمز QR إلى الخطط التدريبية والتغذية والمبيعات والرواتب. تجربة موحدة لإدارة ناديك ومتابعة أعضائك بثقة.</p>
          <div class="landing-actions">
            <button type="button" class="button landing-primary" data-open-login>ابدأ الآن / تسجيل الدخول <span aria-hidden="true">↗</span></button>
            <a class="button secondary" href="#landing-features">استكشف المزايا <span aria-hidden="true">↓</span></a>
          </div>
          <div class="landing-proof"><span class="proof-dot"></span> حضور مباشر · إشغال آخر ٩٠ دقيقة · بيانات كل جيم معزولة</div>
        </div>
        <div class="landing-visual" aria-label="معاينة تفاعلية للمنصة">
          <div class="visual-glow"></div>
          <div class="preview-card occupancy-preview">
            <div class="preview-card-head"><span>الإشغال المباشر</span><span class="live-pill"><i></i> مباشر</span></div>
            <div class="occupancy-preview-value"><strong data-preview-count>42</strong><span> / 60</span></div>
            <div class="preview-track"><i data-preview-occupancy style="width:70%"></i></div>
            <div class="preview-foot"><span>آخر ٩٠ دقيقة</span><span>الذروة ٦:٣٠ م</span></div>
          </div>
          <div class="preview-card macro-preview">
            <div class="preview-card-head"><span>هدف التغذية اليومي</span><span class="macro-ring">${language === "ar" ? "٨٤٪" : "84%"}</span></div>
            <strong>${language === "ar" ? "١٬٨٩٠" : "1,890"} <small>/ ${language === "ar" ? "٢٬٢٥٠" : "2,250"} kcal</small></strong>
            <div class="macro-lines"><span>بروتين <i style="--progress:78%"></i></span><span>كربوهيدرات <i style="--progress:64%"></i></span></div>
          </div>
          <div class="preview-card qr-preview"><div class="qr-art" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
            <div><strong>دخول أسرع.</strong><span>مسح QR وتأكيد فوري</span></div><span class="qr-spark">↗</span></div>
          <button class="preview-checkin" type="button" data-preview-checkin>جرّب تسجيل الحضور <span>＋</span></button>
        </div>
      </section>
      <section class="landing-section" id="landing-features">
        <div class="section-intro"><span class="eyebrow">منظومة متكاملة</span><h2>أدوات واضحة. <em>نتائج أقوى.</em></h2>
          <p>لكل عضو في فريقك مساحة عمل مصممة حسب دوره، مع بيانات آمنة لكل جيم.</p></div>
        <div class="role-grid">
          <article class="role-card"><span class="role-icon">✳</span><span class="eyebrow">المالك</span><h3>تحكم كامل، من مكان واحد</h3><p>تابع الأداء المالي، الاشتراكات، الموظفين، المخزون والربحية في لوحة واحدة.</p><span class="role-detail">تقارير · رواتب · نقاط بيع</span></article>
          <article class="role-card"><span class="role-icon">⌁</span><span class="eyebrow">الاستقبال</span><h3>استقبال أسرع وأكثر سلاسة</h3><p>تحقق من الحضور، جدّد الاشتراكات، وأدر المبيعات ومتابعات الأعضاء.</p><span class="role-detail">QR · تجديد · مبيعات</span></article>
          <article class="role-card"><span class="role-icon">↗</span><span class="eyebrow">المدرب</span><h3>خطط شخصية وتقدم ملموس</h3><p>أنشئ خطط التدريب والتغذية، وراجع الأداء والسجلات مع كل متدرب.</p><span class="role-detail">تمارين · تغذية · تقدم</span></article>
          <article class="role-card"><span class="role-icon">◉</span><span class="eyebrow">العضو</span><h3>تجربة تدريب متصلة</h3><p>خططك، أهدافك الغذائية، حضورك وتقدمك متاحة من لوحة بسيطة وواضحة.</p><span class="role-detail">خطة · ماكروز · حضور</span></article>
        </div>
      </section>
      <section class="landing-playlist-section" id="landing-playlist" aria-labelledby="playlist-heading">
        <div class="section-intro"><span class="eyebrow">${localeText("مكتبة التدريب", language)}</span>
          <h2 id="playlist-heading">${localeText("شاهد قائمة تشغيل البرنامج", language)}</h2>
          <p>${localeText("فيديوهات مختارة تساعدك على متابعة البرنامج خطوة بخطوة.", language)}</p></div>
        <a class="playlist-card" href="${esc(YOUTUBE_PLAYLIST_URL)}" target="_blank" rel="noopener noreferrer">
          <div class="playlist-preview" aria-hidden="true">
            <span class="playlist-label">${localeText("قائمة تشغيل", language)}</span>
            <span class="playlist-play">▶</span>
            <span class="playlist-count">▶ ${localeText("مجموعة فيديوهات", language)}</span>
          </div>
          <div class="playlist-details">
            <span class="eyebrow">${localeText("تدريب بإرشاد واضح", language)}</span>
            <h3>${localeText("قائمة تشغيل البرنامج", language)}</h3>
            <p>${localeText("افتح YouTube لمشاهدة الحلقات كاملة.", language)}</p>
            <span class="playlist-link">${localeText("مشاهدة القائمة على YouTube", language)} <span aria-hidden="true">↗</span></span>
          </div>
        </a>
      </section>
      <section class="landing-plans" id="plans">
        <div class="section-intro"><span class="eyebrow">باقات المنصة</span><h2>ابدأ بحجمك. <em>وتوسّع براحتك.</em></h2>
          <p>سعات قابلة للتهيئة، مع فوترة شهرية أو سنوية. تواصل مع فريق المنصة لتحديد السعر والتجهيز.</p></div>
        <div class="billing-toggle" role="tablist" aria-label="${esc(localeText("دورة الفوترة", language))}">
          <button type="button" role="tab" data-billing-cycle="monthly">${localeText("شهري", language)}</button>
          <button type="button" role="tab" data-billing-cycle="annual">${localeText("سنوي", language)}</button>
        </div>
        <div class="trial-plan-grid" data-trial-plans></div>
        <div class="plan-grid" data-public-plans><div class="empty">${localeText("جارٍ تحميل الخطط...", language)}</div></div>
        <p class="billing-note" data-billing-copy>${localeText("اختر خطتك وابدأ التسجيل مباشرة", language)}</p>
      </section>
      <footer class="landing-footer"><a class="landing-brand" href="#landing-home"><span class="brand-mark">ج</span><span>${ar.title}</span></a>
        <span>خصوصية كل نادٍ محفوظة. تجربة واحدة، فريق كامل.</span><button type="button" class="button secondary small" data-open-login>تسجيل الدخول</button></footer>
      <dialog class="app-dialog onboarding-dialog" id="onboarding-modal">
        <button type="button" class="dialog-close" data-close-dialog aria-label="إغلاق">×</button>
        <span class="eyebrow">${localeText("التسجيل الذاتي", language)}</span><h2>${localeText("سجّل ناديك", language)}</h2>
        <p>${localeText("أنشئ حساب النادي واختر تجربة مجانية أو خطة مدفوعة.", language)}</p>
        <form id="signup-form" class="form-grid">
          <label class="field">${localeText("اسم الجيم", language)}<input name="gym_name" required></label>
          <label class="field">${localeText("اسم صاحب الجيم", language)}<input name="owner_name" required></label>
          <label class="field">${localeText("رقم هاتف صاحب الجيم", language)}<input name="owner_phone" type="tel" inputmode="tel" autocomplete="tel" minlength="7" maxlength="20" pattern="[+0-9 ().-]{7,20}" required></label>
          <label class="field">${localeText("اسم المستخدم", language)}<input name="username" autocomplete="username" required></label>
          <label class="field">${localeText("كلمة المرور", language)}<input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
          <label class="field full">${localeText("اختر خطة المنصة", language)}<select id="signup-plan" name="platform_plan_id" required></select></label>
          <div class="field full"><button class="button landing-primary">${localeText("إنشاء حساب النادي", language)}</button></div>
        </form>
        <div id="signup-result" aria-live="polite"></div>
      </dialog>
      <dialog class="app-dialog login-modal" id="login-modal">
        <button type="button" class="dialog-close" data-close-dialog aria-label="إغلاق">×</button>
        <div class="login-card">
          <div class="brand-mark">ج</div><span class="eyebrow">مرحبًا بعودتك</span><h2>${ar.login}</h2>
          <p class="muted">سجّل الدخول إلى مساحة عمل ناديك.</p>
          <form id="login-form">
            <label class="field">${ar.username}<input name="username" autocomplete="username" required></label>
            <label class="field">${ar.password}<input name="password" type="password" autocomplete="current-password" required></label>
            <div id="login-error" class="notice error hidden" role="alert"></div>
            <button class="button landing-primary" type="submit">تسجيل الدخول <span aria-hidden="true">↗</span></button>
          </form>
          <p class="hint">للتجربة المحلية: admin / Admin123! أو owner / Owner123!</p>
        </div>
      </dialog>
    </main>`;
  localize(app);
  bindLanguageButton();
  bindThemeButton();
  document.querySelectorAll("[data-open-login]").forEach((button) => button.addEventListener("click", () => {
    document.querySelector("#login-modal")?.showModal();
  }));
  document.querySelector("[data-create-account]")?.addEventListener("click", () => {
    document.querySelector("#plans")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.querySelectorAll("[data-billing-cycle]").forEach((button) => button.addEventListener("click", () => {
    publicBillingCycle = button.dataset.billingCycle === "annual" ? "annual" : "monthly";
    renderPublicPlans();
  }));
  loadPublicPlanChoices().catch((error) => toast(error.message, true));
  document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => {
    button.closest("dialog")?.close();
  }));
  document.querySelector("[data-preview-checkin]")?.addEventListener("click", (event) => {
    const count = document.querySelector("[data-preview-count]");
    const occupancy = document.querySelector("[data-preview-occupancy]");
    if (count && occupancy) {
      const next = Math.min(60, Number(count.dataset.value || count.textContent) + 1);
      count.dataset.value = String(next);
      count.textContent = number(next);
      occupancy.style.width = `${Math.round(next / 60 * 100)}%`;
      event.currentTarget.textContent = localeText("تم تسجيل حضور تجريبي ✓", language);
    }
  });
  document.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api("/api/auth/login", { method: "POST", body: form });
      localStorage.setItem("gym_token", result.token);
      document.querySelector(".floating-whatsapp")?.remove();
      currentUser = result.user;
      currentCapabilities = result.capabilities || {};
      currentRenewal = result.renewal || null;
      await renderDashboard();
      await checkPendingQr();
    } catch (error) {
      const notice = document.querySelector("#login-error");
      notice.textContent = localeText(error.message, language);
      notice.classList.remove("hidden");
    }
  });
  document.querySelector("#signup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const phoneDigits = String(data.owner_phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 7 || phoneDigits.length > 15) {
      const output = document.querySelector("#signup-result");
      output.innerHTML = `<div class="notice error" role="alert">${esc(localeText("رقم هاتف صاحب الجيم غير صحيح", language))}</div>`;
      return;
    }
    data.language = language;
    const output = document.querySelector("#signup-result");
    output.innerHTML = "";
    try {
      const result = await api("/api/public/register", { method: "POST", body: data });
      if (result.trial) {
        localStorage.setItem("gym_token", result.token);
        document.querySelector(".floating-whatsapp")?.remove();
        currentUser = result.user;
        currentCapabilities = result.capabilities || {};
        currentRenewal = result.renewal;
        document.querySelector("#onboarding-modal")?.close();
        await renderDashboard();
        return;
      }
      output.innerHTML = `<div class="notice">${localeText("تم تسجيل طلب خطتك المدفوعة. أكمل طلب التفعيل بالتواصل معنا.", language)}
        <p>${localeText("اسم الجيم", language)}: <strong>${esc(result.gym_name)}</strong> ·
          ${localeText("اسم المستخدم", language)}: <strong>${esc(result.username)}</strong> ·
          ${localeText("الخطة", language)}: <strong>${esc(result.plan_name)}</strong></p>
        <div class="actions"><a class="button" href="${esc(result.whatsapp_url)}" target="_blank" rel="noopener noreferrer">
          ${localeText("متابعة عبر واتساب", language)}</a>
          ${result.messenger_url ? `<a class="button secondary" href="${esc(result.messenger_url)}" target="_blank" rel="noopener noreferrer">
            ${localeText("متابعة عبر ماسنجر", language)}</a>` : ""}</div></div>`;
      form.reset();
    } catch (error) {
      output.innerHTML = `<div class="notice error" role="alert">${esc(error.message)}</div>`;
    }
  });
}

function table(rows, headings, rowRenderer) {
  if (!rows.length) return `<div class="empty">لا توجد بيانات لعرضها</div>`;
  return `<div class="table-wrap"><table><thead><tr>${headings.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(rowRenderer).join("")}</tbody></table></div>`;
}

function card(title, content, span = "span-6") {
  return `<section class="card ${span}"><h2 class="section-title">${title}</h2>${content}</section>`;
}

function paymentRequestCards(requests, allowReview = false) {
  if (!requests.length) {
    return `<div class="empty">${localeText("لا توجد طلبات دفع", language)}</div>`;
  }
  return `<div class="payment-request-list">${requests.map((request) => `
    <article class="payment-request-card">
      <div class="member-plan-heading"><strong>${esc(request.member_name || localeText(
        request.source_type === "store" ? "طلب متجر" : "اشتراك", language))}</strong>
        <span class="badge ${request.status === "rejected" ? "off" : ""}">${localeText(request.status, language)}</span></div>
      <p>${localeText("المبلغ المطلوب", language)}: <strong>${money(request.amount)}</strong>
        · ${localeText("طريقة الدفع", language)}: ${localeText(request.payment_method, language)}</p>
      <p>${localeText("موعد الاستحقاق", language)}: <strong>${formatDate(request.due_date)}</strong>
        · ${localeText("المتبقي", language)}: ${money(request.remaining_amount)}</p>
      ${request.transfer_reference ? `<p>${localeText("مرجع التحويل", language)}: ${esc(request.transfer_reference)}</p>` : ""}
      ${request.rejection_reason ? `<p class="notice error">${localeText("سبب الرفض", language)}: ${esc(request.rejection_reason)}</p>` : ""}
      ${request.receipt_url ? `<img class="payment-receipt-preview" data-payment-receipt="${esc(request.id)}"
        alt="${localeText("معاينة إيصال التحويل", language)}" loading="lazy">` : ""}
      ${allowReview && request.status === "pending" ? `<div class="actions">
        <button type="button" class="button small" data-review-payment="${esc(request.id)}" data-status="approved">
          ${localeText("اعتماد الدفع", language)}</button>
        <button type="button" class="button danger small" data-review-payment="${esc(request.id)}" data-status="rejected">
          ${localeText("رفض الطلب", language)}</button></div>` : ""}
    </article>`).join("")}</div>`;
}

function stat(label, value) {
  return `<section class="card stat span-4"><span class="stat-label">${label}</span><strong class="stat-value">${value}</strong></section>`;
}

function macroGrid(totals) {
  const entries = [
    ["السعرات الحرارية", totals.calories, "kcal"],
    ["البروتين", totals.protein, "g"],
    ["الكربوهيدرات", totals.carbs, "g"],
    ["الدهون", totals.fats, "g"]
  ];
  return `<div class="macro-grid">${entries.map(([label, value, unit]) =>
    `<div class="macro"><span>${localeText(label, language)}</span><strong>${Number(value || 0).toFixed(1)} ${unit}</strong></div>`).join("")}</div>`;
}

function macroProgress(totals, targets) {
  const entries = [
    ["السعرات الحرارية", totals.calories, targets?.calories, "kcal"],
    ["البروتين", totals.protein, targets?.protein, "g"],
    ["الكربوهيدرات", totals.carbs, targets?.carbs, "g"],
    ["الدهون", totals.fats, targets?.fats, "g"]
  ];
  return `<div class="macro-progress-grid">${entries.map(([label, value, target, unit]) => {
    const percent = target > 0 ? Math.min(100, Math.round(value / target * 100)) : 0;
    return `<div class="macro-progress"><div><span>${localeText(label, language)}</span>
      <strong>${Number(value || 0).toFixed(0)}${target ? ` / ${Number(target).toFixed(0)}` : ""} ${unit}</strong></div>
      <progress max="100" value="${percent}" aria-label="${localeText(label, language)} ${percent}%"></progress></div>`;
  }).join("")}</div>`;
}

function exerciseCards(exercises) {
  return exercises.map((exercise) => `
    <article class="exercise-card" data-exercise-row="${esc([localized(exercise, "name"), localized(exercise, "muscle_group"), localized(exercise, "equipment")].join(" "))}"
      data-muscle="${esc(localized(exercise, "muscle_group"))}" data-equipment="${esc(localized(exercise, "equipment"))}">
      <img class="exercise-visual" src="/assets/male-athlete.svg" alt="${localeText("رسم توضيحي لرياضي رجل", language)}">
      <div class="exercise-details"><strong>${esc(localized(exercise, "name"))}</strong>
      <p class="hint">${esc(localized(exercise, "muscle_group"))} · ${esc(localized(exercise, "equipment"))} · ${esc(localeText(exercise.level, language))}</p>
      <p>${esc(localized(exercise, "instructions"))}</p><p>${esc(localized(exercise, "tips"))}</p>
      ${exercise.alternatives.length ? `<p>${localeText("بدائل:", language)}
        ${exercise.alternatives.map((alternative) => esc(localized(alternative, "name"))).join("، ")}</p>` : ""}
      ${exercise.source === "wger" ? `<small class="attribution">wger · ${esc(exercise.source_license)}
        ${exercise.source_author ? `· ${esc(exercise.source_author)}` : ""}
        ${exercise.source_license_url ? `· <a href="${esc(exercise.source_license_url)}" target="_blank" rel="noopener noreferrer">${localeText("الترخيص", language)}</a>` : ""}</small>` : ""}
      </div>
    </article>`).join("");
}

function memberRows(members, includeActions = false) {
  const canFilter = ["owner", "receptionist"].includes(currentUser?.role);
  const search = includeActions
    ? `<div class="member-filters">
      <label class="field member-search-label"><span>بحث بالاسم أو اسم المستخدم</span>
        <input type="search" data-member-search placeholder="بحث سريع..."></label>
      ${canFilter ? `<label class="field">${localeText("حالة الاشتراك", language)}<select data-member-filter="status">
        <option value="all">${localeText("الكل", language)}</option>
        <option value="active">${localeText("نشط", language)}</option>
        <option value="expired">${localeText("منتهي", language)}</option>
        <option value="none">${localeText("بدون اشتراك", language)}</option></select></label>
      <label class="field">${localeText("الحصص المتبقية", language)}<select data-member-filter="sessions">
        <option value="all">${localeText("الكل", language)}</option>
        <option value="low">${localeText("٣ حصص أو أقل", language)}</option>
        <option value="zero">${localeText("نفدت الحصص", language)}</option>
        <option value="unlimited">${localeText("غير محدودة", language)}</option>
        <option value="weekly">${localeText("حد أسبوعي", language)}</option></select></label>
      <label class="field">${localeText("موعد الانتهاء", language)}<select data-member-filter="expiry">
        <option value="all">${localeText("الكل", language)}</option>
        <option value="soon">${localeText("خلال ٧ أيام", language)}</option>
        <option value="overdue">${localeText("منتهي", language)}</option></select></label>` : ""}
      </div>` : "";
  return `${search}${table(members, ["المتدرب", "الهاتف", "الباقة", "الانتهاء", "الحصص المتبقية", ...(includeActions ? ["إجراءات"] : [])],
    (member) => {
      const subscription = member.subscription;
      const status = !subscription ? "none" : subscription.active ? "active" : "expired";
      const sessions = !subscription ? "none" : subscription.remaining_sessions === null
        ? subscription.sessions_per_week !== null ? "weekly" : "unlimited"
        : Number(subscription.remaining_sessions) === 0 ? "zero" : Number(subscription.remaining_sessions);
      return `<tr data-member-row data-member-status="${status}" data-member-expiry="${esc(subscription?.end_date || "")}"
        data-member-sessions="${esc(sessions)}"><td>${esc(member.name)}<small class="table-subtitle">${esc(member.username || "")}</small></td>
        <td>${esc(member.phone || "—")}</td>
      <td>${esc(localized(subscription, "plan_name") || subscription?.plan_name || "بدون اشتراك")}
        ${subscription?.frozen_at ? `<span class="badge off">${localeText("مجمد", language)}</span>` : ""}</td>
      <td>${formatDate(member.subscription?.end_date)}</td>
      <td>${sessionSummary(member.subscription)}</td>
      ${includeActions ? `<td><div class="actions">${currentUser?.role === "trainer"
        ? `<button class="button small secondary" data-workout="${esc(member.id)}">الخطط</button>`
        : `${currentUser?.role === "receptionist" ? `<button class="button small" data-manual-checkin="${esc(member.id)}">تسجيل حضور يدوي</button>` : ""}
        ${["owner", "receptionist"].includes(currentUser?.role)
          ? `<button class="button small secondary" data-member-account-edit="${esc(member.id)}"
            data-username="${esc(member.username || "")}" data-phone="${esc(member.phone || "")}">${localeText("بيانات الدخول", language)}</button>` : ""}
        ${currentUser?.role === "owner" || currentUser?.role === "receptionist"
          ? subscription?.frozen_at
            ? `<button class="button small secondary" data-unfreeze-member="${esc(member.id)}">${localeText("استئناف الاشتراك", language)}</button>`
            : subscription?.active
              ? `<button class="button small secondary" data-freeze-member="${esc(member.id)}">${localeText("تجميد الاشتراك", language)}</button>`
              : ""
          : ""}
        <button class="button small secondary" data-renew="${esc(member.id)}">تجديد</button>`}</div></td>` : ""}</tr>`;
    })}`;
}

function filterMembers(filterRoot) {
  const cardElement = filterRoot.closest(".card");
  if (!cardElement) return;
  const query = cardElement.querySelector("[data-member-search]")?.value.trim().toLocaleLowerCase() || "";
  const status = cardElement.querySelector('[data-member-filter="status"]')?.value || "all";
  const sessions = cardElement.querySelector('[data-member-filter="sessions"]')?.value || "all";
  const expiry = cardElement.querySelector('[data-member-filter="expiry"]')?.value || "all";
  const today = new Date().toISOString().slice(0, 10);
  const dueBy = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  cardElement.querySelectorAll("[data-member-row]").forEach((row) => {
    const remaining = row.dataset.memberSessions;
    const visible = row.textContent.toLocaleLowerCase().includes(query) &&
      (status === "all" || row.dataset.memberStatus === status) &&
      (sessions === "all" || sessions === "unlimited" && remaining === "unlimited" ||
        sessions === "zero" && remaining === "zero" ||
        sessions === "weekly" && remaining === "weekly" ||
        sessions === "low" && Number(remaining) > 0 && Number(remaining) <= 3) &&
      (expiry === "all" || expiry === "overdue" && row.dataset.memberStatus === "expired" ||
        expiry === "soon" && row.dataset.memberStatus === "active" &&
        row.dataset.memberExpiry >= today && row.dataset.memberExpiry <= dueBy);
    row.hidden = !visible;
  });
}

function sessionSummary(subscription) {
  if (!subscription) return localeText("بدون اشتراك", language);
  if (subscription.remaining_sessions !== null) {
    return `${number(subscription.remaining_sessions)} / ${number(subscription.total_sessions)}`;
  }
  if (subscription.sessions_per_week !== null) {
    return `${localeText("حتى", language)} ${number(subscription.sessions_per_week)} ${localeText("أيام أسبوعيًا", language)}`;
  }
  return localeText("غير محدودة", language);
}

function dashboardStats() {
  const d = dashboard || {};
  if (currentUser.role === "super_admin") {
    return `${stat("إجمالي الجيمات", d.stats?.gyms || 0)}${stat("الجيمات النشطة", d.stats?.active_gyms || 0)}
      ${stat("جيمات تنتهي خلال ٣٠ يومًا", d.stats?.expiring_gyms || 0)}
      ${stat("إجمالي المتدربين", d.stats?.members || 0)}`;
  }
  if (currentUser.role === "member") {
    const sub = d.subscription;
    return `${stat("حالة الاشتراك", sub?.active ? "نشط" : "منتهي")}${stat("تاريخ الانتهاء", formatDate(sub?.end_date))}
      ${stat("الحصص المتبقية", sessionSummary(sub))}`;
  }
  if (currentUser.role === "trainer") {
    return `${stat("المتدربون المسندون إليك", d.assigned_members || 0)}${stat("الموجودون الآن", d.occupancy || 0)}
      ${stat("نافذة الحضور", "٩٠ دقيقة")}`;
  }
  return `${stat("عدد المتدربين", d.member_count || 0)}${stat("تجديدات خلال أسبوع", d.upcoming_renewals || 0)}
    ${stat("الموجودون الآن", d.occupancy || 0)}`;
}

function breakdownBars(rows, total) {
  return `<div class="breakdown-bars" role="img" aria-label="${localeText("توزيع الفترة المالية", language)}">
    ${rows.map((row) => `<div class="breakdown-row"><div><span>${localeText(row.name, language)}</span><strong>${money(row.amount)}</strong></div>
      <i><span style="width:${total > 0 ? Math.min(100, Math.round(row.amount / total * 100)) : 0}%"></span></i></div>`).join("")}</div>`;
}

function reportSummary(reports) {
  currentFinancialReport = reports;
  const maxHourCount = Math.max(1, ...reports.peak_hours.map((row) => row.count));
  const complaintCount = reports.complaints.reduce((sum, item) => sum + item.count, 0);
  const revenueRows = [
    { name: "اشتراكات جديدة", amount: reports.revenue_breakdown.new_memberships },
    { name: "تجديدات", amount: reports.revenue_breakdown.renewals },
    { name: "مبيعات المتجر", amount: reports.revenue_breakdown.store_sales }
  ];
  const expenseRows = [
    { name: "رواتب الموظفين", amount: reports.expense_breakdown.staff_payroll },
    { name: "مصروفات التشغيل", amount: reports.expense_breakdown.operating_expenses },
    { name: "تكلفة بضائع المتجر", amount: reports.expense_breakdown.store_cogs }
  ];
  return `<div class="actions report-actions">
      <button type="button" class="button secondary small" data-report-csv>${localeText("تصدير CSV", language)}</button>
      <button type="button" class="button secondary small" data-report-print>${localeText("طباعة التقرير", language)}</button>
      </div>
      <div class="form-grid">
      <div><span class="stat-label">الإيراد خلال الفترة</span><div class="stat-value">${money(reports.revenue)}</div></div>
      <div><span class="stat-label">المصروفات خلال الفترة</span><div class="stat-value">${money(reports.expenses)}</div></div>
      <div><span class="stat-label">صافي الربح</span><div class="stat-value">${money(reports.net_profit)}</div></div>
      <div><span class="stat-label">مقارنة الفترة السابقة</span><div class="stat-value">${reports.revenue_change === null ? "—" : `${number(reports.revenue_change.toFixed(1))}%`}</div></div>
      <div><span class="stat-label">اشتراكات نشطة</span><div class="stat-value">${number(reports.active_members)}</div></div>
      <div><span class="stat-label">تنتهي خلال أسبوع</span><div class="stat-value">${number(reports.expiring_members)}</div></div>
      <div><span class="stat-label">اشتراكات منتهية</span><div class="stat-value">${number(reports.expired_members)}</div></div>
      <div><span class="stat-label">اشتراكات جديدة / مجددة</span><div class="stat-value">${number(reports.new_subscriptions)} / ${number(reports.renewed_subscriptions)}</div></div>
      <div><span class="stat-label">معدل التجديد</span><div class="stat-value">${number(reports.renewal_rate.toFixed(1))}%</div></div>
      <div><span class="stat-label">الحضور في الفترة</span><div class="stat-value">${number(reports.checkins)}</div></div>
      <div><span class="stat-label">الشكاوى في جميع الحالات</span><div class="stat-value">${number(complaintCount)}</div></div>
      </div>
      <p class="hint">${localeText("الفترة السابقة", language)} (${formatDate(reports.previous_period.from)} – ${formatDate(reports.previous_period.to)}):
        ${localeText("الإيرادات", language)} ${money(reports.previous_period.revenue)} ·
        ${localeText("المصروفات", language)} ${money(reports.previous_period.expenses)} ·
        ${localeText("صافي الربح", language)} ${money(reports.previous_period.net_profit)}</p>
      <h3>تفصيل الإيرادات</h3>${breakdownBars(revenueRows, reports.revenue)}
      ${table(revenueRows, ["البند", "القيمة"], (row) => `<tr><td>${localeText(row.name, language)}</td><td>${money(row.amount)}</td></tr>`)}
      <h3>تفصيل المصروفات</h3>${breakdownBars(expenseRows, reports.expenses)}
      ${table(expenseRows, ["البند", "القيمة"], (row) => `<tr><td>${localeText(row.name, language)}</td><td>${money(row.amount)}</td></tr>`)}
      <h3>أعضاء تنتهي اشتراكاتهم خلال ٧ أيام</h3>${table(reports.expiring_members_list,
        ["المتدرب", "الباقة", "تاريخ الانتهاء"],
        (row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.plan_name)}</td><td>${formatDate(row.end_date)}</td></tr>`)}
      <h3>أفضل الباقات</h3>${table(reports.top_packages, ["الباقة", "الاشتراكات", "الإيراد"],
        (row) => `<tr><td>${esc(row.name)}</td><td>${number(row.subscriptions)}</td><td>${money(row.revenue)}</td></tr>`)}
      <h3>أوقات الذروة (24 ساعة)</h3><div class="report-bars" role="img" aria-label="${localeText("رسم بياني للحضور حسب الساعة", language)}">
      ${reports.peak_hours.map((row) => `<div class="bar-row"><span>${row.hour}:00</span>
        <div class="bar-track"><i style="width:${Math.round(row.count / maxHourCount * 100)}%"></i></div>
        <strong>${number(row.count)}</strong></div>`).join("") || `<div class="empty">لا توجد بيانات لعرضها</div>`}</div>
      <h3>ملخص الشكاوى</h3>${table(reports.complaints, ["الحالة", "العدد"],
        (row) => `<tr><td>${esc(localeText(row.status, language))}</td><td>${number(row.count)}</td></tr>`)}`;
}

async function renderOwner() {
  const today = new Date().toISOString().slice(0, 10);
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const [members, plans, staff, reports, qr, staffAttendance, paymentRequests] = await Promise.all([
    hasFeature("member_accounts") ? api("/api/members") : Promise.resolve({ members: [] }),
    hasFeature("member_accounts") ? api("/api/plans") : Promise.resolve({ plans: [] }),
    hasFeature("staff_management") ? api("/api/users") : Promise.resolve({ users: [] }),
    hasFeature("financial_reports") ?
      api(`/api/reports/financial?from=${firstOfMonth}&to=${today}`) : Promise.resolve(null),
    hasFeature("qr_attendance") ? api("/api/reception/qr") : Promise.resolve(null),
    hasFeature("staff_management") ? api("/api/staff/attendance") : Promise.resolve({ attendance: [] }),
    hasFeature("member_accounts") ? api("/api/payment-requests") : Promise.resolve({ requests: [] })
  ]);
  const trainers = staff.users.filter((item) => item.role === "trainer");
  const staffTable = table(staff.users.filter((item) => item.role !== "owner"),
    [localeText("الموظف", language), localeText("الهاتف", language), localeText("الدور", language),
      localeText("نسبة العمولة", language), localeText("الحالة", language), localeText("إجراءات", language)],
    (item) => `<tr><td>${esc(item.name)}<small class="table-subtitle">${esc(item.username)}</small></td>
      <td>${esc(item.phone || "—")}</td><td>${localeText(item.role, language)}</td>
      <td>${number(item.commission_rate)}%</td>
      <td><span class="badge ${item.status === "active" ? "" : "off"}">${item.status === "active" ? "نشط" : "موقوف"}</span></td>
      <td><div class="actions"><button class="button small secondary" data-staff-name="${esc(item.id)}"
        data-name="${esc(item.name)}" data-username="${esc(item.username)}" data-phone="${esc(item.phone || "")}"
        data-role="${esc(item.role)}" data-base-salary="${item.base_salary}"
        data-commission-rate="${item.commission_rate}" data-pay-cycle="${esc(item.pay_cycle)}"
        data-bonus-rules="${esc(item.bonus_rules)}">${localeText("تعديل الحساب", language)}</button>
      <button class="button small ${item.status === "active" ? "danger" : ""}" data-staff-status="${esc(item.id)}" data-status="${item.status === "active" ? "inactive" : "active"}">
      ${item.status === "active" ? "إيقاف" : "تفعيل"}</button></div></td></tr>`);
  const businessModules = await renderOwnerModules();
  const followUps = members.members.filter((member) => {
    const sub = member.subscription;
    if (!sub) return false;
    const days = sub.end_date ? Math.ceil((new Date(`${sub.end_date}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000) : Infinity;
    return sub.status !== "frozen" && (sub.status === "expired" || days <= 7 ||
      (sub.remaining_sessions !== null && Number(sub.remaining_sessions) <= 3));
  });
  const followUpTable = table(followUps, ["المتدرب", "سبب المتابعة", "تاريخ الانتهاء", "الحصص", "إجراء"], (member) => {
    const sub = member.subscription;
    const days = Math.ceil((new Date(`${sub.end_date}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
    const reason = sub.status === "expired" || days < 0 ? localeText("اشتراك منتهي", language) :
      days <= 7 ? `${number(days)} ${localeText("أيام حتى الانتهاء", language)}` : localeText("حصص قليلة", language);
    return `<tr><td>${esc(member.name)}</td><td>${esc(reason)}</td>
      <td>${formatDate(sub.end_date)}</td><td>${sessionSummary(sub)}</td>
      <td><button type="button" class="button small secondary" data-renew="${esc(member.id)}">${localeText("تجديد", language)}</button></td></tr>`;
  });
  const packagePanel = hasFeature("member_accounts") ? `${card("إضافة باقة اشتراك", `<form id="plan-form" class="form-grid">
      <label class="field">اسم الباقة<input name="name" required placeholder="اشتراك شهري مفتوح"></label>
      <label class="field">المدة بالأيام<input name="duration_days" type="number" min="1" value="30" required></label>
      <label class="field">عدد الحصص <span class="hint">اتركه فارغًا للاشتراك المفتوح</span><input name="total_sessions" type="number" min="1"></label>
      <label class="field">حد الحضور الأسبوعي <span class="hint">للباقات حسب الأيام/الأسبوع</span><input name="sessions_per_week" type="number" min="1" max="7"></label>
      <label class="field">السعر<input name="price" type="number" min="0" step="0.01" value="0" required></label>
      <div class="field full"><button class="button">${ar.save}</button></div></form>
      <div id="plans-list">${table(plans.plans, ["الباقة", "المدة", "الحصص", "أيام أسبوعيًا", "الحالة", "السعر", "إجراء"],
        (p) => `<tr><td>${esc(p.name)}</td><td>${p.duration_days} ${localeText("يوم", language)}</td><td>${p.total_sessions ?? localeText("غير محدودة", language)}</td>
        <td>${p.sessions_per_week ?? "—"}</td><td>${p.status === "active" ? "نشط" : "موقوف"}</td>
        <td>${money(p.price)}</td><td><button class="button small secondary" data-plan-edit="${esc(p.id)}"
          data-name="${esc(p.name)}" data-duration="${p.duration_days}" data-sessions="${p.total_sessions ?? ""}"
          data-weekly="${p.sessions_per_week ?? ""}" data-plan-status="${p.status}" data-price="${p.price}">تعديل</button>
          <button class="button small ${p.status === "active" ? "danger" : ""}" data-plan-status-id="${esc(p.id)}" data-status="${p.status === "active" ? "inactive" : "active"}">
          ${p.status === "active" ? "إيقاف" : "تفعيل"}</button></td></tr>`)}</div>`, "span-12")}
    ${card("تسجيل متدرب جديد", memberForm(plans.plans.filter((plan) => plan.status === "active"), trainers, members.members), "span-6")}
    ${card("الأعضاء والاشتراكات", memberRows(members.members, true), "span-6")}
    ${card("قائمة المتابعة", followUpTable, "span-12")}` : featureLock("member_accounts");
  const staffForm = `<form id="staff-form" class="form-grid">
      <label class="field">${ar.name}<input name="name" required></label>
      <label class="field">${ar.username}<input name="username" required></label>
      <label class="field">${ar.password}<input name="password" type="password" minlength="8" required></label>
      <label class="field">${localeText("الهاتف", language)}<input name="phone" type="tel"></label>
      <label class="field">الدور<select name="role"><option value="receptionist">الاستقبال</option>
        ${hasFeature("trainer_accounts") ? `<option value="trainer">المدرب</option>` : ""}</select></label>
      <label class="field">${localeText("الراتب الأساسي", language)}<input name="base_salary" type="number" min="0" step="0.01" value="0"></label>
      <label class="field">${localeText("نسبة العمولة", language)} (%)<input name="commission_rate" type="number" min="0" max="100" step="0.1" value="0"></label>
      <label class="field">${localeText("دورة الدفع", language)}<select name="pay_cycle"><option value="monthly">${localeText("شهري", language)}</option>
        <option value="biweekly">${localeText("كل أسبوعين", language)}</option><option value="weekly">${localeText("أسبوعي", language)}</option></select></label>
      <label class="field">${localeText("قواعد المكافآت", language)}<input name="bonus_rules"></label>
      <div class="field full"><button class="button">${ar.save}</button></div></form>`;
  return `<div class="span-12 workspace owner-workspace" data-tab-root="owner-workspace">
    <nav class="workspace-tabs" role="tablist" aria-label="مساحة المالك">
      <button class="workspace-tab active" role="tab" aria-selected="true" data-tab="owner-financials">الماليات</button>
      <button class="workspace-tab" role="tab" aria-selected="false" data-tab="owner-packages">الباقات والاشتراكات</button>
      <button class="workspace-tab" role="tab" aria-selected="false" data-tab="owner-store">المتجر ونقطة البيع</button>
      <button class="workspace-tab" role="tab" aria-selected="false" data-tab="owner-staff">الموظفون والرواتب والإجازات</button>
      <button class="workspace-tab" role="tab" aria-selected="false" data-tab="owner-settings">الشكاوى والإعدادات</button>
    </nav>
    <section class="workspace-panel active owner-panel" role="tabpanel" data-tab-panel="owner-financials">
      <div class="grid owner-panel-grid">
        ${hasFeature("financial_reports") ? card("التقارير المالية والتشغيلية", `<form id="report-filter" class="form-grid">
          <label class="field">من تاريخ<input type="date" name="from" value="${firstOfMonth}" required></label>
          <label class="field">إلى تاريخ<input type="date" name="to" value="${today}" required></label>
          <button class="button">تحديث التقرير</button></form><div id="report-results">${reportSummary(reports)}</div>`, "span-8") :
          `<div class="span-8">${featureLock("financial_reports")}</div>`}
        <div class="span-4">${businessModules.expenses}</div>
      </div>
    </section>
    <section class="workspace-panel owner-panel" role="tabpanel" data-tab-panel="owner-packages" hidden>
      <div class="grid owner-panel-grid">${packagePanel}</div>
    </section>
    <section class="workspace-panel owner-panel" role="tabpanel" data-tab-panel="owner-store" hidden>
      ${businessModules.store}
    </section>
    <section class="workspace-panel owner-panel" role="tabpanel" data-tab-panel="owner-staff" hidden>
      ${hasFeature("staff_management") ? `<div class="grid owner-panel-grid">
        ${card("إضافة موظف", staffForm + `<hr>${staffTable}`, "span-6")}
        <div class="span-6 owner-staff-modules">${businessModules.people}</div>
        ${card("سجل حضور الموظفين", staffAttendanceTable(staffAttendance.attendance), "span-12")}</div>` :
        featureLock("staff_management")}
    </section>
    <section class="workspace-panel owner-panel" role="tabpanel" data-tab-panel="owner-settings" hidden>
      <div class="grid owner-panel-grid">
        ${hasFeature("member_accounts") ? card("طلبات اعتماد الدفع", paymentRequestCards(paymentRequests.requests, true), "span-12") :
          featureLock("member_accounts")}
        ${hasFeature("complaints") ? card("الشكاوى", `<div id="complaints">جارٍ تحميل الشكاوى...</div>`, "span-6") :
          featureLock("complaints")}
        ${businessModules.referralPanel}
        ${businessModules.reminders}
        ${hasFeature("qr_attendance") ? card("نظرة عامة ورمز الجيم", `<div class="center"><img class="qr" src="${qr.qr_code}" alt="رمز QR ثابت لتسجيل الحضور">
          <p class="hint">${esc(qr.gym_name)} · ${localeText("رمز استقبال ثابت", language)}</p></div>`, "span-6") :
          featureLock("qr_attendance")}
      </div>
    </section>
  </div>`;
}

function memberForm(plans, trainers, members = []) {
  return `<form id="member-form" class="form-grid">
    <label class="field">${ar.name}<input name="name" required></label>
    <label class="field">${ar.username}<input name="username" required></label>
    <label class="field">${ar.password}<input name="password" type="password" minlength="8" required></label>
    <label class="field">${localeText("الهاتف", language)}<input name="phone" type="tel"></label>
    ${members.length ? `<label class="field">${localeText("أحاله العضو", language)}<select name="referred_by_member_id">
      <option value="">${localeText("بدون إحالة", language)}</option>
      ${members.map((member) => `<option value="${esc(member.id)}">${esc(member.name)}</option>`).join("")}</select></label>` : ""}
    <label class="field">${localeText("المبلغ المدفوع", language)} (${localeText("اختياري", language)})
      <input name="paid_amount" type="number" min="0" step="0.01"></label>
    <label class="field">${localeText("موعد استحقاق المتبقي", language)}<input name="due_date" type="date"></label>
    <label class="field">الباقة<select name="plan_id" required>${plans.map((p) =>
      `<option value="${esc(p.id)}">${esc(p.name)} — ${money(p.price)} —
        ${p.sessions_per_week ? `${p.sessions_per_week} ${localeText("أيام أسبوعيًا", language)}` :
          p.total_sessions ? `${p.total_sessions} ${localeText("حصة", language)}` : localeText("غير محدودة", language)}</option>`).join("")}</select></label>
    <label class="field">تاريخ البداية (اختياري)<input name="start_date" type="date"></label>
    <label class="field">تاريخ الانتهاء (اختياري)<input name="end_date" type="date"></label>
    <label class="field">عدد الحصص المخصص (اختياري)<input name="total_sessions" type="number" min="1"></label>
    ${trainers.length ? `<label class="field">المدرب<select name="assigned_trainer_id"><option value="">بدون تحديد</option>
      ${trainers.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</select></label>` : ""}
    <div class="field full"><button class="button">${ar.save}</button></div></form>`;
}

async function renderReception() {
  if (!hasFeature("member_accounts")) {
    const leaveModule = hasFeature("payroll_and_leaves") ? await renderStaffLeaveModule() : "";
    return `<div class="span-12">${featureLock("member_accounts")}</div>${leaveModule}`;
  }
  const [qr, members, renewals, staffAttendance, paymentRequests] = await Promise.all([
    hasFeature("qr_attendance") ? api("/api/reception/qr") : Promise.resolve(null),
    api("/api/members"), api("/api/renewals"),
    hasFeature("staff_management") ? api("/api/staff/attendance") : Promise.resolve({ attendance: [] }),
    api("/api/payment-requests")
  ]);
  const plans = (await api("/api/plans")).plans;
  const [storeModule, leaveModule, reminders] = await Promise.all([
    renderStoreModule(), renderStaffLeaveModule(), renderRemindersModule()
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const followUps = members.members.filter((member) => {
    const sub = member.subscription;
    if (!sub || sub.status === "frozen") return false;
    const days = sub.end_date ? Math.ceil((new Date(`${sub.end_date}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000) : Infinity;
    return sub.status === "expired" || days <= 7 ||
      (sub.remaining_sessions !== null && Number(sub.remaining_sessions) <= 3);
  });
  return `
    ${hasFeature("qr_attendance") ? card("رمز الاستقبال الثابت", `<div class="center"><img class="qr" src="${qr.qr_code}" alt="رمز QR ثابت لتسجيل الحضور">
      <p class="hint">${esc(qr.gym_name)} — يُمسح من حساب المتدرب بعد تسجيل الدخول</p>
      <button id="copy-qr" class="button secondary" type="button">نسخ رابط الرمز</button></div>`, "span-4") :
      featureLock("qr_attendance")}
    ${card("تأكيد الحضور المباشر", `<div id="checkin-live" aria-live="polite"><div class="empty">بانتظار عمليات المسح...</div></div>`, "span-8")}
    ${card("تسجيل متدرب جديد", memberForm(plans, [], members.members), "span-6")}
    ${card("قائمة المتدربين", memberRows(members.members, true), "span-6")}
    ${card("طلبات اعتماد الدفع", paymentRequestCards(paymentRequests.requests, true), "span-12")}
    ${card("تجديدات مستحقة خلال ٧ أيام", table(renewals.renewals, ["المتدرب", "الباقة", "تاريخ الانتهاء", "الحصص"],
      (row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.plan_name)}</td><td>${formatDate(row.end_date)}</td>
        <td>${sessionSummary(row)}</td></tr>`), "span-6")}
    ${card("متابعة التجديدات والحصص المنخفضة", table(followUps, ["المتدرب", "الانتهاء", "الحصص", "إجراء"],
      (member) => `<tr><td>${esc(member.name)}</td><td>${formatDate(member.subscription.end_date)}</td>
        <td>${sessionSummary(member.subscription)}</td><td><button type="button" class="button secondary small" data-renew="${esc(member.id)}">${localeText("تجديد", language)}</button></td></tr>`), "span-6")}
    ${card("شكاوى المتدربين", `<div id="complaints">جارٍ تحميل الشكاوى...</div>`, "span-6")}
    ${hasFeature("staff_management") ? card("تسجيل حضور الموظف عبر QR", `<button type="button" class="button" id="scan-qr">${localeText(
      "مسح QR لتسجيل الحضور أو الانصراف", language)}</button><div id="member-checkin-result" aria-live="polite"></div>`, "span-6") :
      featureLock("staff_management")}
    ${hasFeature("staff_management") ? card("سجل حضور الموظفين", staffAttendanceTable(staffAttendance.attendance), "span-12") :
      featureLock("staff_management")}
    <div class="span-12 workspace" data-tab-root="reception-tools">
      <nav class="workspace-tabs" role="tablist" aria-label="${localeText("أدوات الاستقبال", language)}">
        <button class="workspace-tab active" role="tab" aria-selected="true" data-tab="reception-store">${localeText("المتجر ونقطة البيع", language)}</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="reception-reminders">${localeText("التذكيرات", language)}</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="reception-leave">${localeText("الإجازات", language)}</button>
      </nav>
      <section class="workspace-panel active" role="tabpanel" data-tab-panel="reception-store">${storeModule}</section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="reception-reminders" hidden>${reminders}</section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="reception-leave" hidden>${leaveModule}</section>
    </div>
    <dialog class="camera-modal" id="camera-modal">
      <div class="drawer-header"><div><span class="eyebrow">${localeText("تسجيل الحضور", language)}</span>
        <h2>${localeText("امسح رمز الاستقبال", language)}</h2></div>
        <button id="stop-camera" type="button" class="button secondary small">${localeText("إغلاق", language)}</button></div>
      <div id="camera-wrap"><div id="camera-reader" class="camera"></div></div>
      <button id="manual-qr" class="button secondary" type="button">${localeText("إدخال الرمز يدويًا", language)}</button>
    </dialog>`;
}

function cartLine(products) {
  return `<div class="store-cart-line" data-cart-line>
    <label class="field">${localeText("المنتج", language)}<select name="product_id" required>
      ${products.map((product) => `<option value="${esc(product.id)}">${esc(localized(product, "name"))} · ${money(product.selling_price)} · ${localeText("المخزون", language)} ${number(product.stock_quantity)}</option>`).join("")}
    </select></label>
    <label class="field">${localeText("الكمية", language)}<input name="quantity" type="number" min="1" value="1" required></label>
    <button type="button" class="icon-button" data-remove-cart-line aria-label="${localeText("إزالة المنتج", language)}">×</button>
  </div>`;
}

function memberStoreLine(products) {
  return `<div class="store-cart-line" data-member-store-line>
    <label class="field">${localeText("المنتج", language)}<select name="product_id" required>
      ${products.map((product) => `<option value="${esc(product.id)}" ${product.stock_quantity < 1 ? "disabled" : ""}>
        ${esc(localized(product, "name"))} · ${money(product.selling_price)} ·
        ${localeText("المتوفر", language)} ${number(product.stock_quantity)}</option>`).join("")}
    </select></label>
    <label class="field">${localeText("الكمية", language)}<input name="quantity" type="number" min="1" value="1" required></label>
    <button type="button" class="icon-button" data-remove-member-store-line aria-label="${localeText("إزالة المنتج", language)}">×</button>
  </div>`;
}

async function renderStoreModule() {
  if (!hasFeature("store_pos")) return featureLock("store_pos");
  const [inventory, sales, members, suppliers, purchases, trainers] = await Promise.all([
    api("/api/store/products"), api("/api/store/sales"),
    hasFeature("member_accounts") ? api("/api/members") : Promise.resolve({ members: [] }),
    hasFeature("suppliers") ? api("/api/suppliers") : Promise.resolve({ suppliers: [] }),
    hasFeature("suppliers") ? api("/api/supplier-purchases") : Promise.resolve({ purchases: [] }),
    hasFeature("trainer_accounts") ? api("/api/store/trainers") : Promise.resolve({ trainers: [] })
  ]);
  const products = inventory.products;
  const inventoryTable = table(products, [
    localeText("المنتج", language), localeText("التصنيف", language), localeText("سعر البيع", language),
    localeText("سعر التكلفة", language), localeText("المخزون", language), localeText("إجراء", language)
  ], (product) => `<tr class="${product.stock_quantity <= product.low_stock_threshold ? "low-stock-row" : ""}">
    <td>${esc(localized(product, "name"))}${product.stock_quantity <= product.low_stock_threshold
      ? `<span class="badge off">${localeText("مخزون منخفض", language)}</span>` : ""}</td>
    <td>${esc(localeText(product.category, language))}</td><td>${money(product.selling_price)}</td>
    <td>${money(product.cost_price)}</td><td>${number(product.stock_quantity)} / ${number(product.low_stock_threshold)}</td>
    <td><button type="button" class="button secondary small" data-store-edit="${esc(product.id)}"
      data-price="${product.selling_price}" data-cost="${product.cost_price}" data-stock="${product.stock_quantity}"
      data-threshold="${product.low_stock_threshold}">${localeText("تعديل", language)}</button></td></tr>`);
  const salesTable = table(sales.sales, [
    localeText("التاريخ", language), localeText("العميل", language), localeText("طريقة الدفع", language),
    localeText("الإجمالي بعد الخصم", language), localeText("المنتجات", language), localeText("الإيصال", language)
  ], (sale) => `<tr><td>${new Date(sale.created_at.replace(" ", "T") + "Z").toLocaleString(language === "ar" ? "ar-EG" : "en-GB")}</td>
    <td>${esc(sale.member_name || sale.buyer_staff_name || localeText("عميل مباشر", language))}</td>
    <td>${esc(localeText(sale.payment_method, language))}</td><td>${money(sale.total)}
      ${sale.discount_amount ? `<small class="table-subtitle">${localeText("الخصم", language)}: ${money(sale.discount_amount)}</small>` : ""}</td>
    <td>${sale.items.map((item) => `${esc(localized(item, "name"))} × ${number(item.quantity)}`).join("، ")}</td>
    <td><button type="button" class="button secondary small" data-sale-receipt="${esc(JSON.stringify(sale))}">${localeText("عرض", language)}</button></td></tr>`);
  const supplierOptions = suppliers.suppliers.map((supplier) =>
    `<option value="${esc(supplier.id)}">${esc(supplier.name)}</option>`).join("");
  const supplierTable = table(suppliers.suppliers, [
    localeText("المورد", language), localeText("الهاتف", language),
    localeText("رصيد حساب المورد", language), localeText("إجراء", language)
  ], (supplier) => `<tr><td>${esc(supplier.name)}</td><td>${esc(supplier.phone || "—")}</td>
    <td><div class="supplier-balance"><strong>${money(Math.abs(supplier.balance))}</strong><span class="badge ${supplier.balance_status === "debtor" ? "off" : ""}">
      ${localeText(supplier.balance_status, language)}</span></div><small class="table-subtitle">${
        supplier.balance_status === "debtor" ? localeText("مستحق للمورد", language) :
          supplier.balance_status === "creditor" ? localeText("رصيد دائن لدى المورد", language) :
            localeText("حساب مسدد", language)}</small></td>
    <td><div class="actions"><button type="button" class="button secondary small"
      data-supplier-edit="${esc(supplier.id)}" data-name="${esc(supplier.name)}"
      data-phone="${esc(supplier.phone || "")}" data-notes="${esc(supplier.notes || "")}">
      ${localeText("تعديل", language)}</button><button type="button" class="button small"
      data-supplier-account-pay="${esc(supplier.id)}">${localeText("تسجيل دفعة للحساب", language)}</button></div></td></tr>`);
  const purchaseTable = table(purchases.purchases, [
    localeText("المورد", language), localeText("الإجمالي", language),
    localeText("المدفوع", language), localeText("المتبقي", language)
  ], (purchase) => `<tr><td>${esc(purchase.supplier_name)}</td><td>${money(purchase.total_amount)}</td>
    <td>${money(purchase.paid_amount)}</td><td>${money(purchase.remaining_amount)}</td></tr>`);
  return `<div class="store-module">
    ${card("إضافة منتج للمتجر", `<form id="store-product-form" class="form-grid">
      <label class="field">${localeText("الاسم بالعربية", language)}<input name="name_ar" required></label>
      <label class="field">${localeText("الاسم بالإنجليزية", language)}<input name="name_en" required></label>
      <label class="field">${localeText("التصنيف", language)}<select name="category">
        <option value="supplements">${localeText("مكملات", language)}</option><option value="drinks">${localeText("مشروبات", language)}</option>
        <option value="snacks">${localeText("وجبات خفيفة", language)}</option><option value="gear">${localeText("ملابس ومعدات", language)}</option>
        <option value="other">${localeText("أخرى", language)}</option></select></label>
      <label class="field">${localeText("سعر البيع", language)}<input name="selling_price" type="number" min="0" step="0.01" required></label>
      <label class="field">${localeText("سعر التكلفة", language)}<input name="cost_price" type="number" min="0" step="0.01" required></label>
      <label class="field">${localeText("المخزون", language)}<input name="stock_quantity" type="number" min="0" value="0" required></label>
      <label class="field">${localeText("حد التنبيه للمخزون", language)}<input name="low_stock_threshold" type="number" min="0" value="5" required></label>
      <div class="field full"><button class="button">${localeText("إضافة منتج", language)}</button></div>
    </form><hr>${inventoryTable}`, "span-12")}
    ${card("نقطة البيع", `<form id="store-cart-form">
      <div id="store-cart-lines" class="store-cart-lines">${cartLine(products)}</div>
      <button type="button" class="button secondary small" data-add-cart-line>${localeText("إضافة منتج للسلة", language)}</button>
      <div class="form-grid store-checkout-fields">
        <label class="field">${localeText("ربط بمتدرب (اختياري)", language)}<select name="member_id">
          <option value="">${localeText("عميل مباشر", language)}</option>
          ${members.members.map((member) => `<option value="${esc(member.id)}">${esc(member.name)}</option>`).join("")}
        </select></label>
        <label class="field">${localeText("ربط بموظف مشتري (اختياري)", language)}<select name="buyer_staff_id">
          <option value="">${localeText("لا يوجد", language)}</option>
          ${trainers.trainers.map((trainer) => `<option value="${esc(trainer.id)}">${esc(trainer.name)}</option>`).join("")}
        </select></label>
        <label class="field">${localeText("المدرب صاحب البيع (للعمولة)", language)}<select name="salesperson_id">
          <option value="">${localeText("لا يوجد", language)}</option>
          ${trainers.trainers.map((trainer) => `<option value="${esc(trainer.id)}">${esc(trainer.name)}</option>`).join("")}
        </select></label>
        <label class="field">${localeText("طريقة الدفع", language)}<select name="payment_method">
          <option value="cash">${localeText("نقدًا", language)}</option>
          <option value="instapay_transfer">${localeText("تحويل إنستا باي", language)}</option>
          <option value="card">${localeText("بطاقة", language)}</option></select></label>
        <label class="field">${localeText("المبلغ المدفوع", language)}<input name="paid_amount" type="number" min="0" step="0.01"></label>
        <label class="field">${localeText("موعد استحقاق المتبقي", language)}<input name="due_date" type="date"></label>
        <label class="field">${localeText("نسبة الخصم", language)} (%)<input name="discount_percent"
          type="number" min="0" max="100" step="0.01"></label>
        <label class="field">${localeText("قيمة الخصم", language)}<input name="discount_amount"
          type="number" min="0" step="0.01"></label>
      </div>
      <label class="template-save-toggle"><input type="checkbox" name="apply_referral_credit" value="true">
        ${localeText("استخدام رصيد الإحالة المتاح", language)}</label>
      <button type="submit" class="button" data-store-checkout>${localeText("إتمام البيع", language)}</button>
    </form>`, "span-6")}
    ${card("الأكثر مبيعًا", table(sales.top_items, [localeText("المنتج", language), localeText("الكمية المباعة", language), localeText("الإيراد", language)],
      (item) => `<tr><td>${esc(localized(item, "name"))}</td><td>${number(item.quantity_sold)}</td><td>${money(item.revenue)}</td></tr>`), "span-6")}
    ${card("سجل مبيعات المتجر", salesTable, "span-12")}
    ${hasFeature("suppliers") ? card("الموردون", `<form id="supplier-form" class="form-grid">
      <label class="field">${localeText("اسم المورد", language)}<input name="name" required></label>
      <label class="field">${localeText("الهاتف", language)}<input name="phone" type="tel"></label>
      <label class="field full">${localeText("ملاحظات", language)}<input name="notes"></label>
      <button class="button">${localeText("إضافة مورد", language)}</button></form>${supplierTable}`, "span-6") : ""}
    ${hasFeature("suppliers") ? card("فاتورة شراء مخزون", `<form id="supplier-purchase-form" class="form-grid">
      <label class="field">${localeText("المورد", language)}<select name="supplier_id" required>${supplierOptions}</select></label>
      <label class="field">${localeText("المنتج", language)}<select name="product_id" required>${products.map((product) =>
        `<option value="${esc(product.id)}">${esc(localized(product, "name"))}</option>`).join("")}</select></label>
      <label class="field">${localeText("الكمية", language)}<input name="quantity" type="number" min="1" value="1" required></label>
      <label class="field">${localeText("تكلفة الوحدة", language)}<input name="unit_cost" type="number" min="0" step="0.01" required></label>
      <label class="field">${localeText("ملاحظات", language)}<input name="notes"></label>
      <button class="button" ${suppliers.suppliers.length ? "" : "disabled"}>${localeText("حفظ الفاتورة", language)}</button>
    </form>${purchaseTable}`, "span-6") : featureLock("suppliers")}
    <dialog class="app-dialog receipt-dialog" id="receipt-dialog">
      <button type="button" class="dialog-close" data-close-dialog aria-label="${localeText("إغلاق", language)}">×</button>
      <div id="receipt-content"></div>
      <div class="actions receipt-actions"><button type="button" class="button" data-print-receipt>${localeText("طباعة الإيصال", language)}</button>
        <button type="button" class="button secondary" data-close-dialog>${localeText("إغلاق", language)}</button></div>
    </dialog>
  </div>`;
}

function reminderTable(reminders) {
  const rows = reminders.map((item) => {
    const logData = {
      member_id: item.member_id, debt_id: item.debt_id || null,
      subscription_id: item.subscription_id || null, reminder_type: item.reminder_type
    };
    const action = item.whatsapp_url
      ? `<a class="button small ${item.sent_at ? "secondary" : ""}" href="${esc(item.whatsapp_url)}"
        target="_blank" rel="noopener noreferrer" data-reminder-log="${esc(JSON.stringify(logData))}">
        ${localeText(item.sent_at ? "تم التذكير" : "فتح واتساب", language)}</a>`
      : `<span class="hint">${localeText("لا يوجد رقم هاتف", language)}</span>`;
    return `<tr><td>${esc(item.member_name)}<small class="table-subtitle">${esc(item.phone || "—")}</small></td>
      <td>${localeText(item.reminder_type, language)}</td>
      <td>${item.remaining_amount === undefined ? "—" : money(item.remaining_amount)}</td>
      <td>${formatDate(item.due_date)}</td><td>${item.sent_at ? formatDate(item.sent_at.slice(0, 10)) : "—"}</td>
      <td>${action}</td><td><span class="reminder-message">${esc(item.message)}</span></td></tr>`;
  });
  return table(rows, [localeText("العضو", language), localeText("النوع", language), localeText("الرصيد", language),
    localeText("الموعد", language), localeText("الحالة", language), localeText("إجراء", language),
    localeText("نص الرسالة", language)], (row) => row);
}

function bindReminderLogs(root = document) {
  root.querySelectorAll("[data-reminder-log]").forEach((link) => link.addEventListener("click", () => {
    const body = JSON.parse(link.dataset.reminderLog);
    api("/api/reminders/log", { method: "POST", body })
      .then(() => link.classList.add("reminder-logged"))
      .catch((error) => toast(error.message, true));
  }));
}

async function renderRemindersModule() {
  if (!hasFeature("member_accounts")) return featureLock("member_accounts");
  const until = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const result = await api(`/api/reminders?before=${until}&lang=${language}`);
  return card("تذكيرات الأعضاء", `<p class="hint">${localeText("روابط واتساب مباشرة، دون إرسال تلقائي أو خدمات خارجية.", language)}</p>
    <form id="reminder-filter" class="inline-month-form">
      <label class="field">${localeText("التذكير المستحق قبل", language)}<input name="before" type="date" value="${until}" required></label>
      <button class="button secondary">${localeText("تحديث", language)}</button></form>
    <div id="reminder-results">${reminderTable(result.reminders)}</div>`, "span-12");
}

async function renderOwnerModules() {
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const payrollEnabled = hasFeature("payroll_and_leaves");
  const [staffResult, leaves, payroll, expenses] = await Promise.all([
    hasFeature("staff_management") ? api("/api/users") : Promise.resolve({ users: [] }),
    payrollEnabled ? api("/api/leaves") : Promise.resolve({ requests: [], balances: [] }),
    payrollEnabled ? api(`/api/payroll?month=${month}`) : Promise.resolve({ payroll: [] }),
    hasFeature("financial_reports") ? api("/api/expenses") : Promise.resolve({ expenses: [] })
  ]);
  const staff = staffResult.users.filter((item) => ["trainer", "receptionist"].includes(item.role));
  const compensationTable = table(staff, [
    localeText("الموظف", language), localeText("الراتب الأساسي", language), localeText("نسبة العمولة", language),
    localeText("دورة الدفع", language), localeText("قواعد المكافآت", language), localeText("حفظ", language)
  ], (item) => `<tr><td>${esc(item.name)} · ${localeText(item.role === "trainer" ? "مدرب" : "استقبال", language)}</td>
    <td><input data-compensation-field="base_salary" type="number" min="0" step="0.01" value="${item.base_salary}"></td>
    <td><input data-compensation-field="commission_rate" type="number" min="0" max="100" step="0.1" value="${item.commission_rate}"></td>
    <td><select data-compensation-field="pay_cycle">
      <option value="monthly" ${item.pay_cycle === "monthly" ? "selected" : ""}>${localeText("شهري", language)}</option>
      <option value="biweekly" ${item.pay_cycle === "biweekly" ? "selected" : ""}>${localeText("كل أسبوعين", language)}</option>
      <option value="weekly" ${item.pay_cycle === "weekly" ? "selected" : ""}>${localeText("أسبوعي", language)}</option></select></td>
    <td><input data-compensation-field="bonus_rules" value="${esc(item.bonus_rules)}"></td>
    <td><button type="button" class="button small" data-save-compensation="${esc(item.id)}">${localeText("حفظ", language)}</button></td></tr>`);
  const payrollTable = table(payroll.payroll, [
    localeText("الموظف", language), localeText("الراتب الأساسي", language), localeText("العمولات", language),
    localeText("المكافآت", language), localeText("الخصومات", language), localeText("صافي المستحق", language),
    localeText("الحالة", language), localeText("إجراء", language)
  ], (item) => `<tr><td>${esc(item.name)}</td><td>${money(item.base_salary)}</td><td>${money(item.commissions)}</td>
    <td>${money(item.bonuses)}</td><td>${money(item.deductions)}</td><td>${money(item.net_amount)}</td>
    <td>${localeText(item.payment_status, language)}</td><td>${item.payment_status === "paid" ? "—" :
      `<button type="button" class="button small" data-payroll-pay="${esc(item.id)}">${localeText("تسجيل الدفع", language)}</button>`}</td></tr>`);
  const leaveTable = table(leaves.requests, [
    localeText("الموظف", language), localeText("نوع الإجازة", language), localeText("من", language),
    localeText("إلى", language), localeText("السبب", language), localeText("الحالة", language), localeText("إجراء", language)
  ], (item) => `<tr><td>${esc(item.staff_name)}</td><td>${localeText(item.leave_type, language)}</td>
    <td>${formatDate(item.start_date)}</td><td>${formatDate(item.end_date)}</td><td>${esc(item.reason)}</td>
    <td>${localeText(item.status, language)}</td><td>${item.status === "pending" ?
      `<button class="button small" data-leave-review="${esc(item.id)}" data-status="approved">${localeText("موافقة", language)}</button>
       <button class="button danger small" data-leave-review="${esc(item.id)}" data-status="rejected">${localeText("رفض", language)}</button>` : "—"}</td></tr>`);
  const staffNames = new Map(staff.map((item) => [item.id, item.name]));
  const leaveBalances = table(leaves.balances, [
    localeText("الموظف", language), localeText("نوع الإجازة", language), localeText("الأيام المعتمدة", language)
  ], (item) => `<tr><td>${esc(staffNames.get(item.staff_id) || item.staff_id)}</td>
    <td>${localeText(item.leave_type, language)}</td><td>${number(item.days)}</td></tr>`);
  const expenseTable = table(expenses.expenses, [
    localeText("التاريخ", language), localeText("التصنيف", language), localeText("الوصف", language), localeText("المبلغ", language)
  ], (item) => `<tr><td>${formatDate(item.expense_date)}</td><td>${localeText(item.category, language)}</td>
    <td>${esc(item.description)}</td><td>${money(item.amount)}</td></tr>`);
  const [store, referralSettings, reminders] = await Promise.all([
    hasFeature("store_pos") ? renderStoreModule() : Promise.resolve(featureLock("store_pos")),
    hasFeature("member_accounts") ? api("/api/referrals/settings") : Promise.resolve(null),
    hasFeature("member_accounts") ? renderRemindersModule() : Promise.resolve(featureLock("member_accounts"))
  ]);
  const settings = referralSettings?.settings;
  const referralPanel = settings ? card("برنامج مكافآت الإحالة", `<form id="referral-settings-form" class="form-grid">
      <label class="template-save-toggle"><input type="checkbox" name="enabled" value="true"
        ${settings.enabled ? "checked" : ""}>${localeText("تفعيل برنامج الإحالة", language)}</label>
      <label class="field">${localeText("مبلغ المكافأة", language)}<input name="bonus_amount" type="number" min="0"
        step="0.01" value="${settings.bonus_amount}" required></label>
      <label class="field">${localeText("نوع الرصيد", language)}<select name="reward_mode">
        <option value="subscription" ${settings.reward_mode === "subscription" ? "selected" : ""}>${localeText("خصم اشتراك", language)}</option>
        <option value="store" ${settings.reward_mode === "store" ? "selected" : ""}>${localeText("رصيد متجر", language)}</option></select></label>
      <label class="field">${localeText("شرط التفعيل", language)}<select name="activation_rule">
        <option value="first_payment" ${settings.activation_rule === "first_payment" ? "selected" : ""}>${localeText("أول دفعة", language)}</option>
        <option value="full_payment" ${settings.activation_rule === "full_payment" ? "selected" : ""}>${localeText("سداد كامل الاشتراك", language)}</option></select></label>
      <button class="button">${localeText("حفظ الإعدادات", language)}</button></form>`, "span-12") :
    featureLock("member_accounts");
  const people = payrollEnabled ? `${card("ملفات الرواتب والعمولات", `<p class="hint">${localeText(
    "يُحدد الراتب الأساسي ودورة الدفع الأجر الثابت، وتُضاف عمولات المبيعات والمكافآت وتُطرح الخصومات ضمن مستحقات الشهر المحدد.", language)}</p>${compensationTable}`, "span-12")}
      ${card("ملخص الرواتب الشهرية", `<form id="payroll-month-form" class="inline-month-form">
        <label class="field">${localeText("الشهر", language)}<input name="month" type="month" value="${month}" required></label>
        <button class="button secondary">${localeText("عرض الرواتب", language)}</button></form>
        <div id="payroll-results">${payrollTable}</div>
        <form id="payroll-adjustment-form" class="form-grid">
          <label class="field">${localeText("الموظف", language)}<select name="staff_id" required>${staff.map((item) =>
            `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("")}</select></label>
          <label class="field">${localeText("الشهر", language)}<input type="month" name="month" value="${month}" required></label>
          <label class="field">${localeText("نوع التعديل", language)}<select name="adjustment_type">
            <option value="bonus">${localeText("مكافأة", language)}</option><option value="deduction">${localeText("خصم / غياب", language)}</option>
            <option value="commission">${localeText("عمولة إضافية", language)}</option></select></label>
          <label class="field">${localeText("المبلغ", language)}<input name="amount" type="number" min="0.01" step="0.01" required></label>
          <label class="field full">${localeText("الوصف", language)}<input name="description" required></label>
          <button class="button">${localeText("إضافة تعديل", language)}</button></form>`, "span-12")}
      ${card("أرصدة الإجازات المعتمدة", leaveBalances, "span-6")}
      ${card("طلبات الإجازة والسجل", leaveTable, "span-12")}` : featureLock("payroll_and_leaves");
  const expensePanel = hasFeature("financial_reports") ? `${card("تسجيل مصروف تشغيلي", `<form id="expense-form" class="form-grid">
        <label class="field">${localeText("التصنيف", language)}<select name="category">
          ${["rent", "utilities", "maintenance", "marketing", "supplies", "other"].map((category) =>
            `<option value="${category}">${localeText(category, language)}</option>`).join("")}</select></label>
        <label class="field">${localeText("التاريخ", language)}<input type="date" name="expense_date" value="${today}" required></label>
        <label class="field">${localeText("المبلغ", language)}<input type="number" name="amount" min="0.01" step="0.01" required></label>
        <label class="field">${localeText("الوصف", language)}<input name="description" required></label>
        <button class="button">${localeText("حفظ المصروف", language)}</button>
      </form>`, "span-12")}
      ${card("سجل المصروفات", expenseTable, "span-12")}` : featureLock("financial_reports");
  return { store, people, expenses: expensePanel, reminders, referralPanel };
}

async function renderStaffLeaveModule() {
  if (!hasFeature("payroll_and_leaves")) return featureLock("payroll_and_leaves");
  const leaves = await api("/api/leaves");
  return `<div class="span-12 workspace">
    ${card("طلب إجازة", `<form id="leave-request-form" class="form-grid">
      <label class="field">${localeText("نوع الإجازة", language)}<select name="leave_type">
        <option value="annual">${localeText("سنوية", language)}</option><option value="sick">${localeText("مرضية", language)}</option>
        <option value="casual">${localeText("طارئة / عارضة", language)}</option></select></label>
      <label class="field">${localeText("من", language)}<input type="date" name="start_date" required></label>
      <label class="field">${localeText("إلى", language)}<input type="date" name="end_date" required></label>
      <label class="field">${localeText("السبب", language)}<input name="reason" required></label>
      <button class="button">${localeText("إرسال الطلب", language)}</button>
    </form>`, "span-6")}
    ${card("سجل إجازاتي", table(leaves.requests, [
      localeText("نوع الإجازة", language), localeText("من", language), localeText("إلى", language),
      localeText("السبب", language), localeText("الحالة", language)
    ], (item) => `<tr><td>${localeText(item.leave_type, language)}</td><td>${formatDate(item.start_date)}</td>
      <td>${formatDate(item.end_date)}</td><td>${esc(item.reason)}</td><td>${localeText(item.status, language)}</td></tr>`), "span-6")}
  </div>`;
}

function attendanceRows(checkins) {
  return checkins.length ? checkins.map((checkin) => `
    <article class="attendance-row"><span class="attendance-check">✓</span><div><strong>${esc(checkin.plan_name)}</strong>
      <small>${new Date(checkin.checked_in_at).toLocaleString(language === "ar" ? "ar-EG" : "en-GB")}</small></div>
      <span class="badge">${localeText("حضور مسجل", language)}</span></article>`).join("") :
    `<div class="empty">${localeText("لا يوجد حضور مسجل بعد", language)}</div>`;
}

function bindWorkspaceTabs() {
  document.querySelectorAll("[data-tab-root]").forEach((root) => {
    const buttons = [...root.querySelectorAll(":scope > .workspace-tabs [data-tab]")];
    buttons.forEach((button) => button.addEventListener("click", () => {
      const selected = button.dataset.tab;
      buttons.forEach((item) => {
        const active = item === button;
        item.classList.toggle("active", active);
        item.setAttribute("aria-selected", String(active));
      });
      root.querySelectorAll(":scope > [data-tab-panel]").forEach((panel) => {
        const active = panel.dataset.tabPanel === selected;
        panel.hidden = !active;
        panel.classList.toggle("active", active);
      });
    }));
  });
}

function staffAttendanceTable(attendance) {
  return table(attendance, [
    localeText("الموظف", language), localeText("الدور", language),
    localeText("وقت الدخول", language), localeText("وقت الخروج", language),
    localeText("الحالة", language)
  ], (item) => {
    const formatTimestamp = (value) => value
      ? new Date(`${value.replace(" ", "T")}Z`).toLocaleString(language === "ar" ? "ar-EG" : "en-GB")
      : "—";
    return `<tr><td>${esc(item.staff_name)}</td><td>${localeText(item.staff_role, language)}</td>
      <td>${formatTimestamp(item.checked_in_at)}</td><td>${formatTimestamp(item.checked_out_at)}</td>
      <td><span class="badge ${item.checked_out_at ? "off" : ""}">${localeText(
        item.checked_out_at ? "غادر" : "داخل الجيم", language)}</span></td></tr>`;
  });
}

function trainerStore(products) {
  if (!hasFeature("store_pos")) return featureLock("store_pos");
  const availableProducts = products.filter((product) => product.stock_quantity > 0);
  return card("متجر الجيم للموظفين", products.length ? `<form id="trainer-store-form" class="form-grid">
    <label class="field">${localeText("المنتج", language)}<select name="product_id" required>
      ${products.map((product) => `<option value="${esc(product.id)}" ${product.stock_quantity < 1 ? "disabled" : ""}>
        ${esc(localized(product, "name"))} · ${money(product.selling_price)} ·
        ${localeText("المتوفر", language)} ${number(product.stock_quantity)}</option>`).join("")}</select></label>
    <label class="field">${localeText("الكمية", language)}<input name="quantity" type="number" min="1" value="1" required></label>
    <label class="field">${localeText("المبلغ المدفوع", language)} (${localeText("اختياري", language)})
      <input name="paid_amount" type="number" min="0" step="0.01"></label>
    <label class="template-save-toggle"><input type="checkbox" name="buy_on_credit">
      ${localeText("تسجيل المتبقي كدين", language)}</label>
    <button class="button" ${availableProducts.length ? "" : "disabled"}>${localeText("شراء", language)}</button>
  </form>` : `<div class="empty">${localeText("لا توجد منتجات متاحة", language)}</div>`, "span-12");
}

async function renderTrainer() {
  if (!hasFeature("trainer_accounts") || !hasFeature("member_accounts")) {
    return `<div class="span-12">${featureLock(!hasFeature("trainer_accounts") ?
      "trainer_accounts" : "member_accounts")}</div>`;
  }
  const [members, exercises, templates, foods, leavePanel, attendance, inventory] = await Promise.all([
    api("/api/members"), api("/api/exercises"), api("/api/workout-templates"), api("/api/foods"),
    renderStaffLeaveModule(),
    hasFeature("staff_management") ? api("/api/staff/attendance") : Promise.resolve({ attendance: [] }),
    hasFeature("store_pos") ? api("/api/store/products") : Promise.resolve({ products: [] })
  ]);
  const openAttendance = attendance.attendance.find((item) => !item.checked_out_at);
  const memberOptions = members.members.map((member) =>
    `<option value="${esc(member.id)}">${esc(member.name)}</option>`).join("");
  const templateOptions = templates.templates.map((template) =>
    `<option value="${esc(template.id)}">${esc(localeText(template.title, language))}</option>`).join("");
  const exerciseGroups = [...new Set(exercises.exercises.map((exercise) =>
    localized(exercise, "muscle_group")).filter(Boolean))].sort();
  const equipmentGroups = [...new Set(exercises.exercises.map((exercise) =>
    localized(exercise, "equipment")).filter(Boolean))].sort();
  return `
    <div class="span-12 workspace" data-tab-root="trainer">
      <nav class="workspace-tabs" role="tablist" aria-label="${localeText("مساحة المدرب", language)}">
        <button type="button" class="workspace-tab active" role="tab" aria-selected="true" data-tab="trainer-members">${localeText("المتدربون", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="trainer-builder">${localeText("باني الخطط والقوالب", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="trainer-libraries">${localeText("المكتبات", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="trainer-store">${localeText("المتجر", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="trainer-leave">${localeText("الإجازات", language)}</button>
        ${hasFeature("staff_management") ? `<button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="trainer-attendance">${localeText("حضور الموظفين", language)}</button>` : ""}
      </nav>
      <section class="workspace-panel active" role="tabpanel" data-tab-panel="trainer-members">
        ${card("المتدربون المسندون إليك", `<label class="field member-search-label">${localeText("بحث بالاسم أو اسم المستخدم", language)}
          <input type="search" data-trainer-member-search placeholder="${localeText("بحث سريع...", language)}"></label>
          <div class="trainer-member-grid">${members.members.map((member) => `
            <article class="trainer-member-card" data-trainer-member-row="${esc(member.name.toLocaleLowerCase())}">
              <div class="member-avatar">${esc(member.name.slice(0, 1))}</div><div class="member-card-main">
                <strong>${esc(member.name)}</strong><span>${esc(localized(member.subscription, "plan_name") || member.subscription?.plan_name || localeText("بدون اشتراك", language))}</span>
                <small>${localeText("الانتهاء:", language)} ${formatDate(member.subscription?.end_date)} · ${sessionSummary(member.subscription)}</small>
              </div><button type="button" class="button secondary small" data-trainer-member="${esc(member.id)}">${localeText("عرض الملف", language)}</button>
            </article>`).join("") || `<div class="empty">${localeText("لا توجد بيانات لعرضها", language)}</div>`}</div>`, "span-12")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="trainer-builder" hidden>
        ${card("باني الخطط والقوالب", `<div class="builder-toolbar">
            <label class="field">${localeText("المتدرب", language)}<select id="builder-member-select" required>${memberOptions}</select></label>
            <form id="template-apply-form" class="template-apply-inline">
              <label class="field">${localeText("قالب التدريب", language)}<select name="template_id" required>${templateOptions}</select></label>
              <button class="button secondary" ${templates.templates.length ? "" : "disabled"}>${localeText("تطبيق القالب", language)}</button>
            </form>
          </div><div id="trainer-plan-form"><div class="empty">${localeText("اختر نوع الخطة للبدء", language)}</div></div>
          ${templates.templates.length ? `<div class="starter-templates"><h3>${localeText("قوالب جاهزة", language)}</h3>
            <div class="template-card-grid">${templates.templates.map((template) => `
              <article class="template-card"><strong>${esc(localeText(template.title, language))}</strong><p>${esc(localeText(template.notes || "", language))}</p>
                <span>${new Set(template.exercises.map((exercise) => exercise.day_label)).size} ${localeText("أيام تدريب", language)} · ${template.exercises.length} ${localeText("تمرين", language)}</span>
                <button type="button" class="button small secondary" data-select-template="${esc(template.id)}">${localeText("اختيار القالب", language)}</button>
              </article>`).join("")}</div></div>` : ""}`, "span-12")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="trainer-libraries" hidden>
        <div class="workspace nested-workspace" data-tab-root="trainer-library">
          <nav class="workspace-tabs sub-tabs" role="tablist" aria-label="${localeText("المكتبات", language)}">
            <button type="button" class="workspace-tab active" role="tab" aria-selected="true" data-tab="library-exercises">${localeText("مكتبة التمارين", language)}</button>
            <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="library-foods">${localeText("مكتبة الأطعمة", language)}</button>
          </nav>
          <section class="workspace-panel active" role="tabpanel" data-tab-panel="library-exercises">
            ${card("مكتبة التمارين", `<div class="library-toolbar">
              <label class="field">${localeText("بحث في التمارين", language)}<input type="search" data-exercise-search placeholder="${localeText("بحث سريع...", language)}"></label>
              <label class="field">${localeText("العضلة المستهدفة", language)}<select data-exercise-muscle><option value="">${localeText("الكل", language)}</option>
                ${exerciseGroups.map((group) => `<option value="${esc(group)}">${esc(group)}</option>`).join("")}</select></label>
              <label class="field">${localeText("المعدات", language)}<select data-exercise-equipment><option value="">${localeText("الكل", language)}</option>
                ${equipmentGroups.map((group) => `<option value="${esc(group)}">${esc(group)}</option>`).join("")}</select></label>
              <button type="button" class="button secondary" data-open-details="add-exercise-details">${localeText("إضافة تمرين يدوي", language)}</button>
            </div>
            <details class="manual-entry" id="add-exercise-details"><summary>${localeText("إضافة تمرين يدوي", language)}</summary>
              <form id="exercise-form" class="form-grid">
                <label class="field">${localeText("اسم التمرين", language)}<input name="name" required></label>
                <label class="field">${localeText("Exercise name", language)}<input name="name_en"></label>
                <label class="field">${localeText("التعليمات", language)}<textarea name="instructions" required></textarea></label>
                <label class="field">${localeText("Instructions", language)}<textarea name="instructions_en"></textarea></label>
                <label class="field">${localeText("العضلة المستهدفة", language)}<input name="muscle_group"></label>
                <label class="field">${localeText("Target muscle", language)}<input name="muscle_group_en"></label>
                <label class="field">${localeText("المعدات", language)}<input name="equipment"></label>
                <label class="field">${localeText("Equipment", language)}<input name="equipment_en"></label>
                <label class="field">${localeText("المستوى", language)}<select name="level"><option value="beginner">مبتدئ</option><option value="intermediate">متوسط</option><option value="advanced">متقدم</option></select></label>
                <label class="field">${localeText("نصائح", language)}<textarea name="tips"></textarea></label>
                <label class="field full">${localeText("تمارين بديلة", language)}<select name="alternatives" multiple>${exercises.exercises.map((exercise) =>
                  `<option value="${esc(exercise.id)}">${esc(localized(exercise, "name"))}</option>`).join("")}</select></label>
                <button class="button">${ar.save}</button>
              </form>
            </details>
            <details class="manual-entry external-import"><summary>${localeText("استيراد خارجي اختياري", language)}</summary>
              <form id="wger-catalog-form" class="catalog-search">
                <label class="field">${localeText("ابحث في مكتبة wger المفتوحة", language)}<input name="query" type="search" minlength="2" required></label>
                <button class="button secondary">${localeText("بحث واستيراد", language)}</button>
                <div id="wger-catalog-results" aria-live="polite"></div>
              </form>
            </details>
            <div class="library-grid" data-exercise-library>${exerciseCards(exercises.exercises) || `<div class="empty">${localeText("لا توجد تمارين", language)}</div>`}</div>`, "span-12")}
          </section>
          <section class="workspace-panel" role="tabpanel" data-tab-panel="library-foods" hidden>
            ${card("مكتبة الأطعمة", `<label class="field">${localeText("بحث في الأطعمة", language)}<input type="search" data-food-search placeholder="${localeText("بحث سريع...", language)}"></label>
              <details class="manual-entry"><summary>${localeText("إضافة طعام يدوي لكل ١٠٠ غ", language)}</summary>
                <form id="food-form" class="form-grid">
                  <label class="field">${localeText("اسم الطعام", language)}<input name="name" required></label>
                  <label class="field">${localeText("Food name", language)}<input name="name_en"></label>
                  <label class="field">${localeText("حجم الحصة", language)}<input name="serving_label" value="١٠٠ غرام" required></label>
                  <label class="field">${localeText("وزن الحصة (غ)", language)}<input name="serving_weight_g" type="number" min="1" value="100" required></label>
                  <label class="field">${localeText("السعرات الحرارية", language)}<input name="calories" type="number" min="0" step="0.1" required></label>
                  <label class="field">${localeText("البروتين (غ)", language)}<input name="protein" type="number" min="0" step="0.1" required></label>
                  <label class="field">${localeText("الكربوهيدرات (غ)", language)}<input name="carbs" type="number" min="0" step="0.1" required></label>
                  <label class="field">${localeText("الدهون (غ)", language)}<input name="fats" type="number" min="0" step="0.1" required></label>
                  <button class="button">${localeText("إضافة طعام", language)}</button>
                </form>
              </details>
              <details class="manual-entry external-import"><summary>${localeText("استيراد خارجي اختياري", language)}</summary>
                <form id="usda-catalog-form" class="catalog-search">
                  <label class="field">${localeText("ابحث في USDA FoodData Central", language)}<input name="query" type="search" minlength="2" required></label>
                  <button class="button secondary">${localeText("البحث عن طعام موثوق", language)}</button>
                  <div id="usda-catalog-results" aria-live="polite"></div>
                </form>
              </details>
              <div class="catalog-list food-catalog-grid" data-food-library>${foods.foods.map((food) => `
                <article class="catalog-item" data-food-row="${esc([localized(food, "name"), food.source].join(" ").toLocaleLowerCase())}">
                  <strong>${esc(localized(food, "name"))}</strong><span>${localeText(food.source, language)} · ${esc(food.serving_weight_g)} g ${localeText("الحصة", language)} · ${number(food.calories)} kcal / 100 g</span>
                </article>`).join("") || `<div class="empty">${localeText("لا توجد أطعمة", language)}</div>`}</div>`, "span-12")}
          </section>
        </div>
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="trainer-leave" hidden>${leavePanel}</section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="trainer-store" hidden>
        ${trainerStore(inventory.products)}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="trainer-attendance" hidden>
        ${hasFeature("staff_management") ? `
        ${card("تسجيل حضور الموظف عبر QR", `<p>${localeText(openAttendance
          ? "حالة الحضور: داخل الجيم" : "حالة الحضور: غير مسجل دخول", language)}</p>
          <button type="button" class="button" id="scan-qr">${localeText(openAttendance
            ? "مسح QR لتسجيل الخروج" : "مسح QR لتسجيل الدخول", language)}</button>
          <div id="member-checkin-result" aria-live="polite"></div>`, "span-6")}
        ${card("سجل حضوري", staffAttendanceTable(attendance.attendance), "span-12")}` : featureLock("staff_management")}
      </section>
    </div>
    <dialog class="camera-modal" id="camera-modal">
      <div class="drawer-header"><div><span class="eyebrow">${localeText("تسجيل الحضور", language)}</span>
        <h2>${localeText("امسح رمز الاستقبال", language)}</h2></div>
        <button id="stop-camera" type="button" class="button secondary small">${localeText("إغلاق", language)}</button></div>
      <div id="camera-wrap"><div id="camera-reader" class="camera"></div>
        <p class="hint">${localeText("وجّه الكاميرا إلى رمز الاستقبال", language)}</p></div>
      <button id="manual-qr" class="button secondary" type="button">${localeText("إدخال الرمز يدويًا", language)}</button>
    </dialog>
    <dialog class="member-drawer" id="trainer-member-drawer">
      <div class="drawer-header"><div><span class="eyebrow">${localeText("ملف المتدرب", language)}</span><h2 id="trainer-drawer-title"></h2></div>
        <button type="button" class="button secondary small" data-close-drawer aria-label="${localeText("إغلاق", language)}">×</button></div>
      <div id="trainer-drawer-content" class="drawer-content"></div>
      <div id="trainer-drawer-editor" class="drawer-editor"></div>
    </dialog>`;
}

async function renderMember() {
  if (!hasFeature("member_accounts")) return `<div class="span-12">${featureLock("member_accounts")}</div>`;
  const memberId = dashboard.member_id;
  const [workouts, nutrition, exercises, complaints, attendance, debts, products, referrals] = await Promise.all([
    api(`/api/members/${encodeURIComponent(memberId)}/workouts`),
    api(`/api/members/${encodeURIComponent(memberId)}/nutrition`),
    api("/api/exercises"),
    hasFeature("complaints") ? api("/api/complaints") : Promise.resolve({ complaints: [] }),
    hasFeature("qr_attendance") ? api("/api/checkins/mine") : Promise.resolve({ checkins: [] }),
    api(`/api/members/${encodeURIComponent(memberId)}/debts`),
    hasFeature("store_pos") ? api("/api/store/products") : Promise.resolve({ products: [] }),
    api("/api/referrals/mine")
  ]);
  const workoutContent = workouts.workouts.length ? workouts.workouts.map((plan) => `
    <article class="member-plan-card"><div class="member-plan-heading"><div><span class="eyebrow">${localeText("خطة التدريب", language)}</span>
      <h3>${esc(plan.title)}</h3></div><span class="badge">${plan.exercises.length} ${localeText("تمرين", language)}</span></div>
      ${plan.notes ? `<p>${esc(plan.notes)}</p>` : ""}
      ${plan.exercises.map((e) => {
        const doneSets = new Set(e.logs.map((log) => log.set_number));
        const nextSet = Array.from({ length: e.sets }, (_, index) => index + 1).find((set) => !doneSets.has(set));
        const progress = Math.round(doneSets.size / e.sets * 100);
        const repsInput = Number.parseInt(String(e.reps).replace(/[٠-٩]/g, (digit) =>
          String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))), 10) || 8;
        const setHistory = e.completed_logs.slice(0, 5).map((log) =>
          `<li>${formatDate(log.session_date)} · ${localeText("الجولة", language)} ${log.set_number} ·
            ${number(log.reps_completed)} ${localeText("تكرار", language)} · ${number(log.weight)} ${localeText("كغ", language)}</li>`
        ).join("");
        return `        <div class="exercise-card workout-exercise" data-workout-day="${esc(e.day_label)}">
          <img class="exercise-visual compact" src="/assets/male-athlete.svg" alt="${localeText("رسم توضيحي لرياضي رجل", language)}">
          <div class="exercise-details"><strong>${esc(localeText(e.day_label, language))} · ${esc(localized(e, "name"))}</strong>
          <p class="hint">${esc(localized(e, "muscle_group"))}${e.equipment ? ` · ${esc(localized(e, "equipment"))}` : ""} · ${e.sets} ${localeText("جولات", language)} × ${esc(e.reps)} · ${e.rest_seconds} ${localeText("ثانية راحة", language)}</p>
          <progress class="set-progress" max="100" value="${progress}" aria-label="${progress}%"></progress>
          <p>${e.target_weight === null ? "" : `${localeText("الوزن المستهدف", language)} ${e.target_weight} ${localeText("كغ", language)}`}</p>
          <p class="hint">${esc(localized(e, "instructions"))} ${esc(e.notes)}</p>
          ${e.alternatives.length ? `<p>${localeText("بدائل:", language)} ${e.alternatives.map((alternative) => `<span title="${esc(localized(alternative, "instructions"))}">${esc(localized(alternative, "name"))}</span>`).join("، ")}</p>` : ""}
          <p>${doneSets.size}/${e.sets} ${localeText("جولات مكتملة", language)}</p>
          ${setHistory ? `<details class="workout-history"><summary>${localeText("سجل التمرين", language)}</summary><ul>${setHistory}</ul></details>` : ""}
          ${nextSet ? `<div class="set-row"><span>${localeText("الجولة", language)} ${nextSet}</span>
            <label>${localeText("التكرارات المنجزة", language)}<input type="number" min="1" value="${repsInput}" data-reps-done="${esc(e.id)}"></label>
            <label>${localeText("الوزن المستخدم", language)}<input type="number" min="0" step="0.5" value="${e.target_weight ?? 0}" data-weight-done="${esc(e.id)}"></label>
            <button class="button small" data-log-exercise="${esc(e.id)}" data-plan="${esc(plan.id)}"
              data-set="${nextSet}" data-rest="${e.rest_seconds}">✓ ${localeText("تسجيل الجولة", language)}</button></div>` : `<span class="badge">${localeText("اكتملت جولات اليوم", language)}</span>`}
          </div></div>`;
      }).join("")}</article>`).join("") :
    `<div class="empty">${localeText("لم تتم إضافة خطة تدريب بعد", language)}</div>`;
  const workoutDays = [...new Set(workouts.workouts.flatMap((plan) => plan.exercises.map((exercise) => exercise.day_label)))];
  const workoutDayPicker = workoutDays.length > 1 ? `<label class="field">${localeText("يوم التدريب", language)}
    <select id="workout-day-picker">${workoutDays.map((day) => `<option value="${esc(day)}">${esc(localeText(day, language))}</option>`).join("")}
    <option value="all">${localeText("كل الأيام", language)}</option></select></label>` : "";
  const nutritionContent = nutrition.nutrition_plans.length ? nutrition.nutrition_plans.map((plan) => `
    <article class="member-plan-card"><div class="member-plan-heading"><div><span class="eyebrow">${localeText("خطة التغذية", language)}</span>
      <h3>${esc(plan.title)}</h3></div></div>${plan.content ? `<p>${esc(plan.content)}</p>` : ""}
      ${plan.meals.map((meal) => `<div class="meal-card member-meal-card"><strong>${esc(meal.title)}</strong>
        ${meal.items.map((item) => `<p>${esc(localized(item, "food_name"))} · ${item.quantity_g ?? item.quantity * item.serving_weight_g} ${item.quantity_g !== null ? "g" : esc(item.serving_label)}
          ${item.alternative_food_id ? `· ${localeText("بديل:", language)} ${esc(localized(item, "alternative_food_name"))}` : ""}</p>
          ${item.alternative_totals ? `<div class="alternative-macros"><span>${localeText("مغذيات البديل", language)}</span>${macroGrid(item.alternative_totals)}</div>` : ""}`).join("")}
        ${macroGrid(meal.totals)}</div>`).join("")}
      <h3>${localeText("الإجمالي اليومي", language)}</h3>${macroGrid(plan.daily_totals)}
      ${macroProgress(plan.daily_totals, plan.daily_targets)}</article>`).join("") :
    `<div class="empty">${localeText("لم تتم إضافة خطة تغذية بعد", language)}</div>`;
  const attendanceContent = attendanceRows(attendance.checkins);
  const memberDebts = debts.debts.filter((debt) =>
    debt.remaining_amount > 0 || debt.payment_requests.length > 0);
  const debtContent = memberDebts.length ? memberDebts.map((debt) => `
    <article class="debt-card"><div class="member-plan-heading"><strong>${localeText(debt.source_type === "store" ? "طلب متجر" : "اشتراك", language)}</strong>
      <span class="badge ${debt.status === "overdue" ? "off" : ""}">${localeText(debt.status, language)}</span></div>
      <p>${localeText("المتبقي", language)}: <strong>${money(debt.remaining_amount)}</strong> ·
        ${localeText("موعد الاستحقاق", language)}: ${formatDate(debt.due_date)}</p>
      ${debt.payments.map((payment) => `<small>${money(payment.amount)} · ${formatDate(payment.paid_at.slice(0, 10))}</small>`).join("<br>")}
      ${debt.remaining_amount > 0 ? `<form class="payment-request-form" data-payment-request="${esc(debt.id)}">
        <div class="form-grid">
          <label class="field">${localeText("المبلغ المطلوب", language)}<input name="amount" type="number" min="0.01"
            max="${debt.remaining_amount}" step="0.01" required></label>
          <label class="field">${localeText("طريقة الدفع", language)}<select name="payment_method" required>
            ${["vodafone_cash", "instapay", "cash", "other"].map((method) =>
              `<option value="${method}">${localeText(method, language)}</option>`).join("")}</select></label>
          <label class="field">${localeText("مرجع التحويل", language)}<input name="transfer_reference" maxlength="200"></label>
          <label class="field">${localeText("صورة إيصال التحويل (اختياري)", language)}
            <input name="receipt" type="file" accept="image/png,image/jpeg,image/webp"></label>
        </div>
        <button type="submit" class="button small">${localeText("إرسال طلب الدفع", language)}</button></form>` : ""}
      ${paymentRequestCards(debt.payment_requests.map((request) => ({
        ...request, source_type: debt.source_type, due_date: debt.due_date,
        remaining_amount: debt.remaining_amount
      })))}
    </article>`).join("") : `<div class="empty">${localeText("لا توجد مبالغ مستحقة", language)}</div>`;
  const storeContent = products.products.length ? `
    <form id="member-store-form">
      <div id="member-store-lines">${memberStoreLine(products.products)}</div>
      <div class="actions"><button type="button" class="button secondary small" data-add-member-store-line>${localeText("إضافة منتج للسلة", language)}</button>
        <button class="button">${localeText("إرسال الطلب", language)}</button></div>
      <div class="form-grid"><label class="field">${localeText("المبلغ المدفوع", language)} (${localeText("اختياري", language)})
        <input name="paid_amount" type="number" min="0" step="0.01"></label>
        <label class="field">${localeText("موعد استحقاق المتبقي", language)}<input name="due_date" type="date"></label></div>
      <label class="template-save-toggle"><input type="checkbox" name="apply_referral_credit" value="true">
        ${localeText("استخدام رصيد الإحالة المتاح", language)}</label>
    </form>` : `<div class="empty">${localeText("لا توجد منتجات متاحة", language)}</div>`;
  const referralBalance = referrals.balance.reduce((total, item) => total + Number(item.balance || 0), 0);
  return `
    <section class="member-hero span-12">
      <article class="hero-metric occupancy-metric"><span class="hero-label">${localeText("إشغال النادي الآن", language)}</span>
        <strong id="member-occupancy">${dashboard.occupancy || 0}</strong><small>${localeText("خلال آخر ٩٠ دقيقة", language)}</small></article>
      <article class="hero-metric subscription-metric"><span class="hero-label">${localeText("حالة الاشتراك", language)}</span>
        <strong>${esc(dashboard.subscription?.plan_name || localeText("لا يوجد اشتراك", language))}</strong>
        <small>${localeText("الانتهاء:", language)} ${formatDate(dashboard.subscription?.end_date)} · ${sessionSummary(dashboard.subscription)}</small>
        <span class="badge ${dashboard.subscription?.active ? "" : "off"}">${dashboard.subscription?.active ? localeText("نشط", language) : localeText("منتهي", language)}</span></article>
      ${hasFeature("qr_attendance") ? `<button id="scan-qr" class="button scan-hero-button" type="button"><span class="scan-icon">▦</span>${localeText("مسح رمز الاستقبال", language)}</button>` :
        featureLock("qr_attendance")}
      <div id="member-checkin-result" class="hero-checkin-result" aria-live="polite"></div>
    </section>
    <div class="span-12 workspace member-workspace" data-tab-root="member">
      <nav class="workspace-tabs" role="tablist" aria-label="${localeText("مساحة المتدرب", language)}">
        <button type="button" class="workspace-tab active" role="tab" aria-selected="true" data-tab="member-workout">${localeText("تمرين اليوم", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="member-nutrition">${localeText("نظامي الغذائي", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="member-store">${localeText("المتجر", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="member-debts">${localeText("الديون والإحالات", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="member-support">${localeText("الحضور والشكاوى", language)}</button>
      </nav>
      <section class="workspace-panel active" role="tabpanel" data-tab-panel="member-workout">
        ${card("خطة التدريب", `${workoutDayPicker}<div class="active-workout">${workoutContent}</div>`, "span-12")}
        ${card("مكتبة التمارين", `<label class="field">${localeText("بحث في التمارين", language)}<input type="search" data-exercise-search placeholder="${localeText("بحث سريع...", language)}"></label>
          <div class="member-exercise-library">${exerciseCards(exercises.exercises) || `<div class="empty">${localeText("لا توجد تمارين", language)}</div>`}</div>`, "span-12")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="member-nutrition" hidden>
        ${card("خطة التغذية", nutritionContent, "span-12")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="member-store" hidden>
        ${hasFeature("store_pos") ? card("متجر النادي", storeContent, "span-12") : featureLock("store_pos")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="member-debts" hidden>
        ${card("الديون ومواعيد السداد", debtContent, "span-8")}
        ${card("رصيد الإحالة", `<strong class="stat-value">${money(referralBalance)}</strong>
          <p>${localeText("يُستخدم الرصيد عند تجديد الاشتراك أو طلب منتجات المتجر وفق إعدادات النادي.", language)}</p>`, "span-4")}
      </section>
      <section class="workspace-panel" role="tabpanel" data-tab-panel="member-support" hidden>
        ${hasFeature("qr_attendance") ? card("سجل الحضور", `<div class="attendance-list">${attendanceContent}</div>`, "span-6") :
          featureLock("qr_attendance")}
        ${hasFeature("complaints") ? card("إرسال شكوى", `<form id="complaint-form"><label class="field">${localeText("تفاصيل الشكوى", language)}<textarea name="message" required></textarea></label>
          <button class="button">${ar.save}</button></form>
          <div class="complaint-list">${complaints.complaints.map((complaint) => `<article class="complaint">
            <strong>${ar.complaintStatuses[complaint.status] || localeText("مفتوحة", language)}</strong>
            <p>${esc(complaint.message)}</p>${complaint.response ? `<p>${esc(complaint.response)}</p>` : ""}</article>`).join("") ||
            `<div class="empty">${localeText("لا توجد شكاوى", language)}</div>`}</div>`, "span-6") : featureLock("complaints")}
      </section>
    </div>
    <div id="rest-timer" class="rest-timer-bar hidden" role="timer" aria-live="polite"></div>
    <dialog class="camera-modal" id="camera-modal">
      <div class="drawer-header"><div><span class="eyebrow">${localeText("تسجيل الحضور", language)}</span><h2>${localeText("امسح رمز الاستقبال", language)}</h2></div>
        <button id="stop-camera" type="button" class="button secondary small" aria-label="${localeText("إغلاق", language)}">×</button></div>
      <div id="camera-wrap"><div id="camera-reader" class="camera"></div>
        <p class="hint">${localeText("وجّه الكاميرا إلى رمز الاستقبال", language)}</p></div>
      <p class="hint">${localeText("يتطلب استخدام الكاميرا اتصال HTTPS ومنح المتصفح صلاحية الوصول للكاميرا.", language)}</p>
      <button id="manual-qr" class="button secondary" type="button">${localeText("إدخال الرمز يدويًا", language)}</button>
    </dialog>`;
}

async function renderAdmin() {
  const financeMonth = localStorage.getItem("finance_month") || new Date().toISOString().slice(0, 7);
  const [result, platformPlanResult, settings, financeSummary, financeRules, financeTransactions] = await Promise.all([
    api("/api/admin/gyms"), api("/api/admin/platform-plans"), api("/api/admin/settings"),
    api(`/api/admin/platform-finance/summary?month=${financeMonth}`),
    api("/api/admin/platform-finance/split-rules"),
    api("/api/admin/platform-finance/transactions")
  ]);
  const gyms = result.gyms;
  const platformPlans = platformPlanResult.plans;
  const gymTable = table(gyms, ["الجيم", "هاتف المالك", "الخطة", "الأعضاء / الحد", "التجديد", "الحالة", "الإجراء"],
    (gym) => {
      const quotaLimit = gym.platform_plan_id ? gym.max_active_members ?? 0 : gym.max_members;
      const quotaPercent = quotaLimit ? Math.min(1, gym.active_member_count / quotaLimit) : 1;
      const atRisk = quotaPercent >= 0.9 || gym.renewal_days <= 30;
      return `<tr class="${atRisk ? "at-risk" : ""}" data-gym-row="${esc(`${gym.name} ${gym.status} ${gym.billing_cycle}`.toLocaleLowerCase())}">
      <td><strong>${esc(gym.name)}</strong><small class="table-subtitle">${esc(gym.id)}</small></td>
      <td>${gym.owner_phone ? `<a href="tel:${esc(gym.owner_phone)}">${esc(gym.owner_phone)}</a><small class="table-subtitle"><a target="_blank" rel="noopener noreferrer" href="https://wa.me/${esc(gym.owner_phone.replace(/\D/g, "").replace(/^0/, "20"))}">${localeText("واتساب", language)}</a></small>` : "—"}</td>
      <td><span class="badge">${esc(gym.platform_plan_name || localeText(gym.billing_cycle, language))}</span><small class="table-subtitle">${money(gym.subscription_price)} / ${localeText(gym.billing_cycle, language)}</small></td>
      <td><div class="quota-label"><strong>${number(gym.active_member_count)} / ${quotaLimit || "—"}</strong><span>${Math.round(quotaPercent * 100)}%</span></div>
        <div class="quota-track"><i class="${quotaPercent >= 0.9 ? "warning" : ""}" style="width:${Math.round(quotaPercent * 100)}%"></i></div></td>
      <td>${formatDate(gym.renewal_date)}${gym.renewal_days <= 30 ? `<small class="table-subtitle badge off">${localeText("قرب موعد التجديد", language)} · ${number(Math.max(gym.renewal_days, 0))} ${localeText("يوم", language)}</small>` : ""}</td>
      <td><span class="badge ${gym.status === "active" ? "" : "off"}">${localeText(gym.status === "active" ? "نشط" : "موقوف", language)}</span>
        ${gym.signup_order_status ? `<small class="table-subtitle">${localeText(gym.signup_order_status, language)}</small>` : ""}</td>
      <td><div class="actions"><button class="button small secondary" data-gym-edit="${esc(gym.id)}"
        data-name="${esc(gym.name)}" data-cycle="${esc(gym.billing_cycle)}" data-start="${esc(gym.subscription_start)}"
        data-renewal="${esc(gym.renewal_date)}" data-price="${gym.subscription_price}" data-quota="${gym.max_members}"
        data-platform-plan="${esc(gym.platform_plan_id || "")}">تعديل الاشتراك</button>
      <button class="button small ${gym.status === "active" ? "danger" : ""}" data-gym-status="${esc(gym.id)}" data-status="${gym.status === "active" ? "suspended" : "active"}">${localeText(gym.status === "active" ? "إيقاف" : "تفعيل", language)}</button>
      <button class="button small danger" data-gym-delete="${esc(gym.id)}" data-gym-name="${esc(gym.name)}">${localeText("حذف الجيم", language)}</button></div></td></tr>`;
    });
  const riskGyms = gyms.filter((gym) => {
    const limit = gym.platform_plan_id ? gym.max_active_members ?? 0 : gym.max_members;
    return gym.renewal_days <= 30 || (!limit || gym.active_member_count / limit >= 0.9);
  });
  const stats = dashboard.stats || {};
  const financeRecipients = financeSummary.recipients || [];
  const financeRuleSum = financeRules.active_percentage_sum || 0;
  currentFinanceRules = financeRules.rules || [];
  return `
    <div class="span-12 workspace admin-workspace" data-tab-root="admin-workspace">
      <nav class="workspace-tabs" role="tablist" aria-label="مساحة مدير المنصة">
        <button class="workspace-tab active" role="tab" aria-selected="true" data-tab="admin-overview">نظرة عامة</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="admin-gyms">الجيمات والحصص</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="admin-create">إنشاء جيم</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="admin-plans">خطط المنصة</button>
        <button class="workspace-tab" role="tab" aria-selected="false" data-tab="admin-finance">التمويل والتوزيع</button>
      </nav>
      <section class="workspace-panel active admin-panel" role="tabpanel" data-tab-panel="admin-overview">
        <div class="grid admin-kpis">
          ${stat("إجمالي الجيمات", number(stats.gyms))}${stat("الجيمات النشطة", number(stats.active_gyms))}
          ${stat("الجيمات الموقوفة", number(stats.suspended_gyms))}${stat("تجديد خلال ٣٠ يومًا", number(stats.expiring_gyms))}
          ${stat("قرب حد الأعضاء", number(stats.gyms_near_quota))}
          ${stat("إجمالي إيراد الخطط", money(stats.total_plan_revenue))}
          ${stat("إيراد الخطط الشهري المكافئ", money(stats.monthly_plan_revenue))}
        </div>
        ${card("تنبيهات تحتاج متابعة", table(riskGyms, ["الجيم", "السبب", "التجديد", "الاستخدام"], (gym) => {
          const limit = gym.platform_plan_id ? gym.max_active_members ?? 0 : gym.max_members;
          const quotaPercent = limit ? Math.round(gym.active_member_count / limit * 100) : 100;
          const reason = gym.renewal_days <= 30 ? "تجديد قريب" : "اقتراب من حد الأعضاء";
          return `<tr><td>${esc(gym.name)}</td><td>${localeText(reason, language)}</td><td>${formatDate(gym.renewal_date)}</td>
            <td>${number(gym.active_member_count)} / ${limit || "—"} (${quotaPercent}%)</td></tr>`;
        }), "span-12")}
      </section>
      <section class="workspace-panel admin-panel" role="tabpanel" data-tab-panel="admin-gyms" hidden>
        ${card("الجيمات والحصص", `<label class="field admin-search">${localeText("بحث في الجيمات", language)}
          <input type="search" data-admin-gym-search placeholder="${localeText("بحث سريع...", language)}"></label>${gymTable}`, "span-12")}
      </section>
      <section class="workspace-panel admin-panel" role="tabpanel" data-tab-panel="admin-create" hidden>
        ${card("إنشاء مساحة عمل جديدة", `<p class="muted">${localeText("أكمل إعداد الجيم وحساب المالك وخطة المنصة.", language)}</p>
          <form id="gym-form" class="guided-form">
            <fieldset><legend><span>01</span> بيانات الجيم</legend><div class="form-grid">
              <label class="field">${localeText("اسم الجيم", language)}<input name="name" required></label>
              <label class="field">${localeText("الحد الأقصى للمتدربين", language)}<input name="max_members" type="number" min="1" value="100" required></label>
              <label class="field">${localeText("خطة المنصة", language)}<select name="platform_plan_id">
                <option value="">${localeText("خطة مخصصة", language)}</option>${platformPlans.filter((plan) => plan.status === "active")
                  .map((plan) => `<option value="${esc(plan.id)}">${esc(plan.name)} · ${money(plan.price)}</option>`).join("")}</select></label>
            </div></fieldset>
            <fieldset><legend><span>02</span> حساب المالك الأول</legend><div class="form-grid">
              <label class="field">${localeText("اسم صاحب الجيم", language)}<input name="owner_name" required></label>
              <label class="field">${localeText("اسم المستخدم", language)}<input name="owner_username" required></label>
              <label class="field">${localeText("كلمة مرور صاحب الجيم", language)}<input name="owner_password" type="password" minlength="8" required></label>
            </div></fieldset>
            <fieldset><legend><span>03</span> خطة المنصة</legend><div class="form-grid">
              <label class="field">${localeText("دورة الفوترة", language)}<select name="billing_cycle"><option value="monthly">${localeText("شهري", language)}</option><option value="annual">${localeText("سنوي", language)}</option></select></label>
              <label class="field">${localeText("سعر الاشتراك", language)}<input name="subscription_price" type="number" min="0" value="0" step="0.01"></label>
            </div></fieldset>
            <button class="button">${localeText("إنشاء الجيم وحساب المالك", language)}</button>
          </form>`, "span-12")}
      </section>
      <dialog class="app-dialog gym-edit-dialog" id="gym-edit-dialog">
        <button type="button" class="dialog-close" data-close-dialog aria-label="إغلاق">×</button>
        <span class="eyebrow">${localeText("إدارة المنصة", language)}</span><h2>${localeText("تعديل خطة الجيم", language)}</h2>
        <form id="gym-edit-form" class="form-grid">
          <input type="hidden" name="id">
          <label class="field">${localeText("اسم الجيم", language)}<input name="name" required></label>
          <label class="field">${localeText("دورة الفوترة", language)}<select name="billing_cycle"><option value="monthly">${localeText("شهري", language)}</option><option value="annual">${localeText("سنوي", language)}</option></select></label>
          <label class="field">${localeText("تاريخ البداية", language)}<input name="subscription_start" type="date" required></label>
          <label class="field">${localeText("تاريخ التجديد / الانتهاء", language)}<input name="renewal_date" type="date" required></label>
          <label class="field">${localeText("سعر الاشتراك", language)}<input name="subscription_price" type="number" min="0" step="0.01" required></label>
          <label class="field">${localeText("الحد الأقصى للمتدربين", language)}<input name="max_members" type="number" min="1" required></label>
          <label class="field">${localeText("خطة المنصة", language)}<select name="platform_plan_id">
            <option value="">${localeText("خطة مخصصة", language)}</option>${platformPlans.map((plan) =>
              `<option value="${esc(plan.id)}">${esc(plan.name)} · ${money(plan.price)}</option>`).join("")}</select></label>
          <div class="field full actions"><button class="button">${localeText("حفظ التعديلات", language)}</button>
            <button class="button secondary" type="button" data-close-dialog>${localeText("إلغاء", language)}</button></div>
        </form>
      </dialog>
      <section class="workspace-panel admin-panel" role="tabpanel" data-tab-panel="admin-plans" hidden>
        <div class="grid">
          ${card("إعدادات التجربة والتواصل", `<form id="platform-settings-form" class="form-grid">
            <label class="field">${localeText("مدة التجربة بالأيام", language)}<input type="number" name="trial_days" min="1" value="${settings.trial_days}" required></label>
            <label class="template-save-toggle"><input type="checkbox" name="trial_unlocks_all" value="true"
              ${settings.trial_unlocks_all ? "checked" : ""}>${localeText("التجربة تفتح جميع المزايا", language)}</label>
            <label class="field">${localeText("رقم واتساب الافتراضي", language)}<input name="whatsapp_contact" value="${esc(settings.whatsapp_contact)}" required></label>
            <label class="field">${localeText("رابط ماسنجر الاحتياطي", language)}<input type="url" name="messenger_fallback_url"
              value="${esc(settings.messenger_fallback_url)}"></label>
            <label class="field">${localeText("قالب رسالة واتساب", language)}<textarea name="whatsapp_message_template">${esc(settings.whatsapp_message_template || "")}</textarea></label>
            <label class="template-save-toggle"><input type="checkbox" name="show_wep_solution_contact"
              ${settings.show_wep_solution_contact ? "checked" : ""}>${localeText("عرض معلومات wep solution في التنبيهات", language)}</label>
            <button class="button">${localeText("حفظ الإعدادات", language)}</button></form>`, "span-6")}
          ${card("إضافة / تعديل خطة المنصة", `<form id="platform-plan-form" class="form-grid">
            <input type="hidden" name="id">
            <label class="field">${localeText("اسم الخطة", language)}<input name="name" required></label>
            <label class="field">${localeText("الاسم بالعربية", language)}<input name="name_ar"></label>
            <label class="field">${localeText("الاسم بالإنجليزية", language)}<input name="name_en"></label>
            <label class="field">${localeText("السعر الأساسي", language)}<input type="number" name="price" min="0" step="0.01" value="0" required></label>
            <label class="field">${localeText("سعر العرض أو الخصم", language)}<input type="number" name="offer_price" min="0" step="0.01" value="" placeholder="${esc(localeText("اتركه فارغًا لإلغاء العرض", language))}"></label>
            <label class="field">${localeText("دورة الفوترة", language)}<select name="billing_cycle">
              <option value="monthly">${localeText("شهري", language)}</option><option value="annual">${localeText("سنوي", language)}</option></select></label>
            <label class="field">${localeText("المدة بالأيام", language)}<input type="number" name="duration_days" min="1" value="30" required></label>
            <label class="field">${localeText("حد الأعضاء النشطين (0 بلا حسابات أعضاء)", language)}
              <input type="number" name="max_active_members" min="0" value="0"></label>
            <label class="template-save-toggle"><input type="checkbox" name="is_trial" value="true">${localeText("خطة تجريبية / مجانية", language)}</label>
            <label class="template-save-toggle"><input type="checkbox" name="featured" value="true">${localeText("خطة مميزة", language)}</label>
            <label class="field">${localeText("ترتيب الخطة", language)}<input type="number" name="sort_order" min="0" value="0"></label>
            <label class="field">${localeText("تطبيق التغييرات", language)}<select name="apply_to">
              <option value="new">${localeText("الجيمات الجديدة فقط", language)}</option>
              <option value="existing">${localeText("الجيمات الموجودة على الخطة", language)}</option></select></label>
            <p class="hint full plan-apply-hint">${localeText("اختر النطاق بوضوح: الجيمات الجديدة فقط افتراضيًا، أو الجيمات الموجودة على هذه الخطة بعد التأكيد.", language)}</p>
            <label class="template-save-toggle"><input type="checkbox" name="confirm_existing">${localeText("تأكيد تطبيق التغييرات على الجيمات الموجودة", language)}</label>
            <fieldset class="feature-checks"><legend>${localeText("مزايا الخطة", language)}</legend>
              ${Object.entries(featureLabels).map(([key, label]) => `<label class="template-save-toggle">
                <input type="checkbox" name="feature_${key}" value="true">${localeText(label, language)}</label>`).join("")}</fieldset>
            <button class="button">${localeText("حفظ الخطة", language)}</button>
            <button type="button" class="button secondary" data-platform-plan-reset>${localeText("إلغاء التعديل", language)}</button>
          </form>`, "span-6")}
          ${card("خطط المنصة", `<div id="plan-reorder-status" class="plan-reorder-status" role="status" aria-live="polite"></div>
            ${table(platformPlans, ["الخطة", "السعر", "المدة", "الحالة", "الإجراء"],
            (plan) => {
              const recordsEnabled = plan.features.member_records_and_billing || plan.features.payroll_leaves_advances_deductions;
              const portalsEnabled = plan.features.trainer_accounts || plan.features.member_accounts;
              return `<tr data-platform-plan-row="${esc(plan.id)}"><td><strong>${esc(plan.name)}</strong>${plan.is_trial ? ` · ${localeText("تجربة مجانية", language)}` : ""}
                <div class="plan-capability-chips">
                  <span class="plan-chip ${recordsEnabled ? "" : "off"}">${localeText("السجلات والرواتب", language)}</span>
                  <span class="plan-chip ${portalsEnabled ? "" : "off"}">${localeText("بوابات المدرب والعضو", language)}</span>
                  <span class="plan-chip">${localeText("حصة الأعضاء النشطين", language)}: ${plan.max_active_members === null ? localeText("غير محدود", language) : number(plan.max_active_members)}</span>
                </div></td>
              <td>${activePlanOffer(plan) === null ? money(plan.price) : `<span class="plan-original-price">${money(plan.price)}</span> ${money(activePlanOffer(plan))} · ${esc(localeText("عرض خاص", language))}`} / ${localeText(plan.billing_cycle, language)}</td>
              <td>${number(plan.duration_days)} ${localeText("يوم", language)}</td>
              <td>${localeText(plan.status, language)}</td>
              <td><div class="plan-actions">
                <button type="button" class="button small secondary" data-platform-plan-edit="${esc(plan.id)}"
                  data-plan="${esc(JSON.stringify(plan))}">${localeText("تعديل", language)}</button>
                <button type="button" class="button small danger" data-platform-plan-delete="${esc(plan.id)}">${localeText("حذف", language)}</button>
                <button type="button" class="button small plan-move" data-plan-move="up" data-plan-id="${esc(plan.id)}"
                  aria-label="${localeText("نقل الخطة إلى أعلى", language)}">${localeText("للأعلى", language)}</button>
                <button type="button" class="button small plan-move" data-plan-move="down" data-plan-id="${esc(plan.id)}"
                  aria-label="${localeText("نقل الخطة إلى أسفل", language)}">${localeText("للأسفل", language)}</button>
              </div></td></tr>`;
            })}`, "span-12")}
        </div>
      </section>
      <section class="workspace-panel admin-panel" role="tabpanel" data-tab-panel="admin-finance" hidden>
        <div class="grid finance-kpis">
          ${stat("إجمالي التدفقات", money(financeSummary.gross_inflows))}
          ${stat("عمولات مستحقة", money(financeSummary.accrued_commissions))}
          ${stat("المصروفات", money(financeSummary.expenses))}
          ${stat("صافي التجميع", money(financeSummary.net_pool))}
          ${stat("دفعات معلقة", money(financeRecipients.reduce((sum, r) => sum + (r.remaining || 0), 0)))}
        </div>
        ${financeSummary.deficit ? `<div class="notice error span-12">تنبيه: المصروفات تتجاوز المتبقي بعد العمولة، وصافي التجميع مقفل عند صفر.</div>` : ""}
        <div class="grid finance-grid">
          ${card("إضافة دخل منصة", `<form id="finance-income-form" class="form-grid finance-income-form">
            <label class="field">الفئة<input name="category" required placeholder="اشتراك جيم / تجديد / دخل يدوي"></label>
            <label class="field">المبلغ الإجمالي<input name="gross_amount" type="number" min="0" step="0.01" required></label>
            <label class="field">نسبة عمولة المبيعات %<input name="commission_rate" type="number" min="0" max="100" step="0.01" value="0"></label>
            <label class="field">اسم مندوب المبيعات<input name="commission_recipient_name"></label>
            <label class="field">معرف المندوب<input name="commission_recipient_id"></label>
            <label class="field">الجيم المرتبط<select name="gym_id"><option value="">غير مرتبط</option>${gyms.map((g) =>
              `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("")}</select></label>
            <label class="field">التاريخ<input name="occurred_at" type="date" value="${financeMonth}-01" required></label>
            <label class="field full">ملاحظات<textarea name="notes" rows="2"></textarea></label>
            <div class="notice finance-preview" id="finance-waterfall-preview">Gross — Commission — Remaining — Split</div>
            <button class="button finance-submit">حفظ الدخل</button>
          </form>`, "span-6")}
          ${card("إضافة مصروف منصة", `<form id="finance-expense-form" class="form-grid">
            <label class="field">الفئة<input name="category" required placeholder="Railway / Domains / AI / Salaries"></label>
            <label class="field">المبلغ<input name="gross_amount" type="number" min="0" step="0.01" required></label>
            <label class="field">التاريخ<input name="occurred_at" type="date" value="${financeMonth}-01" required></label>
            <label class="field full">ملاحظات<input name="notes"></label>
            <button class="button">حفظ المصروف</button>
          </form>`, "span-6")}
          ${card("قواعد التوزيع", `<form id="finance-rule-form" class="form-grid">
            <label class="field">الاسم<input name="label" required></label>
            <label class="field">اسم المستحق<input name="recipient_name" required></label>
            <label class="field">النوع<select name="recipient_type"><option value="partner">شريك</option><option value="staff">موظف</option><option value="reinvestment">إعادة استثمار</option><option value="reserve">احتياطي</option><option value="custom">مخصص</option></select></label>
            <label class="field">النسبة %<input name="percentage" type="number" min="0" max="100" step="0.01" required></label>
            <button class="button">إضافة قاعدة</button></form>
            <p class="notice ${Math.abs(financeRuleSum - 100) < 0.000001 ? "" : "error"}" role="status" aria-live="polite">مجموع النسب النشطة: ${number(financeRuleSum)}%</p>
            ${table(financeRules.rules || [], ["القاعدة", "المستحق", "النوع", "النسبة", "نشطة"], (r) =>
              `<tr><td>${esc(r.label)}</td><td>${esc(r.recipient_name)}</td><td>${esc(r.recipient_type)}</td><td>${number(r.percentage)}%</td><td>${r.is_active ? "نعم" : "لا"}</td></tr>`)}`
            , "span-6")}
          ${card("كشف وتسوية الشهر", `<div class="form-grid">
            <label class="field">الشهر<input id="finance-month" type="month" value="${financeMonth}"></label>
            <a class="button secondary" href="/api/admin/platform-finance/export.csv?month=${financeMonth}">تصدير المعاملات CSV</a>
            <a class="button secondary" href="/api/admin/platform-finance/export.csv?month=${financeMonth}&statement=1">تصدير كشف الشهر CSV</a>
            <button type="button" class="button" data-finance-pay-all>دفع كل المستحقات المتبقية</button>
          </div>
          ${financeSummary.warning ? `<p class="notice error">${esc(financeSummary.warning)}</p>` : ""}
          ${table(financeRecipients, ["المستحق", "النوع", "مستحق", "مدفوع", "متبقي"], (r) =>
            `<tr><td>${esc(r.recipient_name)}</td><td>${esc(r.recipient_type)}</td><td>${money(r.owed)}</td><td>${money(r.paid)}</td>
            <td>${money(r.remaining)} ${r.remaining > 0 ? `<button type="button" class="button small" data-finance-pay data-type="${esc(r.recipient_type)}" data-name="${esc(r.recipient_name)}" data-amount="${r.remaining}">دفع</button>` : ""}</td></tr>`)}
          <p class="hint">السجل: ${financeTransactions.transactions.length} معاملة منصة.</p>`, "span-6")}
        </div>
      </section>
    </div>`;
}

function receiptMarkup(receipt) {
    const isSale = receipt.type === "store";
    const details = isSale ? receipt.sale : receipt;
    const lines = isSale ? details.items.map((item) =>
      `<tr><td>${esc(localized(item, "name"))}</td><td>${number(item.quantity)}</td><td>${money(item.unit_price)}</td><td>${money(item.line_total)}</td></tr>`).join("") :
      `<tr><td>${esc(details.subscription?.plan_name || localeText("اشتراك", language))}</td><td>1</td><td>${money(details.payment?.amount)}</td><td>${money(details.payment?.amount)}</td></tr>`;
    const total = isSale ? details.total : details.payment?.amount;
    const date = isSale && details.created_at ?
      new Date(details.created_at.replace(" ", "T") + "Z").toLocaleString(language === "ar" ? "ar-EG" : "en-GB") :
      new Date().toLocaleString(language === "ar" ? "ar-EG" : "en-GB");
    return `<section class="receipt-paper"><span class="eyebrow">${localeText("ملخص الدفع", language)}</span>
      <h2>${isSale ? localeText("إيصال بيع المتجر", language) : localeText("إيصال تجديد الاشتراك", language)}</h2>
      <p>${esc(isSale ? details.member_name || details.buyer_staff_name ||
        localeText("عميل مباشر", language) : details.member_name || "")}</p>
      <small>${esc(date)}</small>
      <div class="table-wrap"><table><thead><tr><th>${localeText("البند", language)}</th><th>${localeText("الكمية", language)}</th>
        <th>${localeText("السعر", language)}</th><th>${localeText("الإجمالي", language)}</th></tr></thead><tbody>${lines}</tbody></table></div>
      ${isSale && details.discount_amount ? `<div class="receipt-total"><span>${localeText("الإجمالي قبل الخصم", language)}</span>
        <strong>${money(details.subtotal)}</strong></div><div class="receipt-total"><span>${localeText("الخصم", language)}</span>
        <strong>−${money(details.discount_amount)}</strong></div>` : ""}
      <div class="receipt-total"><span>${localeText("الإجمالي", language)}</span><strong>${money(total)}</strong></div>
      <p class="hint">${localeText("طريقة الدفع", language)}: ${localeText(isSale ? details.payment_method : "cash", language)}</p>
    </section>`;
}

async function renderDashboard() {
  clearInterval(pollTimer);
  clearInterval(restTimer);
  for (const objectUrl of paymentReceiptObjectUrls) URL.revokeObjectURL(objectUrl);
  paymentReceiptObjectUrls.length = 0;
  dashboard = await api("/api/dashboard");
  currentRenewal = dashboard.renewal || currentRenewal;
  currentCapabilities = dashboard.capabilities || currentCapabilities;
  let page = "";
  try {
    if (currentUser.role === "super_admin") page = await renderAdmin();
    else if (currentUser.role === "owner") page = await renderOwner();
    else if (currentUser.role === "receptionist") page = await renderReception();
    else if (currentUser.role === "trainer") page = await renderTrainer();
    else page = await renderMember();
  } catch (error) {
    if (error.status !== 403 || error.data?.code !== "PLAN_UPGRADE_REQUIRED") throw error;
    page = `<div class="span-12 notice plan-upgrade-notice" role="status">
      <strong>${localeText("الميزة غير متاحة في خطتك", language)}</strong>
      <p>${localeText("تواصل مع wep solution لترقية خطتك وفتح هذه الميزة.", language)}</p>
      <a class="button" href="${esc(currentRenewal?.whatsapp_url || "https://wa.me/201042475134")}" target="_blank" rel="noopener noreferrer">
        ${localeText("تواصل عبر واتساب", language)}</a></div>`;
  }
  const renewalNotice = currentUser.role === "super_admin" ? "" : renewalBannerMarkup(currentRenewal);

  app.innerHTML = `<div class="layout"><header class="topbar">
    <div class="brand"><div class="brand-mark">ج</div><span>${ar.title}</span></div>
    <div class="user-box">${themeButton()}${languageButton()}<span>${esc(currentUser.name)}</span><span>${ar.roles[currentUser.role]}</span>
      <button id="logout" class="button secondary small">${ar.logout}</button></div></header>
    <main class="content"><div class="heading"><div><h1><span>مرحبًا</span><span>${language === "ar" ? "، " : ", "}</span>${esc(currentUser.name)}</h1>
      <p class="muted">لوحة متابعة وإدارة النادي</p></div></div>
      ${renewalNotice}<div class="grid">${["member", "owner", "super_admin"].includes(currentUser.role) ? "" : dashboardStats()}${page}</div></main></div>`;
  if (["owner", "receptionist"].includes(currentUser.role)) {
    app.insertAdjacentHTML("beforeend", `<dialog class="app-dialog credentials-dialog" id="member-credentials-dialog">
      <button type="button" class="dialog-close" data-close-dialog aria-label="${localeText("إغلاق", language)}">×</button>
      <span class="eyebrow">${localeText("بيانات الدخول", language)}</span>
      <h2>${localeText("تحديث بيانات دخول العضو", language)}</h2>
      <p class="hint">${localeText("اترك كلمة المرور فارغة إذا لم ترغب في تغييرها.", language)}</p>
      <form id="member-credentials-form" class="form-grid">
        <input type="hidden" name="member_id">
        <label class="field full">${localeText("اسم المستخدم", language)}
          <input name="username" autocomplete="username" maxlength="64" required></label>
        <label class="field full">${localeText("الهاتف", language)}
          <input name="phone" type="tel" autocomplete="tel"></label>
        <label class="field full">${localeText("كلمة مرور جديدة", language)}
          <input name="password" type="password" autocomplete="new-password" minlength="8"
            placeholder="${localeText("٨ أحرف على الأقل", language)}"></label>
        <p class="notice error hidden" data-credentials-feedback role="alert"></p>
        <div class="field full actions">
          <button type="submit" class="button" data-credentials-save>${localeText("حفظ بيانات الدخول", language)}</button>
          <button type="button" class="button secondary" data-close-dialog>${localeText("إلغاء", language)}</button>
        </div>
      </form>
    </dialog>`);
  }
  localize(app);
  bindLanguageButton();
  bindThemeButton();
  bindForms();
  if (currentRenewal?.expired) {
    const content = document.querySelector(".content");
    content?.querySelectorAll("form input, form select, form textarea, form button, button:not([data-tab])")
      .forEach((control) => {
        control.disabled = true;
        control.setAttribute("aria-disabled", "true");
      });
  }
  loadPaymentReceiptPreviews(app).catch((error) => toast(error.message, true));
  if (localStorage.getItem("gym_rest_timer_ends_at")) startRestTimer(0);
  if (pendingReceipt && document.querySelector("#receipt-dialog")) {
    const dialog = document.querySelector("#receipt-dialog");
    document.querySelector("#receipt-content").innerHTML = receiptMarkup(pendingReceipt);
    dialog.showModal();
    pendingReceipt = null;
  }
  if (currentUser.role === "trainer") await showTrainerPlanForm("", "workout");
  if (["owner", "receptionist"].includes(currentUser.role)) {
    await loadComplaints();
    pollTimer = setInterval(() => {
      refreshLiveData().catch((error) => console.error(error));
    }, 5000);
  }
  if (currentUser.role === "member") {
    pollTimer = setInterval(() => refreshOccupancy().catch((error) => console.error(error)), 15000);
  }
}

function renewalBannerMarkup(renewal) {
  if (!renewal) return "";
  if (renewal.expired) {
    return `<aside class="notice error renewal-banner" role="alert">
      <strong>${localeText("انتهى اشتراكك. حسابك في وضع القراءة فقط.", language)}</strong>
      <p>${localeText("للتجديد تواصل مع wep solution عبر واتساب.", language)}</p>
      <a class="button" href="https://wa.me/201042475134" target="_blank" rel="noopener noreferrer">
        ${localeText("تجديد الاشتراك", language)}</a></aside>`;
  }
  if (renewal.days_remaining <= 7) {
    return `<aside class="notice renewal-banner" role="status">
      <strong>${localeText("تذكير بتجديد الاشتراك", language)}</strong>
      <p>${localeText("متبقي على انتهاء اشتراكك", language)}:
        <strong>${number(Math.max(renewal.days_remaining, 0))} ${localeText("يوم", language)}</strong>
        · ${localeText("تاريخ الانتهاء", language)} ${formatDate(renewal.renewal_date)}</p>
      <a class="button secondary" href="${esc(renewal.whatsapp_url || "https://wa.me/201042475134")}" target="_blank" rel="noopener noreferrer">
        ${localeText("تواصل مع wep solution", language)}</a></aside>`;
  }
  return "";
}

function bindForms() {
  bindWorkspaceTabs();
  document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => {
    button.closest("dialog")?.close();
  }));
  document.querySelectorAll("[data-member-account-edit]").forEach((button) => button.addEventListener("click", () => {
    const dialog = document.querySelector("#member-credentials-dialog");
    const form = document.querySelector("#member-credentials-form");
    if (!dialog || !form) return;
    form.elements.namedItem("member_id").value = button.dataset.memberAccountEdit;
    form.elements.namedItem("username").value = button.dataset.username || "";
    form.elements.namedItem("phone").value = button.dataset.phone || "";
    form.elements.namedItem("password").value = "";
    const feedback = form.querySelector("[data-credentials-feedback]");
    feedback.textContent = "";
    feedback.classList.add("hidden");
    dialog.showModal();
    form.elements.namedItem("username").focus();
  }));
  document.querySelector("#member-credentials-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.dataset.submitting === "true") return;
    form.dataset.submitting = "true";
    form.setAttribute("aria-busy", "true");
    const button = form.querySelector("[data-credentials-save]");
    const feedback = form.querySelector("[data-credentials-feedback]");
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = localeText("جارٍ الحفظ...", language);
    feedback.classList.add("hidden");
    const data = Object.fromEntries(new FormData(form));
    try {
      await api(`/api/members/${encodeURIComponent(data.member_id)}`, {
        method: "PATCH",
        body: { username: data.username, phone: data.phone, ...(data.password ? { password: data.password } : {}) }
      });
      document.querySelector("#member-credentials-dialog")?.close();
      toast(ar.messages.success);
      await renderDashboard();
    } catch (error) {
      feedback.textContent = localeText(error.message, language);
      feedback.classList.remove("hidden");
      toast(error.message, true);
    } finally {
      if (form.isConnected) {
        delete form.dataset.submitting;
        form.removeAttribute("aria-busy");
        button.disabled = false;
        button.textContent = originalText;
      }
    }
  });
  document.querySelector("[data-print-receipt]")?.addEventListener("click", () => window.print());
  document.querySelectorAll("[data-sale-receipt]").forEach((button) => button.addEventListener("click", () => {
    const sale = JSON.parse(button.dataset.saleReceipt);
    const dialog = document.querySelector("#receipt-dialog");
    if (!dialog) return;
    document.querySelector("#receipt-content").innerHTML = receiptMarkup({ type: "store", sale });
    dialog.showModal();
  }));
  document.querySelector("#logout")?.addEventListener("click", () => {
    clearInterval(pollTimer);
    stopCamera();
    localStorage.removeItem("gym_token");
    currentUser = null;
    loginScreen();
  });
  document.querySelector("#plan-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.duration_days = Number(data.duration_days);
    data.price = Number(data.price);
    data.total_sessions = data.total_sessions ? Number(data.total_sessions) : null;
    data.sessions_per_week = data.sessions_per_week ? Number(data.sessions_per_week) : null;
    await submitForm(() => api("/api/plans", { method: "POST", body: data }));
  });
  document.querySelector("#staff-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    await submitForm(() => api("/api/users", { method: "POST", body: data }));
  });
  document.querySelector("#report-filter")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const range = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const report = await api(`/api/reports/financial?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`);
      const results = document.querySelector("#report-results");
      results.innerHTML = reportSummary(report);
      localize(results);
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#report-results")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-report-print]")) window.print();
    if (event.target.closest("[data-report-csv]") && currentFinancialReport) {
      const report = currentFinancialReport;
      const rows = [
        ["Period", `${report.period.from} - ${report.period.to}`],
        ["Membership revenue", report.revenue_breakdown.memberships],
        ["New memberships", report.revenue_breakdown.new_memberships],
        ["Renewals", report.revenue_breakdown.renewals],
        ["Store sales", report.revenue_breakdown.store_sales],
        ["Staff payroll", report.expense_breakdown.staff_payroll],
        ["Operating expenses", report.expense_breakdown.operating_expenses],
        ["Store COGS", report.expense_breakdown.store_cogs],
        ["Total revenue", report.revenue], ["Total expenses", report.expenses],
        ["Net profit", report.net_profit], ["Renewal rate (%)", report.renewal_rate]
      ];
      const csv = `\uFEFF${rows.map((row) => row.map((field) =>
        `"${String(field).replaceAll('"', '""')}"`).join(",")).join("\r\n")}`;
      const objectUrl = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `financial-report-${report.period.from}-${report.period.to}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    }
  });
  document.querySelector("#store-product-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    for (const field of ["selling_price", "cost_price", "stock_quantity", "low_stock_threshold"]) {
      data[field] = Number(data[field]);
    }
    await submitForm(() => api("/api/store/products", { method: "POST", body: data }));
  });
  document.querySelector("#store-cart-lines")?.addEventListener("click", (event) => {
    if (event.target.closest("[data-remove-cart-line]")) {
      const lines = document.querySelectorAll("#store-cart-lines [data-cart-line]");
      if (lines.length > 1) event.target.closest("[data-cart-line]")?.remove();
    }
  });
  document.querySelector("[data-add-cart-line]")?.addEventListener("click", () => {
    const container = document.querySelector("#store-cart-lines");
    const original = container?.querySelector("[data-cart-line]");
    if (!container || !original) return;
    const clone = original.cloneNode(true);
    clone.querySelector("input[name='quantity']").value = "1";
    container.append(clone);
  });
  document.querySelector("#store-cart-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.dataset.submitting === "true") return;
    form.dataset.submitting = "true";
    form.setAttribute("aria-busy", "true");
    const checkoutButton = form.querySelector("[data-store-checkout]");
    const checkoutLabel = checkoutButton.textContent;
    checkoutButton.disabled = true;
    checkoutButton.textContent = localeText("جارٍ إتمام البيع...", language);
    const data = Object.fromEntries(new FormData(form));
    const items = [...form.querySelectorAll("[data-cart-line]")].map((line) => ({
      product_id: line.querySelector("[name='product_id']").value,
      quantity: Number(line.querySelector("[name='quantity']").value)
    }));
    const body = { items, payment_method: data.payment_method,
      apply_referral_credit: form.elements.namedItem("apply_referral_credit").checked };
    if (data.member_id) body.member_id = data.member_id;
    if (data.buyer_staff_id) body.buyer_staff_id = data.buyer_staff_id;
    if (data.salesperson_id) body.salesperson_id = data.salesperson_id;
    if (data.discount_percent !== "") body.discount_percent = Number(data.discount_percent);
    if (data.discount_amount !== "") body.discount_amount = Number(data.discount_amount);
    if (data.paid_amount !== "") body.paid_amount = Number(data.paid_amount);
    if (data.due_date) body.due_date = data.due_date;
    try {
      const { sale } = await api("/api/store/sales", { method: "POST", body });
      pendingReceipt = { type: "store", sale };
      toast(localeText("تم تسجيل البيع بنجاح", language));
      try {
        await renderDashboard();
      } catch (error) {
        toast(`${localeText("تم تسجيل البيع، لكن تعذر تحديث لوحة التحكم", language)}: ${error.message}`, true);
      }
    } catch (error) {
      toast(error.message, true);
    } finally {
      if (form.isConnected) {
        delete form.dataset.submitting;
        form.removeAttribute("aria-busy");
        checkoutButton.disabled = false;
        checkoutButton.textContent = checkoutLabel;
      }
    }
  });
  document.querySelector("#member-store-lines")?.addEventListener("click", (event) => {
    if (!event.target.closest("[data-remove-member-store-line]")) return;
    const lines = document.querySelectorAll("#member-store-lines [data-member-store-line]");
    if (lines.length > 1) event.target.closest("[data-member-store-line]")?.remove();
  });
  document.querySelector("[data-add-member-store-line]")?.addEventListener("click", () => {
    const container = document.querySelector("#member-store-lines");
    const original = container?.querySelector("[data-member-store-line]");
    if (container && original) container.append(original.cloneNode(true));
  });
  document.querySelector("#member-store-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const body = {
      items: [...form.querySelectorAll("[data-member-store-line]")].map((line) => ({
        product_id: line.querySelector("[name='product_id']").value,
        quantity: Number(line.querySelector("[name='quantity']").value)
      })),
      apply_referral_credit: form.elements.namedItem("apply_referral_credit").checked
    };
    if (data.paid_amount !== "") body.paid_amount = Number(data.paid_amount);
    if (data.due_date) body.due_date = data.due_date;
    try {
      const result = await api("/api/store/orders", { method: "POST", body });
      await renderDashboard();
      toast(localeText(result.sale.remaining_amount > 0
        ? "تمت إضافة المتبقي إلى الديون" : "تم إرسال طلب المتجر بنجاح", language));
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#trainer-store-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const body = {
      items: [{ product_id: data.product_id, quantity: Number(data.quantity) }],
      ...(form.elements.namedItem("buy_on_credit").checked
        ? { paid_amount: 0 }
        : data.paid_amount !== "" ? { paid_amount: Number(data.paid_amount) } : {})
    };
    try {
      const { sale } = await api("/api/store/orders", { method: "POST", body });
      await renderDashboard();
      document.querySelector('[data-tab="trainer-store"]')?.click();
      toast(localeText(sale.remaining_amount > 0
        ? "تم تسجيل المبلغ المتبقي كدين" : "تم تسجيل الشراء بنجاح", language));
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#supplier-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    await submitForm(() => api("/api/suppliers", { method: "POST", body: data }));
  });
  document.querySelectorAll("[data-supplier-edit]").forEach((button) => button.addEventListener("click", async () => {
    const name = prompt(localeText("اسم المورد", language), button.dataset.name);
    if (name === null) return;
    const phone = prompt(localeText("الهاتف", language), button.dataset.phone);
    if (phone === null) return;
    const notes = prompt(localeText("ملاحظات", language), button.dataset.notes);
    if (notes === null) return;
    await submitForm(() => api(`/api/suppliers/${encodeURIComponent(button.dataset.supplierEdit)}`, {
      method: "PATCH", body: { name, phone, notes }
    }));
  }));
  document.querySelector("#supplier-purchase-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.quantity = Number(data.quantity);
    data.unit_cost = Number(data.unit_cost);
    await submitForm(() => api("/api/supplier-purchases", {
      method: "POST", body: { ...data, items: [{ product_id: data.product_id,
        quantity: data.quantity, unit_cost: data.unit_cost }] }
    }));
  });
  document.querySelectorAll("[data-supplier-account-pay]").forEach((button) => button.addEventListener("click", async () => {
    const amount = prompt(localeText("مبلغ الدفعة للحساب", language));
    if (amount === null) return;
    try {
      await api(`/api/suppliers/${encodeURIComponent(button.dataset.supplierAccountPay)}/payments`, {
        method: "POST", body: { amount: Number(amount) }
      });
      await renderDashboard();
      document.querySelector(`[data-tab="${currentUser.role === "owner" ? "owner-store" : "reception-store"}"]`)?.click();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll(".payment-request-form").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.dataset.submitting === "true") return;
    const submit = form.querySelector('button[type="submit"]');
    const originalText = submit.textContent;
    const file = form.elements.namedItem("receipt").files[0];
    if (file && (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 512 * 1024)) {
      toast(localeText("نوع الملف أو حجمه غير مقبول", language), true);
      return;
    }
    form.dataset.submitting = "true";
    submit.disabled = true;
    submit.textContent = localeText("جارٍ الإرسال...", language);
    try {
      const data = Object.fromEntries(new FormData(form));
      const receiptData = file ? await readFileAsDataUrl(file) : undefined;
      await api(`/api/debts/${encodeURIComponent(form.dataset.paymentRequest)}/payment-requests`, {
        method: "POST",
        body: {
          amount: Number(data.amount),
          payment_method: data.payment_method,
          transfer_reference: data.transfer_reference,
          ...(receiptData ? { receipt_data: receiptData } : {})
        }
      });
      await renderDashboard();
      toast(localeText("تم إرسال طلب الدفع للمراجعة", language));
    } catch (error) {
      toast(error.message, true);
    } finally {
      delete form.dataset.submitting;
      if (submit.isConnected) {
        submit.disabled = false;
        submit.textContent = originalText;
      }
    }
  }));
  document.querySelectorAll("[data-review-payment]").forEach((button) =>
    button.addEventListener("click", async () => {
      const status = button.dataset.status;
      const rejectionReason = status === "rejected"
        ? prompt(localeText("سبب الرفض (اختياري)", language)) : "";
      if (status === "rejected" && rejectionReason === null) return;
      button.disabled = true;
      try {
        await api(`/api/payment-requests/${encodeURIComponent(button.dataset.reviewPayment)}`, {
          method: "PATCH", body: { status, rejection_reason: rejectionReason || "" }
        });
        await renderDashboard();
        toast(localeText(status === "approved" ? "تم اعتماد طلب الدفع" : "تم رفض طلب الدفع", language));
      } catch (error) {
        button.disabled = false;
        toast(error.message, true);
      }
    }));
  document.querySelectorAll("#reminder-filter").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const before = new FormData(form).get("before");
    try {
      const result = await api(`/api/reminders?before=${encodeURIComponent(before)}&lang=${language}`);
      const output = document.querySelector("#reminder-results");
      output.innerHTML = reminderTable(result.reminders);
      localize(output);
      bindReminderLogs(output);
    } catch (error) { toast(error.message, true); }
  }));
  bindReminderLogs();
  document.querySelector("#referral-settings-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    await submitForm(() => api("/api/referrals/settings", {
      method: "PATCH", body: { ...data, enabled: form.elements.namedItem("enabled").checked,
        bonus_amount: Number(data.bonus_amount) }
    }));
  });
  document.querySelectorAll("[data-store-edit]").forEach((button) => button.addEventListener("click", async () => {
    const sellingPrice = prompt(localeText("سعر البيع", language), button.dataset.price);
    if (sellingPrice === null) return;
    const costPrice = prompt(localeText("سعر التكلفة", language), button.dataset.cost);
    if (costPrice === null) return;
    const stock = prompt(localeText("المخزون", language), button.dataset.stock);
    if (stock === null) return;
    const threshold = prompt(localeText("حد التنبيه للمخزون", language), button.dataset.threshold);
    if (threshold === null) return;
    await submitForm(() => api(`/api/store/products/${encodeURIComponent(button.dataset.storeEdit)}`, {
      method: "PATCH", body: {
        selling_price: Number(sellingPrice), cost_price: Number(costPrice),
        stock_quantity: Number(stock), low_stock_threshold: Number(threshold)
      }
    }));
  }));
  document.querySelector("#leave-request-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitForm(() => api("/api/leaves", {
      method: "POST", body: Object.fromEntries(new FormData(event.currentTarget))
    }));
  });
  document.querySelectorAll("[data-leave-review]").forEach((button) => button.addEventListener("click", async () => {
    await submitForm(() => api(`/api/leaves/${encodeURIComponent(button.dataset.leaveReview)}`, {
      method: "PATCH", body: { status: button.dataset.status }
    }));
  }));
  document.querySelectorAll("[data-save-compensation]").forEach((button) => button.addEventListener("click", async () => {
    const row = button.closest("tr");
    const body = {};
    row.querySelectorAll("[data-compensation-field]").forEach((field) => {
      body[field.dataset.compensationField] = field.type === "number" ?
        Number(field.value) : field.value;
    });
    await submitForm(() => api(`/api/users/${encodeURIComponent(button.dataset.saveCompensation)}`, {
      method: "PATCH", body
    }));
  }));
  document.querySelector("#payroll-adjustment-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.amount = Number(data.amount);
    await submitForm(() => api("/api/payroll/adjustments", { method: "POST", body: data }));
  });
  document.querySelector("#payroll-month-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const month = new FormData(event.currentTarget).get("month");
    try {
      const result = await api(`/api/payroll?month=${encodeURIComponent(month)}`);
      const output = document.querySelector("#payroll-results");
      if (output) {
        output.innerHTML = table(result.payroll, [
          localeText("الموظف", language), localeText("الراتب الأساسي", language), localeText("العمولات", language),
          localeText("المكافآت", language), localeText("الخصومات", language), localeText("صافي المستحق", language),
          localeText("الحالة", language), localeText("إجراء", language)
        ], (item) => `<tr><td>${esc(item.name)}</td><td>${money(item.base_salary)}</td><td>${money(item.commissions)}</td>
          <td>${money(item.bonuses)}</td><td>${money(item.deductions)}</td><td>${money(item.net_amount)}</td>
          <td>${localeText(item.payment_status, language)}</td><td>${item.payment_status === "paid" ? "—" :
            `<button type="button" class="button small" data-payroll-pay="${esc(item.id)}">${localeText("تسجيل الدفع", language)}</button>`}</td></tr>`);
        localize(output);
      }
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#payroll-results")?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-payroll-pay]");
    if (!button) return;
    const month = document.querySelector("#payroll-month-form [name='month']")?.value;
    if (!month) return;
    await submitForm(() => api(`/api/payroll/${encodeURIComponent(button.dataset.payrollPay)}/pay`, {
      method: "POST", body: { month }
    }));
  });
  document.querySelector("#expense-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.amount = Number(data.amount);
    await submitForm(() => api("/api/expenses", { method: "POST", body: data }));
  });
  document.querySelector("#member-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!data.start_date) delete data.start_date;
    if (!data.end_date) delete data.end_date;
    if (!data.paid_amount) delete data.paid_amount;
    else data.paid_amount = Number(data.paid_amount);
    if (!data.due_date) delete data.due_date;
    if (!data.referred_by_member_id) delete data.referred_by_member_id;
    if (data.total_sessions) data.total_sessions = Number(data.total_sessions);
    else delete data.total_sessions;
    if (!data.assigned_trainer_id) delete data.assigned_trainer_id;
    await submitForm(() => api("/api/members", { method: "POST", body: data }));
  });
  document.querySelector("#exercise-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.alternatives = [...event.currentTarget.elements.namedItem("alternatives").selectedOptions]
      .map((option) => option.value);
    await submitForm(() => api("/api/exercises", { method: "POST", body: data }));
  });
  document.querySelector("#food-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    for (const field of ["calories", "protein", "carbs", "fats", "serving_weight_g"]) data[field] = Number(data[field]);
    await submitForm(() => api("/api/foods", { method: "POST", body: data }));
  });
  document.querySelector("#wger-catalog-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("query").trim();
    const output = document.querySelector("#wger-catalog-results");
    try {
      const result = await api(`/api/exercise-catalog?q=${encodeURIComponent(query)}`);
      output.innerHTML = `${result.external_status === "unavailable"
        ? `<p class="notice error">${localeText("تعذر الاتصال بمكتبة wger؛ المكتبة المحلية جاهزة", language)}</p>` : ""}
        ${result.external_status === "partial"
          ? `<p class="notice">${localeText("نتائج جزئية من wger؛ بعض الصفحات لم تُحمّل", language)}</p>` : ""}
        ${result.external.map((exercise) => `<article class="catalog-item">
          <div><strong>${esc(exercise.name_en)}</strong><p>${esc(exercise.muscle_group_en || exercise.equipment_en)}
            · wger · ${esc(exercise.source_license)}
            ${exercise.source_author ? `· ${localeText("بواسطة", language)} ${esc(exercise.source_author)}` : ""}
            ${exercise.source_license_url ? `· <a href="${esc(exercise.source_license_url)}" target="_blank" rel="noopener noreferrer">${localeText("الترخيص", language)}</a>` : ""}</p></div>
          <button type="button" class="button small" data-import-exercise="${esc(exercise.source_id)}">${localeText("استيراد", language)}</button>
        </article>`).join("") || `<div class="empty">${localeText("لا توجد نتائج خارجية؛ استخدم مكتبة التمارين المحلية", language)}</div>`}`;
      output.querySelectorAll("[data-import-exercise]").forEach((button) => button.addEventListener("click", async () => {
        try {
          await api("/api/exercises/import", { method: "POST", body: { source_id: button.dataset.importExercise } });
          toast(ar.messages.success);
          await renderDashboard();
        } catch (error) { toast(error.message, true); }
      }));
      localize(output);
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#usda-catalog-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = new FormData(event.currentTarget).get("query").trim();
    const output = document.querySelector("#usda-catalog-results");
    try {
      const result = await api(`/api/foods/catalog?q=${encodeURIComponent(query)}`);
      const message = result.external_status === "local_only"
        ? localeText("USDA_API_KEY غير مضبوط؛ استخدم الكتالوج الغذائي المحلي الجاهز", language)
        : result.external_status === "unavailable"
          ? localeText("تعذر الاتصال بقاعدة USDA؛ أطعمتك المحلية ما زالت متاحة", language) : "";
      output.innerHTML = `${message ? `<p class="notice">${message}</p>` : ""}
        ${result.external.map((food) => `<article class="catalog-item">
          <div><strong>${esc(food.name_en)}</strong><span>${number(food.calories)} kcal · P ${number(food.protein)}g · C ${number(food.carbs)}g · F ${number(food.fats)}g / 100g</span></div>
          <button type="button" class="button small" data-import-food="${esc(food.source_id)}">${localeText("استيراد", language)}</button>
        </article>`).join("") || `<div class="empty">${localeText("لم تُعثر على نتائج خارجية؛ تصفح الكتالوج المحلي", language)}</div>`}`;
      output.querySelectorAll("[data-import-food]").forEach((button) => button.addEventListener("click", async () => {
        try {
          await api("/api/foods/import", { method: "POST", body: { source_id: button.dataset.importFood } });
          toast(ar.messages.success);
          await renderDashboard();
        } catch (error) { toast(error.message, true); }
      }));
      localize(output);
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#template-apply-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      await api(`/api/workout-templates/${encodeURIComponent(data.template_id)}/apply`, {
        method: "POST", body: { member_id: data.member_id }
      });
      toast(ar.messages.success);
      await renderDashboard();
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#gym-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.subscription_price = Number(data.subscription_price);
    data.max_members = Number(data.max_members);
    data.platform_plan_id = data.platform_plan_id || null;
    await submitForm(() => api("/api/admin/gyms", { method: "POST", body: data }));
  });
  document.querySelector("#finance-income-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.gross_amount = Number(data.gross_amount);
    data.commission_rate = Number(data.commission_rate || 0);
    data.commission_recipient_id = data.commission_recipient_id || null;
    data.commission_recipient_name = data.commission_recipient_name || null;
    data.gym_id = data.gym_id || null;
    await submitForm(() => api("/api/admin/platform-finance/transactions", {
      method: "POST", body: { ...data, type: "income", currency: "EGP" }
    }));
  });
  document.querySelector("#finance-expense-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.gross_amount = Number(data.gross_amount);
    await submitForm(() => api("/api/admin/platform-finance/transactions", {
      method: "POST", body: { ...data, type: "expense", currency: "EGP" }
    }));
  });
  document.querySelector("#finance-rule-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.percentage = Number(data.percentage);
    data.sort_order = 0;
    await submitForm(() => api("/api/admin/platform-finance/split-rules", { method: "POST", body: data }));
  });
  document.querySelectorAll("[data-finance-pay]").forEach((button) => button.addEventListener("click", async () => {
    const month = localStorage.getItem("finance_month") || new Date().toISOString().slice(0, 7);
    await submitForm(() => api("/api/admin/platform-finance/settlements/pay", {
      method: "POST", body: { period_month: month, recipients: [{
        recipient_type: button.dataset.type, recipient_name: button.dataset.name,
        amount: Number(button.dataset.amount)
      }] }
    }));
  }));
  document.querySelector("[data-finance-pay-all]")?.addEventListener("click", async () => {
    const month = localStorage.getItem("finance_month") || new Date().toISOString().slice(0, 7);
    const recipients = [...document.querySelectorAll("[data-finance-pay]")].map((button) => ({
      recipient_type: button.dataset.type, recipient_name: button.dataset.name,
      amount: Number(button.dataset.amount)
    }));
    if (!recipients.length) return toast("لا توجد مستحقات معلقة");
    await submitForm(() => api("/api/admin/platform-finance/settlements/pay", {
      method: "POST", body: { period_month: month, recipients }
    }));
  });
  document.querySelector("#finance-month")?.addEventListener("change", async (event) => {
    localStorage.setItem("finance_month", event.currentTarget.value);
    await renderDashboard();
  });
  const preview = document.querySelector("#finance-waterfall-preview");
  const incomeForm = document.querySelector("#finance-income-form");
  const updatePreview = () => {
    if (!preview || !incomeForm) return;
    const gross = Number(incomeForm.elements.namedItem("gross_amount").value || 0);
    const rate = Number(incomeForm.elements.namedItem("commission_rate").value || 0);
    const commission = gross * rate / 100;
    const after = gross - commission;
    preview.textContent = `Gross ${money(gross)} → Commission ${money(commission)} → Remaining ${money(after)} → Split: ${
      currentFinanceRules.filter((r) => r.is_active).map((r) =>
        `${r.label} ${number(r.percentage)}% (${money(after * r.percentage / 100)})`).join(" · ")}`;
  };
  incomeForm?.querySelectorAll("[name='gross_amount'],[name='commission_rate']")
    .forEach((input) => input.addEventListener("input", updatePreview));
  updatePreview();
  document.querySelector("#gym-edit-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const gymId = data.id;
    delete data.id;
    data.subscription_price = Number(data.subscription_price);
    data.max_members = Number(data.max_members);
    data.platform_plan_id = data.platform_plan_id || null;
    await submitForm(() => api(`/api/admin/gyms/${encodeURIComponent(gymId)}`, {
      method: "PATCH", body: data
    }));
  });
  document.querySelector("#platform-settings-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const data = Object.fromEntries(formData);
    data.trial_days = Number(data.trial_days);
    data.trial_unlocks_all = formData.has("trial_unlocks_all");
    data.show_wep_solution_contact = formData.has("show_wep_solution_contact");
    data.messenger_fallback_url = data.messenger_fallback_url || "";
    await submitForm(() => api("/api/admin/settings", { method: "PATCH", body: data }));
  });
  document.querySelector("#platform-plan-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const data = Object.fromEntries(formData);
    const planId = data.id;
    delete data.id;
    data.price = Number(data.price);
    data.offer_price = data.offer_price === "" ? null : Number(data.offer_price);
    data.duration_days = Number(data.duration_days);
    data.max_active_members = data.max_active_members === "" ? null : Number(data.max_active_members);
    data.is_trial = formData.has("is_trial");
    data.featured = formData.has("featured");
    data.sort_order = Number(data.sort_order || 0);
    data.confirm_existing = formData.has("confirm_existing");
    data.features = Object.fromEntries(Object.keys(featureLabels).map((key) =>
      [key, formData.has(`feature_${key}`)]));
    const path = planId ? `/api/admin/platform-plans/${encodeURIComponent(planId)}` :
      "/api/admin/platform-plans";
    await submitForm(() => api(path, { method: planId ? "PATCH" : "POST", body: data }));
  });
  document.querySelectorAll("[data-platform-plan-edit]").forEach((button) =>
    button.addEventListener("click", () => {
      const plan = JSON.parse(button.dataset.plan);
      const form = document.querySelector("#platform-plan-form");
      form.elements.namedItem("id").value = plan.id;
      form.elements.namedItem("name").value = plan.name;
      form.elements.namedItem("name_ar").value = plan.name_ar || "";
      form.elements.namedItem("name_en").value = plan.name_en || "";
      form.elements.namedItem("price").value = plan.price;
      form.elements.namedItem("offer_price").value = plan.offer_price ?? "";
      form.elements.namedItem("billing_cycle").value = plan.billing_cycle;
      form.elements.namedItem("duration_days").value = plan.duration_days;
      form.elements.namedItem("max_active_members").value = plan.max_active_members ?? "";
      form.elements.namedItem("is_trial").checked = Boolean(plan.is_trial);
      form.elements.namedItem("featured").checked = Boolean(plan.featured);
      form.elements.namedItem("sort_order").value = plan.sort_order ?? 0;
      Object.keys(featureLabels).forEach((key) => {
        form.elements.namedItem(`feature_${key}`).checked = plan.features[key] === true;
      });
      form.elements.namedItem("name").focus();
    }));
  document.querySelectorAll("[data-platform-plan-delete]").forEach((button) =>
    button.addEventListener("click", async () => {
      if (!confirm(localeText("هل تريد حذف هذه الخطة؟", language))) return;
      await submitForm(() => api(`/api/admin/platform-plans/${encodeURIComponent(button.dataset.platformPlanDelete)}`, { method: "DELETE" }));
    }));
  const planRows = () => Array.from(document.querySelectorAll("[data-platform-plan-row]"));
  const refreshPlanMoveButtons = () => {
    const rows = planRows();
    rows.forEach((row, index) => {
      const up = row.querySelector('[data-plan-move="up"]');
      const down = row.querySelector('[data-plan-move="down"]');
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === rows.length - 1;
    });
  };
  refreshPlanMoveButtons();
  document.querySelectorAll("[data-plan-move]").forEach((button) => button.addEventListener("click", async () => {
    const tbody = button.closest("tbody");
    if (!tbody) return;
    const row = button.closest("[data-platform-plan-row]");
    const rows = planRows();
    const index = rows.indexOf(row);
    const direction = button.dataset.planMove;
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= rows.length) return;

    const originalIds = rows.map((item) => item.dataset.platformPlanRow);
    const status = document.querySelector("#plan-reorder-status");
    if (status) status.textContent = localeText("جارٍ حفظ الترتيب...", language);
    document.querySelectorAll("[data-plan-move]").forEach((control) => { control.disabled = true; });
    const targetRow = rows[targetIndex];
    if (direction === "up") tbody.insertBefore(row, targetRow);
    else tbody.insertBefore(targetRow, row);
    refreshPlanMoveButtons();

    const ids = planRows().map((item) => item.dataset.platformPlanRow);
    try {
      await api("/api/admin/platform-plans/reorder", { method: "POST", body: { ids } });
      localStorage.setItem("gym-plan-order-revision", String(Date.now()));
      if (status) status.textContent = localeText("تم حفظ الترتيب", language);
      await renderDashboard();
      toast(localeText("تم حفظ الترتيب", language));
    } catch (error) {
      const currentRows = planRows();
      const rowMap = new Map(currentRows.map((item) => [item.dataset.platformPlanRow, item]));
      originalIds.forEach((id) => tbody.append(rowMap.get(id)));
      refreshPlanMoveButtons();
      if (status) status.textContent = "";
      toast(localeText("تعذر حفظ الترتيب. تم استعادة الترتيب السابق.", language), true);
    }
  }));
  document.querySelector("[data-platform-plan-reset]")?.addEventListener("click", () => {
    document.querySelector("#platform-plan-form")?.reset();
    document.querySelector("#platform-plan-form").elements.namedItem("id").value = "";
  });
  document.querySelector("#complaint-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await submitForm(() => api("/api/complaints", {
      method: "POST", body: Object.fromEntries(new FormData(event.currentTarget))
    }));
  });
  document.querySelector("#copy-qr")?.addEventListener("click", async () => {
    try {
      const data = await api("/api/reception/qr");
      await navigator.clipboard.writeText(data.check_in_url);
      toast("تم نسخ رابط رمز الاستقبال");
    } catch (error) { toast(error.message, true); }
  });
  document.querySelector("#scan-qr")?.addEventListener("click", startCamera);
  document.querySelector("#camera-modal")?.addEventListener("close", () => {
    if (scanActive) stopCamera().catch((error) => console.error(error));
  });
  document.querySelector("#stop-camera")?.addEventListener("click", () => {
    stopCamera().then(() => document.querySelector("#camera-modal")?.close())
      .catch((error) => console.error(error));
  });
  document.querySelector("#manual-qr")?.addEventListener("click", promptQrFallback);
  document.querySelector("#workout-day-picker")?.addEventListener("change", (event) => {
    document.querySelectorAll("[data-workout-day]").forEach((exercise) => {
      exercise.hidden = event.currentTarget.value !== "all" &&
        exercise.dataset.workoutDay !== event.currentTarget.value;
    });
  });
  document.querySelectorAll("[data-renew]").forEach((button) => button.addEventListener("click", () => {
    renewMember(button.dataset.renew, button.closest("tr")?.cells[0]?.textContent || "");
  }));
  document.querySelectorAll("[data-member-search], [data-member-filter]").forEach((input) => {
    input.addEventListener(input.matches("[data-member-search]") ? "input" : "change", () => filterMembers(input));
  });
  const filterTrainerExercises = (root) => {
    const query = root.querySelector("[data-exercise-search]")?.value.trim().toLocaleLowerCase() || "";
    const muscle = root.querySelector("[data-exercise-muscle]")?.value || "";
    const equipment = root.querySelector("[data-exercise-equipment]")?.value || "";
    root.querySelectorAll("[data-exercise-row]").forEach((row) => {
      row.hidden = !row.dataset.exerciseRow.toLocaleLowerCase().includes(query) ||
        Boolean(muscle && row.dataset.muscle !== muscle) ||
        Boolean(equipment && row.dataset.equipment !== equipment);
    });
  };
  document.querySelectorAll("[data-exercise-search]").forEach((input) => input.addEventListener("input", () => {
    const root = input.closest("[data-exercise-library]") || input.closest(".card");
    if (root) filterTrainerExercises(root);
  }));
  document.querySelectorAll("[data-exercise-muscle], [data-exercise-equipment]").forEach((input) =>
    input.addEventListener("change", () => filterTrainerExercises(input.closest(".card"))));
  document.querySelectorAll("[data-food-search]").forEach((input) => input.addEventListener("input", () => {
    const query = input.value.trim().toLocaleLowerCase();
    input.closest(".card")?.querySelectorAll("[data-food-row]").forEach((row) => {
      row.hidden = !row.dataset.foodRow.includes(query);
    });
  }));
  document.querySelectorAll("[data-trainer-member-search]").forEach((input) => input.addEventListener("input", () => {
    const query = input.value.trim().toLocaleLowerCase();
    input.closest(".card")?.querySelectorAll("[data-trainer-member-row]").forEach((row) => {
      row.hidden = !row.dataset.trainerMemberRow.includes(query);
    });
  }));
  document.querySelectorAll("[data-trainer-member]").forEach((button) => button.addEventListener("click", () => {
    showTrainerMemberDrawer(button.dataset.trainerMember).catch((error) => toast(error.message, true));
  }));
  document.querySelectorAll("[data-close-drawer]").forEach((button) => button.addEventListener("click", () => {
    document.querySelector("#trainer-member-drawer")?.close();
  }));
  document.querySelectorAll("[data-select-template]").forEach((button) => button.addEventListener("click", () => {
    const templateSelect = document.querySelector('#template-apply-form select[name="template_id"]');
    if (templateSelect) {
      templateSelect.value = button.dataset.selectTemplate;
      document.querySelector('#template-apply-form button')?.focus();
    }
  }));
  document.querySelectorAll("[data-open-details]").forEach((button) => button.addEventListener("click", () => {
    const details = document.getElementById(button.dataset.openDetails);
    if (details) {
      details.open = true;
      details.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }));
  document.querySelectorAll("[data-manual-checkin]").forEach((button) => button.addEventListener("click", async () => {
    const memberName = button.closest("tr")?.cells[0]?.textContent || "";
    if (!confirm(`${localeText("تأكيد تسجيل حضور", language)}: ${memberName}؟`)) return;
    try {
      const result = await api("/api/reception/manual-check-in", {
        method: "POST", body: { member_id: button.dataset.manualCheckin }
      });
      toast(`✓ ${result.member_name}: ${localeText("تم تسجيل الحضور بنجاح", language)}`);
      await refreshLiveData();
    } catch (error) {
      toast(localeText(error.data?.reason || error.message, language), true);
      await refreshLiveData();
    }
  }));
  document.querySelectorAll("[data-freeze-member]").forEach((button) => button.addEventListener("click", async () => {
    const days = prompt(localeText("عدد أيام التجميد", language), "7");
    if (days === null) return;
    const reason = prompt(localeText("سبب التجميد", language));
    if (!reason) return;
    await submitForm(() => api(`/api/members/${encodeURIComponent(button.dataset.freezeMember)}/freeze`, {
      method: "POST", body: { days: Number(days), reason }
    }));
  }));
  document.querySelectorAll("[data-unfreeze-member]").forEach((button) => button.addEventListener("click", async () => {
    await submitForm(() => api(`/api/members/${encodeURIComponent(button.dataset.unfreezeMember)}/unfreeze`, {
      method: "POST", body: {}
    }));
  }));
  document.querySelectorAll("[data-workout]").forEach((button) => button.addEventListener("click", () => {
    if (currentUser.role === "trainer") showTrainerPlanForm(button.dataset.workout);
    else renewMember(button.dataset.workout);
  }));
  document.querySelectorAll("[data-log-exercise]").forEach((button) => button.addEventListener("click", async () => {
    const exerciseId = button.dataset.logExercise;
    const reps = Number(document.querySelector(`[data-reps-done="${CSS.escape(exerciseId)}"]`).value);
    const weight = Number(document.querySelector(`[data-weight-done="${CSS.escape(exerciseId)}"]`).value);
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = localeText("جارٍ التسجيل...", language);
    try {
      await api(`/api/workouts/${encodeURIComponent(button.dataset.plan)}/exercises/${encodeURIComponent(exerciseId)}/log`, {
        method: "POST", body: { set_number: Number(button.dataset.set), reps_completed: reps, weight }
      });
      await renderDashboard();
      startRestTimer(Number(button.dataset.rest));
      toast(localeText("تم تسجيل الجولة", language));
    } catch (error) {
      button.disabled = false;
      button.textContent = originalText;
      toast(error.message, true);
    }
  }));
  document.querySelectorAll("[data-gym-status]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await api(`/api/admin/gyms/${encodeURIComponent(button.dataset.gymStatus)}`, {
        method: "PATCH", body: { status: button.dataset.status }
      });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll("[data-gym-delete]").forEach((button) => button.addEventListener("click", async () => {
    if (!confirm(`${localeText("هل تريد حذف الجيم نهائيًا؟", language)}\n${button.dataset.gymName}\n${localeText("سيتم حذف بياناته التابعة ولا يمكن التراجع.", language)}`)) return;
    try {
      await api(`/api/admin/gyms/${encodeURIComponent(button.dataset.gymDelete)}`, { method: "DELETE" });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll("[data-gym-edit]").forEach((button) => button.addEventListener("click", () => {
    const dialog = document.querySelector("#gym-edit-dialog");
    const form = document.querySelector("#gym-edit-form");
    if (!dialog || !form) return;
    for (const [key, value] of Object.entries({
      id: button.dataset.gymEdit, name: button.dataset.name, billing_cycle: button.dataset.cycle,
      subscription_start: button.dataset.start, renewal_date: button.dataset.renewal,
      subscription_price: button.dataset.price, max_members: button.dataset.quota,
      platform_plan_id: button.dataset.platformPlan || ""
    })) form.elements.namedItem(key).value = value;
    dialog.showModal();
  }));
  document.querySelector("[data-admin-gym-search]")?.addEventListener("input", (event) => {
    const query = event.currentTarget.value.trim().toLocaleLowerCase();
    document.querySelectorAll("[data-gym-row]").forEach((row) => {
      row.hidden = !row.dataset.gymRow.includes(query);
    });
  });
  document.querySelectorAll("[data-staff-status]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await api(`/api/users/${encodeURIComponent(button.dataset.staffStatus)}`, {
        method: "PATCH", body: { status: button.dataset.status }
      });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll("[data-staff-name]").forEach((button) => button.addEventListener("click", async () => {
    const name = prompt(localeText("الاسم", language), button.dataset.name);
    if (name === null || !name.trim()) return;
    const username = prompt(localeText("اسم المستخدم", language), button.dataset.username);
    if (username === null) return;
    const phone = prompt(localeText("الهاتف", language), button.dataset.phone);
    if (phone === null) return;
    const role = prompt(localeText("الدور الوظيفي (trainer أو receptionist)", language), button.dataset.role);
    if (role === null) return;
    if (!["trainer", "receptionist"].includes(role)) {
      toast(localeText("الدور الوظيفي غير صحيح", language), true);
      return;
    }
    const baseSalary = prompt(localeText("الراتب الأساسي", language), button.dataset.baseSalary);
    if (baseSalary === null) return;
    const commissionRate = prompt(localeText("نسبة العمولة", language), button.dataset.commissionRate);
    if (commissionRate === null) return;
    const payCycle = prompt(localeText("دورة الدفع (monthly أو biweekly أو weekly)", language), button.dataset.payCycle);
    if (payCycle === null) return;
    const bonusRules = prompt(localeText("قواعد المكافآت", language), button.dataset.bonusRules);
    if (bonusRules === null) return;
    const password = prompt(localeText("كلمة مرور جديدة (اتركها فارغة دون تغيير)", language));
    try {
      await api(`/api/users/${encodeURIComponent(button.dataset.staffName)}`, {
        method: "PATCH", body: {
          name, username, phone, role, base_salary: Number(baseSalary),
          commission_rate: Number(commissionRate), pay_cycle: payCycle, bonus_rules: bonusRules,
          ...(password ? { password } : {})
        }
      });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll("[data-plan-edit]").forEach((button) => button.addEventListener("click", async () => {
    const name = prompt("اسم الباقة:", button.dataset.name);
    if (!name) return;
    const duration = prompt("مدة الباقة بالأيام:", button.dataset.duration);
    if (duration === null) return;
    const sessions = prompt("عدد الحصص (اتركه فارغًا للاشتراك المفتوح):", button.dataset.sessions);
    if (sessions === null) return;
    const sessionsPerWeek = prompt("حد الحضور الأسبوعي (اتركه فارغًا للاشتراك المفتوح):", button.dataset.weekly);
    if (sessionsPerWeek === null) return;
    const price = prompt("سعر الباقة:", button.dataset.price);
    if (price === null) return;
    try {
      await api(`/api/plans/${encodeURIComponent(button.dataset.planEdit)}`, {
        method: "PATCH",
        body: {
          name, duration_days: Number(duration), total_sessions: sessions ? Number(sessions) : null,
          sessions_per_week: sessionsPerWeek ? Number(sessionsPerWeek) : null, price: Number(price)
        }
      });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  document.querySelectorAll("[data-plan-status-id]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await api(`/api/plans/${encodeURIComponent(button.dataset.planStatusId)}`, {
        method: "PATCH", body: { status: button.dataset.status }
      });
      await renderDashboard();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(new Error(localeText("تعذرت قراءة صورة الإيصال", language))));
    reader.readAsDataURL(file);
  });
}

async function loadPaymentReceiptPreviews(root) {
  const images = [...root.querySelectorAll("[data-payment-receipt]")];
  await Promise.all(images.map(async (image) => {
    try {
      const response = await fetch(`/api/payment-requests/${encodeURIComponent(image.dataset.paymentReceipt)}/receipt`, {
        headers: { authorization: `Bearer ${token()}` }
      });
      if (!response.ok) throw new Error(localeText("تعذر تحميل صورة الإيصال", language));
      const objectUrl = URL.createObjectURL(await response.blob());
      paymentReceiptObjectUrls.push(objectUrl);
      image.src = objectUrl;
    } catch (error) {
      const message = document.createElement("span");
      message.className = "hint";
      message.textContent = error.message;
      image.replaceWith(message);
    }
  }));
}

function startRestTimer(seconds) {
  clearInterval(restTimer);
  const timer = document.querySelector("#rest-timer");
  if (!timer) return;
  if (seconds > 0) {
    localStorage.setItem("gym_rest_timer_ends_at", String(Date.now() + seconds * 1000));
  }
  const endsAt = Number(localStorage.getItem("gym_rest_timer_ends_at"));
  if (!Number.isFinite(endsAt) || endsAt <= 0) return;
  timer.classList.remove("hidden");
  const update = () => {
    const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    if (remaining === 0) {
      clearInterval(restTimer);
      localStorage.removeItem("gym_rest_timer_ends_at");
      timer.textContent = localeText("انتهت الراحة، ابدأ الجولة التالية", language);
      toast(localeText("انتهت الراحة، ابدأ الجولة التالية", language));
      return;
    }
    timer.textContent = `${localeText("راحة متبقية", language)}: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
  };
  update();
  restTimer = setInterval(update, 1000);
}

async function submitForm(operation) {
  try {
    await operation();
    toast(ar.messages.success);
    await renderDashboard();
  } catch (error) {
    toast(error.message, true);
  }
}

async function renewMember(memberId, memberName = "") {
  try {
    const plans = (await api("/api/plans")).plans;
    if (!plans.length) return toast("أضف باقة اشتراك أولًا", true);
    const choice = prompt(`اختر رقم الباقة:\n${plans.map((p, index) => `${index + 1}. ${p.name}`).join("\n")}`);
    const index = Number(choice) - 1;
    if (!Number.isInteger(index) || !plans[index]) return;
    const today = new Date().toISOString().slice(0, 10);
    const startDate = prompt("تاريخ بداية التجديد (YYYY-MM-DD):", today);
    if (startDate === null) return;
    const endDate = prompt("تاريخ الانتهاء المخصص (اتركه فارغًا لاستخدام مدة الباقة):", "");
    if (endDate === null) return;
    const sessionCount = prompt("عدد الحصص المخصص (اتركه فارغًا لاستخدام الباقة):", "");
    if (sessionCount === null) return;
    if (sessionCount && (!Number.isInteger(Number(sessionCount)) || Number(sessionCount) <= 0)) {
      return toast("أدخل عدد حصص صحيحًا أو اترك الحقل فارغًا", true);
    }
    const body = { plan_id: plans[index].id, start_date: startDate };
    if (endDate) body.end_date = endDate;
    if (sessionCount) body.total_sessions = Number(sessionCount);
    const paidAmount = prompt(localeText("المبلغ المدفوع", language), String(plans[index].price));
    if (paidAmount === null) return;
    body.amount = Number(paidAmount);
    const dueDate = prompt(localeText("موعد استحقاق المتبقي", language),
      new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    if (dueDate === null) return;
    body.due_date = dueDate;
    body.apply_referral_credit = confirm(localeText("استخدام رصيد الإحالة المتاح", language));
    const result = await api(`/api/members/${encodeURIComponent(memberId)}/subscriptions`, {
      method: "POST", body
    });
    pendingReceipt = {
      type: "subscription", subscription: result.subscription, payment: result.payment, member_name: memberName
    };
    toast("تم تجديد الاشتراك بنجاح");
    await renderDashboard();
  } catch (error) { toast(error.message, true); }
}

async function loadComplaints() {
  const target = document.querySelector("#complaints");
  if (!target) return;
  if (!hasFeature("complaints")) {
    target.innerHTML = featureLock("complaints");
    return;
  }
  const { complaints } = await api("/api/complaints");
  target.innerHTML = complaints.length ? complaints.map((c) => `
    <article class="complaint"><strong>${esc(c.member_name)} — ${esc(localeText(ar.complaintStatuses[c.status] || c.status, language))}</strong><p>${esc(c.message)}</p>
      ${c.response ? `<p>${esc(c.response)}</p>` : ""}
      ${c.status !== "resolved" ? `<button class="button small secondary" data-resolve="${esc(c.id)}">تحديد كمحلولة</button>` : ""}</article>`).join("") :
    `<div class="empty">لا توجد شكاوى</div>`;
  localize(target);
  target.querySelectorAll("[data-resolve]").forEach((button) => button.addEventListener("click", async () => {
    const response = prompt("اكتب ردًا للمتدرب (اختياري):") || "تمت معالجة الشكوى";
    try {
      await api(`/api/complaints/${encodeURIComponent(button.dataset.resolve)}`, {
        method: "PATCH", body: { status: "resolved", response }
      });
      await loadComplaints();
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
}

async function refreshLiveData() {
  const [stats, events] = await Promise.all([
    api("/api/dashboard"),
    hasFeature("qr_attendance") ? api("/api/checkins/recent") : Promise.resolve(null)
  ]);
  dashboard = stats;
  const occupancy = document.querySelector(".stat-value");
  if (occupancy) {
    const statLabels = [...document.querySelectorAll(".stat-label")];
    const index = statLabels.findIndex((item) => item.textContent === "الموجودون الآن");
    if (index >= 0) statLabels[index].nextElementSibling.textContent = stats.occupancy;
  }
  const live = document.querySelector("#checkin-live");
  if (live && events) {
    const fresh = events.attempts.filter((attempt) => !recentAttemptIds.has(attempt.id));
    for (const attempt of fresh) {
      recentAttemptIds.add(attempt.id);
      if (attempt.approved) toast(`✅ ${attempt.member_name}: ${localeText(ar.messages.approved, language)}`);
      else toast(`❌ ${attempt.member_name}: ${localeText(attempt.reason, language)}`, true);
    }
    if (recentAttemptIds.size > 200) recentAttemptIds = new Set([...recentAttemptIds].slice(-100));
    live.innerHTML = events.attempts.slice(0, 8).map((attempt) => `
      <article class="complaint"><span class="badge ${attempt.approved ? "" : "off"}">${attempt.approved ? "مقبول" : "مرفوض"}</span>
      <strong> ${esc(attempt.member_name)}</strong><p>${esc(localeText(attempt.reason, language))}
      ${attempt.approved ? ` — ${esc(localeText(attempt.package_name || "", language))}
      · ${attempt.remaining_sessions !== null ? `${number(attempt.remaining_sessions)} ${localeText("الحصص المتبقية", language)}` :
        attempt.sessions_per_week !== null ? `${localeText("حتى", language)} ${number(attempt.sessions_per_week)} ${localeText("أيام أسبوعيًا", language)}` :
          localeText("غير محدودة", language)}
      · ${localeText("الانتهاء:", language)} ${formatDate(attempt.expiry_date)}` : ""}
      — ${new Date(attempt.created_at).toLocaleTimeString(language === "ar" ? "ar-EG" : "en-GB")}</p></article>`).join("") ||
      `<div class="empty">بانتظار عمليات المسح...</div>`;
    localize(live);
  }
  if (hasFeature("complaints")) await loadComplaints();
}

async function refreshOccupancy() {
  const data = await api("/api/occupancy");
  const counter = document.querySelector("#member-occupancy");
  if (counter) counter.textContent = number(data.occupancy);
}

async function showTrainerMemberDrawer(memberId) {
  const member = (await api("/api/members")).members.find((entry) => entry.id === memberId);
  if (!member) throw new Error(localeText("المتدرب غير موجود", language));
  const [workouts, nutrition, templates, debts] = await Promise.all([
    api(`/api/members/${encodeURIComponent(memberId)}/workouts`),
    api(`/api/members/${encodeURIComponent(memberId)}/nutrition`),
    api("/api/workout-templates"),
    api(`/api/members/${encodeURIComponent(memberId)}/debts`)
  ]);
  const drawer = document.querySelector("#trainer-member-drawer");
  const content = document.querySelector("#trainer-drawer-content");
  if (!drawer || !content) return;
  document.querySelector("#trainer-drawer-title").textContent = member.name;
  const workout = workouts.workouts[0];
  const diet = nutrition.nutrition_plans[0];
  const workoutDays = [...new Set((workout?.exercises || []).map((exercise) => exercise.day_label))];
  content.innerHTML = `
    <div class="drawer-member-summary"><span>${esc(localized(member.subscription, "plan_name") || member.subscription?.plan_name || localeText("بدون اشتراك", language))}</span>
      <span>${sessionSummary(member.subscription)}</span><span>${localeText("الانتهاء:", language)} ${formatDate(member.subscription?.end_date)}</span></div>
    <section class="drawer-plan-summary"><h3>${localeText("الديون ومواعيد السداد", language)}</h3>
      ${debts.debts.filter((debt) => debt.remaining_amount > 0).map((debt) => `
        <article class="debt-card"><strong>${money(debt.remaining_amount)} · ${localeText(debt.status, language)}</strong>
          <form class="debt-due-form" data-debt-due="${esc(debt.id)}">
            <label class="field">${localeText("موعد الاستحقاق", language)}
              <input type="date" name="due_date" value="${esc(debt.due_date)}" required></label>
            <button class="button secondary small">${localeText("تحديث الموعد", language)}</button>
          </form>
        </article>`).join("") || `<p class="muted">${localeText("لا توجد مبالغ مستحقة", language)}</p>`}
    </section>
    <div class="drawer-plan-summary"><div class="drawer-section-heading"><h3>${localeText("خطة التدريب", language)}</h3>
      ${workout ? `<button type="button" class="button secondary small" data-drawer-edit="workout">${localeText("تعديل التدريب", language)}</button>` : ""}</div>
      ${workout ? `<article class="drawer-plan-card"><div class="drawer-section-heading"><strong>${esc(workout.title)}</strong>
        <button type="button" class="button secondary small" data-drawer-clone="workout">${localeText("استنساخ الخطة", language)}</button></div>
        ${workoutDays.map((day) => `<section class="drawer-plan-day"><h4>${esc(localeText(day, language))}</h4>
          ${workout.exercises.filter((item) => item.day_label === day).map((item) => `<div class="drawer-plan-exercise">
            <strong>${esc(localized(item, "name"))}</strong>
            <p>${number(item.sets)} ${localeText("جولات", language)} × ${esc(item.reps)} · ${number(item.rest_seconds)} ${localeText("ثانية راحة", language)}
              ${item.target_weight === null ? "" : ` · ${number(item.target_weight)} ${localeText("كغ", language)}`}</p>
            ${item.notes ? `<p>${esc(item.notes)}</p>` : ""}
            <div class="drawer-log-list">${(item.completed_logs || []).map((log) =>
              `<span class="mini-chip">${formatDate(log.session_date)} · ${localeText("الجولة", language)} ${number(log.set_number)} · ${number(log.reps_completed)} ${localeText("تكرار", language)} · ${number(log.weight)} ${localeText("كغ", language)}</span>`
            ).join("") || `<small class="muted">${localeText("لا توجد جولات مكتملة", language)}</small>`}</div>
          </div>`).join("")}</section>`).join("")}</article>` :
        `<p class="muted">${localeText("لا توجد خطة تدريب", language)}</p>`}</div>
    <div class="drawer-plan-summary"><div class="drawer-section-heading"><h3>${localeText("خطة التغذية", language)}</h3>
      ${diet ? `<button type="button" class="button secondary small" data-drawer-edit="nutrition">${localeText("تعديل التغذية", language)}</button>` : ""}</div>
      ${diet ? `<article class="drawer-plan-card"><div class="drawer-section-heading"><strong>${esc(diet.title)}</strong>
        <button type="button" class="button secondary small" data-drawer-clone="nutrition">${localeText("استنساخ الخطة", language)}</button></div>
        <p>${esc(diet.content || "")}</p>
        ${diet.meals.map((meal) => `<section class="drawer-plan-day"><h4>${esc(localeText(meal.title || meal.meal_type, language))}</h4>
          ${meal.items.map((item) => `<div class="drawer-plan-exercise"><strong>${esc(localized(item, "food_name"))}</strong>
            <p>${item.quantity_g === null ? number(item.quantity) : number(item.quantity_g)} ${item.quantity_g === null ? localeText("الحصة", language) : "g"} ·
              ${number(item.calories_total)} kcal · ${number(item.protein_total)} g ${localeText("البروتين", language)} ·
              ${number(item.carbs_total)} g ${localeText("الكربوهيدرات", language)} · ${number(item.fats_total)} g ${localeText("الدهون", language)}</p>
          </div>`).join("")}</section>`).join("")}
        <h4>${localeText("الأهداف اليومية", language)}</h4>${macroGrid(diet.daily_targets || {})}
        <h4>${localeText("الإجمالي اليومي", language)}</h4>${macroGrid(diet.daily_totals || {})}</article>` :
        `<p class="muted">${localeText("لا توجد خطة تغذية", language)}</p>`}</div>
    <div class="drawer-actions">
      <button type="button" class="button" data-drawer-new="workout">${localeText("إنشاء تمرين", language)}</button>
      <button type="button" class="button secondary" data-drawer-new="nutrition">${localeText("إنشاء خطة تغذية", language)}</button>
    </div>
    ${templates.templates.length ? `<form id="drawer-template-apply" class="template-apply-inline">
      <label class="field">${localeText("تطبيق قالب على هذا المتدرب", language)}<select name="template_id">
        ${templates.templates.map((template) => `<option value="${esc(template.id)}">${esc(localeText(template.title, language))}</option>`).join("")}</select></label>
      <button class="button secondary">${localeText("تطبيق القالب", language)}</button>
    </form>` : ""}`;
  document.querySelector("#trainer-drawer-editor").innerHTML = "";
  localize(content);
  drawer.showModal();
  content.querySelectorAll(".debt-due-form").forEach((form) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const due_date = new FormData(form).get("due_date");
    try {
      await api(`/api/debts/${encodeURIComponent(form.dataset.debtDue)}`, { method: "PATCH", body: { due_date } });
      await showTrainerMemberDrawer(memberId);
      toast(ar.messages.success);
    } catch (error) { toast(error.message, true); }
  }));
  content.querySelectorAll("[data-drawer-edit]").forEach((button) => button.addEventListener("click", () => {
    const plan = button.dataset.drawerEdit === "workout" ? workout : diet;
    showTrainerPlanForm(memberId, button.dataset.drawerEdit, "trainer-drawer-editor", plan)
      .catch((error) => toast(error.message, true));
  }));
  content.querySelectorAll("[data-drawer-new]").forEach((button) => button.addEventListener("click", () => {
    showTrainerPlanForm(memberId, button.dataset.drawerNew, "trainer-drawer-editor")
      .catch((error) => toast(error.message, true));
  }));
  content.querySelectorAll("[data-drawer-clone]").forEach((button) => button.addEventListener("click", () => {
    const kind = button.dataset.drawerClone;
    const source = kind === "workout" ? workout : diet;
    showTrainerPlanForm(memberId, kind, "trainer-drawer-editor", {
      ...source, id: null, title: `${source.title} - ${localeText("نسخة", language)}`
    }).catch((error) => toast(error.message, true));
  }));
  content.querySelector("#drawer-template-apply")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const { template_id: templateId } = Object.fromEntries(new FormData(event.currentTarget));
      await api(`/api/workout-templates/${encodeURIComponent(templateId)}/apply`, {
        method: "POST", body: { member_id: memberId }
      });
      toast(ar.messages.success);
      drawer.close();
      await renderDashboard();
    } catch (error) { toast(error.message, true); }
  });
}

async function showTrainerPlanForm(memberId = "", initialKind = "workout", targetId = "trainer-plan-form", existingPlan = null) {
  const [exerciseResult, foodResult, memberResult] = await Promise.all([
    api("/api/exercises"), api("/api/foods"), memberId ? Promise.resolve({ members: [] }) : api("/api/members")
  ]);
  const exercises = exerciseResult.exercises;
  const foods = foodResult.foods;
  const target = document.getElementById(targetId);
  if (!target) return;
  const editingExisting = Boolean(existingPlan?.id);
  const mealTypes = [
    ["breakfast", "الإفطار"], ["lunch", "الغداء"], ["dinner", "العشاء"], ["snack", "وجبة خفيفة"]
  ];
  const days = ["Day 1"];
  const initialExercises = initialKind === "workout" && existingPlan?.exercises ? existingPlan.exercises : [];
  for (const exercise of initialExercises) {
    if (!days.includes(exercise.day_label)) days.push(exercise.day_label);
  }
  const dayOptions = (selected = days[0]) => days.map((day) =>
    `<option value="${esc(day)}" ${day === selected ? "selected" : ""}>${esc(localeText(day, language))}</option>`).join("");
  const exerciseRow = (entry = {}) => {
    const selectedExercise = exercises.find((item) => item.id === entry.exercise_id);
    return `<article class="selected-exercise-row" data-selected-exercise="${esc(entry.exercise_id || "")}">
      <div class="selected-exercise-title"><strong>${esc(selectedExercise ? localized(selectedExercise, "name") : "")}</strong>
        <button type="button" class="icon-button" data-remove-exercise aria-label="${localeText("إزالة التمرين", language)}">×</button></div>
      <input type="hidden" name="exercise_id" value="${esc(entry.exercise_id || "")}">
      <div class="inline-exercise-fields">
        <label class="field">${localeText("يوم التدريب", language)}<select name="day_label">${dayOptions(entry.day_label || days[0])}</select></label>
        <label class="field">${localeText("الجولات", language)}<input name="sets" type="number" min="1" value="${esc(entry.sets ?? 3)}"></label>
        <label class="field">${localeText("التكرارات", language)}<input name="reps" value="${esc(entry.reps || "8-12")}"></label>
        <label class="field">${localeText("الراحة بالثواني", language)}<input name="rest_seconds" type="number" min="0" value="${esc(entry.rest_seconds ?? 60)}"></label>
        <label class="field">${localeText("الوزن المستهدف (كغ)", language)}<input name="target_weight" type="number" min="0" step="0.5" value="${esc(entry.target_weight ?? "")}"></label>
      </div>
      <label class="field">${localeText("ملاحظات التمرين", language)}<input name="exercise_notes" value="${esc(entry.notes || "")}"></label>
    </article>`;
  };
  const foodRow = (item = {}, index = 0) => {
    const food = foods.find((entry) => entry.id === item.food_id);
    const alternative = foods.find((entry) => entry.id === item.alternative_food_id);
    const listId = `food-options-${targetId}-${index}`;
    const quantityInGrams = item.quantity_g !== null && item.quantity_g !== undefined;
    return `<div class="nutrition-food-row" data-food-row>
      <label class="field">${localeText("بحث في الكتالوج المحلي", language)}
        <input class="food-search" list="${esc(listId)}" value="${esc(food ? localized(food, "name") : "")}" placeholder="${localeText("اكتب اسم الطعام...", language)}">
        <datalist id="${esc(listId)}">${foods.map((entry) =>
          `<option value="${esc(localized(entry, "name"))}"></option>`).join("")}</datalist>
      </label>
      <input type="hidden" class="food-choice" value="${esc(item.food_id || "")}">
      <label class="field">${localeText("البديل", language)}<select class="food-alternative">
        <option value="">${localeText("لا يوجد", language)}</option>${foods.map((entry) =>
          `<option value="${esc(entry.id)}" ${entry.id === item.alternative_food_id ? "selected" : ""}>${esc(localized(entry, "name"))}</option>`).join("")}
      </select></label>
      <label class="field">${localeText("الكمية", language)}<span class="food-quantity-control">
        <input class="food-quantity-g" type="number" min="0.1" step="0.1" value="${esc(quantityInGrams ? item.quantity_g : item.quantity ?? 100)}">
        <select class="food-unit" aria-label="${localeText("وحدة الكمية", language)}">
          <option value="g" ${quantityInGrams || !item.quantity ? "selected" : ""}>g</option>
          <option value="serving" ${!quantityInGrams && item.quantity ? "selected" : ""}>${localeText("الحصة", language)}</option>
        </select></span></label>
      <button type="button" class="icon-button food-remove" data-remove-food aria-label="${localeText("إزالة الطعام", language)}">×</button>
      <div class="alternative-preview"></div>
    </div>`;
  };
  const mealTitle = (type) => mealTypes.find(([mealType]) => mealType === type)?.[1] || "وجبة خفيفة";
  const existingMeals = initialKind === "nutrition" && existingPlan?.meals ? existingPlan.meals : [];
  const initialWorkout = initialKind === "workout";
  target.innerHTML = `<form id="workout-form" class="plan-builder" data-kind="${initialKind}" data-existing-id="${esc(existingPlan?.id || "")}">
    ${!memberId ? `<label class="field builder-member-field">${localeText("المتدرب", language)}<select name="member_id" id="builder-member-select" required>
      ${memberResult.members.map((member) => `<option value="${esc(member.id)}">${esc(member.name)}</option>`).join("")}</select></label>` :
      `<input type="hidden" name="member_id" value="${esc(memberId)}">`}
    <div class="segmented-control" role="tablist">
      <button type="button" class="${initialWorkout ? "active" : ""}" data-plan-kind="workout">${localeText("تدريب", language)}</button>
      <button type="button" class="${initialWorkout ? "" : "active"}" data-plan-kind="nutrition">${localeText("تغذية", language)}</button>
    </div>
    <input type="hidden" name="kind" value="${initialKind}">
    <div class="form-grid builder-common">
      <label class="field">${localeText("العنوان", language)}<input name="title" required value="${esc(existingPlan?.title || "")}"></label>
      <label class="field">${localeText("ملاحظات / محتوى", language)}<input name="notes" value="${esc(existingPlan?.notes || existingPlan?.content || "")}"></label>
    </div>
    <section class="builder-section workout-builder-options" ${initialWorkout ? "" : "hidden"}>
      <div class="builder-section-heading"><div><span class="eyebrow">${localeText("باني التمرين", language)}</span><h3>${localeText("أضف تمارين إلى أيام التدريب", language)}</h3></div>
        <div class="day-tools"><label class="field">${localeText("اليوم المحدد", language)}<select id="builder-current-day">${dayOptions()}</select></label>
          <button type="button" class="button secondary small" id="add-workout-day">+ ${localeText("إضافة يوم", language)}</button></div></div>
      <div class="exercise-picker">
        <div class="picker-filters">
          <label class="field">${localeText("ابحث عن تمرين", language)}<input type="search" id="builder-exercise-search" placeholder="${localeText("اسم التمرين أو العضلة...", language)}"></label>
          <label class="field">${localeText("العضلة المستهدفة", language)}<select id="builder-muscle"><option value="">${localeText("كل العضلات", language)}</option>
            ${[...new Set(exercises.map((exercise) => localized(exercise, "muscle_group")))].filter(Boolean).map((muscle) =>
              `<option value="${esc(muscle)}">${esc(muscle)}</option>`).join("")}</select></label>
          <label class="field">${localeText("المعدات", language)}<select id="builder-equipment"><option value="">${localeText("كل المعدات", language)}</option>
            ${[...new Set(exercises.map((exercise) => localized(exercise, "equipment")))].filter(Boolean).map((equipment) =>
              `<option value="${esc(equipment)}">${esc(equipment)}</option>`).join("")}</select></label>
        </div>
        <div class="exercise-picker-results" id="exercise-picker-results">${exercises.map((exercise) => `
          <article class="picker-exercise" data-picker-exercise="${esc([localized(exercise, "name"), localized(exercise, "muscle_group"), localized(exercise, "equipment")].join(" ").toLocaleLowerCase())}"
            data-picker-muscle="${esc(localized(exercise, "muscle_group"))}" data-picker-equipment="${esc(localized(exercise, "equipment"))}">
            <img src="/assets/male-athlete.svg" alt="${localeText("رسم توضيحي لرياضي رجل", language)}">
            <div><strong>${esc(localized(exercise, "name"))}</strong><small>${esc(localized(exercise, "muscle_group"))} · ${esc(localized(exercise, "equipment"))}</small></div>
            <button type="button" class="button secondary small" data-add-exercise="${esc(exercise.id)}">+ ${localeText("إضافة", language)}</button>
          </article>`).join("") || `<div class="empty">${localeText("لا توجد تمارين", language)}</div>`}</div>
      </div>
      <div class="selected-exercises-heading"><h3>${localeText("تمارين خطتك", language)} <span id="selected-exercise-count">0</span></h3></div>
      <div id="selected-workout-exercises" class="selected-exercises">${initialExercises.map((entry) => exerciseRow(entry)).join("") ||
        `<div class="empty">${localeText("أضف تمرينًا من المكتبة للبدء", language)}</div>`}</div>
      <label class="template-save-toggle"><input name="save_as_template" type="checkbox" ${editingExisting ? "disabled" : ""}>
        ${localeText("حفظ هذه الخطة كقالب قابل لإعادة الاستخدام", language)}</label>
    </section>
    <section class="builder-section nutrition-builder-options" ${initialWorkout ? "hidden" : ""}>
      <div class="builder-section-heading"><div><span class="eyebrow">${localeText("نظام الوجبات", language)}</span><h3>${localeText("اختر الطعام من الكتالوج المحلي", language)}</h3></div>
        <span class="badge">${foods.length} ${localeText("أطعمة جاهزة", language)}</span></div>
      <div id="nutrition-targets" class="macro-target-fields">
        <label class="field">${localeText("هدف السعرات اليومي", language)}<input name="target_calories" type="number" min="0" step="1" value="${esc(existingPlan?.daily_targets?.calories ?? "")}"></label>
        <label class="field">${localeText("هدف البروتين (غ)", language)}<input name="target_protein" type="number" min="0" step="1" value="${esc(existingPlan?.daily_targets?.protein ?? "")}"></label>
        <label class="field">${localeText("هدف الكربوهيدرات (غ)", language)}<input name="target_carbs" type="number" min="0" step="1" value="${esc(existingPlan?.daily_targets?.carbs ?? "")}"></label>
        <label class="field">${localeText("هدف الدهون (غ)", language)}<input name="target_fats" type="number" min="0" step="1" value="${esc(existingPlan?.daily_targets?.fats ?? "")}"></label>
      </div>
      <div class="nutrition-meal-grid">${mealTypes.map(([type, title]) => {
        const existingMeal = existingMeals.find((meal) => meal.meal_type === type);
        const items = existingMeal?.items || [];
        return `<section class="meal-card" data-meal-card="${type}">
          <div class="meal-heading"><h3>${localeText(title, language)}</h3><button type="button" class="button secondary small" data-add-food="${type}">+ ${localeText("إضافة طعام", language)}</button></div>
          <div class="food-rows">${items.map((item, index) => foodRow(item, `${type}-${index}`)).join("") || foodRow({}, `${type}-0`)}</div>
          <div class="meal-macros" data-meal-macros="${type}">${macroGrid({ calories: 0, protein: 0, carbs: 0, fats: 0 })}</div>
        </section>`;
      }).join("")}</div>
      <div id="daily-macros" class="daily-macros"><h3>${localeText("الإجمالي اليومي", language)}</h3>
        ${macroGrid({ calories: 0, protein: 0, carbs: 0, fats: 0 })}
        ${macroProgress({ calories: 0, protein: 0, carbs: 0, fats: 0 }, {})}</div>
    </section>
    <div class="builder-footer"><button class="button">${editingExisting ? localeText("حفظ التعديلات", language) : localeText("حفظ الخطة", language)}</button>
      <button type="button" class="button secondary" data-cancel-builder>${localeText("إلغاء", language)}</button></div>
  </form>`;
  localize(target);
  const form = target.querySelector("#workout-form");
  const selectedList = form.querySelector("#selected-workout-exercises");
  const updateExerciseCount = () => {
    const count = selectedList.querySelectorAll("[data-selected-exercise]").length;
    form.querySelector("#selected-exercise-count").textContent = number(count);
    const placeholder = selectedList.querySelector(".empty");
    if (count && placeholder) placeholder.remove();
    if (!count && !placeholder) selectedList.innerHTML = `<div class="empty">${localeText("أضف تمرينًا من المكتبة للبدء", language)}</div>`;
  };
  updateExerciseCount();
  form.querySelectorAll("[data-add-exercise]").forEach((button) => button.addEventListener("click", () => {
    const exercise = exercises.find((entry) => entry.id === button.dataset.addExercise);
    if (!exercise || selectedList.querySelector(`[data-selected-exercise="${CSS.escape(exercise.id)}"]`)) return;
    const currentDay = form.querySelector("#builder-current-day").value;
    const wrapper = document.createElement("div");
    wrapper.innerHTML = exerciseRow({ exercise_id: exercise.id, day_label: currentDay });
    const row = wrapper.firstElementChild;
    selectedList.querySelector(".empty")?.remove();
    selectedList.append(row);
    localize(row);
    updateExerciseCount();
  }));
  selectedList.addEventListener("click", (event) => {
    if (event.target.closest("[data-remove-exercise]")) {
      event.target.closest("[data-selected-exercise]")?.remove();
      updateExerciseCount();
    }
  });
  form.querySelector("#add-workout-day").addEventListener("click", () => {
    const day = `Day ${days.length + 1}`;
    days.push(day);
    const option = `<option value="${esc(day)}">${esc(localeText(day, language))}</option>`;
    const current = form.querySelector("#builder-current-day");
    current.insertAdjacentHTML("beforeend", option);
    current.value = day;
    selectedList.querySelectorAll('select[name="day_label"]').forEach((select) => {
      select.insertAdjacentHTML("beforeend", option);
    });
  });
  const filterPicker = () => {
    const query = form.querySelector("#builder-exercise-search").value.trim().toLocaleLowerCase();
    const muscle = form.querySelector("#builder-muscle").value;
    const equipment = form.querySelector("#builder-equipment").value;
    form.querySelectorAll("[data-picker-exercise]").forEach((row) => {
      row.hidden = !row.dataset.pickerExercise.includes(query) ||
        Boolean(muscle && row.dataset.pickerMuscle !== muscle) ||
        Boolean(equipment && row.dataset.pickerEquipment !== equipment);
    });
  };
  form.querySelector("#builder-exercise-search").addEventListener("input", filterPicker);
  form.querySelector("#builder-muscle").addEventListener("change", filterPicker);
  form.querySelector("#builder-equipment").addEventListener("change", filterPicker);
  form.querySelectorAll("[data-plan-kind]").forEach((button) => button.addEventListener("click", () => {
    const kind = button.dataset.planKind;
    form.dataset.kind = kind;
    form.elements.namedItem("kind").value = kind;
    form.querySelectorAll("[data-plan-kind]").forEach((entry) => entry.classList.toggle("active", entry === button));
    form.querySelector(".workout-builder-options").hidden = kind !== "workout";
    form.querySelector(".nutrition-builder-options").hidden = kind !== "nutrition";
  }));
  const refreshMacros = () => {
    const daily = { calories: 0, protein: 0, carbs: 0, fats: 0 };
    const targets = {
      calories: Number(form.elements.namedItem("target_calories").value) || 0,
      protein: Number(form.elements.namedItem("target_protein").value) || 0,
      carbs: Number(form.elements.namedItem("target_carbs").value) || 0,
      fats: Number(form.elements.namedItem("target_fats").value) || 0
    };
    for (const [type] of mealTypes) {
      const meal = form.querySelector(`[data-meal-card="${type}"]`);
      const totals = { calories: 0, protein: 0, carbs: 0, fats: 0 };
      meal.querySelectorAll(".nutrition-food-row").forEach((row) => {
        const query = row.querySelector(".food-search").value.trim().toLocaleLowerCase();
        const food = foods.find((entry) => localized(entry, "name").toLocaleLowerCase() === query);
        const foodId = food?.id || "";
        row.querySelector(".food-choice").value = foodId;
        const quantityInput = Number(row.querySelector(".food-quantity-g").value) || 0;
        const quantity = food && row.querySelector(".food-unit").value === "serving"
          ? quantityInput * food.serving_weight_g : quantityInput;
        const alternative = foods.find((entry) => entry.id === row.querySelector(".food-alternative").value);
        const preview = row.querySelector(".alternative-preview");
        if (!food || quantity <= 0) {
          preview.innerHTML = "";
          return;
        }
        for (const macro of Object.keys(totals)) totals[macro] += food[macro] * quantity / 100;
        preview.innerHTML = alternative
          ? `<span>${localeText("مغذيات البديل", language)} · ${esc(localized(alternative, "name"))}</span>${macroGrid(Object.fromEntries(
            Object.keys(totals).map((macro) => [macro, alternative[macro] * quantity / 100])))}`
          : "";
      });
      meal.querySelector(`[data-meal-macros="${type}"]`).innerHTML = macroGrid(totals);
      for (const macro of Object.keys(daily)) daily[macro] += totals[macro];
    }
    form.querySelector("#daily-macros").innerHTML = `<h3>${localeText("الإجمالي اليومي", language)}</h3>${macroGrid(daily)}${macroProgress(daily, targets)}`;
    localize(form.querySelector("#daily-macros"));
  };
  const addFoodRow = (type) => {
    const rows = form.querySelector(`[data-meal-card="${type}"] .food-rows`);
    const index = rows.querySelectorAll(".nutrition-food-row").length;
    rows.insertAdjacentHTML("beforeend", foodRow({}, `${type}-${index}`));
    localize(rows.lastElementChild);
  };
  form.addEventListener("input", refreshMacros);
  form.addEventListener("change", refreshMacros);
  form.addEventListener("click", (event) => {
    const addFood = event.target.closest("[data-add-food]");
    if (addFood) addFoodRow(addFood.dataset.addFood);
    if (event.target.closest("[data-remove-food]")) {
      event.target.closest(".nutrition-food-row")?.remove();
      refreshMacros();
    }
    if (event.target.closest("[data-cancel-builder]")) {
      if (targetId === "trainer-drawer-editor") target.innerHTML = "";
      else target.innerHTML = `<div class="empty">${localeText("اختر نوع الخطة للبدء", language)}</div>`;
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const selectedMemberId = data.member_id || memberId;
    if (!selectedMemberId) {
      toast(localeText("اختر متدربًا أولًا", language), true);
      return;
    }
    try {
      if (data.kind === "nutrition") {
        const meals = mealTypes.map(([type, title]) => {
          const meal = form.querySelector(`[data-meal-card="${type}"]`);
          const items = [...meal.querySelectorAll(".nutrition-food-row")].flatMap((row) => {
            const foodId = row.querySelector(".food-choice").value;
            if (!foodId) return [];
            const amount = Number(row.querySelector(".food-quantity-g").value);
            const food = foods.find((entry) => entry.id === foodId);
            if (!food) return [];
            return [{
              food_id: foodId,
              alternative_food_id: row.querySelector(".food-alternative").value || null,
              quantity: 1,
              quantity_g: row.querySelector(".food-unit").value === "serving"
                ? amount * food.serving_weight_g : amount
            }];
          });
          return { meal_type: type, title, items };
        });
        const payload = {
          title: data.title, content: data.notes || "", meals,
          target_calories: data.target_calories || null,
          target_protein: data.target_protein || null,
          target_carbs: data.target_carbs || null,
          target_fats: data.target_fats || null
        };
        if (editingExisting) {
          await api(`/api/nutrition/${encodeURIComponent(existingPlan.id)}`, { method: "PATCH", body: payload });
        } else {
          await api(`/api/members/${encodeURIComponent(selectedMemberId)}/nutrition`, { method: "POST", body: payload });
        }
      } else {
        const exerciseRows = [...form.querySelectorAll("[data-selected-exercise]")].map((row) => ({
          exercise_id: row.querySelector('[name="exercise_id"]').value,
          sets: Number(row.querySelector('[name="sets"]').value),
          reps: row.querySelector('[name="reps"]').value,
          day_label: row.querySelector('[name="day_label"]').value,
          rest_seconds: Number(row.querySelector('[name="rest_seconds"]').value),
          target_weight: row.querySelector('[name="target_weight"]').value || null,
          notes: row.querySelector('[name="exercise_notes"]').value
        }));
        if (!exerciseRows.length) {
          toast(localeText("أضف تمرينًا واحدًا على الأقل", language), true);
          return;
        }
        const payload = { title: data.title, notes: data.notes || "", exercises: exerciseRows };
        if (editingExisting) {
          await api(`/api/workouts/${encodeURIComponent(existingPlan.id)}`, { method: "PATCH", body: payload });
        } else {
          if (form.elements.namedItem("save_as_template").checked) {
            await api("/api/workout-templates", {
              method: "POST", body: { title: data.title, notes: data.notes || "", exercises: exerciseRows }
            });
          }
          await api(`/api/members/${encodeURIComponent(selectedMemberId)}/workouts`, { method: "POST", body: payload });
        }
      }
      toast(ar.messages.success);
      await renderDashboard();
    } catch (error) { toast(error.message, true); }
  });
  refreshMacros();
}

async function startCamera() {
  const wrap = document.querySelector("#camera-wrap");
  const result = document.querySelector("#member-checkin-result");
  document.querySelector("#camera-modal")?.showModal();
  wrap?.classList.remove("hidden");
  if (!window.Html5Qrcode || !navigator.mediaDevices?.getUserMedia) {
    toast(localeText("الكاميرا لا تدعم قراءة QR في هذا المتصفح. أدخل رابط الرمز يدويًا.", language));
    await promptQrFallback();
    return;
  }
  try {
    wrap.classList.remove("hidden");
    scanActive = true;
    qrScanner = new window.Html5Qrcode("camera-reader", { verbose: false });
    await qrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
      async (decodedText) => {
        if (!scanActive) return;
        scanActive = false;
        await stopCamera();
        await submitQrCode(decodedText);
      },
      () => {}
    );
  } catch (error) {
    await stopCamera();
    result.innerHTML = `<div class="notice error">${esc(localeText("تعذر تشغيل الكاميرا. اسمح بالوصول للكاميرا واستخدم HTTPS، أو أدخل رابط الرمز يدويًا.", language))}</div>`;
    toast(localeText("تعذر تشغيل الكاميرا. اسمح بالوصول للكاميرا واستخدم HTTPS، أو أدخل رابط الرمز يدويًا.", language), true);
    await promptQrFallback();
  }
}

async function stopCamera() {
  scanActive = false;
  const scanner = qrScanner;
  qrScanner = null;
  if (scanner) {
    try {
      if (scanner.isScanning) await scanner.stop();
      scanner.clear();
    } catch (error) {
      console.error("Could not clean up the QR scanner:", error);
    }
  }
  document.querySelector("#camera-wrap")?.classList.add("hidden");
  document.querySelector("#camera-modal")?.close();
}

async function promptQrFallback() {
  const scanned = prompt(localeText("أدخل رابط رمز الاستقبال أو رمز QR:", language));
  if (scanned) await submitQrCode(scanned);
}

async function submitQrCode(value) {
  const result = document.querySelector("#member-checkin-result");
  let qrToken = value.trim();
  try {
    if (qrToken.startsWith("http://") || qrToken.startsWith("https://")) {
      qrToken = new URL(qrToken).searchParams.get("token");
    }
    if (currentUser.role === "trainer" || currentUser.role === "receptionist") {
      const response = await api("/api/staff/attendance/scan", {
        method: "POST", body: { qr_token: qrToken }
      });
      if (result) result.innerHTML = `<div class="notice">${localeText(
        response.action === "check_in" ? "تم تسجيل دخول الموظف" : "تم تسجيل خروج الموظف", language)}</div>`;
      toast(localeText("تم تسجيل الحضور بنجاح", language));
      await renderDashboard();
      if (currentUser.role === "trainer") {
        document.querySelector('[data-tab="trainer-attendance"]')?.click();
      }
      return;
    }
    const response = await api("/api/check-in", { method: "POST", body: { qr_token: qrToken } });
    if (result) result.innerHTML = `<div class="notice">✅ ${esc(response.member_name)} — ${localeText("تم قبول الحضور", language)}.
      ${esc(localeText(response.plan_name, language))} | ${sessionSummary(response)} | ${localeText("الانتهاء:", language)} ${formatDate(response.expiry_date)}</div>`;
    toast(ar.messages.approved);
    dashboard = await api("/api/dashboard");
    await refreshOccupancy();
    const attendance = await api("/api/checkins/mine");
    const attendanceList = document.querySelector(".attendance-list");
    if (attendanceList) attendanceList.innerHTML = attendanceRows(attendance.checkins);
  } catch (error) {
    const detail = error.data || {};
    if (result) result.innerHTML = `<div class="notice error">❌ ${esc(localeText(detail.reason || error.message, language))}</div>`;
    toast(detail.reason || error.message, true);
  }
}

async function checkPendingQr() {
  const qrToken = new URLSearchParams(location.search).get("token");
  if (qrToken && currentUser?.role === "member") await submitQrCode(qrToken);
}

async function init() {
  if (!token()) return loginScreen();
  try {
    const { user, renewal, capabilities } = await api("/api/auth/me");
    currentUser = user;
    currentRenewal = renewal || null;
    currentCapabilities = capabilities || {};
    await renderDashboard();
    await checkPendingQr();
  } catch {
    localStorage.removeItem("gym_token");
    loginScreen();
  }
}

localize(document);
init();
