# الحالات الخاصة (Edge Cases) - BarberFlow Pro

هذا الملف يوثق جميع الحالات الخاصة والسيناريوهات غير المتوقعة في المنصة.
كل حالة تحتوي على: متى تحدث، المعالجة، ورسالة المستخدم.

القواعد المعتمدة في هذا الملف:
- جميع العمليات المالية والحساسة عبر دوال SECURITY DEFINER المعتمدة (المرجع: 07-database-security-rls.md).
- لا يُدرج العميل مباشرة في: transactions, wallets, notifications, audit_logs, order_items, booking_addons.
- إشعارات تغيّر حالات الحجوزات/الطلبات تُرسل عبر Triggers (المرجع: 08-database-schema.md).
- المهام المجدولة (Cron) تُنفذ عبر Edge Functions (المرجع: 11-api-integrations.md).
- قاعدة استدعاء send_notification: تُسمح فقط إذا كان p_user_id = auth.uid() أو is_admin() أو عبر service role.
- لإرسال تنبيه من مستخدم إلى الإدارة تُستخدم دالة notify_admins أدناه.

```sql
-- دالة آمنة لإرسال تنبيه للإدارة (تكمل دوال الأمان في 07)
CREATE OR REPLACE FUNCTION notify_admins(
  p_type TEXT, p_title TEXT, p_message TEXT, p_data JSONB DEFAULT NULL
)
RETURNS VOID SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_user_active() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  INSERT INTO notifications (user_id, type, title, message, data)
  SELECT p.id, p_type, p_title, p_message, p_data
  FROM profiles p
  WHERE p.role IN ('admin', 'super_admin');
END;
$$ LANGUAGE plpgsql;
```

## 1. حالات المستخدم

### 1.1 مستخدم محظور يحاول التسجيل

متى تحدث: مستخدم محظور (`is_banned = true`) يحاول إنشاء حساب بنفس الهاتف/البريد.

```js
async function register(userData) {
  const { data: allowed } = await supabase.rpc('check_rate_limit', {
    p_key: `register:${userData.phone}`,
    p_max_attempts: 5,
    p_window_seconds: 3600
  });
  if (!allowed) {
    return { success: false, error: 'rate_limit', message: 'محاولات كثيرة. يرجى المحاولة بعد ساعة' };
  }

  const { data: existingUser } = await supabase
    .from('profiles')
    .select('id, is_banned, ban_reason')
    .or(`phone.eq.${userData.phone},email.eq.${userData.email}`)
    .maybeSingle();

  if (existingUser?.is_banned) {
    return {
      success: false,
      error: 'banned',
      message: `حسابك محظور. السبب: ${existingUser.ban_reason || 'غير محدد'}`,
      action: 'contact_support'
    };
  }
  // متابعة التسجيل...
}
```

رسالة المستخدم: "حسابك محظور. السبب: {ban_reason}. للتواصل مع الدعم: support@barberflow.ma"

### 1.2 مستخدم محظور يحاول تسجيل الدخول

متى تحدث: مستخدم محظور يحاول تسجيل الدخول.

```js
async function login(credentials) {
  const { data: user, error } = await supabase.auth.signInWithPassword(credentials);
  if (error) throw error;

  const { data: profile } = await supabase
    .from('profiles')
    .select('is_banned, ban_reason')
    .eq('id', user.user.id)
    .single();

  if (profile.is_banned) {
    await supabase.auth.signOut();
    return {
      success: false,
      error: 'banned',
      message: `حسابك محظور. السبب: ${profile.ban_reason || 'غير محدد'}`
    };
  }
  return { success: true, user };
}
```

### 1.3 مستخدم لم يكمل Onboarding

متى تحدث: مستخدم يحاول الوصول لصفحات محمية قبل إكمال التهيئة.

```js
// في page-guard.js
async function checkOnboardingStatus(userId) {
  const { data: profile } = await supabase
    .from('profiles')
    .select('onboarding_status, role')
    .eq('id', userId)
    .single();

  if (profile.onboarding_status !== 'completed') {
    window.location.replace(resolvePath(getOnboardingPath(profile.role)));
    return false;
  }
  return true;
}

function getOnboardingPath(role) {
  const paths = {
    customer: 'ONBOARDING_CUSTOMER',
    salon: 'ONBOARDING_SALON',
    store: 'ONBOARDING_STORE'
  };
  return paths[role] || 'INDEX';
}
```

رسالة المستخدم: "يرجى إكمال إعداد حسابك أولاً"

### 1.4 مستخدم بدون اشتراك نشط

متى تحدث: نشاط تجاري يحاول استخدام ميزة مدفوعة بدون اشتراك.

```js
// في subscription-route-guard.js
async function requireActiveSubscription(requiredPlan, redirectPath) {
  const userId = getCurrentUserId();
  const { data: subscription } = await supabase
    .from('subscriptions')
    .select('*, plan:subscription_plans(slug)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .gte('end_date', new Date().toISOString().split('T')[0])
    .maybeSingle();

  if (!subscription) {
    showNotification('يرجى الاشتراك في خطة مناسبة لاستخدام هذه الميزة', 'warning');
    setTimeout(() => window.location.replace(resolvePath(redirectPath)), 2000);
    return false;
  }

  const planHierarchy = ['starter', 'professional', 'enterprise'];
  if (planHierarchy.indexOf(subscription.plan.slug) < planHierarchy.indexOf(requiredPlan)) {
    showNotification(`هذه الميزة متاحة في خطة ${requiredPlan} أو أعلى`, 'warning');
    return false;
  }
  return true;
}
```

### 1.5 رصيد محفظة غير كافٍ

متى تحدث: محاولة دفع بمبلغ أكبر من الرصيد.

```js
async function validateWalletBalance(userId, amount) {
  const { data: wallet } = await supabase
    .from('wallets')
    .select('balance')
    .eq('user_id', userId)
    .single();

  if (!wallet || wallet.balance < amount) {
    return {
      valid: false,
      error: 'insufficient_balance',
      current_balance: wallet?.balance || 0,
      required: amount,
      message: `رصيد المحفظة غير كافٍ. المتاح: ${wallet?.balance || 0} MAD`
    };
  }
  return { valid: true, balance: wallet.balance };
}
```

