# مرجع الاستعلامات (Queries Reference) - BarberFlow Pro

هذا الملف يوثق جميع الاستعلامات الشائعة، أنماط الاستعلام، Indexes، و Realtime Subscriptions.
جميع الاستعلامات يجب أن تلتزم بهذه المراجع لضمان الأداء والأمان.

نطاق هذا الملف:
- الاستعلامات وأنماطها + Indexes + Realtime فقط.
- سياسات RLS والدوال الآمنة: المرجع الوحيد 07-database-security-rls.md.
-DDL (جداول، Enums، FK، Triggers غير الأمنية): المرجع الوحيد 08-database-schema.md.
- أسماء الحقول في الاستعلامات تطابق السكيما المعتمدة في 08 و guide.md تماماً.

## 1. أنماط الاستعلام العامة

### 1.1 Pagination مع العد

```js
async function paginatedQuery(query, page = 1, pageSize = 12) {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data, error, count } = await query
    .range(from, to)
    .select?.call ? query : query; // يُمرر query مع { count: 'exact' } عند البناء
  if (error) throw error;
  return { data, count, page, pageSize, hasMore: to + 1 < count };
}
```

### 1.2 قواعد عامة

- لا تستخدم `SELECT *` في الصفحات الحساسة؛ حدد الحقول المطلوبة فقط.
- استخدم `.maybeSingle()` عند احتمال عدم وجود السجل (لتجنب رمي خطأ PGRST116).
- استخدم `.single()` فقط عندما يكون وجود السجل مضموناً منطقياً.
- استخدم `.limit()` للقوائم الطويلة و `.range()` للـ Pagination.
- الفلترة على JSONB عبر `.filter('metadata->>key', 'eq', value)`.
- Realtime يحترم RLS: لن تصل الأحداث إلا للصفوف المسموح للمستخدم قراءتها.

## 2. الاستعلامات الشائعة (Common Queries)

### 2.1 جلب صالون مع كل بياناته

```js
async function getSalonDetails(salonId) {
  const { data, error } = await supabase
    .from('businesses')
    .select(`
      *,
      category:business_categories(name, icon),
      branches(*),
      services(
        *,
        category:categories(name)
      ),
      staff(
        *,
        services:staff_services(
          service:services(name, duration_min, price)
        )
      )
    `)
    .eq('id', salonId)
    .eq('type', 'salon')
    .eq('status', 'active')
    .is('deleted_at', null)
    .single();
  if (error) throw error;
  return data;
}
```

### 2.2 جلب متجر مع منتجاته ومتغيراتها

```js
async function getStoreDetails(storeId) {
  const { data, error } = await supabase
    .from('businesses')
    .select(`
      *,
      category:business_categories(name, icon),
      products(
        *,
        category:categories(name),
        variants:product_variants(*)
      ),
      shipping_methods:shipping_methods(*)
    `)
    .eq('id', storeId)
    .eq('type', 'store')
    .eq('status', 'active')
    .is('deleted_at', null)
    .single();
  if (error) throw error;
  return data;
}
```

### 2.3 جلب المنتجات مع التقييمات (لا يوجد rating في products)

```js
async function getProductsWithRatings(storeId) {
  const { data: products, error } = await supabase
    .from('products')
    .select(`
      *,
      category:categories(name),
      reviews(rating)
    `)
    .eq('seller_id', storeId)
    .eq('is_available', true)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;

  return products.map(product => {
    const ratings = (product.reviews || []).map(r => r.rating);
    return {
      ...product,
      avg_rating: ratings.length > 0
        ? ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length
        : 0,
      reviews_count: ratings.length,
      reviews: undefined
    };
  });
}
```

### 2.4 جلب الأوقات المتاحة للحجز

