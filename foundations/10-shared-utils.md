# الأدوات المشتركة (Shared Utils) - BarberFlow Pro

هذا الملف هو المرجع الوحيد لتواقيع (Signatures) وعقود (Contracts) جميع الدوال المشتركة في المنصة.
أي دالة مشتركة جديدة أو تعديل توقيع يجب أن يُوثق هنا أولاً، ثم تُحدَّث الملفات المستهلكة (02–09، 11).

قاعدة ذهبية: لا يُسمح لأي صفحة باستيراد supabase من غير `config/supabase-init.js`،
ولا يُسمح بإعادة تنفيذ دالة موجودة هنا داخل صفحة أو ملف آخر.

## 1. اتفاقيات عامة

### 1.1 اتفاقية الإرجاع الموحدة

جميع الدوال غير المتزامنة القابلة للفشل تلتزم بإحدى صيغتين:

```js
// الصيغة 1: عبر safeExecute (المفضلة للعمليات الحرجة)
{ success: true,  data, attempts }
{ success: false, error: { code, message, userMessage, severity, action } }

// الصيغة 2: رفع خطأ داخل operation ليُعالج خارجياً
throw { type: 'insufficient_balance', ... }
```

### 1.2 اتفاقية التسمية

- ملفات: kebab-case | دوال: camelCase | ثوابت: SCREAMING_SNAKE_CASE
- مفاتيح localStorage تبدأ بـ `bf-` | أحداث تبدأ بـ `bf-`
- معلمات RPC: `p_snake_case` | حقول DB تبقى snake_case كما هي في الكود

### 1.3 سجل مفاتيح التخزين والأحداث (Registry)

| المفتاح/الحدث | النوع | الوصف |
|---|---|---|
| `bf-cart` | localStorage | السلة (البنية المعتمدة في 02/04) |
| `bf-theme` | localStorage | الثيم (light/dark) |
| `bf-lang` | localStorage | اللغة |
| `last_otp_resend` | localStorage | آخر إعادة إرسال OTP |
| `return_to` | sessionStorage | صفحة العودة بعد تسجيل الدخول |
| `bf-cache:*` | localStorage | مفاتيح cache.js |
| `bf-cart-updated` | Event | تحديث عداد السلة |
| `theme-changed` | Event | تغيير الثيم |
| `auth-state-changed` | Event | تغيير حالة الجلسة |

## 2. config/supabase-init.js

```js
/**
 * العميل الوحيد لقاعدة البيانات في المشروع كله.
 * @exports {SupabaseClient} supabase
 */
import { createClient } from '@supabase/supabase-js';
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});
```

## 3. middleware/auth/auth-state.js

```js
/** @returns {Promise<Object|null>} بيانات المستخدم الحالية (profiles) أو null */
export async function getCurrentUser();

/** @returns {string|null} معرف المستخدم الحالي أو null */
export function getCurrentUserId();

/** @returns {boolean} هل المستخدم مسجل دخول؟ */
export function isUserLoggedIn();

/** @returns {Promise<boolean>} هل الدور admin أو super_admin؟ */
export async function isAdmin();

/** @returns {Promise<string|null>} دور المستخدم الحالي */
export async function getCurrentRole();

/**
 * مراقبة تغيّر حالة المصادقة.
 * @param {(event: string, session: Object|null) => void} callback
 * @returns {Function} دالة إلغاء الاشتراك
 */
export function onAuthChange(callback); // يُطلق 'auth-state-changed' أيضاً
```

## 4. shared/utils/paths.js

