# مخطط قاعدة البيانات (Database Schema) - BarberFlow Pro

هذا الملف هو المصدر الوحيد للحقيقة (Single Source of Truth) لهيكل قاعدة البيانات.
أي تعديل على الجداول أو الحقول أو الـ Triggers غير الأمنية يتم هنا أولاً، ثم تُحدَّث المراجع الأخرى.

المراجع المرتبطة:
- سياسات RLS والدوال الآمنة (SECURITY DEFINER): 07-database-security-rls.md
- Indexes وأنماط الاستعلامات و Realtime: 03-queries-reference.md
- التكاملات الخارجية والمهام المجدولة: 11-api-integrations.md

## 1. اتفاقيات التسمية والأنواع

- أسماء الجداول والحقول: snake_case تماماً، وتطابق أسماء المتغيرات في الكود.
- المعرفات: UUID DEFAULT gen_random_uuid() PRIMARY KEY.
- التواريخ: TIMESTAMPTZ DEFAULT NOW() (وDATE/TIME حيث يلزم).
- المبالغ: DECIMAL(10,2) بالدرهم المغربي (MAD) افتراضياً.
- النسب المئوية: DECIMAL(5,2) بين 0 و 100.
- الحذف الناعم: deleted_at TIMESTAMPTZ (NULL = غير محذوف) للجداول الرئيسية.
- كل جدول يحتوي created_at؛ والجداول القابلة للتعديل تحتوي updated_at (يُحدّث عبر Trigger).
- القيم المقيدة تُفرض عبر CHECK constraints (تُستخدم نصوص TEXT وليس ENUM نوع Postgres لتسهيل التوسعة).
- لا يُخزَّن حقل rating في products؛ يُحسب من reviews عبر Trigger.

## 2. خريطة العلاقات (ERD مختصرة)

profiles 1─∞ businesses (owner_id)
businesses 1─∞ branches / staff / services / products / offers / coupons / holidays / verifications
businesses 1─1 wallets (عبر owner)
staff ∞─∞ services (staff_services)
services 1─∞ service_addons / bookings
products 1─∞ product_variants / order_items / inventory_movements
bookings 1─∞ booking_addons / reviews
orders 1─∞ order_items / order_status_history / refunds
conversations 1─∞ messages
profiles 1─∞ wallets / transactions / notifications / loyalty_points / referrals / favorites / reviews

## 3. الجداول (DDL)

### 3.1 المستخدمون والأنشطة

```sql
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer','salon','store','admin','super_admin')),
  phone TEXT UNIQUE,
  email TEXT UNIQUE,
  email_verified_at TIMESTAMPTZ,
  avatar_url TEXT,
  onboarding_status TEXT NOT NULL DEFAULT 'empty'
    CHECK (onboarding_status IN ('empty','incomplete','completed')),
  language TEXT NOT NULL DEFAULT 'ar',
  timezone TEXT NOT NULL DEFAULT 'Africa/Casablanca',
  last_login_at TIMESTAMPTZ,
  is_banned BOOLEAN NOT NULL DEFAULT false,
  ban_reason TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS business_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('salon','store')),
  slug TEXT NOT NULL UNIQUE,
  icon TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  category_id UUID REFERENCES business_categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('salon','store')),
  description TEXT,
  city TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  social_media JSONB NOT NULL DEFAULT '{}',   -- {"instagram":"","tiktok":"","facebook":""}
  logo_url TEXT,
  cover_url TEXT,
  working_hours JSONB,                        -- {"open":"09:00","close":"21:00","days":["sun",...]}
  status TEXT NOT NULL DEFAULT 'inactive'
    CHECK (status IN ('inactive','active','suspended')),
  is_verified BOOLEAN NOT NULL DEFAULT false,
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES profiles(id),
  tax_number TEXT,
  commission_rate DECIMAL(5,2) NOT NULL DEFAULT 10 CHECK (commission_rate >= 0 AND commission_rate <= 100),
  rating DECIMAL(3,2) NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
  reviews_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  working_hours JSONB,
  is_main BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'barber'
    CHECK (role IN ('owner','manager','barber','stylist','cashier')),
  specialties TEXT[] NOT NULL DEFAULT '{}',
  commission_rate DECIMAL(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
  avatar_url TEXT,
  phone TEXT,
  is_available BOOLEAN NOT NULL DEFAULT true,
  rating DECIMAL(3,2) NOT NULL DEFAULT 0,
  reviews_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS staff_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  custom_price DECIMAL(10,2),
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (staff_id, service_id)
);
```