ملاحظة: التحقق النهائي والحتمي يتم داخل `update_wallet_balance` (قفل الصف + RAISE EXCEPTION) لحماية من Race Conditions.

### 1.6 Rate Limiting للتسجيل وتسجيل الدخول

متى تحدث: تكرار المحاولات من نفس المستخدم/البريد خلال نافذة زمنية.

```js
async function guardRateLimit(key, maxAttempts, windowSeconds) {
  const { data: allowed } = await supabase.rpc('check_rate_limit', {
    p_key: key,
    p_max_attempts: maxAttempts,
    p_window_seconds: windowSeconds
  });
  if (!allowed) {
    showNotification('محاولات كثيرة. يرجى المحاولة لاحقاً', 'error');
  }
  return allowed;
}

// الاستخدام:
// await guardRateLimit(`login:${email}`, 5, 900);
// await guardRateLimit(`register:${phone}`, 5, 3600);
// await guardRateLimit(`otp:${phone}`, 5, 900);
```

رسالة المستخدم: "محاولات كثيرة. يرجى المحاولة بعد {minutes} دقيقة"

### 1.7 OTP لم يصل

متى تحدث: المستخدم لم يستلم رمز OTP بعد 60 ثانية.

```js
let otpResendCount = 0;
const MAX_RESEND = 3;
const RESEND_COOLDOWN = 60; // ثانية

async function handleResendOTP(phone) {
  if (otpResendCount >= MAX_RESEND) {
    showNotification('تجاوزت الحد الأقصى لإعادة الإرسال. تواصل مع الدعم', 'error');
    return;
  }
  const lastResend = localStorage.getItem('last_otp_resend');
  const now = Date.now();
  if (lastResend && now - lastResend < RESEND_COOLDOWN * 1000) {
    const waitTime = RESEND_COOLDOWN - Math.floor((now - lastResend) / 1000);
    showNotification(`يمكنك إعادة الإرسال بعد ${waitTime} ثانية`, 'warning');
    return;
  }
  const allowed = await guardRateLimit(`otp_resend:${phone}`, 3, 3600);
  if (!allowed) return;

  await sendOTP(phone);
  otpResendCount++;
  localStorage.setItem('last_otp_resend', now);
}
```

### 1.8 جلسات متعددة (Multiple Sessions)

متى تحدث: نفس المستخدم مسجل الدخول من أجهزة متعددة.

القرار المعماري: الاعتماد على إدارة الجلسات الأصلية في Supabase.

```js
// تسجيل الخروج من جميع الأجهزة (يُستخدم من صفحة الإعدادات/الأمان)
async function signOutFromAllDevices() {
  const { error } = await supabase.auth.signOut({ scope: 'global' });
  if (error) throw error;
  await supabase.rpc('log_audit', {
    p_action: 'global_sign_out',
    p_entity_type: 'user'
  });
}

// عند كشف جلسة منتهية أو مرفوضة من الخادم
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT') handleSessionExpired();
});
```

### 1.9 تغيير البريد الإلكتروني

متى تحدث: المستخدم يريد تغيير بريده.

القرار المعماري: استخدام آلية Supabase الأصلية (تأكيد عبر البريد) ثم مزامنة profiles.

```js
async function changeEmail(newEmail) {
  const { data: existing } = await supabase
    .from('profiles')
    .select('id')
    .eq('email', newEmail)
    .maybeSingle();

  if (existing) {
    return { success: false, error: 'email_in_use', message: 'هذا البريد مستخدم مسبقاً' };
  }

  // يرسل Supabase رابط تأكيد للبريد الجديد تلقائياً
  const { error } = await supabase.auth.updateUser({ email: newEmail });
  if (error) throw error;

  return { success: true, message: 'تم إرسال رابط التحقق للبريد الجديد' };
}

// بعد تأكيد البريد وتسجيل الدخول، تتم مزامنة profiles.email:
async function syncProfileEmail() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;
  await supabase
    .from('profiles')
    .update({ email: user.email })
    .eq('id', user.id);
}
```

### 1.10 حذف الحساب

متى تحدث: المستخدم يريد حذف حسابه.

```js
async function deleteAccount(userId) {
  const { data: activeBookings } = await supabase
    .from('bookings')
    .select('id')
    .eq('customer_id', userId)
    .in('status', ['pending', 'confirmed'])
    .limit(1);

  if (activeBookings.length > 0) {
    return { success: false, error: 'has_active_bookings', message: 'لا يمكن حذف الحساب بوجود حجوزات نشطة' };
  }

  const { data: activeOrders } = await supabase
    .from('orders')
    .select('id')
    .eq('customer_id', userId)
    .in('status', ['pending', 'processing', 'shipped'])
    .limit(1);

  if (activeOrders.length > 0) {
    return { success: false, error: 'has_active_orders', message: 'لا يمكن حذف الحساب بوجود طلبات نشطة' };
  }

  // Soft delete
  await supabase
    .from('profiles')
    .update({
      deleted_at: new Date().toISOString(),
      is_banned: true,
      ban_reason: 'حذف الحساب بطلب المستخدم'
    })
    .eq('id', userId);

  await supabase.rpc('log_audit', {
    p_action: 'account_deleted',
    p_entity_type: 'user',
    p_entity_id: userId
  });

  await supabase.auth.signOut({ scope: 'global' });
  return { success: true };
}
```

## 2. حالات الحجز

### 2.1 حجز في عطلة أو يوم مغلق

متى تحدث: المستخدم يحاول الحجز في يوم عطلة أو خارج أيام العمل.

```js
async function validateBookingDate(branchId, date) {
  const { data: holidays } = await supabase
    .from('holidays')
    .select('title')
    .eq('branch_id', branchId)
    .eq('date', date);

  if (holidays.length > 0) {
    return { valid: false, error: 'holiday', message: `الصالون مغلق في هذا اليوم (${holidays[0].title})` };
  }

  const dayOfWeek = getDayOfWeek(date);
  const { data: branch } = await supabase
    .from('branches')
    .select('working_hours')
    .eq('id', branchId)
    .single();

  if (!branch.working_hours.days.includes(dayOfWeek)) {
    return { valid: false, error: 'closed_day', message: 'الصالون مغلق في هذا اليوم من الأسبوع' };
  }
  return { valid: true };
}
```