```js
/** مركزية المسارات: كائن PATHS (SCREAMING_SNAKE → مسار نسبي) */
export const PATHS = {
  // عامة
  INDEX: '/', SALONS: '/salons.html', SHOP: '/shop.html', PRO: '/pro.html',
  BOOKING: '/booking.html', ABOUT: '/about.html', CONTACT: '/contact.html',
  PRIVACY: '/privacy.html', TERMS: '/terms.html', FAQ: '/faq.html',
  SURVEY: '/survey.html', BLOG: '/blog/index.html', ARTICLE: '/blog/article.html',
  NOT_FOUND: '/404.html',
  DETAILS_SALON: '/details-salon.html', DETAILS_STORE: '/details-store.html', PRODUCT: '/product.html',
  // المصادقة
  LOGIN: '/auth/login.html', REGISTER: '/auth/register.html',
  FORGOT_PASSWORD: '/auth/forgot-password.html', RESET_PASSWORD: '/auth/reset-password.html',
  VERIFY_EMAIL: '/auth/verify-email.html', WELCOME: '/auth/welcome.html',
  // Onboarding
  ONBOARDING_CUSTOMER: '/onboarding/setup/customer.html',
  ONBOARDING_SALON: '/onboarding/setup/salon.html',
  ONBOARDING_STORE: '/onboarding/setup/store.html',
  ONBOARDING_VERIFICATION_SALON: '/onboarding/verification/salon.html',
  ONBOARDING_VERIFICATION_STORE: '/onboarding/verification/store.html',
  // لوحة النشاط
  DASHBOARD_INDEX: '/dashboard/index.html', DASHBOARD_ANALYTICS: '/dashboard/analytics.html',
  DASHBOARD_APPOINTMENTS: '/dashboard/appointments.html', DASHBOARD_NOTIFICATIONS: '/dashboard/notifications.html',
  DASHBOARD_REVIEWS: '/dashboard/reviews.html',
  DASHBOARD_CUSTOMERS: '/dashboard/customers/index.html', DASHBOARD_CUSTOMER_DETAILS: '/dashboard/customers/details.html',
  DASHBOARD_ORDERS: '/dashboard/orders/index.html', DASHBOARD_ORDER_DETAILS: '/dashboard/orders/details.html',
  DASHBOARD_PRODUCTS: '/dashboard/products/index.html', DASHBOARD_PRODUCT_ADD: '/dashboard/products/add.html',
  DASHBOARD_PRODUCT_EDIT: '/dashboard/products/edit.html',
  DASHBOARD_INVENTORY: '/dashboard/inventory/index.html',
  DASHBOARD_SERVICES: '/dashboard/services/index.html', DASHBOARD_SERVICE_ADD: '/dashboard/services/add.html',
  DASHBOARD_SERVICE_EDIT: '/dashboard/services/edit.html',
  DASHBOARD_STAFF: '/dashboard/staff/index.html', DASHBOARD_STAFF_ADD: '/dashboard/staff/add.html',
  DASHBOARD_STAFF_EDIT: '/dashboard/staff/edit.html',
  DASHBOARD_BRANCHES: '/dashboard/branches/index.html', DASHBOARD_BRANCH_ADD: '/dashboard/branches/add.html',
  DASHBOARD_BRANCH_EDIT: '/dashboard/branches/edit.html',
  DASHBOARD_COUPONS: '/dashboard/coupons/index.html', DASHBOARD_COUPON_ADD: '/dashboard/coupons/add.html',
  DASHBOARD_WALLET: '/dashboard/wallet/index.html', DASHBOARD_SETTINGS: '/dashboard/settings/index.html',
  // الإدارة
  ADMIN_INDEX: '/admin/index.html', ADMIN_BUSINESSES: '/admin/businesses/index.html',
  ADMIN_BUSINESS_DETAILS: '/admin/businesses/details.html',
  ADMIN_USERS: '/admin/users/index.html', ADMIN_USER_DETAILS: '/admin/users/details.html',
  ADMIN_VERIFICATIONS: '/admin/verifications/index.html', ADMIN_VERIFICATION_REVIEW: '/admin/verifications/review.html',
  ADMIN_REPORTS: '/admin/reports/index.html', ADMIN_REPORT_DETAILS: '/admin/reports/details.html',
  ADMIN_TRANSACTIONS: '/admin/transactions/index.html',
  ADMIN_REFUNDS: '/admin/refunds/index.html', ADMIN_REFUND_DETAILS: '/admin/refunds/details.html',
  ADMIN_COUPONS: '/admin/coupons/index.html', ADMIN_COUPON_ADD: '/admin/coupons/add.html',
  ADMIN_BANNERS: '/admin/banners/index.html', ADMIN_BANNER_ADD: '/admin/banners/add.html',
  ADMIN_SUBSCRIPTION_PLANS: '/admin/subscription-plans/index.html',
  ADMIN_SUBSCRIPTION_PLAN_EDIT: '/admin/subscription-plans/edit.html',
  ADMIN_BUSINESS_CATEGORIES: '/admin/business-categories/index.html',
  ADMIN_BUSINESS_CATEGORY_ADD: '/admin/business-categories/add.html',
  ADMIN_ANALYTICS: '/admin/analytics/index.html', ADMIN_SETTINGS: '/admin/settings/index.html',
  // الفوترة والمحفظة
  BILLING_CHECKOUT: '/billing/checkout.html', BILLING_PAYMENT_SUCCESS: '/billing/payment-success.html',
  BILLING_PAYMENT_CANCEL: '/billing/payment-cancel.html',
  BILLING_SUBSCRIPTION: '/billing/subscription.html', BILLING_WALLET: '/billing/wallet.html',
  WALLET_TOPUP: '/billing/wallet.html?topup=1',
  // الرسائل والطلبات والملف الشخصي
  MESSAGES_INBOX: '/messages/inbox.html', CONVERSATION: '/messages/conversation.html',
  ORDERS_INDEX: '/orders/index.html', ORDER_DETAILS: '/orders/details.html', ORDER_TRACK: '/orders/track.html',
  PROFILE_CUSTOMER: '/profile/customer.html', PROFILE_SALON: '/profile/salon.html', PROFILE_STORE: '/profile/store.html'
};

/**
 * تحويل مفتاح مسار إلى مسار نسبي حسب عمق الصفحة الحالية.
 * @param {keyof PATHS} key
 * @returns {string} مسار نسبي صالح للاستخدام من أي عمق
 */
export function resolvePath(key);
```