### 3.2 الخدمات والمنتجات

```sql
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('product','service')),
  parent_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  icon TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL, -- NULL = جميع الفروع
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  price DECIMAL(10,2) NOT NULL CHECK (price >= 0),
  duration_min INT NOT NULL CHECK (duration_min > 0),
  is_available BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS service_addons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  price DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  duration_min INT NOT NULL DEFAULT 0,
  is_required BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  salon_store_id UUID REFERENCES businesses(id) ON DELETE SET NULL,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  sku TEXT UNIQUE,
  barcode TEXT,
  price DECIMAL(10,2) NOT NULL CHECK (price >= 0),
  old_price DECIMAL(10,2),
  cost_price DECIMAL(10,2),
  stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  min_stock_alert INT NOT NULL DEFAULT 5,
  weight DECIMAL(8,2),
  image_url TEXT,
  images_urls TEXT[] NOT NULL DEFAULT '{}',
  is_available BOOLEAN NOT NULL DEFAULT true,
  is_new BOOLEAN NOT NULL DEFAULT false,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  views_count INT NOT NULL DEFAULT 0,
  sales_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
-- ملاحظة: لا يوجد حقل rating هنا؛ يُحسب من reviews عبر Trigger (القسم 5)

CREATE TABLE IF NOT EXISTS product_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sku TEXT UNIQUE,
  price DECIMAL(10,2),                        -- NULL = سعر المنتج الأصلي
  stock_quantity INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  attributes JSONB NOT NULL DEFAULT '{}',     -- {"size":"XL","color":"black"}
  image_url TEXT,
  is_available BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.3 الحجوزات والطلبات

```sql
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  booking_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','confirmed','completed','cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending','paid','refunded')),
  payment_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  total_price DECIMAL(10,2) NOT NULL CHECK (total_price >= 0),
  notes TEXT,
  cancellation_reason TEXT,
  cancelled_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMPTZ,
  reminder_sent BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS booking_addons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  addon_id UUID NOT NULL REFERENCES service_addons(id) ON DELETE CASCADE,
  price DECIMAL(10,2) NOT NULL,               -- السعر لحظة الحجز
  quantity INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','shipped','delivered','cancelled')),
  subtotal DECIMAL(10,2) NOT NULL DEFAULT 0,
  shipping_cost DECIMAL(10,2) NOT NULL DEFAULT 0,
  discount_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  coupon_id UUID REFERENCES coupons(id) ON DELETE SET NULL,
  total DECIMAL(10,2) NOT NULL DEFAULT 0,
  shipping_address JSONB NOT NULL DEFAULT '{}', -- {"street":"","city":"","postal_code":"","phone":""}
  shipping_method_id UUID REFERENCES shipping_methods(id) ON DELETE SET NULL,
  tracking_number TEXT,
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending','paid','failed','refunded')),
  payment_method TEXT CHECK (payment_method IN ('card','cash','wallet')),
  payment_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES product_variants(id) ON DELETE SET NULL,
  quantity INT NOT NULL CHECK (quantity > 0),
  price DECIMAL(10,2) NOT NULL,               -- السعر لحظة الشراء
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  old_status TEXT,
  new_status TEXT NOT NULL,
  changed_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.4 المالية

```sql
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL
    CHECK (type IN ('payment','refund','withdrawal','commission','topup','earning','subscription')),
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'MAD',
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending','completed','failed')),
  payment_method TEXT CHECK (payment_method IN ('card','bank_transfer','wallet')),
  reference_id TEXT,
  description TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  balance DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  frozen_balance DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (frozen_balance >= 0),
  currency TEXT NOT NULL DEFAULT 'MAD',
  last_transaction_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  amount DECIMAL(10,2) NOT NULL CHECK (amount >= 0),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','processed')),
  processed_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  processed_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loyalty_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  points INT NOT NULL,                        -- موجب للإضافة، سالب للاستخدام
  type TEXT NOT NULL CHECK (type IN ('earned','redeemed','expired','bonus')),
  reference_id UUID,
  description TEXT,
  balance_after INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  referred_id UUID NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','completed','rewarded')),
  reward_points INT NOT NULL DEFAULT 0,
  reward_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
```