### 2.2 موظف مشغول + اقتراح بدائل

متى تحدث: الموظف المختار غير متاح في الوقت المحدد.

```js
async function checkStaffAvailability(businessId, staffId, date, startTime, endTime) {
  const { data: bookings } = await supabase
    .from('bookings')
    .select('start_time, end_time')
    .eq('staff_id', staffId)
    .eq('booking_date', date)
    .in('status', ['pending', 'confirmed']);

  const isAvailable = !(bookings || []).some(b =>
    timeToMinutes(startTime) < timeToMinutes(b.end_time) &&
    timeToMinutes(endTime) > timeToMinutes(b.start_time)
  );

  if (!isAvailable) {
    const alternatives = await getAlternativeStaff(businessId, staffId, date, startTime, endTime);
    return {
      available: false,
      alternatives,
      message: 'الموظف غير متاح في هذا الوقت',
      suggestion: 'يمكنك اختيار موظف آخر أو وقت مختلف'
    };
  }
  return { available: true };
}

async function getAlternativeStaff(businessId, staffId, date, startTime, endTime) {
  const { data: staff } = await supabase
    .from('staff')
    .select('id, full_name, avatar_url, rating')
    .eq('business_id', businessId)
    .neq('id', staffId)
    .eq('is_available', true);

  if (!staff?.length) return [];

  const { data: busy } = await supabase
    .from('bookings')
    .select('staff_id, start_time, end_time')
    .in('staff_id', staff.map(s => s.id))
    .eq('booking_date', date)
    .in('status', ['pending', 'confirmed']);

  return staff.filter(s => !(busy || []).some(b =>
    b.staff_id === s.id &&
    timeToMinutes(startTime) < timeToMinutes(b.end_time) &&
    timeToMinutes(endTime) > timeToMinutes(b.start_time)
  ));
}
```

### 2.3 إلغاء الحجز (سياسة الإلغاء الموحدة)

| التوقيت قبل الموعد | نسبة الاسترجاع |
|---|---|
| أكثر من 24 ساعة | 100% |
| من 2 إلى 24 ساعة | 50% |
| أقل من ساعتين | 0% |
| عدم الحضور (No-Show) | 0% |

متى تحدث: المستخدم يريد إلغاء حجزه. الإلغاء يتم حصراً عبر `cancel_booking_secure`.

```js
async function cancelBooking(bookingId, reason = null) {
  const { data, error } = await supabase.rpc('cancel_booking_secure', {
    p_booking_id: bookingId,
    p_reason: reason
  });

  if (error) {
    if (error.message.includes('cannot be cancelled')) {
      return { success: false, message: 'لا يمكن إلغاء هذا الحجز في حالته الحالية' };
    }
    throw error;
  }

  showNotification(
    data.refund_percentage > 0
      ? `تم إلغاء الحجز. سيتم استرجاع ${data.refund_percentage}% (${data.refund_amount} MAD)`
      : 'تم إلغاء الحجز بدون استرجاع (أقل من ساعتين من الموعد)',
    'success'
  );
  return { success: true, refund_percentage: data.refund_percentage, refund_amount: data.refund_amount };
}
```

### 2.4 عدم حضور العميل (No-Show)

متى تحدث: مهمة مجدولة كل ساعة عبر Edge Function لاكتشاف الحجوزات المنتهية دون حضور.

```js
// تُنفذ عبر service role (Edge Function: jobs/no-show-check)
async function checkNoShows() {
  const now = new Date();
  const today = now.toISOString().split('T')[0];

  const { data: bookings } = await supabase
    .from('bookings')
    .select('id, customer_id, booking_date, end_time, payment_status')
    .eq('status', 'confirmed')
    .lte('booking_date', today);

  for (const booking of bookings || []) {
    const endAt = new Date(`${booking.booking_date}T${booking.end_time}`);
    if (now - endAt < 60 * 60 * 1000) continue; // لم تمر ساعة كاملة بعد

    await supabase
      .from('bookings')
      .update({
        status: 'cancelled',
        cancellation_reason: 'عدم حضور (No-Show)',
        cancelled_at: now.toISOString()
      })
      .eq('id', booking.id);

    await supabase.rpc('log_audit', {
      p_action: 'no_show',
      p_entity_type: 'booking',
      p_entity_id: booking.id
    });
    // إشعار العميل يُرسل عبر Trigger تغيّر حالة الحجز (المرجع: 08)
  }
}
```

### 2.5 حجز في تاريخ أو وقت سابق

متى تحدث: اختيار تاريخ/وقت في الماضي.

```js
function validateBookingDateTime(date, startTime) {
  const selectedDate = new Date(date);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (selectedDate < today) {
    return { valid: false, error: 'past_date', message: 'لا يمكن الحجز في تاريخ سابق' };
  }

  if (selectedDate.toDateString() === today.toDateString()) {
    const [h, m] = startTime.split(':').map(Number);
    const slotTime = new Date(date);
    slotTime.setHours(h, m, 0, 0);
    if (slotTime <= new Date()) {
      return { valid: false, error: 'past_time', message: 'لا يمكن الحجز في وقت سابق' };
    }
  }
  return { valid: true };
}

// تعطيل التواريخ السابقة في Calendar
function initBookingCalendar() {
  const today = new Date().toISOString().split('T')[0];
  document.querySelectorAll('.calendar-day').forEach(day => {
    if (day.dataset.date < today) {
      day.classList.add('disabled');
      day.setAttribute('aria-disabled', 'true');
    }
  });
}
```

### 2.6 تعديل الحجز

القرار المعماري:
- العميل: لا يملك UPDATE مباشر على bookings (RLS). التعديل = إلغاء عبر `cancel_booking_secure` + إنشاء حجز جديد عبر `create_booking_secure`.
- المالك/الإدارة: تعديل مباشر عبر RLS مع التحقق من التوفر.

