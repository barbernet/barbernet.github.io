# المعمارية (Architecture) - BarberFlow Pro

هذا الملف يوثق المعمارية الكلية للمنصة: الطبقات، الأنماط، تدفق البيانات، الاتفاقيات، والقرارات الملزمة.
أي قرار معماري جديد يُوثق هنا أولاً قبل تنفيذه في أي ملف آخر.

المراجع المرتبطة:
- السكيما الكاملة: 08-database-schema.md
- الأمان وRLS والدوال الآمنة: 07-database-security-rls.md
- الاستعلامات وIndexes وRealtime: 03-queries-reference.md
- التدفقات: 02-user-flow.md | الحالات الخاصة: 05-edge-cases.md
- معالجة الأخطاء: 06-error-handling.md | المكونات: 04-components-library.md
- الأدوات المشتركة: 10-shared-utils.md | التكاملات والمهام المجدولة: 11-api-integrations.md

## 1. نظرة عامة

### 1.1 المكدس التقني (Tech Stack)

| الطبقة | التقنية | ملاحظات |
|---|---|---|
| الواجهة | HTML/CSS/JS (ES Modules) | بدون Framework؛ RTL افتراضياً؛ خط Cairo |
| البيانات | Supabase (PostgreSQL) | RLS مفعّل على جميع الجداول |
| المصادقة | Supabase Auth | بريد + هاتف OTP |
| التخزين | Supabase Storage | bucket عام للصور + bucket خاص للوثائق |
| الزمن الحقيقي | Supabase Realtime | رسائل، إشعارات، حالات طلبات/حجوزات |
| الخادم المنطقي | Supabase Edge Functions | دفع، Webhooks، مهام مجدولة، تسويات |
| الخرائط | Leaflet + OpenStreetMap | فروع الأنشطة |

### 1.2 مبدأ أساسي

لا يوجد خادم خلفي تقليدي (No monolithic backend).
- كل منطق حساس يُنفذ إما داخل قاعدة البيانات (SECURITY DEFINER Functions + Triggers) أو عبر Edge Functions.
- الواجهة لا تُثق بها أبداً: كل تحقق في الواجهة يجب أن يكون له مقابل حتمي في قاعدة البيانات.

### 1.3 مخطط الطبقات

```
┌────────────────────────────────────────────┐
│            طبقة العرض (Pages)              │
│  عامة: Skeleton Loading | محمية: Guards    │
├────────────────────────────────────────────┤
│         المكونات المشتركة (shared/)        │
│  components | layout | styles | utils      │
├────────────────────────────────────────────┤
│            طبقة الوسط (middleware/)        │
│  auth-state | guards | routing | validation│
├────────────────────────────────────────────┤
│         طبقة الوصول للبيانات               │
│  supabase-init.js | استعلامات 03 | RPC 07  │
├────────────────────────────────────────────┤
│             طبقة الأمان (حتمية)            │
│  RLS | SECURITY DEFINER | Triggers | Audit │
├────────────────────────────────────────────┤
│          طبقة التكامل (Edge Functions)     │
│  payment-charge | settle-payment | jobs/*  │
└────────────────────────────────────────────┘
```

## 2. القرارات المعمارية الملزمة