### 3.5 التواصل والمحتوى

```sql
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  last_message_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, business_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text','image')),
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  type TEXT NOT NULL
    CHECK (type IN ('booking','order','message','review','system','wallet','promotion',
                    'inventory','subscription','verification','refund','security')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}',
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  business_id UUID REFERENCES businesses(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  staff_id UUID REFERENCES staff(id) ON DELETE SET NULL,
  rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT,
  images_urls TEXT[] NOT NULL DEFAULT '{}',
  is_verified_purchase BOOLEAN NOT NULL DEFAULT false,
  rating_breakdown JSONB NOT NULL DEFAULT '{}', -- {"cleanliness":5,"service":4,"value":5}
  helpful_count INT NOT NULL DEFAULT 0,
  reply TEXT,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  item_id UUID NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('salon','product','store','service')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, item_id, item_type)
);
```

### 3.6 التسويق والإعدادات

```sql
CREATE TABLE IF NOT EXISTS offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('percentage','fixed','buy_get')),
  title TEXT NOT NULL,
  description TEXT,
  discount_value DECIMAL(10,2) NOT NULL DEFAULT 0,
  code TEXT,
  start_date TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID REFERENCES businesses(id) ON DELETE CASCADE, -- NULL = كوبون منصة
  code TEXT NOT NULL UNIQUE,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage','fixed','shipping')),
  discount_value DECIMAL(10,2) NOT NULL DEFAULT 0,
  usage_limit INT,
  used_count INT NOT NULL DEFAULT 0,
  per_user_limit INT,
  min_order_amount DECIMAL(10,2),
  max_discount DECIMAL(10,2),
  applicable_items JSONB NOT NULL DEFAULT '{}', -- {"type":"products","ids":["uuid"]}
  start_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  end_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS banners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  image_url TEXT NOT NULL,
  link_url TEXT,
  position TEXT NOT NULL CHECK (position IN ('home_top','home_middle','salons','shop')),
  target_type TEXT CHECK (target_type IN ('salon','product','store','external')),
  target_id UUID,
  start_date TIMESTAMPTZ,
  end_date TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE CHECK (slug IN ('starter','professional','enterprise')),
  description TEXT,
  price_monthly DECIMAL(10,2) NOT NULL DEFAULT 0,
  price_yearly DECIMAL(10,2) NOT NULL DEFAULT 0,
  features JSONB NOT NULL DEFAULT '{}',
  max_branches INT NOT NULL DEFAULT 1,
  max_staff INT NOT NULL DEFAULT 5,
  max_products INT NOT NULL DEFAULT 50,
  commission_rate DECIMAL(5,2) NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_popular BOOLEAN NOT NULL DEFAULT false,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','expired','cancelled','past_due')),
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly','yearly')),
  auto_renew BOOLEAN NOT NULL DEFAULT true,
  features JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shipping_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID REFERENCES businesses(id) ON DELETE CASCADE, -- NULL = طريقة عامة
  name TEXT NOT NULL,
  description TEXT,
  base_cost DECIMAL(10,2) NOT NULL DEFAULT 0,
  cost_per_kg DECIMAL(10,2) NOT NULL DEFAULT 0,
  estimated_days_min INT NOT NULL DEFAULT 1,
  estimated_days_max INT NOT NULL DEFAULT 3,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches(id) ON DELETE CASCADE, -- NULL = جميع الفروع
  title TEXT NOT NULL,
  date DATE NOT NULL,
  is_recurring BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('in','out','adjustment','return','damage')),
  quantity INT NOT NULL,
  reference_id UUID,
  reference_type TEXT CHECK (reference_type IN ('order','adjustment','return')),
  notes TEXT,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### 3.7 التوثيق والبلاغات والتدقيق

```sql
CREATE TABLE IF NOT EXISTS verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','under_review','approved','rejected','manual_review')),
  id_card_front_url TEXT,
  id_card_back_url TEXT,
  bank_name TEXT,
  account_holder TEXT,
  rib TEXT CHECK (rib ~ '^\d{24}$'),
  ownership_doc_url TEXT,
  ownership_type TEXT CHECK (ownership_type IN ('ownership','rental','agency')),
  business_doc_url TEXT,
  business_doc_type TEXT CHECK (business_doc_type IN ('commercial_register','trade_license','tax_id')),
  location_doc_url TEXT,
  location_doc_type TEXT CHECK (location_doc_type IN ('ownership','rental','agency')),
  terms_accepted BOOLEAN NOT NULL DEFAULT false,
  refund_policy_accepted BOOLEAN NOT NULL DEFAULT false,
  privacy_accepted BOOLEAN NOT NULL DEFAULT false,
  rejection_reason TEXT,
  rejection_count INT NOT NULL DEFAULT 0,
  admin_notes TEXT,
  submitted_at TIMESTAMPTZ,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reported_user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reported_business_id UUID REFERENCES businesses(id) ON DELETE SET NULL,
  report_type TEXT NOT NULL CHECK (report_type IN ('fraud','spam','inappropriate','other')),
  description TEXT,
  evidence_urls TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','investigating','resolved','dismissed')),
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES profiles(id) ON DELETE SET NULL, -- NULL = نظام
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  changes JSONB NOT NULL DEFAULT '{}',
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## 4. هياكل JSONB المعتمدة