```js
// جهة المالك (لوحة التحكم)
async function modifyBookingByOwner(bookingId, newData) {
  const { data: booking } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .single();

  if (['completed', 'cancelled'].includes(booking.status)) {
    return { success: false, message: 'لا يمكن تعديل حجز مكتمل أو ملغي' };
  }

  if (newData.start_time || newData.staff_id) {
    const check = await checkStaffAvailability(
      booking.business_id,
      newData.staff_id || booking.staff_id,
      newData.booking_date || booking.booking_date,
      newData.start_time || booking.start_time,
      newData.end_time || booking.end_time
    );
    if (!check.available) {
      return { success: false, message: 'الوقت المختار غير متاح' };
    }
  }

  if (newData.service_id && newData.service_id !== booking.service_id) {
    const { data: service } = await supabase
      .from('services')
      .select('price, duration_min')
      .eq('id', newData.service_id)
      .single();
    newData.total_price = service.price;
    newData.end_time = addMinutesToTime(newData.start_time || booking.start_time, service.duration_min);
  }

  const { error } = await supabase.from('bookings').update(newData).eq('id', bookingId);
  if (error) throw error;
  // إشعار العميل بتغيّر الحالة/الموعد يتم عبر Trigger (المرجع: 08)
  return { success: true };
}
```

### 2.7 حجز متكرر في نفس الوقت

متى تحدث: المستخدم يحاول حجز وقت يتداخل مع حجز آخر له.

```js
async function checkDuplicateBooking(customerId, date, startTime, endTime) {
  const { data: existing } = await supabase
    .from('bookings')
    .select('id, start_time, end_time, business_id')
    .eq('customer_id', customerId)
    .eq('booking_date', date)
    .in('status', ['pending', 'confirmed']);

  const conflict = (existing || []).find(b =>
    timeToMinutes(startTime) < timeToMinutes(b.end_time) &&
    timeToMinutes(endTime) > timeToMinutes(b.start_time)
  );

  if (conflict) {
    return { hasConflict: true, message: 'لديك حجز آخر في هذا الوقت', conflictingBooking: conflict };
  }
  return { hasConflict: false };
}
```

## 3. حالات الطلب

### 3.1 منتج نفد أو تغيّر سعره أثناء الدفع

متى تحدث: تغيّر حالة المنتج بين إضافة السلة وإتمام الدفع.

```js
async function validateCartBeforeCheckout(cart) {
  const issues = [];
  for (const item of cart.items) {
    const { data: product } = await supabase
      .from('products')
      .select('name, stock_quantity, is_available, price')
      .eq('id', item.product_id)
      .maybeSingle();

    if (!product || !product.is_available) {
      issues.push({ type: 'unavailable', product_id: item.product_id, message: `"${item.name}" غير متوفر`, action: 'remove' });
    } else if (product.stock_quantity < item.quantity) {
      issues.push({
        type: 'low_stock', product_id: item.product_id,
        available: product.stock_quantity, requested: item.quantity,
        message: `الكمية المتاحة من "${product.name}" هي ${product.stock_quantity}`,
        action: 'update_quantity'
      });
    } else if (product.price !== item.price) {
      issues.push({
        type: 'price_changed', product_id: item.product_id,
        old_price: item.price, new_price: product.price,
        message: `سعر "${product.name}" تغير`, action: 'update_price'
      });
    }
  }
  return issues.length === 0
    ? { valid: true }
    : { valid: false, issues, message: 'هناك مشاكل في سلتك. يرجى مراجعتها' };
}
```

### 3.2 عنوان خارج نطاق التوصيل

متى تحدث: العنوان غير مكتمل أو الرمز البريدي غير صالح.

```js
async function validateDeliveryAddress(address, businessId) {
  const { data: methods } = await supabase
    .from('shipping_methods')
    .select('id, name, base_cost, estimated_days_min, estimated_days_max')
    .or(`business_id.eq.${businessId},business_id.is.null`)
    .eq('is_active', true);

  if (!methods?.length) {
    return { valid: false, error: 'no_shipping_methods', message: 'لا توجد طرق شحن متاحة لهذا المتجر' };
  }
  if (!address.street || !address.city || !address.phone) {
    return { valid: false, error: 'incomplete_address', message: 'يرجى إكمال جميع حقول العنوان' };
  }
  if (address.postal_code && !/^\d{5}$/.test(address.postal_code)) {
    return { valid: false, error: 'invalid_postal_code', message: 'الرمز البريدي غير صالح (5 أرقام)' };
  }
  return { valid: true, methods };
}
```

### 3.3 طلب بقيمة أقل من الحد الأدنى

متى تحدث: قيمة الطلب أقل من الحد الأدنى للمنصة.

```js
const MIN_ORDER_AMOUNT = 100; // MAD

async function validateMinOrder(subtotal) {
  if (subtotal < MIN_ORDER_AMOUNT) {
    return {
      valid: false,
      error: 'min_order',
      message: `الحد الأدنى للطلب هو ${MIN_ORDER_AMOUNT} MAD`,
      remaining: MIN_ORDER_AMOUNT - subtotal,
      action: 'add_more_items'
    };
  }
  return { valid: true };
}
```

### 3.4 استرجاع بعد 30 يوماً

متى تحدث: طلب استرجاع بعد انقضاء مهلة 30 يوماً من التسليم.