| # | القرار | المرجع |
|---|---|---|
| 1 | التسجيل العام للأدوار customer/salon/store فقط؛ admin/super_admin يُنشآن داخلياً | 02 |
| 2 | `onboarding_status` ∈ (empty, incomplete, completed) فقط؛ الحظر عبر `is_banned` منفصلاً | 02/08 |
| 3 | سياسة الإلغاء الموحدة: >24س=100%، 2–24س=50%، <2س=0، no-show=0 (تُنفذ في `cancel_booking_secure`) | 07 |
| 4 | بنية عنصر السلة: { product_id, variant_id, seller_id, name, image_url, price, quantity } | 02/04 |
| 5 | لا إدراج/تحديث مباشر من العميل في: transactions, wallets, notifications, audit_logs, order_items, booking_addons, order_status_history, loyalty_points, rate_limits | 07 |
| 6 | أسماء RPC المعتمدة: create_booking_secure, cancel_booking_secure, create_order_secure, cancel_order_secure, update_wallet_balance, activate_subscription, check_rate_limit, mark_message_read, send_notification, notify_admins, calculate_platform_commission, log_audit | 07 |
| 7 | أرباح النشاط تُودع في محفظة المالك (owner_id) وليس business_id | 05/07 |
| 8 | المصدر الوحيد لرصيد نقاط الولاء: جدول loyalty_points (لا حقل رصيد في profiles) | 08 |
| 9 | الدفع بالبطاقة والتسويات والمهام المجدولة عبر Edge Functions فقط (لا /api/... ولا setTimeout للخادم) | 11 |
| 10 | لا عرض معلومات تواصل مباشرة في الصفحات العامة؛ زر "تواصل عبر المنصة" فقط | guide |
| 11 | تقييم المنتجات يُحسب من reviews (لا حقل rating في products) | 08 |
| 12 | الحذف الناعم عبر deleted_at للجداول الرئيسية؛ الحذف الفعلي لـ super_admin فقط | 07/08 |
| 13 | كل تعديل لحالة حجز/طلب يُسجل (order_status_history + Trigger إشعار العميل + audit) | 07/08 |
| 14 | جميع النصوص المولدة من بيانات المستخدم تمر عبر escapeHtml قبل الإدراج في DOM | 04 |

## 3. بنية المشروع والمسؤوليات

```
barberflow/
├── config/supabase-init.js          # تهيئة العميل الوحيدة (لا تهيئة ثانية أبداً)
├── auth/                            # تسجيل/دخول/استعادة/OTP/ترحيب
├── admin/                           # لوحة الإدارة (توثيق، بلاغات، كوبونات منصة...)
├── billing/                         # checkout، الاشتراكات، المحفظة
├── dashboard/                       # لوحة النشاط (salon/store)
├── messages/ | orders/ | profile/   # صفحات المستخدم المحمية
├── onboarding/                      # add / setup / verification لكل دور
├── middleware/
│   ├── auth/auth-state.js           # الجلسة والمستخدم الحالي
│   ├── guards/                      # role-guard, booking-guard, subscription-route-guard
│   ├── routing/                     # page-guard, page-router, profile-route
│   └── validation/                  # input-sanitizer, images-sanitizer
├── shared/
│   ├── components/                  # card-*.js (عقد موحّد - القسم 9)
│   ├── layout/                      # global-navbar/footer
│   ├── styles/                      # global.css + بقية الأنماط المشتركة
│   └── utils/                       # (التوقيع الكامل في 10-shared-utils.md)
│       ├── paths.js | cache.js | date-utils.js | debounce.js
│       ├── error-handler.js | logger.js | global-error-handler.js
│       ├── error-display.js | messages.js (USER_MESSAGES)
│       ├── notifications.js | loading-manager.js
│       ├── images-utils.js | sanitize.js (escapeHtml + masking)
│       ├── validation.js (FormValidator + validateRIB)
│       ├── network-monitor.js | realtime-manager.js | circuit-breaker.js
│       ├── wallet-utils.js | coupon-utils.js | business-utils.js
│       ├── analytics.js | user-preferences.js
│       └── audit-logger.js (عبر rpc log_audit فقط)
├── supabase/
│   ├── functions/                   # Edge Functions (المرجع 11)
│   │   ├── payment-charge/ | settle-payment/
│   │   └── jobs/ (booking-reminders, no-show-check, subscriptions-cron)
│   ├── migrations/                  # تعكس 08-database-schema.md بالترتيب
│   └── seeds/initial-data.sql       # plans, categories, business_categories, shipping_methods
├── tests/ | docs/ | scripts/
└── الصفحات العامة في الجذر (index, salons, shop, details-*, product, booking...)
~~~

قواعد صارمة:
- لا كود مشترك داخل صفحة فردية؛ أي منطق يتكرر مرتين يُنقل إلى shared/.
- لا استيراد supabase من أي مكان غير `config/supabase-init.js`.
- أسماء الحقول في الكود تطابق السكيما تماماً (snake_case لقاعدة البيانات).

## 4. أنماط الصفحات

### 4.1 الصفحات العامة (بدون page-guard)

تستخدم Skeleton Loading وتعمل للزوار:

```html
<body>
  <div id="global-navbar-container"></div>
  <div id="notification-container"></div>
  <div id="loadingState" class="loading-state">
    <div class="loading-spinner"><i class="fas fa-cut"></i></div>
    <p>جاري تحميل البيانات...</p>
  </div>
  <main id="mainContent" style="display: none;"><!-- المحتوى --></main>
  <script type="module" src="shared/layout/global-navbar.js"></script>
  <script type="module" src="page-specific.js"></script>