## 5. shared/utils/notifications.js

```js
/**
 * عرض تنبيه منبثق (Toast).
 * @param {string} message رسالة بالعربية
 * @param {'success'|'error'|'warning'|'info'} type
 * @param {Object} [options]
 * @param {number} [options.duration=3000]
 * @param {string} [options.actionText] نص زر إجراء اختياري
 * @param {Function} [options.onAction] يُستدعى عند النقر على زر الإجراء
 */
export function showNotification(message, type = 'info', options = {});

/**
 * نافذة تأكيد موحدة.
 * @param {string} message
 * @param {string} [title='تأكيد']
 * @param {Object} [options]
 * @param {string} [options.confirmText='تأكيد']
 * @param {string} [options.cancelText='إلغاء']
 * @param {Function} [options.onConfirm] اختياري؛ يُستدعى عند التأكيد
 * @returns {Promise<boolean>} true عند التأكيد، false عند الإلغاء
 * ملاحظة: إذا مرر onConfirm تُستدعى تلقائياً عند التأكيد مع بقاء الـ Promise صالحاً.
 */
export async function showConfirmDialog(message, title = 'تأكيد', options = {});

/** نافذة إدخال OTP. @returns {Promise<string|null>} الرمز المُدخل أو null */
export async function showOtpModal();

/** نافذة تحميل معطلة للتفاعل. @param {string} [message='جاري التحميل...'] */
export function showLoadingDialog(message = 'جاري التحميل...');
export function hideLoadingDialog();
```

## 6. shared/utils/loading-manager.js

```js
/**
 * عرض Skeleton داخل حاوية.
 * @param {string} targetId
 * @param {'cards'|'list'|'table'|'text'} [type='cards']
 * @param {number} [count=6]
 */
export function showSkeleton(targetId, type = 'cards', count = 6);
export function hideSkeleton(targetId);

/** Spinner داخل زر مع نص. يعطل الزر تلقائياً. */
export function showButtonSpinner(button, loadingText = 'جاري التحميل...');
export function hideButtonSpinner(button);

/** Spinner بكامل الشاشة. */
export function showPageSpinner(message = 'جاري التحميل...');
export function hidePageSpinner();

/** نمط الصفحات العامة (loadingState/mainContent). */
export function showLoading();   // يُظهر loadingState ويخفي mainContent
export function hideLoading();   // يخفي loadingState
export function showContent();   // يُظهر mainContent
```

## 7. shared/utils/error-handler.js

(التنفيذ الكامل في 06-error-handling.md؛ هنا العقد فقط)