```js
async function getAvailableSlots(branchId, date, serviceId, staffId) {
  // 1. جلب مدة الخدمة أولاً
  const { data: service } = await supabase
    .from('services')
    .select('duration_min')
    .eq('id', serviceId)
    .single();

  // 2. أوقات العمل للفرع في هذا اليوم
  const dayOfWeek = getDayOfWeek(date);
  const { data: branch } = await supabase
    .from('branches')
    .select('working_hours')
    .eq('id', branchId)
    .single();

  const workingHours = branch.working_hours;
  if (!workingHours.days.includes(dayOfWeek)) {
    return { available: false, reason: 'الصالون مغلق في هذا اليوم' };
  }

  // 3. العطلات
  const { data: holidays } = await supabase
    .from('holidays')
    .select('title')
    .eq('branch_id', branchId)
    .eq('date', date);
  if (holidays.length > 0) {
    return { available: false, reason: `عطلة (${holidays[0].title})` };
  }

  // 4. الحجوزات الموجودة
  const { data: existingBookings } = await supabase
    .from('bookings')
    .select('start_time, end_time')
    .eq('branch_id', branchId)
    .eq('staff_id', staffId)
    .eq('booking_date', date)
    .in('status', ['pending', 'confirmed']);

  // 5. حساب الأوقات المتاحة (فاصل 30 دقيقة)
  const slots = [];
  const openTime = timeToMinutes(workingHours.open);
  const closeTime = timeToMinutes(workingHours.close);
  const duration = service.duration_min;

  for (let time = openTime; time + duration <= closeTime; time += 30) {
    const endTime = time + duration;
    const isAvailable = !(existingBookings || []).some(booking =>
      time < timeToMinutes(booking.end_time) &&
      endTime > timeToMinutes(booking.start_time)
    );
    if (isAvailable) {
      slots.push({
        start_time: minutesToTime(time),
        end_time: minutesToTime(endTime),
        available: true
      });
    }
  }
  return { available: true, slots };
}

// دوال مساعدة
function timeToMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
function minutesToTime(minutes) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}
function getDayOfWeek(date) {
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  return days[new Date(date).getDay()];
}
```

### 2.5 جلب طلبات المستخدم

```js
async function getCustomerOrders(customerId) {
  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      business:businesses(name, logo_url),
      items:order_items(
        *,
        product:products(name, image_url)
      )
    `)
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}
```

### 2.6 جلب حجوزات المستخدم

```js
async function getCustomerBookings(customerId) {
  const { data, error } = await supabase
    .from('bookings')
    .select(`
      *,
      service:services(name, price, duration_min),
      business:businesses(name, logo_url),
      staff:staff(full_name, avatar_url),
      branch:branches(name),
      addons:booking_addons(*, addon:service_addons(name))
    `)
    .eq('customer_id', customerId)
    .order('booking_date', { ascending: false });
  if (error) throw error;
  return data;
}
```

### 2.7 جلب المحادثات مع آخر رسالة (صيغة Nested Ordering الصحيحة)

```js
async function getUserConversations(userId) {
  const { data, error } = await supabase
    .from('conversations')
    .select(`
      *,
      business:businesses(name, logo_url, is_verified),
      last_message:messages(content, created_at, sender_id, message_type)
    `)
    .eq('customer_id', userId)
    .order('last_message_at', { ascending: false })
    .order('created_at', { foreignTable: 'messages', ascending: false })
    .limit(1, { foreignTable: 'messages' });
  if (error) throw error;

  return data.map(c => ({
    ...c,
    last_message: c.last_message?.[0] || null
  }));
}
```

### 2.8 جلب رسائل محادثة

```js
async function getConversationMessages(conversationId) {
  const { data, error } = await supabase
    .from('messages')
    .select(`
      *,
      sender:profiles(full_name, avatar_url)
    `)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}