</body>
```

### 4.2 الصفحات المحمية (page-guard + page-protection.css)

تشمل: dashboard/*, admin/*, profile/*, onboarding/*, billing/*, messages/*, orders/*.

```html
<body class="page-protected">
  <div id="global-navbar-container"></div>
  <div id="notification-container"></div>
  <main><!-- المحتوى --></main>
  <script type="module" src="middleware/routing/page-guard.js"></script>
  <script type="module" src="shared/layout/global-navbar.js"></script>
  <script type="module" src="page-specific.js"></script>
</body>
```

### 4.3 سلسلة الحماية للصفحات المحمية (ترتيب التنفيذ إلزامي)

~~~
page-guard.js
  ├─ جلسة صالحة؟ ── لا → LOGIN
  ├─ onboarding_status = completed؟ ── لا → onboarding/<role>
  ▼
role-guard.js
  └─ الدور مطابق لدور الصفحة؟ ── لا → توجيه حسب الدور
  ▼
subscription-route-guard.js (للصفحات المدفوعة فقط)
  └─ اشتراك نشط + الميزة مفعلة؟ ── لا → billing/subscription
~~~

### 4.4 التوجيه بعد تسجيل الدخول (منطق موحّد)

```js
function resolveLoginRedirect(profile) {
  if (profile.role === 'admin' || profile.role === 'super_admin') {
    return resolvePath('ADMIN_INDEX');
  }
  if (profile.onboarding_status !== 'completed') {
    const paths = { customer: 'ONBOARDING_CUSTOMER', salon: 'ONBOARDING_SALON', store: 'ONBOARDING_STORE' };
    return resolvePath(paths[profile.role] || 'INDEX');
  }
  if (profile.role === 'salon' || profile.role === 'store') {
    return resolvePath('DASHBOARD_INDEX');
  }
  return resolvePath('INDEX');
}
```

## 5. إدارة الحالة والبيانات

### 5.1 مبدأ عام

لا يوجد مخزن حالة شامل (No global store). الحالة موزعة حسب طبيعتها:

| النوع | الأداة | أمثلة |
|---|---|---|
| حالة المستخدم العابرة | متغيرات الصفحة + safeExecute | بيانات تفاصيل صالون |
| السلة | localStorage key: `bf-cart` + حدث `bf-cart-updated` | عناصر، coupon_code، shipping_method_id |
| تفضيلات المستخدم | localStorage عبر user-preferences.js | الثيم، اللغة |
| بيانات متكررة الجلب | cache.js (cacheFetch مع TTL) | قوائم فئات، طرق شحن |
| بيانات حية | Realtime (realtime-manager.js) | رسائل، إشعارات، حالة طلب/حجز |
| الحقيقة الدائمة | Supabase (عبر استعلامات 03 أو RPC من 07) | كل ما عدا ذلك |

### 5.2 نمط القراءة (Read Flow)

```js
const result = await safeExecute(async () => {
  return await cacheFetch(`salon:${id}`, async () => {
    const { data, error } = await supabase
      .from('businesses')
      .select('id, name, rating, reviews_count, logo_url') // حقول محددة فقط
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  }, 300);
}, 'تحميل بيانات الصالون');

if (result.success) renderData(result.data);
else showErrorState('mainContent', { retryAction: 'loadData' });
```

### 5.3 نمط الكتابة (Write Flow)

~~~
عملية عادية (CRUD نشاط على بياناته)  →  تحديث/إدراج مباشر (مسموح عبر RLS للمالك)
عملية حساسة (مال/حجز/طلب/إشعار/تدقيق) →  RPC من 07 حصراً
عملية خارجية (دفع بطاقة/تسوية/مهمة)   →  Edge Function من 11 حصراً
```

### 5.4 الأحداث بين المكونات

| الحدث | المصدر | المستهلك |
|---|---|---|
| `bf-cart-updated` | cart utils | عداد السلة في Navbar |
| `theme-changed` | user-preferences.js | أي مكون يعتمد الثيم |
| `auth-state-changed` | auth-state.js | Navbar، Guards |