```js
/**
 * تنفيذ آمن مع retries ومعالجة موحدة.
 * @param {Function} operation دالة async
 * @param {string} context سياق للتسجيل
 * @param {Object} [options] { retries=0, retryDelay=1000, logToConsole=true, logToAudit=false, showNotification=true }
 * @returns {Promise<{success:boolean, data?:any, error?:any, attempts:number}>}
 */
export async function safeExecute(operation, context, options = {});

/** توحيد صيغة الخطأ. @returns {Object} processedError */
export function processError(error, context);
export function handleSupabaseError(error);
export function handleNetworkError(error);
export function handleBusinessError(error);

/** تسجيل خطأ في audit_logs عبر rpc('log_audit') حصراً (لا إدراج مباشر). */
export async function logErrorToAudit(error, context);
```

## 8. shared/utils/error-display.js

```js
/**
 * عرض حالة خطأ داخل حاوية مع زر إعادة محاولة (بدون inline handlers).
 * @param {string} containerId
 * @param {Object} [options] { icon, title, message, retryAction, retryText }
 * retryAction: اسم دالة عامة تُستدعى عبر addEventListener (data-retry-action)
 */
export function showErrorState(containerId, options = {});

/**
 * عرض حالة فراغ داخل حاوية.
 * @param {string} containerId
 * @param {Object} [options] { icon, title, message, action, actionText }
 */
export function showEmptyState(containerId, options = {});
```

## 9. shared/utils/global-error-handler.js

```js
/** تهيئة اعتراض الأخطاء العامة و unhandledrejection وتسجيلها عبر log_audit. تُستدعى مرة واحدة عند الإقلاع. */
export function initGlobalErrorHandler();
```

## 10. shared/utils/logger.js

```js
/** مسجل بمستويات (DEBUG..CRITICAL) مع buffer وإرسال دوري عبر rpc('log_audit'). */
export const logger: {
  debug(message: string, data?: Object): void;
  info(message: string, data?: Object): void;
  warn(message: string, data?: Object): void;
  error(message: string, data?: Object): void;
  critical(message: string, data?: Object): void;
  flush(): Promise<void>;
};
```

## 11. shared/utils/audit-logger.js

```js
/**
 * تسجيل تدقيق عبر rpc('log_audit') حصراً (لا إدراج مباشر في audit_logs من العميل).
 * @param {string} action أحد مفاتيح AUDIT_ACTIONS المعتمدة في 07
 * @param {string} entityType
 * @param {string|null} [entityId=null]
 * @param {Object} [changes={}]
 */
export async function logAudit(action, entityType, entityId = null, changes = {});

/** قائمة أفعال التدقيق المعتمدة (مرجع 07 القسم 26). */
export const AUDIT_ACTIONS: Object;
```

## 12. shared/utils/messages.js

```js
/** خريطة الرسائل الموحدة بالعربية (المرجع الكامل 06 القسم 14). */
export const USER_MESSAGES: Object;

/**
 * جلب رسالة مع استبدال معاملات {param}.
 * @param {string} key
 * @param {Object} [params={}]
 * @returns {string}
 */
export function getMessage(key, params = {});
```

## 13. shared/utils/cache.js

```js
/**
 * جلب مع كاش (TTL بالثواني، افتراضي 300).
 * @param {string} key تُخزن داخلياً باسم bf-cache:{key}
 * @param {Function} fetcher
 * @param {number} [ttl=300]
 */
export async function cacheFetch(key, fetcher, ttl = 300);

export async function cacheSet(key, value, ttl = 300);
export async function cacheGet(key);            // @returns القيمة أو null عند الانتهاء
export async function cacheRemove(key);
export async function cacheClear();
```

## 14. shared/utils/debounce.js

```js
export function debounce(func, delay = 300);
export function throttle(func, limit = 300);

/** حماية زر من النقر المتكرر (يعطل الزر + spinner أثناء التنفيذ). */
export function protectButton(button, callback);
```

## 15. shared/utils/date-utils.js