```

### 2.9 جلب إشعارات المستخدم

```js
async function getUserNotifications(userId, limit = 20) {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}
```

### 2.10 إحصائيات لوحة التحكم (مصححة)

```js
async function getDashboardStats(businessId) {
  const today = new Date().toISOString().split('T')[0];
  const thisMonth = new Date().toISOString().slice(0, 7);

  // حجوزات اليوم (بدون الملغية)
  const { data: todayBookings } = await supabase
    .from('bookings')
    .select('id')
    .eq('business_id', businessId)
    .eq('booking_date', today)
    .in('status', ['pending', 'confirmed', 'completed']);

  // طلبات اليوم المدفوعة فقط (للإيراد اليومي)
  const { data: todayOrders } = await supabase
    .from('orders')
    .select('id, total')
    .eq('business_id', businessId)
    .eq('payment_status', 'paid')
    .gte('created_at', `${today}T00:00:00`)
    .lt('created_at', `${today}T23:59:59`);

  // إيرادات الشهر (طلبات مدفوعة)
  const { data: monthlyOrders } = await supabase
    .from('orders')
    .select('total')
    .eq('business_id', businessId)
    .eq('payment_status', 'paid')
    .gte('created_at', `${thisMonth}-01`);

  // إيرادات الشهر من الحجوزات المدفوعة
  const { data: monthlyBookings } = await supabase
    .from('bookings')
    .select('total_price')
    .eq('business_id', businessId)
    .eq('payment_status', 'paid')
    .gte('booking_date', `${thisMonth}-01`);

  const sum = (rows, field) => (rows || []).reduce((s, r) => s + (r[field] || 0), 0);

  return {
    today_bookings: (todayBookings || []).length,
    today_orders: (todayOrders || []).length,
    today_revenue: sum(todayOrders, 'total'),
    monthly_revenue: sum(monthlyOrders, 'total') + sum(monthlyBookings, 'total_price')
  };
}
```

### 2.11 تقييمات نشاط / منتج مع المقيّم والموظف

```js
async function getBusinessReviews(businessId, page = 1, pageSize = 10) {
  const from = (page - 1) * pageSize;
  const { data, error, count } = await supabase
    .from('reviews')
    .select(`
      *,
      reviewer:profiles(full_name, avatar_url),
      staff:staff(full_name)
    `, { count: 'exact' })
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { data, count };
}