| الحقل | الهيكل |
|---|---|
| businesses.working_hours / branches.working_hours | `{"open":"09:00","close":"21:00","days":["sun","mon","tue","wed","thu","fri","sat"]}` |
| businesses.social_media | `{"instagram":"","tiktok":"","facebook":""}` |
| orders.shipping_address | `{"street":"","city":"","postal_code":"","phone":""}` |
| reviews.rating_breakdown | `{"cleanliness":5,"service":4,"value":5}` |
| product_variants.attributes | `{"size":"XL","color":"black"}` |
| coupons.applicable_items | `{"type":"products","ids":["uuid1","uuid2"]}` |
| subscription_plans.features / subscriptions.features | `{"max_branches":5,"max_staff":10,"analytics":true}` |
| transactions.metadata | `{"old_balance":0,"new_balance":100,"business_id":"uuid"}` |

## 5. Triggers غير الأمنية

### 5.1 تحديث updated_at

```sql
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- تطبيق على جميع الجداول التي تحتوي updated_at
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','businesses','branches','staff','services','products',
    'product_variants','service_addons','bookings','orders','conversations','reviews','offers',
    'coupons','subscriptions','subscription_plans','shipping_methods','verifications','reports',
    'refunds','wallets','categories','business_categories','banners']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS update_%I_updated_at ON %I', t, t);
    EXECUTE format('CREATE TRIGGER update_%I_updated_at BEFORE UPDATE ON %I
                    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()', t, t);
  END LOOP;
END $$;
```

### 5.2 تحديث تقييم النشاط والموظف

```sql
CREATE OR REPLACE FUNCTION update_business_rating()
RETURNS TRIGGER AS $$
DECLARE
  v_business_id UUID := COALESCE(NEW.business_id, OLD.business_id);
BEGIN
  IF v_business_id IS NOT NULL THEN
    UPDATE businesses SET
      rating = COALESCE((SELECT AVG(rating)::DECIMAL(3,2) FROM reviews WHERE business_id = v_business_id), 0),
      reviews_count = (SELECT COUNT(*) FROM reviews WHERE business_id = v_business_id)
    WHERE id = v_business_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_business_rating_trigger
AFTER INSERT OR UPDATE OR DELETE ON reviews
FOR EACH ROW EXECUTE FUNCTION update_business_rating();

CREATE OR REPLACE FUNCTION update_staff_rating()
RETURNS TRIGGER AS $$
DECLARE
  v_staff_id UUID := COALESCE(NEW.staff_id, OLD.staff_id);
BEGIN
  IF v_staff_id IS NOT NULL THEN
    UPDATE staff SET
      rating = COALESCE((SELECT AVG(rating)::DECIMAL(3,2) FROM reviews WHERE staff_id = v_staff_id), 0),
      reviews_count = (SELECT COUNT(*) FROM reviews WHERE staff_id = v_staff_id)
    WHERE id = v_staff_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_staff_rating_trigger
AFTER INSERT OR UPDATE OR DELETE ON reviews
FOR EACH ROW EXECUTE FUNCTION update_staff_rating();
```

### 5.3 حماية المخزون وتحديثه