## 6. عقد المكونات المشتركة (Components Contract)

كل ملف في `shared/components/` يلتزم بما يلي:

1. يصدّر دالة `createXCard(item, options)` تعيد HTML string فقط (لا تلمس DOM).
2. كل حقل نصي من البيانات يمر عبر `escapeHtml()`؛ الروابط تُتحقق أنها https أو من Supabase Storage.
3. العدّادات (خدمات/منتجات) تُحسب من الصفوف المتاحة/غير المحذوفة فقط (فلترة في الاستعلام وليس بعدها).
4. أزرار الإجراءات تستدعي الدوال الآمنة المعتمدة (cancel_booking_secure, cancel_order_secure, mark_message_read...) وليس تحديثات مباشرة.
5. الخيارات عبر كائن options مع قيم افتراضية؛ لا تعديل CSS من الخارج.
6. الحالات (empty/loading/error) مسؤولية الصفحة عبر loading-manager.js و error-display.js.

## 7. معمارية الأمان (ملخص تنفيذي)

التفاصيل الكاملة في 07-database-security-rls.md. المبادئ المعمارية هنا:

- Defense in Depth: Auth → RLS → SECURITY DEFINER → Triggers → Audit.
- الواجهة تعرض تحقق تجربة مستخدم فقط؛ القرار الحتمي دائماً في قاعدة البيانات.
- الجداول الحساسة (القسم 2/قرار 5) لا تُكتب إلا عبر دوال آمنة أو Triggers.
- Rate Limiting على مستوى DB (`check_rate_limit`) لكل من: login, register, otp, otp_resend.
- إخفاء البيانات: لا SELECT * للحساس؛ masking للهاتف/البريد/RIB عبر sanitize.js.
- XSS: escapeHtml إلزامي؛ لا inline handlers مع بيانات مستخدم (تُستخدم data-* + addEventListener).
- الوثائق الحساسة (توثيق) في bucket خاص بسياسات Storage مقيدة (مالك + admin فقط).

## 8. التكاملات والمهام المجدولة (ملخص تنفيذي)

التفاصيل الكاملة في 11-api-integrations.md.

| الوظيفة | المنفذ | ملاحظات |
|---|---|---|
| شحن بطاقة + 3DS | Edge Function `payment-charge` | لا تمر بيانات البطاقة عبر الواجهة للتخزين |
| Webhook بوابة الدفع | Edge Function `payment-webhook` | service role؛ يحدث payment_status + transaction |
| تسوية العمولة وأرباح المالك | Edge Function `settle-payment` | بعد paid؛ يستخدم calculate_platform_commission |
| تذكيرات الحجوزات | Edge Function `jobs/booking-reminders` | 24س / 1س / 15د |
| عدم الحضور | Edge Function `jobs/no-show-check` | كل ساعة؛ يلغي ويُسجل audit |
| الاشتراكات (انتهاء/تجديد) | Edge Function `jobs/subscriptions-cron` | يومياً؛ past_due → expired بعد 7 أيام |
| OTP هاتف | مزود عبر Supabase Auth (Twilio/مقدم SMS) | يُضبط في لوحة Supabase |

قاعدة: لا setTimeout/ setInterval كمنطق خادمي في الواجهة أبداً.

## 9. معمارية التخزين (Storage)

| Bucket | الوصول | المحتوى |
|---|---|---|
| `images` | عام | شعارات، أغلفة، منتجات، صور تقييمات، صور محادثات |
| `documents` | خاص (سياسات Storage) | وثائق التوثيق (بطاقة، RIB مرفق إن وجد، وثائق تجارية) |

- مسار الملف: `${folder}/${Date.now()}-${sanitized-name}`.
- كل الرفع/الحذف/الاستبدال عبر images-utils.js فقط.
- التحقق قبل الرفع: نوع (jpeg/png/webp)، حجم ≤ 5MB، أبعاد ≤ 4096 (وللشات 1920×1080 مع إعادة تحجيم تلقائي).
- صور المحادثات تُرسل كرسالة `message_type='image'` والمحتوى = الرابط فقط.

## 10. معمارية الأداء