```js
export function formatDate(date, options = {});      // تنسيق عربي
export function formatTime(time);                    // '14:30'
export function formatRelativeTime(date);            // 'منذ 5 دقائق'
export function isToday(date); export function isTomorrow(date); export function isYesterday(date);
export function getDayName(date);                    // 'sun'..'sat' (مطابق لـ working_hours.days)
export function getMonthName(date);
export function addMonths(dateISO, n); export function addYears(dateISO, n);

// مساعدات الوقت المعتمدة في الحجز (مطابقة 03/05/06)
export function timeToMinutes(time);                 // '09:30' → 570
export function minutesToTime(minutes);              // 570 → '09:30'
export function addMinutesToTime(time, minutes);
```

## 16. shared/utils/sanitize.js

```js
/** تعقيم نص قبل إدراجه في DOM (إلزامي لكل بيانات المستخدم/الأنشطة). */
export function escapeHtml(value);

/** إخفاء جزئي للبيانات الحساسة عند العرض. */
export function maskPhone(phone);   // 061****78
export function maskEmail(email);   // ah***@example.com
export function maskRIB(rib);       // 0071 **** **** **** 1234

/** تحقق أن رابط صورة/وجهة آمن (https أو Supabase Storage). */
export function isSafeUrl(url);
```

## 17. shared/utils/validation.js

```js
/** مدقق نماذج عام (التنفيذ الكامل 06 القسم 8). */
export class FormValidator {
  constructor(formId);
  addRule(fieldName, rules);        // rules: [{type, value?, message?, validator?}]
  validate();                       // @returns boolean
  applyRule(value, rule, fieldName);
  showFieldError(fieldName, message);
  clearErrors();
}
// أنواع القواعد: required, email, phone, minLength, maxLength, pattern, rib, custom

/**
 * التحقق من RIB مغربي (24 رقماً، كود بنك 3 أرقام، رقم تحكم بالخانة 24).
 * @returns {{valid:boolean, error?:string, message?:string}}
 */
export function validateRIB(rib);
export function calculateRIBCheckDigit(rib23);
```

## 18. shared/utils/images-utils.js

```js
/**
 * رفع صورة بعد التحقق (نوع/حجم/أبعاد) — الطريقة الوحيدة للرفع.
 * @param {File} file
 * @param {string} folder مثال: 'products' | 'chat-images' | 'avatars'
 * @param {Object} [options]
 * @returns {Promise<{success:true, data:{path,url}}|{success:false, error, message?}>}
 */
export async function uploadImage(file, folder, options = {});

/** @returns {string} رابط عام لصورة من bucket */
export function getImageUrl(path, bucket = 'images');

export async function deleteImage(path, bucket = 'images');
export async function replaceImage(oldPath, newFile, folder);

/** تحقق قبل الرفع. @returns {{valid:boolean, error?, message?, dimensions?}} */
export async function validateImage(file);
export function getImageDimensions(file);            // @returns {width,height}
export async function resizeImage(file, maxWidth, maxHeight); // @returns File
```

## 19. shared/utils/network-monitor.js

```js
/** مراقبة الاتصال مع قائمة انتظار إعادة إرسال (التنفيذ الكامل 06 القسم 6). */
export const networkMonitor: {
  isOnline: boolean;
  addToRetryQueue(request: { operation: Function, callback?: Function }): void;
  checkConnection(): Promise<void>;   // عبر استعلام Supabase خفيف (لا /health)
  addListener(callback: (event: 'online'|'offline') => void): void;
};
```

## 20. shared/utils/realtime-manager.js

```js
/** إدارة قنوات Realtime مع إعادة اتصال أسّي (التنفيذ الكامل 06 القسم 10). */
export const realtimeManager: {
  subscribe(channelName: string, callback: Function, options: Object): Object;
  unsubscribe(channelName: string): void;
  unsubscribeAll(): void;
};
```

## 21. shared/utils/circuit-breaker.js

```js
/** قاطع دائرة للخدمات الخارجية (التنفيذ الكامل 06 القسم 12). */
export class CircuitBreaker {
  constructor(name, options = {});   // { failureThreshold=5, resetTimeout=60000 }
  execute(operation): Promise<any>;  // يرمي {type:'circuit_open'} عند الفتح
}

/** أنماط إضافية */
export async function withRetry(operation, options = {});
export async function withTimeout(promise, timeoutMs, context = 'operation');
```

## 22. shared/utils/wallet-utils.js