```sql
-- منع المخزون السالب (حتمي)
CREATE OR REPLACE FUNCTION prevent_negative_stock()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.stock_quantity < 0 THEN
    RAISE EXCEPTION 'لا يمكن أن يكون المخزون سالباً. المنتج: %', NEW.name;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER prevent_negative_stock_trigger
BEFORE UPDATE OF stock_quantity ON products
FOR EACH ROW EXECUTE FUNCTION prevent_negative_stock();

-- تحديث المخزون للحركات اليدوية فقط (in / adjustment / damage)
-- حركتا 'out' و 'return' تُداران ذرياً داخل create_order_secure / cancel_order_secure (المرجع 07)
CREATE OR REPLACE FUNCTION update_product_stock()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.type = 'in' THEN
    UPDATE products SET stock_quantity = stock_quantity + NEW.quantity WHERE id = NEW.product_id;
  ELSIF NEW.type = 'adjustment' THEN
    UPDATE products SET stock_quantity = NEW.quantity WHERE id = NEW.product_id;
  ELSIF NEW.type = 'damage' THEN
    UPDATE products SET stock_quantity = stock_quantity - ABS(NEW.quantity) WHERE id = NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_product_stock_trigger
AFTER INSERT ON inventory_movements
FOR EACH ROW
WHEN (NEW.type IN ('in','adjustment','damage'))
EXECUTE FUNCTION update_product_stock();

-- تنبيه المخزون المنخفض (إشعار تلقائي للمالك)
CREATE OR REPLACE FUNCTION notify_low_stock()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO notifications (user_id, type, title, message, data)
  VALUES (
    (SELECT owner_id FROM businesses WHERE id = NEW.seller_id),
    'inventory',
    'مخزون منخفض',
    format('المنتج "%s" وصل للمخزون الأدنى (%s قطعة)', NEW.name, NEW.stock_quantity),
    jsonb_build_object('product_id', NEW.id, 'stock', NEW.stock_quantity)
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER notify_low_stock_trigger
AFTER UPDATE OF stock_quantity ON products
FOR EACH ROW
WHEN (NEW.stock_quantity <= NEW.min_stock_alert)
EXECUTE FUNCTION notify_low_stock();
```

### 5.4 إشعارات تغيّر حالات الحجوزات والطلبات

```sql
-- إشعار العميل تلقائياً عند تغيّر حالة حجزه
CREATE OR REPLACE FUNCTION notify_booking_status_change()
RETURNS TRIGGER AS $$
DECLARE
  v_titles JSONB := jsonb_build_object(
    'confirmed', 'تم تأكيد حجزك',
    'completed', 'تم إكمال حجزك',
    'cancelled', 'تم إلغاء حجزك'
  );
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('confirmed','completed','cancelled') THEN
    INSERT INTO notifications (user_id, type, title, message, data)
    VALUES (
      NEW.customer_id, 'booking',
      v_titles ->> NEW.status,
      format('حالة حجزك بتاريخ %s أصبحت: %s', NEW.booking_date, NEW.status),
      jsonb_build_object('booking_id', NEW.id, 'status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER notify_booking_status_change_trigger
AFTER UPDATE OF status ON bookings
FOR EACH ROW EXECUTE FUNCTION notify_booking_status_change();

-- إشعار العميل تلقائياً عند تغيّر حالة طلبه
CREATE OR REPLACE FUNCTION notify_order_status_change()
RETURNS TRIGGER AS $$
DECLARE
  v_titles JSONB := jsonb_build_object(
    'processing', 'طلبك قيد المعالجة',
    'shipped', 'تم شحن طلبك',
    'delivered', 'تم تسليم طلبك',
    'cancelled', 'تم إلغاء طلبك'
  );
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status AND v_titles ? NEW.status THEN
    INSERT INTO notifications (user_id, type, title, message, data)
    VALUES (
      NEW.customer_id, 'order',
      v_titles ->> NEW.status,
      format('حالة طلبك #%s أصبحت: %s', NEW.id, NEW.status),
      jsonb_build_object('order_id', NEW.id, 'status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER notify_order_status_change_trigger
AFTER UPDATE OF status ON orders
FOR EACH ROW EXECUTE FUNCTION notify_order_status_change();
```

### 5.5 نقاط الولاء والإحالات التلقائية

