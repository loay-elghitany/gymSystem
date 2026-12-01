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

const app = document.querySelector("#app");
let language = localStorage.getItem("gym_language") || "ar";
let currentUser = null;
let dashboard = null;
let theme = localStorage.getItem("gym_theme") || "light";
let recentAttemptIds = new Set();
let pollTimer = null;
let restTimer = null;
let qrScanner = null;
let scanActive = false;

const token = () => localStorage.getItem("gym_token");
const t = (text) => localeText(text, language);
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
  root.querySelectorAll?.("[placeholder], [aria-label], [title]").forEach((element) => {
    for (const attribute of ["placeholder", "aria-label", "title"]) {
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

function loginScreen() {
  app.innerHTML = `
    <main class="login-wrap">
      <form class="login-card" id="login-form">
        <div class="login-tools">${themeButton()}${languageButton()}</div>
        <div class="brand-mark">ج</div>
        <h1>${ar.title}</h1>
        <p class="muted">منصة واحدة لإدارة ناديك ومتابعة أعضائك</p>
        <label class="field">${ar.username}<input name="username" autocomplete="username" required></label>
        <label class="field">${ar.password}<input name="password" type="password" autocomplete="current-password" required></label>
        <div id="login-error" class="notice error hidden" role="alert"></div>
        <button class="button" type="submit" style="width:100%">${ar.login}</button>
        <p class="hint" style="margin:16px 0 0">للتجربة المحلية: admin / Admin123! أو owner / Owner123!</p>
      </form>
    </main>`;
  localize(app);
  bindLanguageButton();
  bindThemeButton();
  document.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api("/api/auth/login", { method: "POST", body: form });
      localStorage.setItem("gym_token", result.token);
      currentUser = result.user;
      await renderDashboard();
      await checkPendingQr();
    } catch (error) {
      const notice = document.querySelector("#login-error");
      notice.textContent = localeText(error.message, language);
      notice.classList.remove("hidden");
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
  return `${search}${table(members, ["المتدرب", "الباقة", "الانتهاء", "الحصص المتبقية", ...(includeActions ? ["إجراءات"] : [])],
    (member) => {
      const subscription = member.subscription;
      const status = !subscription ? "none" : subscription.active ? "active" : "expired";
      const sessions = !subscription ? "none" : subscription.remaining_sessions === null
        ? subscription.sessions_per_week !== null ? "weekly" : "unlimited"
        : Number(subscription.remaining_sessions) === 0 ? "zero" : Number(subscription.remaining_sessions);
      return `<tr data-member-row data-member-status="${status}" data-member-expiry="${esc(subscription?.end_date || "")}"
        data-member-sessions="${esc(sessions)}"><td>${esc(member.name)}</td>
      <td>${esc(localized(subscription, "plan_name") || subscription?.plan_name || "بدون اشتراك")}</td>
      <td>${formatDate(member.subscription?.end_date)}</td>
      <td>${sessionSummary(member.subscription)}</td>
      ${includeActions ? `<td><div class="actions">${currentUser?.role === "trainer"
        ? `<button class="button small secondary" data-workout="${esc(member.id)}">الخطط</button>`
        : `${currentUser?.role === "receptionist" ? `<button class="button small" data-manual-checkin="${esc(member.id)}">تسجيل حضور يدوي</button>` : ""}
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

function reportSummary(reports) {
  const maxHourCount = Math.max(1, ...reports.peak_hours.map((row) => row.count));
  const complaintCount = reports.complaints.reduce((sum, item) => sum + item.count, 0);
  return `<div class="form-grid">
      <div><span class="stat-label">الإيراد خلال الفترة</span><div class="stat-value">${money(reports.revenue)}</div></div>
      <div><span class="stat-label">اشتراكات نشطة</span><div class="stat-value">${number(reports.active_members)}</div></div>
      <div><span class="stat-label">تنتهي خلال أسبوع</span><div class="stat-value">${number(reports.expiring_members)}</div></div>
      <div><span class="stat-label">اشتراكات منتهية</span><div class="stat-value">${number(reports.expired_members)}</div></div>
      <div><span class="stat-label">اشتراكات جديدة / مجددة</span><div class="stat-value">${number(reports.new_subscriptions)} / ${number(reports.renewed_subscriptions)}</div></div>
      <div><span class="stat-label">الحضور في الفترة</span><div class="stat-value">${number(reports.checkins)}</div></div>
      <div><span class="stat-label">الشكاوى في جميع الحالات</span><div class="stat-value">${number(complaintCount)}</div></div>
      </div>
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
  const [members, plans, staff, reports] = await Promise.all([
    api("/api/members"), api("/api/plans"), api("/api/users"),
    api(`/api/reports/financial?from=${firstOfMonth}&to=${today}`)
  ]);
  const trainers = staff.users.filter((item) => item.role === "trainer");
  const staffTable = table(staff.users.filter((item) => item.role !== "owner"),
    ["الموظف", "الدور", "الحالة", "إجراءات"],
    (item) => `<tr><td>${esc(item.name)}</td><td>${ar.roles[item.role]}</td>
      <td><span class="badge ${item.status === "active" ? "" : "off"}">${item.status === "active" ? "نشط" : "موقوف"}</span></td>
      <td><div class="actions"><button class="button small secondary" data-staff-name="${esc(item.id)}">تعديل الاسم</button>
      <button class="button small ${item.status === "active" ? "danger" : ""}" data-staff-status="${esc(item.id)}" data-status="${item.status === "active" ? "inactive" : "active"}">
      ${item.status === "active" ? "إيقاف" : "تفعيل"}</button></div></td></tr>`);
  return `
    ${card("إضافة باقة اشتراك", `<form id="plan-form" class="form-grid">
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
          ${p.status === "active" ? "إيقاف" : "تفعيل"}</button></td></tr>`)}</div>`, "span-6")}
    ${card("إضافة موظف", `<form id="staff-form" class="form-grid">
      <label class="field">${ar.name}<input name="name" required></label>
      <label class="field">${ar.username}<input name="username" required></label>
      <label class="field">${ar.password}<input name="password" type="password" minlength="8" required></label>
      <label class="field">الدور<select name="role"><option value="receptionist">الاستقبال</option><option value="trainer">المدرب</option></select></label>
      <div class="field full"><button class="button">${ar.save}</button></div></form><hr>${staffTable}`, "span-6")}
    ${card("تسجيل متدرب", memberForm(plans.plans.filter((plan) => plan.status === "active"), trainers), "span-6")}
    ${card("المتدربون", memberRows(members.members, true), "span-6")}
    ${card("التقارير المالية والتشغيلية", `<form id="report-filter" class="form-grid">
      <label class="field">من تاريخ<input type="date" name="from" value="${firstOfMonth}" required></label>
      <label class="field">إلى تاريخ<input type="date" name="to" value="${today}" required></label>
      <button class="button">تحديث التقرير</button></form>
      <div id="report-results">${reportSummary(reports)}</div>
      `, "span-6")}
    ${card("الشكاوى", `<div id="complaints">جارٍ تحميل الشكاوى...</div>`, "span-6")}`;
}

function memberForm(plans, trainers) {
  return `<form id="member-form" class="form-grid">
    <label class="field">${ar.name}<input name="name" required></label>
    <label class="field">${ar.username}<input name="username" required></label>
    <label class="field">${ar.password}<input name="password" type="password" minlength="8" required></label>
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
  const [qr, members, renewals] = await Promise.all([
    api("/api/reception/qr"), api("/api/members"), api("/api/renewals")
  ]);
  const plans = (await api("/api/plans")).plans;
  return `
    ${card("رمز الاستقبال الثابت", `<div class="center"><img class="qr" src="${qr.qr_code}" alt="رمز QR ثابت لتسجيل الحضور">
      <p class="hint">${esc(qr.gym_name)} — يُمسح من حساب المتدرب بعد تسجيل الدخول</p>
      <button id="copy-qr" class="button secondary" type="button">نسخ رابط الرمز</button></div>`, "span-4")}
    ${card("تأكيد الحضور المباشر", `<div id="checkin-live" aria-live="polite"><div class="empty">بانتظار عمليات المسح...</div></div>`, "span-8")}
    ${card("تسجيل متدرب جديد", memberForm(plans, []), "span-6")}
    ${card("قائمة المتدربين", memberRows(members.members, true), "span-6")}
    ${card("تجديدات خلال ٧ أيام", table(renewals.renewals, ["المتدرب", "الباقة", "تاريخ الانتهاء", "الحصص"],
      (row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.plan_name)}</td><td>${formatDate(row.end_date)}</td>
        <td>${sessionSummary(row)}</td></tr>`), "span-6")}
    ${card("شكاوى المتدربين", `<div id="complaints">جارٍ تحميل الشكاوى...</div>`, "span-6")}`;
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

async function renderTrainer() {
  const [members, exercises, templates, foods] = await Promise.all([
    api("/api/members"), api("/api/exercises"), api("/api/workout-templates"), api("/api/foods")
  ]);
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
    </div>
    <dialog class="member-drawer" id="trainer-member-drawer">
      <div class="drawer-header"><div><span class="eyebrow">${localeText("ملف المتدرب", language)}</span><h2 id="trainer-drawer-title"></h2></div>
        <button type="button" class="button secondary small" data-close-drawer aria-label="${localeText("إغلاق", language)}">×</button></div>
      <div id="trainer-drawer-content" class="drawer-content"></div>
      <div id="trainer-drawer-editor" class="drawer-editor"></div>
    </dialog>`;
}

async function renderMember() {
  const memberId = dashboard.member_id;
  const [workouts, nutrition, exercises, complaints, attendance] = await Promise.all([
    api(`/api/members/${encodeURIComponent(memberId)}/workouts`),
    api(`/api/members/${encodeURIComponent(memberId)}/nutrition`),
    api("/api/exercises"), api("/api/complaints"), api("/api/checkins/mine")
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
        return `        <div class="exercise-card workout-exercise" data-workout-day="${esc(e.day_label)}">
          <img class="exercise-visual compact" src="/assets/male-athlete.svg" alt="${localeText("رسم توضيحي لرياضي رجل", language)}">
          <div class="exercise-details"><strong>${esc(localeText(e.day_label, language))} · ${esc(localized(e, "name"))}</strong>
          <p class="hint">${esc(localized(e, "muscle_group"))}${e.equipment ? ` · ${esc(localized(e, "equipment"))}` : ""} · ${e.sets} ${localeText("جولات", language)} × ${esc(e.reps)} · ${e.rest_seconds} ${localeText("ثانية راحة", language)}</p>
          <progress class="set-progress" max="100" value="${progress}" aria-label="${progress}%"></progress>
          <p>${e.target_weight === null ? "" : `${localeText("الوزن المستهدف", language)} ${e.target_weight} ${localeText("كغ", language)}`}</p>
          <p class="hint">${esc(localized(e, "instructions"))} ${esc(e.notes)}</p>
          ${e.alternatives.length ? `<p>${localeText("بدائل:", language)} ${e.alternatives.map((alternative) => `<span title="${esc(localized(alternative, "instructions"))}">${esc(localized(alternative, "name"))}</span>`).join("، ")}</p>` : ""}
          <p>${doneSets.size}/${e.sets} ${localeText("جولات مكتملة", language)}</p>
          ${nextSet ? `<div class="set-row"><span>الجولة ${nextSet}</span>
            <input type="number" min="1" value="${repsInput}" data-reps-done="${esc(e.id)}" aria-label="التكرارات المنجزة">
            <input type="number" min="0" step="0.5" value="${e.target_weight ?? 0}" data-weight-done="${esc(e.id)}" aria-label="الوزن المستخدم">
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
  return `
    <section class="member-hero span-12">
      <article class="hero-metric occupancy-metric"><span class="hero-label">${localeText("إشغال النادي الآن", language)}</span>
        <strong id="member-occupancy">${dashboard.occupancy || 0}</strong><small>${localeText("خلال آخر ٩٠ دقيقة", language)}</small></article>
      <article class="hero-metric subscription-metric"><span class="hero-label">${localeText("حالة الاشتراك", language)}</span>
        <strong>${esc(dashboard.subscription?.plan_name || localeText("لا يوجد اشتراك", language))}</strong>
        <small>${localeText("الانتهاء:", language)} ${formatDate(dashboard.subscription?.end_date)} · ${sessionSummary(dashboard.subscription)}</small>
        <span class="badge ${dashboard.subscription?.active ? "" : "off"}">${dashboard.subscription?.active ? localeText("نشط", language) : localeText("منتهي", language)}</span></article>
      <button id="scan-qr" class="button scan-hero-button" type="button"><span class="scan-icon">▦</span>${localeText("مسح رمز الاستقبال", language)}</button>
      <div id="member-checkin-result" class="hero-checkin-result" aria-live="polite"></div>
    </section>
    <div class="span-12 workspace member-workspace" data-tab-root="member">
      <nav class="workspace-tabs" role="tablist" aria-label="${localeText("مساحة المتدرب", language)}">
        <button type="button" class="workspace-tab active" role="tab" aria-selected="true" data-tab="member-workout">${localeText("تمرين اليوم", language)}</button>
        <button type="button" class="workspace-tab" role="tab" aria-selected="false" data-tab="member-nutrition">${localeText("نظامي الغذائي", language)}</button>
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
      <section class="workspace-panel" role="tabpanel" data-tab-panel="member-support" hidden>
        ${card("سجل الحضور", `<div class="attendance-list">${attendanceContent}</div>`, "span-6")}
        ${card("إرسال شكوى", `<form id="complaint-form"><label class="field">${localeText("تفاصيل الشكوى", language)}<textarea name="message" required></textarea></label>
          <button class="button">${ar.save}</button></form>
          <div class="complaint-list">${complaints.complaints.map((complaint) => `<article class="complaint">
            <strong>${ar.complaintStatuses[complaint.status] || localeText("مفتوحة", language)}</strong>
            <p>${esc(complaint.message)}</p>${complaint.response ? `<p>${esc(complaint.response)}</p>` : ""}</article>`).join("") ||
            `<div class="empty">${localeText("لا توجد شكاوى", language)}</div>`}</div>`, "span-6")}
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
  const result = await api("/api/admin/gyms");
  const gyms = result.gyms;
  const gymTable = table(gyms, ["الجيم", "الحالة", "المتدربون", "الحد", "التجديد", "الإجراء"],
    (gym) => {
      const quotaPercent = gym.max_members ? gym.member_count / gym.max_members : 1;
      const atRisk = quotaPercent >= 0.9 || gym.renewal_days <= 30;
      return `<tr class="${atRisk ? "at-risk" : ""}"><td>${esc(gym.name)}
        ${gym.renewal_days <= 30 ? `<span class="badge off">قرب موعد التجديد (${number(Math.max(gym.renewal_days, 0))} يوم)</span>` : ""}
        ${quotaPercent >= 0.9 ? `<span class="badge off">اقترب حد الأعضاء (${Math.round(quotaPercent * 100)}%)</span>` : ""}</td>
      <td><span class="badge ${gym.status === "active" ? "" : "off"}">${gym.status === "active" ? "نشط" : "موقوف"}</span></td>
      <td>${number(gym.member_count)}</td><td>${number(gym.max_members)}</td><td>${formatDate(gym.renewal_date)}</td>
      <td><div class="actions"><button class="button small secondary" data-gym-edit="${esc(gym.id)}"
        data-name="${esc(gym.name)}" data-cycle="${esc(gym.billing_cycle)}" data-start="${esc(gym.subscription_start)}"
        data-renewal="${esc(gym.renewal_date)}" data-price="${gym.subscription_price}" data-quota="${gym.max_members}">تعديل الاشتراك</button>
      <button class="button small ${gym.status === "active" ? "danger" : ""}" data-gym-status="${esc(gym.id)}" data-status="${gym.status === "active" ? "suspended" : "active"}">      ${gym.status === "active" ? "إيقاف" : "تفعيل"}</button></div></td></tr>`;
    });
  return `
    ${card("إضافة جيم جديد", `<form id="gym-form" class="form-grid">
      <label class="field">اسم الجيم<input name="name" required></label>
      <label class="field">اسم صاحب الجيم<input name="owner_name" required></label>
      <label class="field">اسم المستخدم<input name="owner_username" required></label>
      <label class="field">كلمة مرور صاحب الجيم<input name="owner_password" type="password" minlength="8" required></label>
      <label class="field">دورة الفوترة<select name="billing_cycle"><option value="monthly">شهري</option><option value="annual">سنوي</option></select></label>
      <label class="field">سعر الاشتراك<input name="subscription_price" type="number" min="0" value="0"></label>
      <label class="field">الحد الأقصى للمتدربين<input name="max_members" type="number" min="1" value="100" required></label>
      <div class="field full"><button class="button">${ar.save}</button></div></form>`, "span-4")}
    ${card("إدارة الجيمات والاشتراكات", `${gymTable}<div id="gym-edit-wrap" class="hidden notice">
      <form id="gym-edit-form" class="form-grid">
      <input type="hidden" name="id">
      <label class="field">اسم الجيم<input name="name" required></label>
      <label class="field">دورة الفوترة<select name="billing_cycle"><option value="monthly">شهري</option><option value="annual">سنوي</option></select></label>
      <label class="field">تاريخ البداية<input name="subscription_start" type="date" required></label>
      <label class="field">تاريخ التجديد / الانتهاء<input name="renewal_date" type="date" required></label>
      <label class="field">سعر الاشتراك<input name="subscription_price" type="number" min="0" step="0.01" required></label>
      <label class="field">الحد الأقصى للمتدربين<input name="max_members" type="number" min="1" required></label>
      <div class="field full actions"><button class="button">حفظ التعديلات</button>
      <button id="cancel-gym-edit" class="button secondary" type="button">إلغاء</button></div></form></div>`, "span-8")}`;
}

async function renderDashboard() {
  clearInterval(pollTimer);
  dashboard = await api("/api/dashboard");
  let page = "";
  if (currentUser.role === "super_admin") page = await renderAdmin();
  else if (currentUser.role === "owner") page = await renderOwner();
  else if (currentUser.role === "receptionist") page = await renderReception();
  else if (currentUser.role === "trainer") page = await renderTrainer();
  else page = await renderMember();

  app.innerHTML = `<div class="layout"><header class="topbar">
    <div class="brand"><div class="brand-mark">ج</div><span>${ar.title}</span></div>
    <div class="user-box">${themeButton()}${languageButton()}<span>${esc(currentUser.name)}</span><span>${ar.roles[currentUser.role]}</span>
      <button id="logout" class="button secondary small">${ar.logout}</button></div></header>
    <main class="content"><div class="heading"><div><h1><span>مرحبًا</span><span>${language === "ar" ? "، " : ", "}</span>${esc(currentUser.name)}</h1>
      <p class="muted">لوحة متابعة وإدارة النادي</p></div></div>
      <div class="grid">${currentUser.role === "member" ? "" : dashboardStats()}${page}</div></main></div>`;
  localize(app);
  bindLanguageButton();
  bindThemeButton();
  bindForms();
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

function bindForms() {
  bindWorkspaceTabs();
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
  document.querySelector("#member-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!data.start_date) delete data.start_date;
    if (!data.end_date) delete data.end_date;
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
    await submitForm(() => api("/api/admin/gyms", { method: "POST", body: data }));
  });
  document.querySelector("#gym-edit-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const gymId = data.id;
    delete data.id;
    data.subscription_price = Number(data.subscription_price);
    data.max_members = Number(data.max_members);
    await submitForm(() => api(`/api/admin/gyms/${encodeURIComponent(gymId)}`, {
      method: "PATCH", body: data
    }));
  });
  document.querySelector("#cancel-gym-edit")?.addEventListener("click", () => {
    document.querySelector("#gym-edit-wrap")?.classList.add("hidden");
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
  document.querySelectorAll("[data-renew]").forEach((button) => button.addEventListener("click", () => renewMember(button.dataset.renew)));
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
  document.querySelectorAll("[data-workout]").forEach((button) => button.addEventListener("click", () => {
    if (currentUser.role === "trainer") showTrainerPlanForm(button.dataset.workout);
    else renewMember(button.dataset.workout);
  }));
  document.querySelectorAll("[data-log-exercise]").forEach((button) => button.addEventListener("click", async () => {
    const exerciseId = button.dataset.logExercise;
    const reps = Number(document.querySelector(`[data-reps-done="${CSS.escape(exerciseId)}"]`).value);
    const weight = Number(document.querySelector(`[data-weight-done="${CSS.escape(exerciseId)}"]`).value);
    try {
      await api(`/api/workouts/${encodeURIComponent(button.dataset.plan)}/exercises/${encodeURIComponent(exerciseId)}/log`, {
        method: "POST", body: { set_number: Number(button.dataset.set), reps_completed: reps, weight }
      });
      await renderDashboard();
      startRestTimer(Number(button.dataset.rest));
      toast(localeText("تم تسجيل الجولة", language));
    } catch (error) { toast(error.message, true); }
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
  document.querySelectorAll("[data-gym-edit]").forEach((button) => button.addEventListener("click", () => {
    const wrap = document.querySelector("#gym-edit-wrap");
    const form = document.querySelector("#gym-edit-form");
    if (!wrap || !form) return;
    for (const [key, value] of Object.entries({
      id: button.dataset.gymEdit, name: button.dataset.name, billing_cycle: button.dataset.cycle,
      subscription_start: button.dataset.start, renewal_date: button.dataset.renewal,
      subscription_price: button.dataset.price, max_members: button.dataset.quota
    })) form.elements.namedItem(key).value = value;
    wrap.classList.remove("hidden");
    wrap.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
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
    const name = prompt("اكتب الاسم الجديد:");
    if (!name) return;
    try {
      await api(`/api/users/${encodeURIComponent(button.dataset.staffName)}`, {
        method: "PATCH", body: { name }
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

function startRestTimer(seconds) {
  clearInterval(restTimer);
  const timer = document.querySelector("#rest-timer");
  if (!timer || seconds <= 0) return;
  timer.classList.remove("hidden");
  let remaining = seconds;
  const update = () => {
    timer.textContent = `${localeText("راحة متبقية", language)}: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
    if (remaining <= 0) {
      clearInterval(restTimer);
      toast(localeText("انتهت الراحة، ابدأ الجولة التالية", language));
      return;
    }
    remaining -= 1;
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

async function renewMember(memberId) {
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
    await api(`/api/members/${encodeURIComponent(memberId)}/subscriptions`, {
      method: "POST", body
    });
    toast("تم تجديد الاشتراك بنجاح");
    await renderDashboard();
  } catch (error) { toast(error.message, true); }
}

async function loadComplaints() {
  const target = document.querySelector("#complaints");
  if (!target) return;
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
  const [stats, events] = await Promise.all([api("/api/dashboard"), api("/api/checkins/recent")]);
  dashboard = stats;
  const occupancy = document.querySelector(".stat-value");
  if (occupancy) {
    const statLabels = [...document.querySelectorAll(".stat-label")];
    const index = statLabels.findIndex((item) => item.textContent === "الموجودون الآن");
    if (index >= 0) statLabels[index].nextElementSibling.textContent = stats.occupancy;
  }
  const live = document.querySelector("#checkin-live");
  if (live) {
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
  await loadComplaints();
}

async function refreshOccupancy() {
  const data = await api("/api/occupancy");
  const counter = document.querySelector("#member-occupancy");
  if (counter) counter.textContent = number(data.occupancy);
}

async function showTrainerMemberDrawer(memberId) {
  const member = (await api("/api/members")).members.find((entry) => entry.id === memberId);
  if (!member) throw new Error(localeText("المتدرب غير موجود", language));
  const [workouts, nutrition, templates] = await Promise.all([
    api(`/api/members/${encodeURIComponent(memberId)}/workouts`),
    api(`/api/members/${encodeURIComponent(memberId)}/nutrition`),
    api("/api/workout-templates")
  ]);
  const drawer = document.querySelector("#trainer-member-drawer");
  const content = document.querySelector("#trainer-drawer-content");
  if (!drawer || !content) return;
  document.querySelector("#trainer-drawer-title").textContent = member.name;
  const workout = workouts.workouts[0];
  const diet = nutrition.nutrition_plans[0];
  content.innerHTML = `
    <div class="drawer-member-summary"><span>${esc(localized(member.subscription, "plan_name") || member.subscription?.plan_name || localeText("بدون اشتراك", language))}</span>
      <span>${sessionSummary(member.subscription)}</span><span>${localeText("الانتهاء:", language)} ${formatDate(member.subscription?.end_date)}</span></div>
    <div class="drawer-plan-summary"><div class="drawer-section-heading"><h3>${localeText("خطة التدريب", language)}</h3>
      ${workout ? `<button type="button" class="button secondary small" data-drawer-edit="workout">${localeText("تعديل التدريب", language)}</button>` : ""}</div>
      ${workout ? `<article class="drawer-plan-card"><strong>${esc(workout.title)}</strong><p>${workout.exercises.length} ${localeText("تمرين", language)} · ${new Set(workout.exercises.map((item) => item.day_label)).size} ${localeText("أيام تدريب", language)}</p>
        ${workout.exercises.slice(0, 5).map((item) => `<span class="mini-chip">${esc(localeText(item.day_label, language))} · ${esc(localized(item, "name"))}</span>`).join("")}</article>` :
        `<p class="muted">${localeText("لا توجد خطة تدريب", language)}</p>`}</div>
    <div class="drawer-plan-summary"><div class="drawer-section-heading"><h3>${localeText("خطة التغذية", language)}</h3>
      ${diet ? `<button type="button" class="button secondary small" data-drawer-edit="nutrition">${localeText("تعديل التغذية", language)}</button>` : ""}</div>
      ${diet ? `<article class="drawer-plan-card"><strong>${esc(diet.title)}</strong><p>${diet.meals.length} ${localeText("وجبات", language)} · ${Math.round(diet.daily_totals.calories)} kcal</p></article>` :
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
  content.querySelectorAll("[data-drawer-edit]").forEach((button) => button.addEventListener("click", () => {
    const plan = button.dataset.drawerEdit === "workout" ? workout : diet;
    showTrainerPlanForm(memberId, button.dataset.drawerEdit, "trainer-drawer-editor", plan)
      .catch((error) => toast(error.message, true));
  }));
  content.querySelectorAll("[data-drawer-new]").forEach((button) => button.addEventListener("click", () => {
    showTrainerPlanForm(memberId, button.dataset.drawerNew, "trainer-drawer-editor")
      .catch((error) => toast(error.message, true));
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
      <label class="template-save-toggle"><input name="save_as_template" type="checkbox" ${existingPlan ? "disabled" : ""}>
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
    <div class="builder-footer"><button class="button">${existingPlan ? localeText("حفظ التعديلات", language) : localeText("حفظ الخطة", language)}</button>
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
        if (existingPlan) {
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
        if (existingPlan) {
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
    const response = await api("/api/check-in", { method: "POST", body: { qr_token: qrToken } });
    result.innerHTML = `<div class="notice">✅ ${esc(response.member_name)} — ${localeText("تم قبول الحضور", language)}.
      ${esc(localeText(response.plan_name, language))} | ${sessionSummary(response)} | ${localeText("الانتهاء:", language)} ${formatDate(response.expiry_date)}</div>`;
    toast(ar.messages.approved);
    dashboard = await api("/api/dashboard");
    await refreshOccupancy();
    const attendance = await api("/api/checkins/mine");
    const attendanceList = document.querySelector(".attendance-list");
    if (attendanceList) attendanceList.innerHTML = attendanceRows(attendance.checkins);
  } catch (error) {
    const detail = error.data || {};
    result.innerHTML = `<div class="notice error">❌ ${esc(localeText(detail.reason || error.message, language))}</div>`;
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
    const { user } = await api("/api/auth/me");
    currentUser = user;
    await renderDashboard();
    await checkPendingQr();
  } catch {
    localStorage.removeItem("gym_token");
    loginScreen();
  }
}

localize(document);
init();
