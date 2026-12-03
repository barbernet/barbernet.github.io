# الدليل الحاكم والشامل: BarberFlow Pro (Master Guide)

هذا الملف هو **المرجع الأساسي والقواعد الصارمة (The Constitution)** لتحديث أو إنشاء أي ملف في مشروع BarberFlow Pro.
أي تعارض بين هذا الملف وأي ملف آخر، **تكون الغلبة لهذا الملف**. التفاصيل التنفيذية (أكواد SQL، تفاصيل RLS، أكورديون المكونات) موجودة في ملفات الأساس (01-11) ويجب الرجوع إليها.

---

## 1. تعريف المنصة ونطاقها

**BarberFlow Pro** منصة رقمية متكاملة لقطاع الحلاقة والتجميل والتجارة الإلكترونية المتخصصة، تربط بين ثلاثة أطراف رئيسية:
1. **الصالونات (Salons):** إدارة المواعيد، الموظفين، الفروع، الخدمات، والمخزون.
2. **المتاجر (Stores):** بيع منتجات العناية والحلاقة وإدارة الطلبات والشحن.
3. **الزبائن (Customers):** حجز المواعيد، شراء المنتجات، وتقييم الخدمات.

### 1.1 أنواع الأنشطة المدعومة
**الصالونات:** حلاقة رجالي، تجميل نسائي، مختلط (Unisex)، سبا وعناية، مساج، أظافر، صبغات وتلوين، علاج الشعر، مكياج، عرائس، أطفال، متنقل/منزلي.
**المتاجر:** عناية بالشعر/البشرة/الجسم، أدوات الحلاقة/التجميل، العطور، منتجات الأظافر، منتجات الصالونات الاحترافية، المكياج، المنتجات الطبيعية/العضوية.

---

## 2. القواعد الحديدية (Iron Rules) - لا تقبل النقض

### 2.1 قواعد قاعدة البيانات والأمان
1. **Supabase حصراً:** لا يُسمح بأي مكتبات تابعة لـ Firebase أو أي BaaS آخر.
2. **نقطة اتصال واحدة:** الاتصال بقاعدة البيانات يتم **فقط** عبر `config/supabase-init.js`.
3. **مطابقة الأسماء:** أسماء المتغيرات في الكود (JavaScript) يجب أن تطابق أسماء الحقول في Supabase تماماً (snake_case). لا تقم بتحويلها إلى camelCase عند الحدود.
4. **الجداول الحساسة (ممنوع اللمس المباشر):** الجداول التالية **لا يُسمح** بإدراج أو تحديث بياناتها مباشرة من الواجهة الأمامية (Client-side). تتم جميع عملياتها حصراً عبر دوال `SECURITY DEFINER` (RPC) المعتمدة في `07-database-security-rls.md`:
   - `transactions`, `wallets`, `audit_logs`, `notifications`, `order_items`, `booking_addons`, `order_status_history`, `loyalty_points`, `rate_limits`.
5. **RLS دائماً مفعّل:** Row Level Security مفعّل على 100% من الجداول دون استثناء.
6. **التدقيق (Audit):** تسجيل الأخطاء والعمليات الحساسة يتم **فقط** عبر استدعاء `supabase.rpc('log_audit', ...)`. لا إدراج مباشر في `audit_logs`.

### 2.2 قواعد الواجهة الأمامية والملفات
1. **توحيد التنسيقات (CSS):** جميع ملفات CSS تعتمد على متغيرات `shared/styles/global.css`. الثيم الفاتح افتراضي، والداكن يُفعّل عبر `data-theme="dark"` على `<html>`.
2. **منع إعادة الاختراع:** يُمنع إعادة كتابة الأكواد المشتركة أو المكونات داخل الصفحات الفردية. استخدم `shared/` و `middleware/`.
3. **تخزين الصور:** استخدام Supabase Storage مباشرة (بدون base64). جميع عمليات الرفع والحذف عبر `shared/utils/images-utils.js`.
4. **حماية من XSS:** أي نص قادم من قاعدة البيانات (أسماء، تعليقات، أوصاف) يجب أن يمر عبر `escapeHtml()` قبل إدراجه في DOM.
5. **شريط التنقل العام:** جميع الصفحات تستدعي `<div id="global-navbar-container"></div>` وتستورد `shared/layout/global-navbar.js`. لا تكرر `padding-top` في CSS الفرعي.