- Pagination إلزامي للقوائم (> 20 عنصر) عبر range + count exact.
- Indexes لكل حقول WHERE/ORDER BY (المرجع 03).
- Cache: TTL افتراضي 5 دقائق؛ قوائم مرجعية 300 ثانية؛ لا Cache للبيانات المالية.
- Realtime محدد النطاق دائماً (filter على conversation_id / user_id / id).
- الصور: تحجيم قبل الرفع + lazy loading في البطاقات + أبعاد ثابتة لمنع CLS.
- تفادي N+1: جلب العلاقات عبر embedding في استعلام واحد (أنماط 03).

## 11. اتفاقيات التسمية (Naming Conventions)

| العنصر | النمط | أمثلة |
|---|---|---|
| جداول/أعمدة DB | snake_case (جداول جمع) | bookings, stock_quantity |
| ملفات JS/CSS | kebab-case | error-handler.js, cards.css |
| دوال JS | camelCase | getAvailableSlots() |
| ثوابت JS | SCREAMING_SNAKE | MIN_ORDER_AMOUNT |
| فئات CSS | kebab-case | .card-salon, .btn-primary |
| متغيرات CSS | --kebab-case | --color-primary |
| أحداث مخصصة | bf-kebab-case | bf-cart-updated |
| مفاتيح localStorage | bf-kebab | bf-cart |
| مفاتيح PATHS | SCREAMING_SNAKE | DASHBOARD_PRODUCTS |
| دوال RPC | snake_case (+_secure للحساس) | create_booking_secure |
| Edge Functions | kebab-case | payment-charge, jobs/no-show-check |
| معلمات RPC | p_snake_case | p_customer_id |

قاعدة ذهبية: اسم المتغير المستلم من Supabase يبقى snake_case كما هو؛ لا تحويل لـ camelCase عند الحدود.

## 12. معمارية الاختبار

- وحدة (tests/unit/): auth, booking, payment, wallet, rls (اختبار كل سياسة: عميل/مالك/admin/محظور).
- تكامل (tests/integration/): onboarding كامل، checkout متعدد المتاجر، إلغاء حجز بنِسَب الاسترجاع.
- كل RPC حساسة لها اختبار race condition (عمليتان متزامنتان).
- بيئة الاختبار: مشروع Supabase منفصل + seeds ثابتة؛ لا اختبارات على الإنتاج.

## 13. النشر والبيئات (Deployment)

### 13.1 متغيرات البيئة

```
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_ANON_KEY=<anon>          # عام بطبيعته؛ الأمان عبر RLS
PAYMENT_GATEWAY_KEYS              # داخل أسرار Edge Functions فقط (لا تظهر للواجهة)
```

### 13.2 ترتيب النشر الإلزامي

1. تطبيق migrations بالترتيب (تعكس 08-database-schema.md).
2. تفعيل RLS على جميع الجداول + تطبيق سياسات 07.
3. إنشاء الدوال الآمنة وTriggers (07 + 08).
4. تنفيذ seeds (plans, categories, business_categories, shipping_methods, super_admin).
5. إنشاء Buckets + سياسات Storage.
6. إضافة جداول Realtime إلى publication (messages, notifications, orders, bookings, conversations).
7. نشر Edge Functions بالأسرار.
8. ضبط Auth providers + Redirect URLs (تأكيد بريد، استعادة).
9. تشغيل اختبارات rls + التكامل.
10. مراجعة Checklist في guide.md قبل الفتح العام.

## 14. Checklist معماري نهائي

[ ] لا منطق حساس في الواجهة (مال/حجز/إشعار/تدقيق)
[ ] كل صفحة تتبع نمطها (عامة/محمية) مع السلسلة الصحيحة من Guards
[ ] كل استعلام يلتزم 03 (حقول محددة + Pagination + Indexes)
[ ] كل مكون يلتزم عقد المكونات (القسم 6)
[ ] السلة بالبنية المعتمدة مع seller_id و image_url
[ ] العمليات الحساسة عبر RPC المعتمدة فقط
[ ] المهام الخادمة عبر Edge Functions فقط
[ ] escapeHtml لكل نص مولد من البيانات
[ ] التخزين عبر images-utils.js وبuckets محددة
[ ] اتفاقيات التسمية مطبقة بلا استثناء
[ ] اختبارات RLS والتكامل ناجحة قبل النشر

هذا الملف هو المرجع الوحيد المعتمد للمعمارية. أي تعديل يجب أن يتم هنا أولاً.