```js
async function requestRefund(orderId, userId, reason) {
  const { data: order } = await supabase
    .from('orders')
    .select('id, customer_id, status, delivered_at, total')
    .eq('id', orderId)
    .single();

  if (order.customer_id !== userId) return { success: false, error: 'unauthorized' };
  if (order.status !== 'delivered') {
    return { success: false, error: 'not_delivered', message: 'يمكن طلب الاسترجاع فقط بعد استلام الطلب' };
  }

  const daysSinceDelivery = (Date.now() - new Date(order.delivered_at)) / (1000 * 60 * 60 * 24);
  if (daysSinceDelivery > 30) {
    return { success: false, error: 'refund_period_expired', message: 'انتهت مهلة الاسترجاع (30 يوماً من التسليم)' };
  }

  const { data: refund, error } = await supabase
    .from('refunds')
    .insert({ order_id: orderId, user_id: userId, amount: order.total, reason, status: 'pending' })
    .select()
    .single();
  if (error) throw error;

  await supabase.rpc('notify_admins', {
    p_type: 'refund',
    p_title: 'طلب استرجاع جديد',
    p_message: `طلب استرجاع للطلب #${orderId}`,
    p_data: { refund_id: refund.id }
  });

  return { success: true, refund_id: refund.id };
}
```

### 3.5 Race Condition في المخزون

متى تحدث: مستخدمان يحاولان شراء آخر قطعة في نفس الوقت. الإنشاء يتم حصراً عبر `create_order_secure`.

```js
async function placeOrder(orderPayload) {
  const { data, error } = await supabase.rpc('create_order_secure', {
    p_customer_id: getCurrentUserId(),
    p_business_id: orderPayload.business_id,
    p_items: orderPayload.items,
    p_shipping_address: orderPayload.shipping_address,
    p_shipping_method_id: orderPayload.shipping_method_id,
    p_coupon_code: orderPayload.coupon_code,
    p_payment_method: orderPayload.payment_method
  });

  if (error) {
    if (error.message.includes('Insufficient stock')) {
      return { success: false, error: 'stock_conflict', message: 'عذراً، تم حجز المنتج من مستخدم آخر' };
    }
    if (error.message.includes('Invalid or expired coupon')) {
      return { success: false, error: 'coupon_expired', message: 'الكوبون غير صالح أو منتهي' };
    }
    throw error;
  }
  return { success: true, order_id: data.order_id, total: data.total };
}
```

### 3.6 سلة تحتوي منتجات من متاجر مختلفة

متى تحدث: السلة تضم منتجات من أكثر من متجر → طلب منفصل لكل متجر.

```js
// بنية عنصر السلة المعتمدة:
// { product_id, variant_id, seller_id, name, image_url, price, quantity }

function splitCartByStore(cart) {
  const ordersByStore = {};
  cart.items.forEach(item => {
    const storeId = item.seller_id;
    if (!ordersByStore[storeId]) {
      ordersByStore[storeId] = { store_id: storeId, items: [], subtotal: 0 };
    }
    ordersByStore[storeId].items.push(item);
    ordersByStore[storeId].subtotal += item.price * item.quantity;
  });
  return Object.values(ordersByStore);
}

async function checkout(cart, commonPayload) {
  const validation = await validateCartBeforeCheckout(cart);
  if (!validation.valid) return validation;

  const ordersByStore = splitCartByStore(cart);
  if (ordersByStore.length > 1) {
    showNotification(`سيتم إنشاء ${ordersByStore.length} طلبات منفصلة (من متاجر مختلفة)`, 'info');
  }

  const results = [];
  for (const orderData of ordersByStore) {
    const result = await placeOrder({
      business_id: orderData.store_id,
      items: orderData.items,
      ...commonPayload
    });
    results.push(result);
    if (!result.success) break; // إيقاف عند أول فشل
  }
  return results;
}
```

## 4. حالات الدفع

### 4.1 فشل الدفع بالبطاقة

متى تحدث: بوابة الدفع ترفض المعاملة. المعالجة عبر Edge Function (المرجع: 11-api-integrations.md).

```js
async function processCardPayment(orderId, cardData) {
  const { data, error } = await supabase.functions.invoke('payment-charge', {
    body: { order_id: orderId, card: cardData }
  });

  if (error) {
    return { success: false, error: 'gateway_error', message: 'حدث خطأ في معالجة الدفع. يرجى المحاولة مرة أخرى' };
  }
  if (!data.success) {
    const messages = {
      insufficient_funds: 'رصيد البطاقة غير كافٍ',
      expired_card: 'البطاقة منتهية الصلاحية',
      invalid_card: 'بيانات البطاقة غير صحيحة',
      declined: 'تم رفض المعاملة من البنك',
      '3ds_failed': 'فشل التحقق الأمني'
    };
    return { success: false, error: data.code, message: messages[data.code] || 'حدث خطأ في الدفع' };
  }
  return { success: true };
  // تسجيل المعاملة (payment/commission/earning) يتم داخل الـ Edge Function عبر service role
}
```

### 4.2 دفع مزدوج (Double Payment)

متى تحدث: ضغط زر الدفع مرتين بسرعة.

```js
// حماية الواجهة (debounce.js)
const payButton = document.getElementById('payButton');
protectButton(payButton, async () => {
  await processPayment();
});

// حماية منطقية قبل بدء الدفع
async function ensureOrderNotPaid(orderId) {
  const { data } = await supabase
    .from('orders')
    .select('payment_status')
    .eq('id', orderId)
    .single();
  if (data.payment_status === 'paid') {
    return { isDuplicate: true, message: 'تم دفع هذا الطلب مسبقاً' };
  }
  return { isDuplicate: false };
}
// الحماية النهائية تتم داخل Edge Function بالتحقق الذري من الحالة قبل الخصم
```

### 4.3 محفظة غير كافية عند الدفع

متى تحدث: اختيار الدفع بالمحفظة والرصيد أقل من المطلوب.

```js
async function payWithWallet(orderId, amount) {
  const check = await validateWalletBalance(getCurrentUserId(), amount);
  if (!check.valid) {
    showConfirmDialog(
      `رصيد المحفظة غير كافٍ. تحتاج ${check.required - check.current_balance} MAD إضافية. هل تريد شحن المحفظة؟`,
      'رصيد غير كافٍ',
      {
        confirmText: 'شحن المحفظة',
        onConfirm: () => window.location.replace(resolvePath('WALLET_TOPUP'))
      }
    );
    return { success: false, error: 'insufficient_balance' };
  }

  const { data, error } = await supabase.rpc('update_wallet_balance', {
    p_user_id: getCurrentUserId(),
    p_amount: -amount,
    p_type: 'payment',
    p_reference_id: orderId,
    p_description: 'دفع طلب'
  });
  if (error) throw error;

  await supabase.from('orders').update({ payment_status: 'paid' }).eq('id', orderId);
  return { success: true, data };
}
```

### 4.4 عمولة المنصة وتوزيع الأرباح

متى تحدث: بعد نجاح الدفع يجب خصم عمولة المنصة وإيداع صافي الأرباح في محفظة المالك.

القرار المعماري: التسوية تتم ذرياً عبر Edge Function `settle-payment` (service role):
1. التحقق أن الطلب paid.
2. حساب العمولة عبر `calculate_platform_commission`.
3. إدراج معاملة commission (بيانات المنصة) ومعاملة earning (بيانات النشاط) في metadata.
4. إيداع الصافي في محفظة **مالك النشاط** (owner_id وليس business_id).

```js
// من جهة العميل بعد نجاح الدفع:
await supabase.functions.invoke('settle-payment', { body: { order_id: orderId } });