### 2.3 القرار المعماري الأهم: منع تجاوز المنصة
- **لا تعرض** معلومات التواصل المباشرة (هاتف، واتساب، إيميل) للمتاجر/الصالونات في الصفحات العامة.
- استخدم زر **"تواصل عبر المنصة"** يفتح نموذج رسالة داخلي (عبر جدول `conversations` و `messages`).
- المتجر/الصالون يرد عبر لوحة التحكم الخاصة به.

---

## 3. هيكلية المشروع (Project Structure)

يجب أن يتبع أي ملف جديد هذا الهيكل المعتمد (التفاصيل في `09-architecture.md`):

```text
barberflow/
├── config/supabase-init.js          # العميل الوحيد لـ Supabase
├── middleware/                      # الحماية والتوجيه
│   ├── auth/auth-state.js           # إدارة الجلسات
│   ├── guards/                      # role-guard, subscription-route-guard
│   ├── routing/                     # page-guard, page-router, paths
│   └── validation/                  # input-sanitizer, images-sanitizer
├── shared/                          # الكود المشترك
│   ├── components/                  # card-*.js (عقد موحّد)
│   ├── layout/                      # global-navbar, global-footer
│   ├── styles/                      # global.css, cards.css, page-protection.css
│   └── utils/                       # error-handler, cache, date-utils, wallet-utils...
├── supabase/
│   ├── functions/                   # Edge Functions (payment-charge, jobs/*)
│   ├── migrations/                  # تعكس 08-database-schema.md
│   └── seeds/initial-data.sql       # بيانات أولية (plans, categories)
├── auth/ | admin/ | billing/ | dashboard/ | messages/ | orders/ | profile/ | onboarding/
├── tests/ | docs/ | scripts/
└── [الصفحات العامة في الجذر] (index, salons, shop, details-*, product...)
```

---

## 4. نمط الصفحات والحماية (Page Patterns)

### 4.1 الصفحات العامة (Public Pages)
- **النطاق:** الجذر (index, about, contact), التفاصيل (details-salon, product), التصفح (salons, shop).
- **الحماية:** لا تستخدم `page-guard.js`.
- **النمط:** تستخدم **Skeleton Loading** أثناء جلب البيانات.
```html
<div id="loadingState" class="loading-state">...</div>
<main id="mainContent" style="display: none;">...</main>
```

### 4.2 الصفحات المحمية (Protected Pages)
- **النطاق:** `dashboard/`, `admin/`, `profile/`, `onboarding/`, `billing/`, `messages/`, `orders/`.
- **الحماية:** تستخدم `page-guard.js` + `page-protection.css` + `role-guard.js`.
- **سلسلة الحماية الإلزامية:**
  1. التحقق من الجلسة (Session).
  2. التحقق من `onboarding_status` (يجب أن يكون `completed`).
  3. التحقق من الدور (`role-guard`).
  4. التحقق من الاشتراك للميزات المدفوعة (`subscription-route-guard`).

---

## 5. السياسات الموحدة والحقول الحساسة (Unified Policies)

### 5.1 سياسة إلغاء الحجز (المعتمدة في كل الملفات)
تُنفذ حصراً عبر `cancel_booking_secure` (المرجع `07`):
- **أكثر من 24 ساعة** قبل الموعد: استرجاع **100%**.
- **من 2 إلى 24 ساعة** قبل الموعد: استرجاع **50%**.
- **أقل من ساعتين** قبل الموعد: استرجاع **0%**.
- **عدم الحضور (No-Show):** استرجاع **0%** (يتم الإلغاء عبر Edge Function مجدولة).