```sql
-- منح نقاط الولاء عند التسليم/الإكمال (1 نقطة لكل 10 MAD)
CREATE OR REPLACE FUNCTION award_loyalty_points()
RETURNS TRIGGER AS $$
DECLARE
  v_total DECIMAL;
  v_user UUID;
  v_points INT;
  v_balance INT;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    v_total := NEW.total; v_user := NEW.customer_id;
  ELSE
    v_total := NEW.total_price; v_user := NEW.customer_id;
  END IF;

  v_points := FLOOR(v_total / 10)::INT;
  IF v_points <= 0 THEN RETURN NEW; END IF;

  SELECT COALESCE(SUM(points), 0) INTO v_balance FROM loyalty_points WHERE user_id = v_user;
  v_balance := v_balance + v_points;

  INSERT INTO loyalty_points (user_id, points, type, reference_id, description, balance_after)
  VALUES (v_user, v_points, 'earned', NEW.id,
          'نقاط مكتسبة من ' || TG_TABLE_NAME, v_balance);

  INSERT INTO notifications (user_id, type, title, message, data)
  VALUES (v_user, 'wallet', 'نقاط ولاء جديدة',
          format('حصلت على %s نقطة ولاء', v_points),
          jsonb_build_object('points', v_points, 'balance_after', v_balance));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER award_loyalty_on_order_delivered
AFTER UPDATE OF status ON orders
FOR EACH ROW WHEN (NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION award_loyalty_points();

CREATE TRIGGER award_loyalty_on_booking_completed
AFTER UPDATE OF status ON bookings
FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION award_loyalty_points();

-- إكمال الإحالة عند أول طلب مسلّم للمُحال
CREATE OR REPLACE FUNCTION complete_referral_on_first_order()
RETURNS TRIGGER AS $$
DECLARE
  v_referral RECORD;
BEGIN
  SELECT * INTO v_referral FROM referrals
  WHERE referred_id = NEW.customer_id AND status = 'pending';
  IF FOUND THEN
    UPDATE referrals
    SET status = 'completed', completed_at = NOW(), reward_points = 100
    WHERE id = v_referral.id;

    INSERT INTO loyalty_points (user_id, points, type, reference_id, description, balance_after)
    SELECT v_referral.referrer_id, 100, 'bonus', v_referral.id,
           'مكافأة إحالة مكتملة',
           COALESCE((SELECT SUM(points) FROM loyalty_points WHERE user_id = v_referral.referrer_id), 0) + 100;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER complete_referral_trigger
AFTER UPDATE OF status ON orders
FOR EACH ROW WHEN (NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION complete_referral_on_first_order();
```

ملاحظة: Triggers الأمان (إنشاء المحفظة عند التسجيل، سجلات التدقيق، حماية الحقول، Rate Limiting) موثقة في 07-database-security-rls.md ولا تُكرر هنا.

## 6. بيانات أولية إلزامية (Seeds)

تُنفذ عبر `scripts/seeds/initial-data.sql` قبل النشر:

- `subscription_plans`: ثلاث خطط (starter / professional / enterprise) بالأسعار والحدود والميزات.
- `business_categories`: فئات الصالونات والمتاجر المعتمدة (slug + icon).
- `categories`: فئات المنتجات والخدمات الأساسية مع الفئات الفرعية.
- `shipping_methods`: طريقتان عامتان على الأقل (عادي / سريع) بـ business_id = NULL.
- حساب `super_admin` واحد يدوياً (لا يُنشأ عبر التسجيل العام).

## 7. Checklist قبل النشر

[ ] جميع الجداول منشأة بالحقول والأنواع والقيود أعلاه
[ ] جميع العلاقات Foreign Keys معرفة
[ ] قيود UNIQUE مطبقة (wallets.user_id, favorites, staff_services, coupons.code, conversations, referrals.referred_id, verifications.business_id)
[ ] قيود CHECK مطبقة على جميع الحقول المقيدة (status, type, role...)
[ ] Triggers القسم 5 مفعلة ومختبرة
[ ] RLS مفعّل على جميع الجداول (المرجع 07)
[ ] Indexes مضافة (المرجع 03)
[ ] Seeds منفذة (القسم 6)
[ ] لا حقل rating في products (يُحسب عبر Trigger)
[ ] لا جداول خارج هذا الملف إلا بمراجعته أولاً

هذا الملف هو المرجع الوحيد المعتمد لهيكل قاعدة البيانات. أي تعديل يجب أن يتم هنا أولاً.