// منطق العمولة المعتمد:
// commission = total * (businesses.commission_rate || 10) / 100
// net_amount = total - commission
// الإيداع: update_wallet_balance(owner_id, net_amount, 'earning', order_id)
```

### 4.5 Race Condition في المحفظة

متى تحدث: عمليتان متزامنتان على نفس الرصيد. محسومة داخل `update_wallet_balance` عبر `FOR UPDATE`.

```js
async function deductFromWallet(userId, amount, referenceId, description) {
  const { data, error } = await supabase.rpc('update_wallet_balance', {
    p_user_id: userId,
    p_amount: -amount,
    p_type: 'payment',
    p_reference_id: referenceId,
    p_description: description
  });
  if (error) {
    if (error.message.includes('Insufficient balance')) {
      return { success: false, error: 'insufficient_balance', message: 'رصيد المحفظة غير كافٍ' };
    }
    throw error;
  }
  return { success: true, data };
}
```

## 5. حالات التوثيق

### 5.1 وثيقة غير واضحة

متى تحدث: رفع وثائق غير مقروءة.

```js
async function submitVerification(businessId, documents) {
  for (const doc of documents) {
    const quality = await checkImageQuality(doc.url);
    if (quality.score < 0.6) {
      return {
        success: false,
        error: 'low_quality',
        document: doc.type,
        message: `صورة ${doc.type} غير واضحة. يرجى رفع صورة أوضح`,
        suggestions: ['تأكد من الإضاءة الجيدة', 'تجنب الظلال', 'اجعل الوثيقة في مركز الصورة', 'تأكد من أن جميع الأطراف مرئية']
      };
    }
  }

  const { data: verification, error } = await supabase
    .from('verifications')
    .insert({
      business_id: businessId,
      user_id: getCurrentUserId(),
      status: 'pending',
      id_card_front_url: documents.idCardFront.url,
      id_card_back_url: documents.idCardBack.url,
      bank_name: documents.bankName,
      account_holder: documents.accountHolder,
      rib: documents.rib,
      ownership_doc_url: documents.ownershipDoc?.url,
      business_doc_url: documents.businessDoc?.url,
      location_doc_url: documents.locationDoc?.url,
      terms_accepted: true,
      refund_policy_accepted: true,
      privacy_accepted: true,
      submitted_at: new Date().toISOString()
    })
    .select()
    .single();
  if (error) throw error;

  await supabase.rpc('notify_admins', {
    p_type: 'verification',
    p_title: 'طلب توثيق جديد',
    p_message: `طلب توثيق جديد من النشاط ${businessId}`,
    p_data: { verification_id: verification.id }
  });

  return { success: true, verification_id: verification.id };
}
```

### 5.2 RIB غير صالح

متى تحدث: عدم مطابقة رقم الحساب البنكي المغربي (24 رقماً، كود بنك من 3 أرقام، رقم تحكم).

```js
function validateRIB(rib) {
  const cleanRib = rib.replace(/\s/g, '');

  if (cleanRib.length !== 24) {
    return { valid: false, error: 'invalid_length', message: 'رقم RIB يجب أن يكون 24 رقماً' };
  }
  if (!/^\d{24}$/.test(cleanRib)) {
    return { valid: false, error: 'invalid_format', message: 'رقم RIB يجب أن يحتوي على أرقام فقط' };
  }

  // كود البنك = أول 3 أرقام
  const bankCode = cleanRib.substring(0, 3);
  const validBanks = ['007', '010', '011', '012', '013', '014', '015', '016', '017', '018'];
  if (!validBanks.includes(bankCode)) {
    return { valid: false, error: 'invalid_bank', message: 'رمز البنك غير صالح' };
  }

  // رقم التحكم = الخانتان 23-24 عبر خوارزمية الأوزان
  const checkDigit = calculateRIBCheckDigit(cleanRib.substring(0, 23));
  if (checkDigit !== parseInt(cleanRib[23], 10)) {
    return { valid: false, error: 'invalid_check_digit', message: 'رقم RIB غير صالح (خطأ في رقم التحكم)' };
  }
  return { valid: true };
}

function calculateRIBCheckDigit(rib23) {
  const weights = [3, 7, 1, 3, 7, 1, 3, 7, 1, 3, 7, 1, 3, 7, 1, 3, 7, 1, 3, 7, 1, 3, 7];
  let sum = 0;
  for (let i = 0; i < 23; i++) {
    sum += parseInt(rib23[i], 10) * weights[i];
  }
  const remainder = sum % 10;
  return remainder === 0 ? 0 : 10 - remainder;
}
```

### 5.3 رفض متكرر لطلب التوثيق

متى تحدث: رفض الطلب 3 مرات → إحالة للمراجعة اليدوية.

```js
// تُستدعى من جهة الإدارة (is_admin مسموح بـ send_notification)
async function handleVerificationRejection(verificationId, reason) {
  const { data: verification } = await supabase
    .from('verifications')
    .select('rejection_count, business_id, user_id')
    .eq('id', verificationId)
    .single();

  const newRejectionCount = (verification.rejection_count || 0) + 1;
  const toManualReview = newRejectionCount >= 3;

  await supabase
    .from('verifications')
    .update({
      status: toManualReview ? 'manual_review' : 'rejected',
      rejection_reason: reason,
      rejection_count: newRejectionCount,
      reviewed_at: new Date().toISOString(),
      admin_notes: toManualReview ? 'تم الرفض أكثر من مرتين - يحتاج مراجعة يدوية' : null
    })
    .eq('id', verificationId);

  // إشعار صاحب النشاط (وليس business_id)
  await supabase.rpc('send_notification', {
    p_user_id: verification.user_id,
    p_type: 'verification',
    p_title: toManualReview ? 'طلب التوثيق قيد المراجعة اليدوية' : 'تم رفض طلب التوثيق',
    p_message: toManualReview ? 'تمت إحالة طلبك للمراجعة اليدوية' : `سبب الرفض: ${reason}`,
    p_data: { rejection_count: newRejectionCount, can_resubmit: !toManualReview }
  });

  return { success: true, rejection_count: newRejectionCount };
}
```

## 6. حالات المحادثات

### 6.1 رسالة من مستخدم محظور

متى تحدث: مستخدم محظور يحاول إرسال رسالة. المنع الحتمي عبر RLS (المرجع: 07).

```js
async function sendMessage(conversationId, content, messageType = 'text') {
  const { data: profile } = await supabase
    .from('profiles')
    .select('is_banned')
    .eq('id', getCurrentUserId())
    .single();

  if (profile?.is_banned) {
    showNotification('حسابك محظور. لا يمكنك إرسال رسائل', 'error');
    return { success: false, error: 'banned' };
  }

  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: getCurrentUserId(),
      content,
      message_type: messageType
    })
    .select()
    .single();

  if (error) {
    if (error.code === '42501') {
      return { success: false, error: 'permission_denied', message: 'لا يمكنك إرسال رسائل' };
    }
    throw error;
  }

  await supabase
    .from('conversations')
    .update({ last_message_at: new Date().toISOString() })
    .eq('id', conversationId);

  return { success: true, message: data };
}
```

### 6.2 محادثة مغلقة

متى تحدث: محاولة إرسال رسالة في محادثة مغلقة (ممنوع أيضاً عبر RLS: status='active' شرط إدراج).

```js
async function ensureConversationOpen(conversationId) {
  const { data: conversation } = await supabase
    .from('conversations')
    .select('status')
    .eq('id', conversationId)
    .single();

  if (conversation.status === 'closed') {
    return { open: false, message: 'هذه المحادثة مغلقة. لا يمكنك إرسال رسائل' };
  }
  return { open: true };
}
```

### 6.3 صورة كبيرة في المحادثة

متى تحدث: رفع صورة أكبر من 5MB أو بأبعاد تتجاوز 1920×1080 → إعادة تحجيم تلقائية.

```js
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_WIDTH = 1920;
const MAX_HEIGHT = 1080;