### 5.2 بنية السلة (Cart Structure)
تُخزن في `localStorage` بمفتاح `bf-cart`. يتم إطلاق الحدث `bf-cart-updated` عند أي تغيير.
**البنية المعتمدة للعنصر:**
```javascript
{
  product_id: 'uuid',
  variant_id: 'uuid' | null,
  seller_id: 'uuid',      // إلزامي لتقسيم الطلبات حسب المتجر
  name: 'زيت الأرغان',
  image_url: 'url',       // لاحظ: image_url وليس image
  price: 150,
  quantity: 2
}
```

### 5.3 التقييمات (Reviews & Ratings)
- **قاعدة ذهبية:** لا يوجد حقل `rating` في جدول `products`.
  التقييم يُحسب ديناميكياً عبر `reviews(rating)` عند عرض المنتجات (المرجع `03-queries-reference.md`).
- **استثناء مسموح:** جدول `staff` يحتوي على حقل `rating` يُحسب **تلقائياً** عبر Trigger
  `update_staff_rating` (المرجع `08-database-schema.md §5.2`) من جدول `reviews`.
  السبب: تجنب `AVG()` في كل عرض موظف (تحسين أداء).
- **عند عرض المنتجات:** يجب جلب `reviews(rating)` وحساب المتوسط في الكود
  (المرجع `03-queries-reference.md §2.3` و `04-components-library.md §2.3`).
### 5.4 المحفظة والأرباح (Wallet & Earnings)
- أرباح النشاط التجاري تُودع في محفظة **مالك النشاط** (`profiles.id` المرتبط بـ `businesses.owner_id`)، وليس في `business_id`.
- تسوية العمولة (Commission) تتم عبر Edge Function `settle-payment` بعد نجاح الدفع.

### 5.5 الأدوار والتسجيل (Roles & Registration)
- التسجيل العام متاح فقط لـ: `customer`, `salon`, `store`.
- دورا `admin` و `super_admin` يُنشآن داخلياً (عبر Seeds أو لوحات الإدارة) ولا يظهران في نماذج التسجيل العامة.
- الحقل `onboarding_status` يقبل فقط: `empty`, `incomplete`, `completed`.
- الحظر يتم عبر حقل منفصل: `is_banned` (مع `ban_reason`).

---

## 6. التكاملات والمهام المجدولة (Integrations & Jobs)

لا يوجد خادم خلفي تقليدي (No monolithic backend).
1. **الدفع بالبطاقة:** يتم حصراً عبر Edge Function `payment-charge` (لا تمر بيانات البطاقة بالواجهة).
2. **Webhooks:** تستقبل عبر Edge Function `payment-webhook` مع التحقق من التوقيع (HMAC).
3. **المهام المجدولة (Cron):** تُنفذ عبر `pg_cron` الذي يستدعي Edge Functions (لا تستخدم `setTimeout` في الواجهة كمنطق خادمي).
   - `jobs/booking-reminders`: تذكيرات (24س، 1س، 15د).
   - `jobs/no-show-check`: إلغاء الحجوزات غير المحضورة.
   - `jobs/subscriptions-cron`: تجديد الاشتراكات أو تحويلها لـ `past_due` / `expired`.

---

## 7. مرجعية الملفات (File Index)

عند الحاجة لتفاصيل تنفيذية، راجع الملف المختص:

| الملف | المحتوى (Single Source of Truth) |
|---|---|
| **01-design-system.md** | الألوان، الطباعة، المسافات، CSS Variables، الثيم الداكن. |
| **02-user-flow.md** | مخططات التدفقات (ASCII)، حالات النجاح/الفشل، خطوات Onboarding. |
| **03-queries-reference.md** | استعلامات Supabase المعتمدة، Nested Ordering، Pagination، Indexes، Realtime. |
| **04-components-library.md** | عقد المكونات (`card-*.js`)، نماذج HTML، Modals، الجداول، قواعد `escapeHtml`. |
| **05-edge-cases.md** | معالجة الحالات الخاصة (RIB، Race Conditions، No-Show، سلة متعددة المتاجر). |
| **06-error-handling.md** | دالة `safeExecute`، خريطة أخطاء Supabase، NetworkMonitor، Circuit Breaker. |
| **07-database-security-rls.md** | سياسات RLS الكاملة، دوال `SECURITY DEFINER` (RPCs)، Triggers الأمنية. |
| **08-database-schema.md** | DDL الكامل للجداول (38 جدول)، القيود (Constraints)، Triggers غير الأمنية. |
| **09-architecture.md** | المعمارية الكلية، طبقات الحماية، قرارات منع تجاوز المنصة، بيئة النشر. |
| **10-shared-utils.md** | تواقيع (Signatures) جميع الدوال المشتركة، PATHS، مفاتيح التخزين. |
| **11-api-integrations.md** | أكواد Edge Functions، Webhooks، إعدادات `pg_cron`، سياسات Storage. |

---

## 8. القائمة الشاملة قبل النشر (Master Deployment Checklist)

قبل دمج أي فرع (PR) أو نشر أي ميزة، يجب التحقق من:

### 🛡️ الأمان والبيانات
- [ ] لا توجد عمليات `insert` أو `update` مباشرة من العميل على الجداول الحساسة (القاعدة 2.1.4).
- [ ] جميع النصوص المولدة من المستخدمين تمر عبر `escapeHtml()`.
- [ ] لا توجد أسرار (Secrets) أو مفاتيح API في كود الواجهة الأمامية.
- [ ] سياسات RLS مختبرة (عميل لا يرى بيانات عميل آخر، مالك لا يعدل نشاط مالك آخر).
- [ ] Rate Limiting مطبق على عمليات تسجيل الدخول و OTP عبر `check_rate_limit`.

### 🏗️ المعمارية والكود
- [ ] جميع المسارات تستخدم `resolvePath(PATHS.X)` بدلاً من المسارات الثابتة.
- [ ] الاستعلامات تستخدم `.select('حقول محددة')` وليس `*` (لتجنب تسريب البيانات وتحسين الأداء).
- [ ] العمليات الحرجة مغلفة بـ `safeExecute()` مع رسائل عربية واضحة.
- [ ] لا يوجد `setTimeout` يستخدم كـ Cron Job في الواجهة الأمامية.
- [ ] الصور ترفع عبر `uploadImage()` ويتم التحقق من أبعادها وأنواعها.

### 🎨 الواجهة وتجربة المستخدم
- [ ] الصفحات العامة تستخدم Skeleton Loading.
- [ ] الصفحات المحمية تستخدم `page-guard.js` وتوجه بشكل صحيح عند نقص الـ Onboarding.
- [ ] جميع المكونات تستخدم المتغيرات CSS من `global.css`.
- [ ] حالات الفراغ (Empty State) والخطأ (Error State) معالجة في كل القوائم.
- [ ] لا توجد معلومات تواصل مباشرة (هاتف/واتساب) في الصفحات العامة.

### 💰 الأعمال والمالية
- [ ] سياسة الإلغاء الموحدة مطبقة بدقة في `cancel_booking_secure`.
- [ ] السلة تستخدم البنية المعتمدة (`seller_id`, `image_url`).
- [ ] تسوية الدفع (Settlement) تودع الأرباح في `owner_id` وليس `business_id`.
- [ ] المخزون يُحدّث ذرياً (Atomically) داخل `create_order_secure` لمنع Race Conditions.

---
**نهاية الدليل الحاكم.**
*أي تعديل على السياسات، الهيكلية، أو القواعد الذهبية يجب أن يُحدّث في هذا الملف أولاً، ثم يُعمم على ملفات الأساس.*