async function getProductReviews(productId, page = 1, pageSize = 10) {
  const from = (page - 1) * pageSize;
  const { data, error, count } = await supabase
    .from('reviews')
    .select(`
      *,
      reviewer:profiles(full_name, avatar_url)
    `, { count: 'exact' })
    .eq('product_id', productId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { data, count };
}
```

### 2.12 موظف مع خدماته

```js
async function getStaffWithServices(staffId) {
  const { data, error } = await supabase
    .from('staff')
    .select(`
      *,
      services:staff_services(
        is_primary, custom_price,
        service:services(id, name, price, duration_min)
      )
    `)
    .eq('id', staffId)
    .single();
  if (error) throw error;
  return data;
}
```

### 2.13 إضافات خدمة

```js
async function getServiceAddons(serviceId) {
  const { data, error } = await supabase
    .from('service_addons')
    .select('*')
    .eq('service_id', serviceId)
    .eq('is_active', true)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data;
}
```

### 2.14 متغيرات منتج

```js
async function getProductVariants(productId) {
  const { data, error } = await supabase
    .from('product_variants')
    .select('*')
    .eq('product_id', productId)
    .eq('is_available', true)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return data;
}
```

### 2.15 طرق شحن متجر

```js
async function getShippingMethodsForStore(storeId) {
  const { data, error } = await supabase
    .from('shipping_methods')
    .select('*')
    .or(`business_id.eq.${storeId},business_id.is.null`)
    .eq('is_active', true);
  if (error) throw error;
  return data;
}
```

### 2.16 بانرات وعروض نشطة

```js
async function getActiveBanners(position) {
  const { data, error } = await supabase
    .from('banners')
    .select('*')
    .eq('position', position)
    .eq('is_active', true)
    .or('start_date.is.null,start_date.lte.now()')
    .or('end_date.is.null,end_date.gte.now()')
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return data;
}

async function getActiveOffers(businessId = null) {
  let query = supabase
    .from('offers')
    .select('*, business:businesses(name, logo_url)')
    .eq('is_active', true);
  if (businessId) query = query.eq('business_id', businessId);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}
```

### 2.17 التحقق من كوبون

```js
async function getCouponByCode(code, cartTotal) {
  const { data: coupon } = await supabase
    .from('coupons')
    .select('*')
    .eq('code', code)
    .eq('is_active', true)
    .maybeSingle();

  if (!coupon) return { valid: false, error: 'coupon_not_found', message: 'الكوبون غير موجود' };
  if (new Date(coupon.start_date) > new Date()) return { valid: false, error: 'coupon_not_started', message: 'الكوبون غير فعال بعد' };
  if (new Date(coupon.end_date) < new Date()) return { valid: false, error: 'coupon_expired', message: 'الكوبون منتهي الصلاحية' };
  if (coupon.usage_limit !== null && coupon.used_count >= coupon.usage_limit) {
    return { valid: false, error: 'coupon_limit_reached', message: 'تم استخدام الكوبون الحد الأقصى من المرات' };
  }
  if (coupon.min_order_amount && cartTotal < coupon.min_order_amount) {
    return { valid: false, error: 'coupon_min_amount', message: `الحد الأدنى للكوبون ${coupon.min_order_amount} MAD` };
  }
  return { valid: true, coupon };
}
```

### 2.18 اشتراك المستخدم النشط مع الخطة

```js
async function getActiveSubscription(userId) {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('*, plan:subscription_plans(*)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .gte('end_date', new Date().toISOString().split('T')[0])
    .maybeSingle();
  if (error) throw error;
  return data;
}
```

### 2.19 المحفظة وسجل المعاملات (Pagination)

```js
async function getWallet(userId) {
  const { data, error } = await supabase
    .from('wallets')
    .select('balance, frozen_balance, currency, last_transaction_at')
    .eq('user_id', userId)
    .single();
  if (error) throw error;
  return data;
}

async function getTransactions(userId, { type = null, page = 1, pageSize = 20 } = {}) {
  const from = (page - 1) * pageSize;
  let query = supabase
    .from('transactions')
    .select('id, type, amount, status, description, created_at', { count: 'exact' })
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (type) query = query.eq('type', type);
  const { data, error, count } = await query.range(from, from + pageSize - 1);
  if (error) throw error;
  return { data, count };
}
```

### 2.20 رصيد نقاط الولاء (المصدر الوحيد: loyalty_points)

```js
async function getLoyaltyBalance(userId) {
  const { data, error } = await supabase
    .from('loyalty_points')
    .select('points')
    .eq('user_id', userId);
  if (error) throw error;
  return (data || []).reduce((sum, row) => sum + row.points, 0);
}
```

### 2.21 الإحالات

```js
async function getReferrals(userId) {
  const { data, error } = await supabase
    .from('referrals')
    .select(`
      *,
      referred:profiles!referrals_referred_id_fkey(full_name, avatar_url)
    `)
    .eq('referrer_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}
```

### 2.22 حالة التوثيق لنشاط

```js
async function getVerificationStatus(businessId) {
  const { data, error } = await supabase
    .from('verifications')
    .select('id, status, rejection_reason, rejection_count, reviewed_at, submitted_at')
    .eq('business_id', businessId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
```

### 2.23 بحث وفلترة الصالونات (Pagination)

```js
async function searchSalons({ city = null, categoryId = null, minRating = null, search = null, page = 1, pageSize = 12 } = {}) {
  let query = supabase
    .from('businesses')
    .select('*, category:business_categories(name, icon)', { count: 'exact' })
    .eq('type', 'salon')
    .eq('status', 'active')
    .is('deleted_at', null)
    .order('rating', { ascending: false });

  if (city) query = query.eq('city', city);
  if (categoryId) query = query.eq('category_id', categoryId);
  if (minRating) query = query.gte('rating', minRating);
  if (search) query = query.ilike('name', `%${search}%`);

  const from = (page - 1) * pageSize;
  const { data, error, count } = await query.range(from, from + pageSize - 1);
  if (error) throw error;
  return { data, count, hasMore: from + pageSize < count };
}
```

### 2.24 بحث وفلترة المنتجات (Pagination)

```js
async function searchProducts({ categoryId = null, minPrice = null, maxPrice = null, search = null, featuredOnly = false, page = 1, pageSize = 12 } = {}) {
  let query = supabase
    .from('products')
    .select(`
      *,
      seller:businesses(id, name, logo_url, is_verified),
      category:categories(name),
      reviews(rating)
    `, { count: 'exact' })
    .eq('is_available', true)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (categoryId) query = query.eq('category_id', categoryId);
  if (minPrice !== null) query = query.gte('price', minPrice);
  if (maxPrice !== null) query = query.lte('price', maxPrice);
  if (featuredOnly) query = query.eq('is_featured', true);
  if (search) query = query.ilike('name', `%${search}%`);

  const from = (page - 1) * pageSize;
  const { data, error, count } = await query.range(from, from + pageSize - 1);
  if (error) throw error;

  const products = (data || []).map(product => {
    const ratings = (product.reviews || []).map(r => r.rating);
    return {
      ...product,
      avg_rating: ratings.length > 0
        ? ratings.reduce((s, r) => s + r.rating, 0) / ratings.length
        : 0,
      reviews_count: ratings.length,
      reviews: undefined
    };
  });
  return { data: products, count };
}
```

### 2.25 منتجات بمخزون منخفض (للمالك)

```js
// ✅ صحيح: جلب الحقلين والفلترة في JS
async function getLowStockProducts(businessId) {
  const { data, error } = await supabase
    .from('products')
    .select('id, name, stock_quantity, min_stock_alert, image_url')
    .eq('seller_id', businessId)
    .is('deleted_at', null)
    .order('stock_quantity', { ascending: true });
  
  if (error) throw error;
  
  // فلترة في JS: stock_quantity <= min_stock_alert
  return (data || []).filter(product => 
    product.stock_quantity <= product.min_stock_alert
  );
}
```

### 2.26 أرباح النشاط وعمولات المنصة (للمالك)

```js
async function getBusinessEarnings(businessId, page = 1, pageSize = 20) {
  const from = (page - 1) * pageSize;
  const { data, error, count } = await supabase
    .from('transactions')
    .select('id, type, amount, status, description, created_at, metadata', { count: 'exact' })
    .in('type', ['earning', 'commission'])
    .filter('metadata->>business_id', 'eq', businessId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw error;
  return { data, count };
}
```

### 2.27 عطلات فرع/نشاط

```js
async function getHolidays(businessId, branchId = null) {
  let query = supabase.from('holidays').select('*').eq('business_id', businessId);
  if (branchId) query = query.or(`branch_id.eq.${branchId},branch_id.is.null`);
  const { data, error } = await query.order('date', { ascending: true });
  if (error) throw error;
  return data;
}
```

## 3. Indexes للأداء

### 3.1 الجداول الأساسية

```sql
-- profiles
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON profiles(phone);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);
CREATE INDEX IF NOT EXISTS idx_profiles_onboarding_status ON profiles(onboarding_status);

-- businesses
CREATE INDEX IF NOT EXISTS idx_businesses_owner ON businesses(owner_id);
CREATE INDEX IF NOT EXISTS idx_businesses_type ON businesses(type);
CREATE INDEX IF NOT EXISTS idx_businesses_status ON businesses(status);
CREATE INDEX IF NOT EXISTS idx_businesses_city ON businesses(city);
CREATE INDEX IF NOT EXISTS idx_businesses_verified ON businesses(is_verified);
CREATE INDEX IF NOT EXISTS idx_businesses_rating ON businesses(rating);
CREATE INDEX IF NOT EXISTS idx_businesses_deleted ON businesses(deleted_at);
CREATE INDEX IF NOT EXISTS idx_businesses_type_status ON businesses(type, status) WHERE deleted_at IS NULL;

-- branches
CREATE INDEX IF NOT EXISTS idx_branches_business ON branches(business_id);
CREATE INDEX IF NOT EXISTS idx_branches_main ON branches(is_main);
CREATE INDEX IF NOT EXISTS idx_branches_deleted ON branches(deleted_at);

-- staff
CREATE INDEX IF NOT EXISTS idx_staff_business ON staff(business_id);
CREATE INDEX IF NOT EXISTS idx_staff_profile ON staff(profile_id);
CREATE INDEX IF NOT EXISTS idx_staff_available ON staff(is_available);
CREATE INDEX IF NOT EXISTS idx_staff_deleted ON staff(deleted_at);

-- services
CREATE INDEX IF NOT EXISTS idx_services_business ON services(business_id);
CREATE INDEX IF NOT EXISTS idx_services_branch ON services(branch_id);
CREATE INDEX IF NOT EXISTS idx_services_category ON services(category_id);
CREATE INDEX IF NOT EXISTS idx_services_available ON services(is_available);
CREATE INDEX IF NOT EXISTS idx_services_deleted ON services(deleted_at);

-- products
CREATE INDEX IF NOT EXISTS idx_products_seller ON products(seller_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_available ON products(is_available);
CREATE INDEX IF NOT EXISTS idx_products_new ON products(is_new);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured);
CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at);
CREATE INDEX IF NOT EXISTS idx_products_seller_available ON products(seller_id, is_available) WHERE deleted_at IS NULL;

-- product_variants
CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_variants_available ON product_variants(is_available);

-- staff_services
CREATE INDEX IF NOT EXISTS idx_staff_services_staff ON staff_services(staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_services_service ON staff_services(service_id);

-- service_addons
CREATE INDEX IF NOT EXISTS idx_addons_service ON service_addons(service_id);
CREATE INDEX IF NOT EXISTS idx_addons_active ON service_addons(is_active);
```

### 3.2 جداول الحجوزات والطلبات

```sql
-- bookings
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_business ON bookings(business_id);
CREATE INDEX IF NOT EXISTS idx_bookings_staff ON bookings(staff_id);
CREATE INDEX IF NOT EXISTS idx_bookings_branch ON bookings(branch_id);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(booking_date);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_payment_status ON bookings(payment_status);
CREATE INDEX IF NOT EXISTS idx_bookings_staff_date ON bookings(staff_id, booking_date) WHERE status IN ('pending', 'confirmed');

-- booking_addons
CREATE INDEX IF NOT EXISTS idx_booking_addons_booking ON booking_addons(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_addons_addon ON booking_addons(addon_id);

-- orders
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_business ON orders(business_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_business_created ON orders(business_id, created_at DESC);

-- order_items
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);

-- order_status_history
CREATE INDEX IF NOT EXISTS idx_osh_order ON order_status_history(order_id, created_at DESC);
```

### 3.3 الجداول المالية

```sql
-- transactions
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_transactions_user_created ON transactions(user_id, created_at DESC);

-- wallets
CREATE INDEX IF NOT EXISTS idx_wallets_user ON wallets(user_id);

-- refunds
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_user ON refunds(user_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status);

-- loyalty_points
CREATE INDEX IF NOT EXISTS idx_loyalty_user ON loyalty_points(user_id, created_at DESC);

-- referrals
CREATE INDEX IF NOT EXISTS idx_referrals_referrer ON referrals(referrer_id, status);
CREATE INDEX IF NOT EXISTS idx_referrals_referred ON referrals(referred_id);

-- inventory_movements
CREATE INDEX IF NOT EXISTS idx_inventory_product ON inventory_movements(product_id, created_at DESC);
```

### 3.4 جداول التواصل والمحتوى

```sql
-- conversations
CREATE INDEX IF NOT EXISTS idx_conversations_customer ON conversations(customer_id);
CREATE INDEX IF NOT EXISTS idx_conversations_business ON conversations(business_id);
CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status);
CREATE INDEX IF NOT EXISTS idx_conversations_last_message ON conversations(last_message_at);

-- messages
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at);
CREATE INDEX IF NOT EXISTS idx_messages_read ON messages(is_read);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at DESC);

-- notifications
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);

-- reviews
CREATE INDEX IF NOT EXISTS idx_reviews_reviewer ON reviews(reviewer_id);
CREATE INDEX IF NOT EXISTS idx_reviews_business ON reviews(business_id);
CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id);
CREATE INDEX IF NOT EXISTS idx_reviews_booking ON reviews(booking_id);
CREATE INDEX IF NOT EXISTS idx_reviews_order ON reviews(order_id);
CREATE INDEX IF NOT EXISTS idx_reviews_rating ON reviews(rating);
CREATE INDEX IF NOT EXISTS idx_reviews_business_created ON reviews(business_id, created_at DESC);

-- favorites
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id);
CREATE INDEX IF NOT EXISTS idx_favorites_item ON favorites(item_id);
CREATE INDEX IF NOT EXISTS idx_favorites_type ON favorites(item_type);

-- verifications
CREATE INDEX IF NOT EXISTS idx_verifications_business ON verifications(business_id);
CREATE INDEX IF NOT EXISTS idx_verifications_user ON verifications(user_id);
CREATE INDEX IF NOT EXISTS idx_verifications_status ON verifications(status);

-- reports
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);
CREATE INDEX IF NOT EXISTS idx_reports_reported_user ON reports(reported_user_id);
CREATE INDEX IF NOT EXISTS idx_reports_reported_business ON reports(reported_business_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

-- audit_logs
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_type ON audit_logs(entity_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_id ON audit_logs(entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
```

### 3.5 جداول التسويق والإعدادات

```sql
-- coupons
CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(code);
CREATE INDEX IF NOT EXISTS idx_coupons_business ON coupons(business_id);
CREATE INDEX IF NOT EXISTS idx_coupons_active ON coupons(is_active, start_date, end_date);

-- offers
CREATE INDEX IF NOT EXISTS idx_offers_business ON offers(business_id, is_active);

-- banners
CREATE INDEX IF NOT EXISTS idx_banners_position ON banners(position, is_active);

-- subscriptions
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_subscriptions_end_date ON subscriptions(end_date) WHERE status = 'active';

-- subscription_plans
CREATE INDEX IF NOT EXISTS idx_plans_slug ON subscription_plans(slug);
CREATE INDEX IF NOT EXISTS idx_plans_active ON subscription_plans(is_active);

-- shipping_methods
CREATE INDEX IF NOT EXISTS idx_shipping_business ON shipping_methods(business_id, is_active);

-- holidays
CREATE INDEX IF NOT EXISTS idx_holidays_branch_date ON holidays(branch_id, date);
CREATE INDEX IF NOT EXISTS idx_holidays_business ON holidays(business_id);

-- categories / business_categories
CREATE INDEX IF NOT EXISTS idx_categories_type ON categories(type);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_bcats_type ON business_categories(type);
```

## 4. Realtime Subscriptions

### 4.0 تفعيل النشر (Publication)

```sql
-- تُضاف الجداول التي تتطلب تحديثات فورية إلى نشر Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE messages;
ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE orders;
ALTER PUBLICATION supabase_realtime ADD TABLE bookings;
ALTER PUBLICATION supabase_realtime ADD TABLE conversations;
```

ملاحظة: Realtime يحترم RLS؛ لن يستلم المستخدم إلا أحداث الصفوف المسموح له بقراءتها.

### 4.1 الاشتراك في الرسائل الجديدة

```js
function subscribeToMessages(conversationId, callback) {
  const channel = supabase
    .channel(`messages:${conversationId}`)
    .on('postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${conversationId}`
      },
      (payload) => callback(payload.new)
    )
    .subscribe();
  return channel;
}

// إلغاء الاشتراك
function unsubscribe(channel) {
  supabase.removeChannel(channel);
}
```

### 4.2 الاشتراك في الإشعارات الجديدة

```js
function subscribeToNotifications(userId, callback) {
  const channel = supabase
    .channel(`notifications:${userId}`)
    .on('postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${userId}`
      },
      (payload) => callback(payload.new)
    )
    .subscribe();
  return channel;
}
```

### 4.3 الاشتراك في تغييرات حالة الطلب

```js
function subscribeToOrderStatus(orderId, callback) {
  const channel = supabase
    .channel(`order:${orderId}`)
    .on('postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'orders',
        filter: `id=eq.${orderId}`
      },
      (payload) => callback(payload.new)
    )
    .subscribe();
  return channel;
}
```

### 4.4 الاشتراك في تغييرات حالة الحجز

```js
function subscribeToBookingStatus(bookingId, callback) {
  const channel = supabase
    .channel(`booking:${bookingId}`)
    .on('postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'bookings',
        filter: `id=eq.${bookingId}`
      },
      (payload) => callback(payload.new)
    )
    .subscribe();
  return channel;
}
```

### 4.5 الاشتراك في تحديث آخر رسالة لمحادثة

```js
function subscribeToConversationUpdate(conversationId, callback) {
  const channel = supabase
    .channel(`conversation:${conversationId}`)
    .on('postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'conversations',
        filter: `id=eq.${conversationId}`
      },
      (payload) => callback(payload.new)
    )
    .subscribe();
  return channel;
}
```

## 5. Checklist للاستعلامات

قبل كتابة أي استعلام، تأكد من:

[ ] الالتزام بـ RLS المعتمدة في 07-database-security-rls.md
[ ] إضافة Index للحقول المستخدمة في WHERE و ORDER BY (القسم 3)
[ ] استخدام `.select()` مع الحقول المطلوبة فقط (ليس `*`)
[ ] معالجة الأخطاء بشكل صحيح (المرجع: 06-error-handling.md)
[ ] استخدام `.single()` عند جلب سجل مضمون و `.maybeSingle()` عند احتمال غيابه
[ ] استخدام `.limit()` / `.range()` للقوائم الطويلة
[ ] استخدام `{ count: 'exact' }` عند الحاجة للـ Pagination
[ ] استخدام الصيغة الصحيحة للـ Nested Ordering عبر `foreignTable`
[ ] استخدام Realtime عند الحاجة للتحديثات الفورية (القسم 4)
[ ] اختبار الاستعلام على بيانات كبيرة (Performance)

هذا الملف هو المرجع الوحيد المعتمد للاستعلامات والـ Indexes والـ Realtime. أي تعديل يجب أن يتم هنا أولاً.