async function uploadChatImage(file, conversationId) {
  if (file.size > MAX_IMAGE_SIZE) {
    return { success: false, error: 'file_too_large', message: `حجم الصورة يتجاوز 5MB (${(file.size / 1024 / 1024).toFixed(2)}MB)` };
  }

  const dimensions = await getImageDimensions(file);
  if (dimensions.width > MAX_WIDTH || dimensions.height > MAX_HEIGHT) {
    file = await resizeImage(file, MAX_WIDTH, MAX_HEIGHT);
  }

  const upload = await uploadImage(file, 'chat-images');
  if (!upload.success) return upload;

  return sendMessage(conversationId, upload.data.url, 'image');
}
```

## 7. حالات التقييم

### 7.1 تقييم بدون حجز/شراء

متى تحدث: محاولة تقييم عنصر دون عملية موثقة.

```js
async function validateReviewEligibility(userId, businessId, productId) {
  if (productId) {
    // جلب الطلبات التي تحتوي المنتج
    const { data: orderItems } = await supabase
      .from('order_items')
      .select('order_id')
      .eq('product_id', productId);

    const orderIds = (orderItems || []).map(o => o.order_id);
    if (orderIds.length === 0) {
      return { eligible: false, message: 'يمكنك تقييم المنتجات التي اشتريتها فقط', is_verified: false };
    }

    const { data: orders } = await supabase
      .from('orders')
      .select('id')
      .in('id', orderIds)
      .eq('customer_id', userId)
      .eq('status', 'delivered');

    if (!orders?.length) {
      return { eligible: false, message: 'يمكنك تقييم المنتجات التي اشتريتها فقط', is_verified: false };
    }
    return { eligible: true, is_verified: true };
  }

  const { data: bookings } = await supabase
    .from('bookings')
    .select('id')
    .eq('customer_id', userId)
    .eq('business_id', businessId)
    .eq('status', 'completed');

  if (!bookings?.length) {
    return { eligible: false, message: 'يمكنك تقييم الصالونات التي حجزت فيها فقط', is_verified: false };
  }
  return { eligible: true, is_verified: true };
}
```

### 7.2 تقييم مزدوج

متى تحدث: محاولة تقييم نفس العنصر أكثر من مرة → اقتراح تعديل التقييم الموجود.

```js
async function checkDuplicateReview(userId, { businessId, productId, bookingId, orderId }) {
  let query = supabase.from('reviews').select('id').eq('reviewer_id', userId);
  if (productId) query = query.eq('product_id', productId);
  else if (businessId) query = query.eq('business_id', businessId);
  if (bookingId) query = query.eq('booking_id', bookingId);
  if (orderId) query = query.eq('order_id', orderId);

  const { data: existing } = await query;
  return existing?.length
    ? { exists: true, review_id: existing[0].id, message: 'لقد قيّمت هذا العنصر مسبقاً', action: 'edit_existing' }
    : { exists: false };
}

async function submitReview(reviewData) {
  const contentCheck = checkInappropriateContent(reviewData.comment);
  if (contentCheck.inappropriate) {
    return { success: false, error: 'inappropriate_content', message: contentCheck.message };
  }

  const duplicate = await checkDuplicateReview(getCurrentUserId(), reviewData);
  if (duplicate.exists) {
    const shouldEdit = await showConfirmDialog(
      'لقد قيّمت هذا العنصر مسبقاً. هل تريد تعديل تقييمك؟',
      'تقييم موجود'
    );
    if (shouldEdit) {
      await supabase.from('reviews').update(reviewData).eq('id', duplicate.review_id);
      showNotification('تم تحديث تقييمك بنجاح', 'success');
    }
    return { success: false, action: 'edit' };
  }

  const eligibility = await validateReviewEligibility(
    getCurrentUserId(), reviewData.business_id, reviewData.product_id
  );
  if (!eligibility.eligible) return eligibility;

  const { data, error } = await supabase
    .from('reviews')
    .insert({ ...reviewData, reviewer_id: getCurrentUserId(), is_verified_purchase: eligibility.is_verified })
    .select()
    .single();
  if (error) throw error;
  return { success: true, review: data };
}
```

### 7.3 تقييم بمحتوى مسيء

متى تحدث: احتواء التعليق على كلمات غير لائقة قبل النشر.

```js
// تُدار القائمة عبر إعدادات المنصة (تُحدّث دورياً)
const BANNED_WORDS = ['كلمة1', 'كلمة2', 'كلمة3'];