```js
/** @returns {Promise<{balance:number, frozen_balance:number, currency:string}>} */
export async function getWalletBalance(userId);

/** شحن المحفظة (عبر بوابة دفع Edge Function — المرجع 11). */
export async function addFunds(amount, paymentMethod);

/** طلب سحب (ينشئ refund/withdrawal pending للمراجعة الإدارية). */
export async function withdrawFunds(amount, bankDetails);

/** سجل المعاملات مع Pagination وفلاتر. */
export async function getTransactionHistory(userId, { type = null, page = 1, pageSize = 20 } = {});
// ملاحظة: أي خصم/إضافة رصيد تتم حصراً عبر rpc('update_wallet_balance')
```

## 23. shared/utils/coupon-utils.js

```js
/**
 * التحقق من كوبون (صلاحية، حدود، حد أدنى).
 * @returns {Promise<{valid:true, coupon}|{valid:false, error, message}>}
 */
export async function validateCoupon(code, cartTotal, userId = null);

/** @returns {{subtotal, discount, coupon}} */
export function applyCoupon(coupon, subtotal);

/** حساب قيمة الخصم حسب النوع (percentage/fixed/shipping). */
export function calculateDiscount(coupon, subtotal, shippingCost = 0);
```

## 24. shared/utils/business-utils.js

```js
/** حساب حالة فتح نشاط الآن من working_hours. @returns {boolean} */
export function isOpenNow(workingHours);

/** حالة موظف: 'available' | 'busy' | 'offline' (بناءً على حجوزات اليوم). */
export function computeStaffStatus(member);

/**
 * فتح/إنشاء محادثة مع نشاط (زر "تواصل عبر المنصة" فقط — لا أرقام مباشرة).
 * @param {string} businessId
 * @returns {Promise<{conversationId:string}>} ويوجّه لصفحة CONVERSATION
 */
export async function openConversation(businessId);

/** عرض معلومات نشاط في الصفحات العامة بدون بيانات تواصل (قرار معماري). */
export function renderBusinessInfo(business);
```

## 25. shared/utils/user-preferences.js

```js
/** الثيم واللغة مع إطلاق الأحداث theme-changed / language-changed. */
export function getTheme();                      // 'light' | 'dark'
export function setTheme(theme);                 // يطبق data-theme على <html> ويحفظ bf-theme
export function toggleTheme();
export function getLanguage();                   // 'ar' | 'en' | 'fr'
export function setLanguage(lang);               // يحفظ bf-lang
```

## 26. shared/utils/analytics.js

```js
export const Analytics = {
  trackPageView(pageName),
  trackClick(elementName, metadata = {}),
  trackSearch(query, filters = {}),
  trackView(itemId, type)                        // type: 'salon'|'product'|'store'
};
```

## 27. قواعد الاستهلاك (إلزامية)

1. كل صفحة تستورد من هذه الملفات فقط؛ لا نسخ/لصق تنفيذ محلي.
2. أي دالة تحتاج معرف المستخدم تستورده من `middleware/auth/auth-state.js` ولا تقرأ الجلسة يدوياً.
3. العمليات المالية/الحساسة لا تُنفذ هنا مباشرة؛ هذه الملفات تغلف RPC المعتمدة في 07.
4. إضافة دالة جديدة: تُضاف هنا بالتوقيع والعقد أولاً، ثم تُنفذ، ثم تُحدَّث قائمة هيكل المشروع في 09.
5. لا تغيير توقيع دالة قائمة بدون تحديث جميع الملفات المستهلكة المذكورة في هذا المرجع.

## 28. Checklist

[ ] كل دالة مشتركة موثقة هنا بتوقيعها وعقدها
[ ] لا دالة مكررة التنفيذ في أكثر من ملف
[ ] اتفاقية الإرجاع الموحدة مطبقة
[ ] مفاتيح التخزين والأحداث مسجلة في الـ Registry
[ ] PATHS يغطي جميع صفحات هيكل المشروع (09)
[ ] showConfirmDialog/showNotification بتوقيع موحد في كل الاستدعاءات
[ ] الرفع عبر uploadImage فقط، والتدقيق عبر logAudit فقط
[ ] escapeHtml مطبق في كل دوال createXCard (04)

هذا الملف هو المرجع الوحيد المعتمد للأدوات المشتركة. أي تعديل يجب أن يتم هنا أولاً.