function checkInappropriateContent(text) {
  const lowerText = (text || '').toLowerCase();
  for (const word of BANNED_WORDS) {
    if (lowerText.includes(word.toLowerCase())) {
      return { inappropriate: true, word, message: 'التقييم يحتوي على كلمات غير لائقة. يرجى تعديله' };
    }
  }
  return { inappropriate: false };
}
```

## 8. حالات الاشتراكات

### 8.1 انتهاء الاشتراك

متى تحدث: مهمة يومية مجدولة عبر Edge Function (jobs/subscriptions-cron) تحوّل الحالة إلى expired وتعطّل الميزات.

```js
// يُنفذ عبر service role يومياً
async function checkExpiredSubscriptions() {
  const today = new Date().toISOString().split('T')[0];
  const { data: expired } = await supabase
    .from('subscriptions')
    .select('id, user_id')
    .eq('status', 'active')
    .lt('end_date', today);

  for (const sub of expired || []) {
    await supabase.from('subscriptions').update({ status: 'expired' }).eq('id', sub.id);
    await disablePaidFeatures(sub.user_id);
    // إشعار المستخدم يُدرج عبر service role مباشرة
  }
}

async function disablePaidFeatures(userId) {
  const { data: business } = await supabase
    .from('businesses')
    .select('id')
    .eq('owner_id', userId)
    .maybeSingle();
  if (!business) return;

  const { data: branches } = await supabase
    .from('branches')
    .select('id')
    .eq('business_id', business.id)
    .order('created_at', { ascending: true });

  if ((branches || []).length > 1) {
    await supabase
      .from('branches')
      .update({ is_active: false })
      .in('id', branches.slice(1).map(b => b.id));
  }
}
```

### 8.2 فشل التجديد التلقائي

متى تحدث: رصيد المحفظة لا يغطي قيمة التجديد → past_due ثم expired بعد 7 أيام.

```js
// يُنفذ عبر Edge Function (jobs/subscriptions-cron) عبر service role
async function processAutoRenewal(subscriptionId) {
  const { data: sub } = await supabase
    .from('subscriptions')
    .select('*, plan:subscription_plans(price_monthly, price_yearly)')
    .eq('id', subscriptionId)
    .single();

  if (!sub.auto_renew) return { success: false, reason: 'auto_renew_disabled' };

  const amount = sub.billing_cycle === 'monthly' ? sub.plan.price_monthly : sub.plan.price_yearly;

  const { data: wallet } = await supabase
    .from('wallets')
    .select('balance')
    .eq('user_id', sub.user_id)
    .single();

  if (wallet.balance >= amount) {
    // خصم + تجديد (service role يتجاوز قيد auth.uid)
    await supabase.rpc('update_wallet_balance', {
      p_user_id: sub.user_id,
      p_amount: -amount,
      p_type: 'subscription',
      p_description: 'تجديد اشتراك تلقائي'
    });
    const newEndDate = sub.billing_cycle === 'monthly' ? addMonths(sub.end_date, 1) : addYears(sub.end_date, 1);
    await supabase.from('subscriptions').update({ end_date: newEndDate, status: 'active' }).eq('id', sub.id);
    return { success: true, new_end_date: newEndDate };
  }

  await supabase.from('subscriptions').update({ status: 'past_due' }).eq('id', sub.id);
  // إشعار المستخدم + مهلة 7 أيام ثم expired (ضمن نفس المهمة المجدولة)
  return { success: false, error: 'insufficient_balance' };
}
```

جهة العميل: تفعيل/تجديد يدوي فوري يتم عبر `activate_subscription` (المرجع: 07).

## 9. حالات المخزون

### 9.1 مخزون سالب

متى تحدث: محاولة خصم أكثر من المتوفر. المنع الحتمي عبر Trigger `prevent_negative_stock` (المرجع: 08) + قفل FOR UPDATE داخل `create_order_secure`.

```js
async function updateProductStock(productId, newQuantity) {
  if (newQuantity < 0) {
    showNotification('لا يمكن أن يكون المخزون سالباً', 'error');
    return { success: false };
  }
  const { error } = await supabase
    .from('products')
    .update({ stock_quantity: newQuantity })
    .eq('id', productId);

  if (error) {
    if (error.message.includes('لا يمكن أن يكون المخزون سالباً')) {
      showNotification('لا يمكن أن يكون المخزون سالباً', 'error');
      return { success: false };
    }
    throw error;
  }
  return { success: true };
}
```

### 9.2 تنبيه مخزون منخفض

متى تحدث: وصول المنتج إلى `min_stock_alert`. الإشعار يُرسل تلقائياً عبر Trigger `notify_low_stock` (المرجع: 08).

```js
async function getLowStockProducts(businessId) {
  const { data, error } = await supabase
    .from('products')
    .select('id, name, stock_quantity, min_stock_alert, image_url')
    .eq('seller_id', businessId)
    .is('deleted_at', null)
    .lte('stock_quantity', supabase.ref('min_stock_alert'))
    .order('stock_quantity', { ascending: true });

  if (error) throw error;
  return data || [];
}
```

## 10. دوال مساعدة معتمدة

```js
function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesToTime(minutes) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function addMinutesToTime(time, minutes) {
  return minutesToTime(timeToMinutes(time) + minutes);
}

function getDayOfWeek(date) {
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return days[new Date(date).getDay()];
}
```

## 11. Checklist للحالات الخاصة

[ ] كل حالة لها رسالة مستخدم واضحة بالعربية
[ ] لا رسائل تقنية تظهر للمستخدم
[ ] العمليات الحساسة عبر دوال SECURITY DEFINER المعتمدة
[ ] Race Conditions محسومة بقفل FOR UPDATE داخل الدوال
[ ] المهام المجدولة تُنفذ عبر Edge Functions وليس setTimeout
[ ] Rate Limiting على مستوى قاعدة البيانات (check_rate_limit)
[ ] التحقق النهائي يتم في الخادم وليس الواجهة فقط
[ ] جميع الحالات مسجلة في audit_logs عند الحاجة

هذا الملف هو المرجع الوحيد المعتمد للحالات الخاصة. أي تعديل يجب أن يتم هنا أولاً.