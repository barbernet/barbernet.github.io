أمان قاعدة البيانات وقواعد RLS - BarberFlow Pro
هذا الملف هو المرجع الوحيد المعتمد لأمان قاعدة البيانات وسياسات RLS والدوال الآمنة.
أي تعديل أمني يجب أن يتم هنا أولاً، وتستشهد به بقية الملفات (03-queries-reference يحيل إلى هذا الملف ولا يكرر سياسات RLS).
1. القواعد الذهبية
✅ افعل:
فعّل RLS على جميع الجداول دون استثناء.
استخدم `auth.uid()` للتحقق من الهوية.
استخدم دوال `SECURITY DEFINER` للعمليات الحساسة.
سجّل كل عملية حساسة في `audit_logs`.
اختبر كل سياسة قبل النشر.
❌ لا تفعل:
لا تعطّل RLS أبداً.
لا تستخدم `WITH CHECK (true)` أو `USING (true)` على الجداول الحساسة.
لا تستخدم `NEW/OLD` داخل سياسات RLS (غير مدعوم في PostgreSQL).
لا تثق بالبيانات القادمة من الواجهة.
لا تكشف أخطاء قاعدة البيانات للمستخدم.
1.1 الأدوار المعتمدة
| الدور|الوصف|
| ---|---|
| customer|عميل: يحجز ويشتري ويقيّم|
| salon|صالون: يدير نشاطه|
| store|متجر: يبيع منتجات|
| admin|مشرف: إدارة المنصة والتوثيق|
| super_admin|مشرف رئيسي: الحذف الفعلي وإعدادات النظام|
1.2 جداول لا يكتب فيها العميل أبداً (تتم عبر دوال آمنة أو Triggers)
`transactions` ,  `wallets` ,  `audit_logs` ,  `notifications` ,  `order_items` ,  `booking_addons` ,  `order_status_history` ,  `loyalty_points` ,  `rate_limits`
2. تفعيل RLS
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
 ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
 ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
 ALTER TABLE staff ENABLE ROW LEVEL SECURITY;
 ALTER TABLE staff_services ENABLE ROW LEVEL SECURITY;
 ALTER TABLE services ENABLE ROW LEVEL SECURITY;
 ALTER TABLE service_addons ENABLE ROW LEVEL SECURITY;
 ALTER TABLE products ENABLE ROW LEVEL SECURITY;
 ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;
 ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
 ALTER TABLE business_categories ENABLE ROW LEVEL SECURITY;
 ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
 ALTER TABLE booking_addons ENABLE ROW LEVEL SECURITY;
 ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
 ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
 ALTER TABLE order_status_history ENABLE ROW LEVEL SECURITY;
 ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
 ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
 ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
 ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
 ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
 ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
 ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
 ALTER TABLE favorites ENABLE ROW LEVEL SECURITY;
 ALTER TABLE verifications ENABLE ROW LEVEL SECURITY;
 ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
 ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
 ALTER TABLE coupons ENABLE ROW LEVEL SECURITY;
 ALTER TABLE offers ENABLE ROW LEVEL SECURITY;
 ALTER TABLE banners ENABLE ROW LEVEL SECURITY;
 ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
 ALTER TABLE subscription_plans ENABLE ROW LEVEL SECURITY;
 ALTER TABLE shipping_methods ENABLE ROW LEVEL SECURITY;
 ALTER TABLE holidays ENABLE ROW LEVEL SECURITY;
 ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
 ALTER TABLE loyalty_points ENABLE ROW LEVEL SECURITY;
 ALTER TABLE referrals ENABLE ROW LEVEL SECURITY;
 ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;
3. Helper Functions
CREATE OR REPLACE FUNCTION is_admin() RETURNS BOOLEAN
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
   SELECT EXISTS (
     SELECT 1 FROM profiles
     WHERE id = auth.uid() AND role IN ('admin','super_admin') AND is_banned = false
   );
 $$;
 CREATE OR REPLACE FUNCTION is_user_role(required_role TEXT) RETURNS BOOLEAN
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
   SELECT EXISTS (
     SELECT 1 FROM profiles
     WHERE id = auth.uid() AND role = required_role AND is_banned = false
   );
 $$;
 CREATE OR REPLACE FUNCTION is_business_owner(p_business_id UUID) RETURNS BOOLEAN
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
   SELECT EXISTS (
     SELECT 1 FROM businesses WHERE id = p_business_id AND owner_id = auth.uid()
   );
 $$;
 CREATE OR REPLACE FUNCTION is_user_active() RETURNS BOOLEAN
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
   SELECT EXISTS (
     SELECT 1 FROM profiles
     WHERE id = auth.uid() AND is_banned = false AND deleted_at IS NULL
   );
 $$;
 CREATE OR REPLACE FUNCTION get_current_user_id() RETURNS UUID
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
   SELECT auth.uid();
 $$;
4. السياسات حسب الجدول
4.1 profiles
CREATE POLICY profiles_select_own ON profiles FOR SELECT
 USING (id = auth.uid());
 CREATE POLICY profiles_select_admin ON profiles FOR SELECT
 USING (is_admin());
 CREATE POLICY profiles_select_business_customers ON profiles FOR SELECT
 USING (
   EXISTS (SELECT 1 FROM bookings b JOIN businesses bus ON bus.id = b.business_id
           WHERE b.customer_id = profiles.id AND bus.owner_id = auth.uid())
   OR
   EXISTS (SELECT 1 FROM orders o JOIN businesses bus ON bus.id = o.business_id
           WHERE o.customer_id = profiles.id AND bus.owner_id = auth.uid())
 );
 CREATE POLICY profiles_update_own ON profiles FOR UPDATE
 USING (id = auth.uid())
 WITH CHECK (
   id = auth.uid()
   AND role = (SELECT role FROM profiles WHERE id = auth.uid())
   AND is_banned = (SELECT is_banned FROM profiles WHERE id = auth.uid())
 );
 CREATE POLICY profiles_update_admin ON profiles FOR UPDATE USING (is_admin());
 CREATE POLICY profiles_insert_own ON profiles FOR INSERT
 WITH CHECK (id = auth.uid() AND role IN ('customer','salon','store') AND is_banned = false);
 CREATE POLICY profiles_no_delete ON profiles FOR DELETE USING (false);
 CREATE POLICY profiles_delete_super_admin ON profiles FOR DELETE
 USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'super_admin'));
4.2 businesses
CREATE POLICY businesses_select_public ON businesses FOR SELECT
USING (status = 'active' AND deleted_at IS NULL);
CREATE POLICY businesses_select_owner ON businesses FOR SELECT
USING (owner_id = auth.uid());
CREATE POLICY businesses_select_admin ON businesses FOR SELECT USING (is_admin());
CREATE POLICY businesses_update_owner ON businesses FOR UPDATE
USING (owner_id = auth.uid())
WITH CHECK (owner_id = auth.uid());
CREATE POLICY businesses_update_admin ON businesses FOR UPDATE USING (is_admin());
CREATE POLICY businesses_insert_authenticated ON businesses FOR INSERT
WITH CHECK (auth.uid() IS NOT NULL AND owner_id = auth.uid() AND status = 'inactive');
CREATE POLICY businesses_delete_owner ON businesses FOR DELETE USING (owner_id = auth.uid());
CREATE POLICY businesses_delete_admin ON businesses FOR DELETE USING (is_admin());
4.3 branches / staff / services
CREATE POLICY branches_select_public ON branches FOR SELECT
 USING (deleted_at IS NULL AND EXISTS (SELECT 1 FROM businesses b
       WHERE b.id = branches.business_id AND b.status = 'active'));
 CREATE POLICY branches_select_owner ON branches FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY branches_insert_owner ON branches FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY branches_update_owner ON branches FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY branches_delete_owner ON branches FOR DELETE USING (is_business_owner(business_id));
 CREATE POLICY staff_select_public ON staff FOR SELECT
 USING (deleted_at IS NULL AND EXISTS (SELECT 1 FROM businesses b
       WHERE b.id = staff.business_id AND b.status = 'active'));
 CREATE POLICY staff_select_owner ON staff FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY staff_select_own ON staff FOR SELECT USING (profile_id = auth.uid());
 CREATE POLICY staff_insert_owner ON staff FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY staff_update_owner ON staff FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY staff_delete_owner ON staff FOR DELETE USING (is_business_owner(business_id));
 CREATE POLICY services_select_public ON services FOR SELECT
 USING (deleted_at IS NULL AND is_available = true AND EXISTS (SELECT 1 FROM businesses b
       WHERE b.id = services.business_id AND b.status = 'active'));
 CREATE POLICY services_select_owner ON services FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY services_insert_owner ON services FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY services_update_owner ON services FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY services_delete_owner ON services FOR DELETE USING (is_business_owner(business_id));
4.4 products / product_variants / staff_services / service_addons
CREATE POLICY products_select_public ON products FOR SELECT
 USING (deleted_at IS NULL AND is_available = true AND EXISTS (SELECT 1 FROM businesses b
       WHERE b.id = products.seller_id AND b.status = 'active'));
 CREATE POLICY products_select_owner ON products FOR SELECT USING (is_business_owner(seller_id));
 CREATE POLICY products_insert_owner ON products FOR INSERT
 WITH CHECK (seller_id IN (SELECT id FROM businesses
       WHERE owner_id = auth.uid() AND type IN ('store','salon') AND deleted_at IS NULL));
 CREATE POLICY products_update_owner ON products FOR UPDATE USING (is_business_owner(seller_id));
 CREATE POLICY products_delete_owner ON products FOR DELETE USING (is_business_owner(seller_id));
 CREATE POLICY variants_select_public ON product_variants FOR SELECT
 USING (is_available = true AND EXISTS (SELECT 1 FROM products p
       JOIN businesses b ON b.id = p.seller_id
       WHERE p.id = product_variants.product_id AND b.status = 'active' AND p.deleted_at IS NULL));
 CREATE POLICY variants_select_owner ON product_variants FOR SELECT
 USING (is_business_owner((SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY variants_insert_owner ON product_variants FOR INSERT
 WITH CHECK (is_business_owner((SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY variants_update_owner ON product_variants FOR UPDATE
 USING (is_business_owner((SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY variants_delete_owner ON product_variants FOR DELETE
 USING (is_business_owner((SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY staff_services_select_public ON staff_services FOR SELECT
 USING (EXISTS (SELECT 1 FROM staff s JOIN businesses b ON b.id = s.business_id
       WHERE s.id = staff_services.staff_id AND b.status = 'active'));
 CREATE POLICY staff_services_select_own ON staff_services FOR SELECT
 USING (EXISTS (SELECT 1 FROM staff s WHERE s.id = staff_id AND s.profile_id = auth.uid()));
 CREATE POLICY staff_services_insert_owner ON staff_services FOR INSERT
 WITH CHECK (is_business_owner((SELECT business_id FROM staff WHERE id = staff_id)));
 CREATE POLICY staff_services_update_owner ON staff_services FOR UPDATE
 USING (is_business_owner((SELECT business_id FROM staff WHERE id = staff_id)));
 CREATE POLICY staff_services_delete_owner ON staff_services FOR DELETE
 USING (is_business_owner((SELECT business_id FROM staff WHERE id = staff_id)));
 CREATE POLICY addons_select_public ON service_addons FOR SELECT
 USING (is_active = true AND EXISTS (SELECT 1 FROM services sv JOIN businesses b ON b.id = sv.business_id
       WHERE sv.id = service_addons.service_id AND b.status = 'active'));
 CREATE POLICY addons_select_owner ON service_addons FOR SELECT
 USING (is_business_owner((SELECT business_id FROM services WHERE id = service_id)));
 CREATE POLICY addons_insert_owner ON service_addons FOR INSERT
 WITH CHECK (is_business_owner((SELECT business_id FROM services WHERE id = service_id)));
 CREATE POLICY addons_update_owner ON service_addons FOR UPDATE
 USING (is_business_owner((SELECT business_id FROM services WHERE id = service_id)));
 CREATE POLICY addons_delete_owner ON service_addons FOR DELETE
 USING (is_business_owner((SELECT business_id FROM services WHERE id = service_id)));
4.5 bookings / booking_addons
CREATE POLICY bookings_select_customer ON bookings FOR SELECT USING (customer_id = auth.uid());
 CREATE POLICY bookings_select_owner ON bookings FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY bookings_select_staff ON bookings FOR SELECT
 USING (staff_id IN (SELECT id FROM staff WHERE profile_id = auth.uid()));
 CREATE POLICY bookings_select_admin ON bookings FOR SELECT USING (is_admin());
 CREATE POLICY bookings_insert_customer ON bookings FOR INSERT
 WITH CHECK (
   customer_id = auth.uid()
   AND is_user_active()
   AND EXISTS (SELECT 1 FROM businesses b WHERE b.id = bookings.business_id AND b.status = 'active')
 );
 -- إلغاء/تعديل الحجز من العميل يتم حصراً عبر cancel_booking_secure
 CREATE POLICY bookings_update_owner ON bookings FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY bookings_update_admin ON bookings FOR UPDATE USING (is_admin());
 CREATE POLICY bookings_no_delete ON bookings FOR DELETE USING (false);
 CREATE POLICY booking_addons_select_customer ON booking_addons FOR SELECT
 USING (EXISTS (SELECT 1 FROM bookings bk WHERE bk.id = booking_id AND bk.customer_id = auth.uid()));
 CREATE POLICY booking_addons_select_owner ON booking_addons FOR SELECT
 USING (EXISTS (SELECT 1 FROM bookings bk WHERE bk.id = booking_id AND is_business_owner(bk.business_id)));
 CREATE POLICY booking_addons_no_insert ON booking_addons FOR INSERT WITH CHECK (false);
 CREATE POLICY booking_addons_no_update ON booking_addons FOR UPDATE USING (false);
 CREATE POLICY booking_addons_no_delete ON booking_addons FOR DELETE USING (false);
4.6 orders / order_items / order_status_history
CREATE POLICY orders_select_customer ON orders FOR SELECT USING (customer_id = auth.uid());
 CREATE POLICY orders_select_owner ON orders FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY orders_select_admin ON orders FOR SELECT USING (is_admin());
 -- إنشاء/إلغاء الطلبات من العميل يتم حصراً عبر create_order_secure / cancel_order_secure
 CREATE POLICY orders_update_owner ON orders FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY orders_update_admin ON orders FOR UPDATE USING (is_admin());
 CREATE POLICY orders_no_delete ON orders FOR DELETE USING (false);
 CREATE POLICY order_items_select_customer ON order_items FOR SELECT
 USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND o.customer_id = auth.uid()));
 CREATE POLICY order_items_select_owner ON order_items FOR SELECT
 USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_business_owner(o.business_id)));
 CREATE POLICY order_items_select_admin ON order_items FOR SELECT USING (is_admin());
 CREATE POLICY order_items_no_insert ON order_items FOR INSERT WITH CHECK (false);
 CREATE POLICY order_items_no_update ON order_items FOR UPDATE USING (false);
 CREATE POLICY order_items_no_delete ON order_items FOR DELETE USING (false);
 CREATE POLICY osh_select_customer ON order_status_history FOR SELECT
 USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND o.customer_id = auth.uid()));
 CREATE POLICY osh_select_owner ON order_status_history FOR SELECT
 USING (EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND is_business_owner(o.business_id)));
 CREATE POLICY osh_select_admin ON order_status_history FOR SELECT USING (is_admin());
 CREATE POLICY osh_no_insert ON order_status_history FOR INSERT WITH CHECK (false);
 CREATE POLICY osh_no_update ON order_status_history FOR UPDATE USING (false);
 CREATE POLICY osh_no_delete ON order_status_history FOR DELETE USING (false);
4.7 transactions / wallets / refunds
CREATE POLICY transactions_select_own ON transactions FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY transactions_select_business ON transactions FOR SELECT
 USING (EXISTS (SELECT 1 FROM businesses b WHERE b.owner_id = auth.uid()
   AND ((transactions.type = 'commission' AND transactions.metadata->>'business_id' = b.id::TEXT)
     OR (transactions.type = 'earning'  AND transactions.metadata->>'business_id' = b.id::TEXT))));
 CREATE POLICY transactions_select_admin ON transactions FOR SELECT USING (is_admin());
 CREATE POLICY transactions_no_insert ON transactions FOR INSERT WITH CHECK (false);
 CREATE POLICY transactions_no_update ON transactions FOR UPDATE USING (false);
 CREATE POLICY transactions_no_delete ON transactions FOR DELETE USING (false);
 CREATE POLICY wallets_select_own ON wallets FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY wallets_no_insert ON wallets FOR INSERT WITH CHECK (false);
 CREATE POLICY wallets_no_update ON wallets FOR UPDATE USING (false);
 CREATE POLICY wallets_no_delete ON wallets FOR DELETE USING (false);
 CREATE POLICY refunds_select_own ON refunds FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY refunds_select_admin ON refunds FOR SELECT USING (is_admin());
 CREATE POLICY refunds_insert_own ON refunds FOR INSERT
 WITH CHECK (user_id = auth.uid()
   AND EXISTS (SELECT 1 FROM orders o WHERE o.id = order_id AND o.customer_id = auth.uid()));
 CREATE POLICY refunds_update_admin ON refunds FOR UPDATE USING (is_admin());
 CREATE POLICY refunds_no_delete ON refunds FOR DELETE USING (false);
4.8 conversations / messages / notifications
CREATE POLICY conversations_select_participant ON conversations FOR SELECT
 USING (customer_id = auth.uid() OR is_business_owner(business_id));
 CREATE POLICY conversations_insert_customer ON conversations FOR INSERT
 WITH CHECK (customer_id = auth.uid() AND is_user_active());
 CREATE POLICY conversations_update_participant ON conversations FOR UPDATE
 USING (customer_id = auth.uid() OR is_business_owner(business_id));
 CREATE POLICY messages_select_participant ON messages FOR SELECT
 USING (EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id
   AND (c.customer_id = auth.uid() OR is_business_owner(c.business_id))));
 CREATE POLICY messages_insert_participant ON messages FOR INSERT
 WITH CHECK (
   sender_id = auth.uid()
   AND is_user_active()
   AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id
     AND c.status = 'active'
     AND (c.customer_id = auth.uid() OR is_business_owner(c.business_id)))
 );
 -- تعليم المقروء يتم حصراً عبر mark_message_read
 CREATE POLICY messages_no_update ON messages FOR UPDATE USING (false);
 CREATE POLICY messages_no_delete ON messages FOR DELETE USING (false);
 CREATE POLICY notifications_select_own ON notifications FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY notifications_update_own ON notifications FOR UPDATE USING (user_id = auth.uid());
 CREATE POLICY notifications_delete_own ON notifications FOR DELETE USING (user_id = auth.uid());
 CREATE POLICY notifications_no_insert ON notifications FOR INSERT WITH CHECK (false);
4.9 reviews / favorites
CREATE POLICY reviews_select_public ON reviews FOR SELECT USING (true);
CREATE POLICY reviews_insert_own ON reviews FOR INSERT
WITH CHECK (reviewer_id = auth.uid() AND is_user_active());
CREATE POLICY reviews_update_own ON reviews FOR UPDATE USING (reviewer_id = auth.uid());
CREATE POLICY reviews_delete_own ON reviews FOR DELETE USING (reviewer_id = auth.uid());
CREATE POLICY reviews_reply_owner ON reviews FOR UPDATE USING (is_business_owner(business_id));
CREATE POLICY favorites_select_own ON favorites FOR SELECT USING (user_id = auth.uid());
CREATE POLICY favorites_insert_own ON favorites FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY favorites_delete_own ON favorites FOR DELETE USING (user_id = auth.uid());
4.10 verifications / reports / audit_logs
CREATE POLICY verifications_select_owner ON verifications FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY verifications_insert_owner ON verifications FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY verifications_update_owner ON verifications FOR UPDATE
 USING (is_business_owner(business_id) AND status IN ('rejected','pending'))
 WITH CHECK (is_business_owner(business_id) AND status IN ('pending','rejected'));
 CREATE POLICY verifications_select_admin ON verifications FOR SELECT USING (is_admin());
 CREATE POLICY verifications_update_admin ON verifications FOR UPDATE USING (is_admin());
 CREATE POLICY reports_select_own ON reports FOR SELECT USING (reporter_id = auth.uid());
 CREATE POLICY reports_insert_authenticated ON reports FOR INSERT
 WITH CHECK (reporter_id = auth.uid() AND is_user_active());
 CREATE POLICY reports_select_admin ON reports FOR SELECT USING (is_admin());
 CREATE POLICY reports_update_admin ON reports FOR UPDATE USING (is_admin());
 CREATE POLICY audit_logs_select_admin ON audit_logs FOR SELECT USING (is_admin());
 CREATE POLICY audit_logs_select_own ON audit_logs FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY audit_logs_no_insert ON audit_logs FOR INSERT WITH CHECK (false);
 CREATE POLICY audit_logs_no_update ON audit_logs FOR UPDATE USING (false);
 CREATE POLICY audit_logs_no_delete ON audit_logs FOR DELETE USING (false);
4.11 coupons / offers / banners
CREATE POLICY coupons_select_active ON coupons FOR SELECT
 USING (is_active = true AND start_date <= NOW() AND end_date >= NOW()
   AND (usage_limit IS NULL OR used_count < usage_limit));
 CREATE POLICY coupons_select_owner ON coupons FOR SELECT
 USING (business_id IN (SELECT id FROM businesses WHERE owner_id = auth.uid()));
 CREATE POLICY coupons_select_admin ON coupons FOR SELECT USING (is_admin());
 CREATE POLICY coupons_insert_owner ON coupons FOR INSERT
 WITH CHECK (business_id IN (SELECT id FROM businesses WHERE owner_id = auth.uid()));
 CREATE POLICY coupons_update_owner ON coupons FOR UPDATE
 USING (business_id IN (SELECT id FROM businesses WHERE owner_id = auth.uid()));
 CREATE POLICY coupons_insert_admin ON coupons FOR INSERT
 WITH CHECK (business_id IS NULL AND is_admin());
 CREATE POLICY offers_select_public ON offers FOR SELECT
 USING (is_active = true AND EXISTS (SELECT 1 FROM businesses b
       WHERE b.id = offers.business_id AND b.status = 'active'));
 CREATE POLICY offers_select_owner ON offers FOR SELECT USING (is_business_owner(business_id));
 CREATE POLICY offers_insert_owner ON offers FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY offers_update_owner ON offers FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY offers_delete_owner ON offers FOR DELETE USING (is_business_owner(business_id));
 CREATE POLICY banners_select_public ON banners FOR SELECT
 USING (is_active = true AND (start_date IS NULL OR start_date <= NOW())
   AND (end_date IS NULL OR end_date >= NOW()));
 CREATE POLICY banners_select_admin ON banners FOR SELECT USING (is_admin());
 CREATE POLICY banners_insert_admin ON banners FOR INSERT WITH CHECK (is_admin());
 CREATE POLICY banners_update_admin ON banners FOR UPDATE USING (is_admin());
 CREATE POLICY banners_delete_admin ON banners FOR DELETE USING (is_admin());
4.12 subscriptions / subscription_plans
CREATE POLICY subscriptions_select_own ON subscriptions FOR SELECT USING (user_id = auth.uid());
CREATE POLICY subscriptions_select_admin ON subscriptions FOR SELECT USING (is_admin());
-- التفعيل يتم حصراً عبر activate_subscription
CREATE POLICY subscriptions_update_own ON subscriptions FOR UPDATE USING (user_id = auth.uid());
CREATE POLICY subscriptions_update_admin ON subscriptions FOR UPDATE USING (is_admin());
CREATE POLICY plans_select_public ON subscription_plans FOR SELECT USING (is_active = true OR is_admin());
CREATE POLICY plans_insert_admin ON subscription_plans FOR INSERT WITH CHECK (is_admin());
CREATE POLICY plans_update_admin ON subscription_plans FOR UPDATE USING (is_admin());
CREATE POLICY plans_delete_admin ON subscription_plans FOR DELETE USING (is_admin());
4.13 الجداول المرجعية والعملياتية
CREATE POLICY categories_select_public ON categories FOR SELECT USING (is_active = true OR is_admin());
 CREATE POLICY categories_insert_admin ON categories FOR INSERT WITH CHECK (is_admin());
 CREATE POLICY categories_update_admin ON categories FOR UPDATE USING (is_admin());
 CREATE POLICY categories_delete_admin ON categories FOR DELETE USING (is_admin());
 CREATE POLICY bcats_select_public ON business_categories FOR SELECT USING (is_active = true OR is_admin());
 CREATE POLICY bcats_insert_admin ON business_categories FOR INSERT WITH CHECK (is_admin());
 CREATE POLICY bcats_update_admin ON business_categories FOR UPDATE USING (is_admin());
 CREATE POLICY bcats_delete_admin ON business_categories FOR DELETE USING (is_admin());
 CREATE POLICY shipping_select_public ON shipping_methods FOR SELECT
 USING ((is_active = true AND business_id IS NULL) OR is_business_owner(business_id) OR is_admin());
 CREATE POLICY shipping_insert_owner ON shipping_methods FOR INSERT
 WITH CHECK (is_business_owner(business_id) OR (business_id IS NULL AND is_admin()));
 CREATE POLICY shipping_update_owner ON shipping_methods FOR UPDATE
 USING (is_business_owner(business_id) OR (business_id IS NULL AND is_admin()));
 CREATE POLICY holidays_select_public ON holidays FOR SELECT
 USING (EXISTS (SELECT 1 FROM businesses b WHERE b.id = holidays.business_id AND b.status = 'active')
   OR is_business_owner(business_id) OR is_admin());
 CREATE POLICY holidays_insert_owner ON holidays FOR INSERT WITH CHECK (is_business_owner(business_id));
 CREATE POLICY holidays_update_owner ON holidays FOR UPDATE USING (is_business_owner(business_id));
 CREATE POLICY holidays_delete_owner ON holidays FOR DELETE USING (is_business_owner(business_id));
 CREATE POLICY inventory_select_owner ON inventory_movements FOR SELECT
 USING (is_business_owner((SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY inventory_select_admin ON inventory_movements FOR SELECT USING (is_admin());
 CREATE POLICY inventory_insert_owner ON inventory_movements FOR INSERT
 WITH CHECK (created_by = auth.uid() AND is_business_owner(
   (SELECT seller_id FROM products WHERE id = product_id)));
 CREATE POLICY inventory_no_update ON inventory_movements FOR UPDATE USING (false);
 CREATE POLICY inventory_no_delete ON inventory_movements FOR DELETE USING (false);
 CREATE POLICY loyalty_select_own ON loyalty_points FOR SELECT USING (user_id = auth.uid());
 CREATE POLICY loyalty_select_admin ON loyalty_points FOR SELECT USING (is_admin());
 CREATE POLICY loyalty_no_insert ON loyalty_points FOR INSERT WITH CHECK (false);
 CREATE POLICY loyalty_no_update ON loyalty_points FOR UPDATE USING (false);
 CREATE POLICY loyalty_no_delete ON loyalty_points FOR DELETE USING (false);
 CREATE POLICY referrals_select_own ON referrals FOR SELECT
 USING (referrer_id = auth.uid() OR referred_id = auth.uid());
 CREATE POLICY referrals_select_admin ON referrals FOR SELECT USING (is_admin());
 CREATE POLICY referrals_insert_own ON referrals FOR INSERT WITH CHECK (referrer_id = auth.uid());
 CREATE POLICY referrals_update_admin ON referrals FOR UPDATE USING (is_admin());
 CREATE POLICY rate_limits_select_admin ON rate_limits FOR SELECT USING (is_admin());
5. دوال SECURITY DEFINER
5.1 update_wallet_balance
CREATE OR REPLACE FUNCTION update_wallet_balance(
   p_user_id UUID,
   p_amount DECIMAL,
   p_type TEXT,
   p_reference_id UUID DEFAULT NULL,
   p_description TEXT DEFAULT NULL
 )
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_current_balance DECIMAL;
   v_new_balance DECIMAL;
   v_transaction_id UUID;
 BEGIN
   IF p_user_id != auth.uid() AND NOT is_admin() THEN
     RAISE EXCEPTION 'Unauthorized: Cannot update another user wallet';
   END IF;
   SELECT balance INTO v_current_balance
   FROM wallets WHERE user_id = p_user_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Wallet not found'; END IF;
   IF p_amount < 0 AND v_current_balance + p_amount < 0 THEN
     RAISE EXCEPTION 'Insufficient balance';
   END IF;
   UPDATE wallets
   SET balance = balance + p_amount,
       last_transaction_at = NOW(),
       updated_at = NOW()
   WHERE user_id = p_user_id
   RETURNING balance INTO v_new_balance;
   INSERT INTO transactions (user_id, type, amount, currency, status, reference_id, description, metadata)
   VALUES (p_user_id, p_type, ABS(p_amount), 'MAD', 'completed', p_reference_id, p_description,
           jsonb_build_object('old_balance', v_current_balance, 'new_balance', v_new_balance, 'amount', p_amount))
   RETURNING id INTO v_transaction_id;
   PERFORM log_audit('wallet_transaction', 'transaction', v_transaction_id,
     jsonb_build_object('user_id', p_user_id, 'type', p_type, 'amount', p_amount,
                        'old_balance', v_current_balance, 'new_balance', v_new_balance));
   RETURN jsonb_build_object('success', true, 'transaction_id', v_transaction_id,
                             'old_balance', v_current_balance, 'new_balance', v_new_balance);
 END;
 $$ LANGUAGE plpgsql;
5.2 create_booking_secure
CREATE OR REPLACE FUNCTION create_booking_secure(
   p_customer_id UUID,
   p_service_id UUID,
   p_branch_id UUID,
   p_staff_id UUID,
   p_booking_date DATE,
   p_start_time TIME,
   p_end_time TIME,
   p_total_price DECIMAL,
   p_addons JSONB DEFAULT '[]'::JSONB
 )
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_booking_id UUID;
   v_business_id UUID;
   v_conflict BOOLEAN;
   v_working_hours JSONB;
   v_day_of_week TEXT;
 BEGIN
   IF p_customer_id != auth.uid() THEN
     RAISE EXCEPTION 'Unauthorized: Cannot book for another user';
   END IF;
   IF NOT is_user_active() THEN RAISE EXCEPTION 'User is banned or inactive'; END IF;
   SELECT business_id INTO v_business_id
   FROM services WHERE id = p_service_id AND is_available = true;
   IF NOT FOUND THEN RAISE EXCEPTION 'Service not found or unavailable'; END IF;
   IF NOT EXISTS (SELECT 1 FROM businesses WHERE id = v_business_id AND status = 'active') THEN
     RAISE EXCEPTION 'Business is not active';
   END IF;
   SELECT CASE EXTRACT(DOW FROM p_booking_date)
     WHEN 0 THEN 'sun' WHEN 1 THEN 'mon' WHEN 2 THEN 'tue' WHEN 3 THEN 'wed'
     WHEN 4 THEN 'thu' WHEN 5 THEN 'fri' WHEN 6 THEN 'sat' END INTO v_day_of_week;
   SELECT working_hours INTO v_working_hours FROM branches WHERE id = p_branch_id;
   IF NOT (v_working_hours->'days' ? v_day_of_week) THEN
     RAISE EXCEPTION 'Branch is closed on this day';
   END IF;
   IF EXISTS (SELECT 1 FROM holidays WHERE branch_id = p_branch_id AND date = p_booking_date) THEN
     RAISE EXCEPTION 'Branch is closed (holiday)';
   END IF;
   IF p_booking_date < CURRENT_DATE THEN RAISE EXCEPTION 'Cannot book in the past'; END IF;
   PERFORM 1 FROM bookings
   WHERE staff_id = p_staff_id AND booking_date = p_booking_date
     AND status IN ('pending','confirmed') FOR UPDATE;
   SELECT EXISTS (
     SELECT 1 FROM bookings
     WHERE staff_id = p_staff_id AND booking_date = p_booking_date
       AND status IN ('pending','confirmed')
       AND (p_start_time < end_time AND p_end_time > start_time)
   ) INTO v_conflict;
   IF v_conflict THEN RAISE EXCEPTION 'Time slot is not available'; END IF;
   INSERT INTO bookings (
     customer_id, service_id, business_id, branch_id, staff_id,
     booking_date, start_time, end_time, total_price, status, payment_status
   ) VALUES (
     p_customer_id, p_service_id, v_business_id, p_branch_id, p_staff_id,
     p_booking_date, p_start_time, p_end_time, p_total_price, 'pending', 'pending'
   ) RETURNING id INTO v_booking_id;
   IF jsonb_array_length(p_addons) > 0 THEN
     INSERT INTO booking_addons (booking_id, addon_id, price, quantity)
     SELECT v_booking_id, (addon->>'addon_id')::UUID, (addon->>'price')::DECIMAL,
            COALESCE((addon->>'quantity')::INT, 1)
     FROM jsonb_array_elements(p_addons) AS addon;
   END IF;
   PERFORM log_audit('booking_created', 'booking', v_booking_id,
     jsonb_build_object('customer_id', p_customer_id, 'service_id', p_service_id,
                        'branch_id', p_branch_id, 'staff_id', p_staff_id,
                        'booking_date', p_booking_date, 'total_price', p_total_price));
   RETURN jsonb_build_object('success', true, 'booking_id', v_booking_id);
 END;
 $$ LANGUAGE plpgsql;
5.3 cancel_booking_secure (سياسة الإلغاء الموحدة)
-- السياسة: أكثر من 24 ساعة = 100% | من 2 إلى 24 ساعة = 50% | أقل من ساعتين = 0
 CREATE OR REPLACE FUNCTION cancel_booking_secure(p_booking_id UUID, p_reason TEXT DEFAULT NULL)
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_booking RECORD;
   v_hours NUMERIC;
   v_refund_pct INT;
   v_refund_amount DECIMAL;
 BEGIN
   SELECT * INTO v_booking FROM bookings WHERE id = p_booking_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found'; END IF;
   IF v_booking.customer_id != auth.uid() AND NOT is_admin() THEN
     RAISE EXCEPTION 'Unauthorized';
   END IF;
   IF v_booking.status NOT IN ('pending','confirmed') THEN
     RAISE EXCEPTION 'Booking cannot be cancelled';
   END IF;
   v_hours := EXTRACT(EPOCH FROM ((v_booking.booking_date + v_booking.start_time) - NOW())) / 3600;
   IF v_hours > 24 THEN v_refund_pct := 100;
   ELSIF v_hours > 2 THEN v_refund_pct := 50;
   ELSE v_refund_pct := 0; END IF;
   UPDATE bookings
   SET status = 'cancelled',
       cancellation_reason = COALESCE(p_reason, 'إلغاء من العميل'),
       cancelled_by = auth.uid(),
       cancelled_at = NOW(),
       payment_status = CASE WHEN v_booking.payment_status = 'paid' AND v_refund_pct > 0
                             THEN 'refunded' ELSE v_booking.payment_status END
   WHERE id = p_booking_id;
   v_refund_amount := 0;
   IF v_booking.payment_status = 'paid' AND v_refund_pct > 0 THEN
     v_refund_amount := v_booking.total_price * v_refund_pct / 100;
     PERFORM update_wallet_balance(v_booking.customer_id, v_refund_amount, 'refund',
                                   p_booking_id, 'استرجاع إلغاء حجز');
   END IF;
   PERFORM send_notification(v_booking.customer_id, 'booking', 'تم إلغاء حجزك',
     format('تم إلغاء حجزك. نسبة الاسترجاع: %s%%', v_refund_pct),
     jsonb_build_object('booking_id', p_booking_id, 'refund_amount', v_refund_amount));
   PERFORM log_audit('booking_cancelled', 'booking', p_booking_id,
     jsonb_build_object('refund_percentage', v_refund_pct, 'refund_amount', v_refund_amount));
   RETURN jsonb_build_object('success', true, 'refund_percentage', v_refund_pct,
                             'refund_amount', v_refund_amount);
 END;
 $$ LANGUAGE plpgsql;
5.4 create_order_secure
CREATE OR REPLACE FUNCTION create_order_secure(
   p_customer_id UUID,
   p_business_id UUID,
   p_items JSONB,
   p_shipping_address JSONB,
   p_shipping_method_id UUID,
   p_coupon_code TEXT DEFAULT NULL,
   p_payment_method TEXT DEFAULT 'wallet'
 )
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_order_id UUID;
   v_item JSONB;
   v_stock INT;
   v_product_price DECIMAL;
   v_subtotal DECIMAL := 0;
   v_shipping_cost DECIMAL := 0;
   v_discount DECIMAL := 0;
   v_total DECIMAL;
   v_coupon_id UUID;
   v_coupon_type TEXT;
   v_coupon_value DECIMAL;
 BEGIN
   IF p_customer_id != auth.uid() THEN
     RAISE EXCEPTION 'Unauthorized: Cannot order for another user';
   END IF;
   IF NOT is_user_active() THEN RAISE EXCEPTION 'User is banned or inactive'; END IF;
   IF NOT EXISTS (SELECT 1 FROM businesses WHERE id = p_business_id AND status = 'active' AND type = 'store') THEN
     RAISE EXCEPTION 'Store not found or inactive';
   END IF;
   IF p_coupon_code IS NOT NULL THEN
     SELECT id, discount_value, discount_type INTO v_coupon_id, v_coupon_value, v_coupon_type
     FROM coupons
     WHERE code = p_coupon_code AND is_active = true
       AND start_date <= NOW() AND end_date >= NOW()
       AND (usage_limit IS NULL OR used_count < usage_limit);
     IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired coupon'; END IF;
   END IF;
   INSERT INTO orders (customer_id, business_id, status, payment_status, payment_method,
                       shipping_address, shipping_method_id, coupon_id)
   VALUES (p_customer_id, p_business_id, 'pending', 'pending', p_payment_method,
           p_shipping_address, p_shipping_method_id, v_coupon_id)
   RETURNING id INTO v_order_id;
   FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
     SELECT stock_quantity, price INTO v_stock, v_product_price
     FROM products
     WHERE id = (v_item->>'product_id')::UUID
       AND seller_id = p_business_id AND is_available = true
     FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Product not found or unavailable'; END IF;
     IF v_stock < (v_item->>'quantity')::INT THEN
       RAISE EXCEPTION 'Insufficient stock for product %', v_item->>'product_id';
     END IF;
     UPDATE products
     SET stock_quantity = stock_quantity - (v_item->>'quantity')::INT,
         sales_count = sales_count + (v_item->>'quantity')::INT
     WHERE id = (v_item->>'product_id')::UUID;
     INSERT INTO order_items (order_id, product_id, variant_id, quantity, price)
     VALUES (v_order_id, (v_item->>'product_id')::UUID, (v_item->>'variant_id')::UUID,
             (v_item->>'quantity')::INT, v_product_price);
     v_subtotal := v_subtotal + (v_product_price * (v_item->>'quantity')::INT);
     INSERT INTO inventory_movements (product_id, type, quantity, reference_id, reference_type, created_by)
     VALUES ((v_item->>'product_id')::UUID, 'out', (v_item->>'quantity')::INT,
             v_order_id, 'order', auth.uid());
   END LOOP;
   SELECT base_cost INTO v_shipping_cost FROM shipping_methods WHERE id = p_shipping_method_id;
   IF v_coupon_id IS NOT NULL THEN
     IF v_coupon_type = 'percentage' THEN
       v_discount := v_subtotal * (v_coupon_value / 100);
     ELSE
       v_discount := v_coupon_value;
     END IF;
     UPDATE coupons SET used_count = used_count + 1 WHERE id = v_coupon_id;
   END IF;
   v_total := v_subtotal + v_shipping_cost - v_discount;
   UPDATE orders SET subtotal = v_subtotal, shipping_cost = v_shipping_cost,
                     discount_amount = v_discount, total = v_total
   WHERE id = v_order_id;
   PERFORM log_audit('order_created', 'order', v_order_id,
     jsonb_build_object('customer_id', p_customer_id, 'business_id', p_business_id,
                        'total', v_total, 'items_count', jsonb_array_length(p_items)));
   RETURN jsonb_build_object('success', true, 'order_id', v_order_id, 'total', v_total);
 END;
 $$ LANGUAGE plpgsql;
5.5 cancel_order_secure
CREATE OR REPLACE FUNCTION cancel_order_secure(p_order_id UUID, p_reason TEXT DEFAULT NULL)
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_order RECORD;
   v_item RECORD;
 BEGIN
   SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
   IF v_order.customer_id != auth.uid() AND NOT is_admin() THEN RAISE EXCEPTION 'Unauthorized'; END IF;
   IF v_order.status NOT IN ('pending','processing') THEN
     RAISE EXCEPTION 'Order cannot be cancelled';
   END IF;
   UPDATE orders SET status = 'cancelled' WHERE id = p_order_id;
   FOR v_item IN SELECT * FROM order_items WHERE order_id = p_order_id LOOP
     UPDATE products SET stock_quantity = stock_quantity + v_item.quantity WHERE id = v_item.product_id;
     INSERT INTO inventory_movements (product_id, type, quantity, reference_id, reference_type, created_by)
     VALUES (v_item.product_id, 'return', v_item.quantity, p_order_id, 'return', auth.uid());
   END LOOP;
   IF v_order.payment_status = 'paid' THEN
     PERFORM update_wallet_balance(v_order.customer_id, v_order.total, 'refund', p_order_id, 'استرجاع إلغاء طلب');
     UPDATE orders SET payment_status = 'refunded' WHERE id = p_order_id;
   END IF;
   PERFORM send_notification(v_order.customer_id, 'order', 'تم إلغاء طلبك',
     'تم إلغاء الطلب واسترجاع المبلغ إن وجد', jsonb_build_object('order_id', p_order_id));
   PERFORM log_audit('order_cancelled', 'order', p_order_id, jsonb_build_object('reason', p_reason));
   RETURN jsonb_build_object('success', true);
 END;
 $$ LANGUAGE plpgsql;
5.6 mark_message_read / send_notification / log_audit
CREATE OR REPLACE FUNCTION mark_message_read(p_message_id UUID)
 RETURNS VOID SECURITY DEFINER SET search_path = public AS $$
 BEGIN
   UPDATE messages SET is_read = true
   WHERE id = p_message_id
     AND sender_id != auth.uid()
     AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = messages.conversation_id
       AND (c.customer_id = auth.uid() OR is_business_owner(c.business_id)));
 END;
 $$ LANGUAGE plpgsql;
 CREATE OR REPLACE FUNCTION send_notification(
   p_user_id UUID, p_type TEXT, p_title TEXT, p_message TEXT, p_data JSONB DEFAULT NULL
 )
 RETURNS UUID SECURITY DEFINER SET search_path = public AS $$
 DECLARE v_id UUID;
 BEGIN
   -- ✅ إضافة التحقق الأمني الإلزامي
   IF p_user_id != auth.uid() AND NOT is_admin() THEN
     RAISE EXCEPTION 'Unauthorized: Cannot send notification to another user';
   END IF;

   INSERT INTO notifications (user_id, type, title, message, data)
   VALUES (p_user_id, p_type, p_title, p_message, p_data)
   RETURNING id INTO v_id;
   
   RETURN v_id;
 END;
 $$ LANGUAGE plpgsql;
 CREATE OR REPLACE FUNCTION log_audit(
   p_action TEXT, p_entity_type TEXT, p_entity_id UUID DEFAULT NULL, p_changes JSONB DEFAULT NULL
 )
 RETURNS VOID SECURITY DEFINER SET search_path = public AS $$
 BEGIN
   INSERT INTO audit_logs (user_id, action, entity_type, entity_id, changes, ip_address, user_agent)
   VALUES (auth.uid(), p_action, p_entity_type, p_entity_id, p_changes,
           inet_client_addr()::TEXT,
           current_setting('request.headers', true)::jsonb->>'user-agent');
 END;
 $$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION delete_account_secure(p_reason TEXT DEFAULT 'حذف الحساب بطلب المستخدم')
RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id UUID;
  v_active_bookings INT;
  v_active_orders INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: No active session';
  END IF;

  -- التحقق من عدم وجود حجوزات نشطة
  SELECT COUNT(*) INTO v_active_bookings
  FROM bookings
  WHERE customer_id = v_user_id
    AND status IN ('pending', 'confirmed');
  
  IF v_active_bookings > 0 THEN
    RAISE EXCEPTION 'Cannot delete account with % active bookings', v_active_bookings;
  END IF;

  -- التحقق من عدم وجود طلبات نشطة
  SELECT COUNT(*) INTO v_active_orders
  FROM orders
  WHERE customer_id = v_user_id
    AND status IN ('pending', 'processing', 'shipped');
  
  IF v_active_orders > 0 THEN
    RAISE EXCEPTION 'Cannot delete account with % active orders', v_active_orders;
  END IF;

  -- Soft delete: تحديث profiles
  UPDATE profiles
  SET deleted_at = NOW(),
      is_banned = true,
      ban_reason = p_reason
  WHERE id = v_user_id;

  -- تسجيل في audit_logs
  PERFORM log_audit('account_deleted', 'user', v_user_id,
    jsonb_build_object('reason', p_reason));

  RETURN jsonb_build_object('success', true, 'message', 'تم حذف الحساب بنجاح');
END;
$$ LANGUAGE plpgsql;
5.7 activate_subscription
CREATE OR REPLACE FUNCTION activate_subscription(p_plan_id UUID, p_billing_cycle TEXT)
 RETURNS JSONB SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_plan RECORD;
   v_amount DECIMAL;
   v_sub_id UUID;
   v_end DATE;
 BEGIN
   SELECT * INTO v_plan FROM subscription_plans WHERE id = p_plan_id AND is_active = true;
   IF NOT FOUND THEN RAISE EXCEPTION 'Plan not found'; END IF;
   v_amount := CASE WHEN p_billing_cycle = 'yearly' THEN v_plan.price_yearly ELSE v_plan.price_monthly END;
   v_end := CASE WHEN p_billing_cycle = 'yearly'
            THEN (CURRENT_DATE + INTERVAL '1 year')::DATE
            ELSE (CURRENT_DATE + INTERVAL '1 month')::DATE END;
   -- يرمي استثناء تلقائياً عند عدم كفاية الرصيد
   PERFORM update_wallet_balance(auth.uid(), -v_amount, 'subscription', NULL, 'تفعيل اشتراك: ' || v_plan.name);
   UPDATE subscriptions SET status = 'expired'
   WHERE user_id = auth.uid() AND status = 'active';
   INSERT INTO subscriptions (user_id, plan_id, status, start_date, end_date, billing_cycle, auto_renew, features)
   VALUES (auth.uid(), p_plan_id, 'active', CURRENT_DATE, v_end, p_billing_cycle, true, v_plan.features)
   RETURNING id INTO v_sub_id;
   PERFORM log_audit('subscription_activated', 'subscription', v_sub_id,
     jsonb_build_object('plan_id', p_plan_id, 'amount', v_amount, 'cycle', p_billing_cycle));
   RETURN jsonb_build_object('success', true, 'subscription_id', v_sub_id, 'end_date', v_end);
 END;
 $$ LANGUAGE plpgsql;
5.8 calculate_platform_commission
CREATE OR REPLACE FUNCTION calculate_platform_commission(p_business_id UUID, p_amount DECIMAL)
RETURNS DECIMAL SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rate DECIMAL;
BEGIN
  SELECT commission_rate INTO v_rate FROM businesses WHERE id = p_business_id;
  IF v_rate IS NULL THEN v_rate := 10; END IF;
  RETURN p_amount * (v_rate / 100);
END;
$$ LANGUAGE plpgsql;
5.9 check_rate_limit
CREATE TABLE IF NOT EXISTS rate_limits (
   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
   key TEXT NOT NULL,
   attempts INT DEFAULT 1,
   window_start TIMESTAMPTZ DEFAULT NOW(),
   created_at TIMESTAMPTZ DEFAULT NOW()
 );
 CREATE INDEX IF NOT EXISTS idx_rate_limits_key ON rate_limits(key);
 CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_start);
 CREATE OR REPLACE FUNCTION check_rate_limit(p_key TEXT, p_max_attempts INT, p_window_seconds INT)
 RETURNS BOOLEAN SECURITY DEFINER SET search_path = public AS $$
 DECLARE
   v_attempts INT;
 BEGIN
   DELETE FROM rate_limits
   WHERE window_start < NOW() - (p_window_seconds || ' seconds')::INTERVAL;
   SELECT attempts INTO v_attempts
   FROM rate_limits
   WHERE key = p_key
     AND window_start > NOW() - (p_window_seconds || ' seconds')::INTERVAL;
   IF NOT FOUND THEN
     INSERT INTO rate_limits (key, attempts, window_start) VALUES (p_key, 1, NOW());
     RETURN true;
   END IF;
   IF v_attempts >= p_max_attempts THEN RETURN false; END IF;
   UPDATE rate_limits SET attempts = attempts + 1 WHERE key = p_key;
   RETURN true;
 END;
 $$ LANGUAGE plpgsql;
 -- الاستخدام: SELECT check_rate_limit('login:' || email, 5, 900);
6. Triggers
6.1 إنشاء محفظة عند التسجيل
CREATE OR REPLACE FUNCTION create_user_wallet() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO wallets (user_id, balance, frozen_balance, currency)
  VALUES (NEW.id, 0, 0, 'MAD');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
CREATE TRIGGER create_wallet_on_signup
AFTER INSERT ON profiles
FOR EACH ROW EXECUTE FUNCTION create_user_wallet();
6.2 حماية الحقول الحساسة
-- المالك يرد فقط ولا يعدل التقييم نفسه
 CREATE OR REPLACE FUNCTION protect_review_fields() RETURNS TRIGGER AS $$
 BEGIN
   IF auth.uid() != NEW.reviewer_id AND NOT is_admin() THEN
     IF NEW.rating IS DISTINCT FROM OLD.rating
        OR NEW.comment IS DISTINCT FROM OLD.comment
        OR NEW.images_urls IS DISTINCT FROM OLD.images_urls
        OR NEW.helpful_count IS DISTINCT FROM OLD.helpful_count THEN
       RAISE EXCEPTION 'Owner can only reply to reviews';
     END IF;
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql;
 CREATE TRIGGER protect_review_fields_trigger
 BEFORE UPDATE ON reviews
 FOR EACH ROW EXECUTE FUNCTION protect_review_fields();
 -- المستخدم يغير auto_renew فقط
 CREATE OR REPLACE FUNCTION protect_subscription_fields() RETURNS TRIGGER AS $$
 BEGIN
   IF NOT is_admin() THEN
     IF auth.uid() != NEW.user_id THEN
       RAISE EXCEPTION 'Unauthorized subscription update';
     END IF;
     IF NEW.status IS DISTINCT FROM OLD.status
        OR NEW.end_date IS DISTINCT FROM OLD.end_date
        OR NEW.start_date IS DISTINCT FROM OLD.start_date
        OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
        OR NEW.billing_cycle IS DISTINCT FROM OLD.billing_cycle THEN
       RAISE EXCEPTION 'User can only change auto_renew';
     END IF;
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql;
 CREATE TRIGGER protect_subscription_fields_trigger
 BEFORE UPDATE ON subscriptions
 FOR EACH ROW EXECUTE FUNCTION protect_subscription_fields();
 -- المالك يعيد الإرسال فقط؛ حقول المراجعة للإدارة
 CREATE OR REPLACE FUNCTION protect_verification_fields() RETURNS TRIGGER AS $$
 BEGIN
   IF NOT is_admin() THEN
     IF NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
        OR NEW.rejection_count IS DISTINCT FROM OLD.rejection_count
        OR NEW.admin_notes IS DISTINCT FROM OLD.admin_notes THEN
       RAISE EXCEPTION 'Only admin can update review fields';
     END IF;
     IF NEW.status IS DISTINCT FROM OLD.status
        AND NOT (OLD.status = 'rejected' AND NEW.status = 'pending') THEN
       RAISE EXCEPTION 'Owner can only resubmit after rejection';
     END IF;
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql;
 CREATE TRIGGER protect_verification_fields_trigger
 BEFORE UPDATE ON verifications
 FOR EACH ROW EXECUTE FUNCTION protect_verification_fields();
 -- المشاركون لا يغيرون أطراف المحادثة
 CREATE OR REPLACE FUNCTION protect_conversation_fields() RETURNS TRIGGER AS $$
 BEGIN
   IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
      OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
     RAISE EXCEPTION 'Conversation participants cannot change';
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql;
 CREATE TRIGGER protect_conversation_fields_trigger
 BEFORE UPDATE ON conversations
 FOR EACH ROW EXECUTE FUNCTION protect_conversation_fields();
6.3 تسجيل تغييرات الحالات
CREATE OR REPLACE FUNCTION log_booking_status_change() RETURNS TRIGGER AS $$
 BEGIN
   IF OLD.status IS DISTINCT FROM NEW.status THEN
     PERFORM log_audit('booking_status_change', 'booking', NEW.id,
       jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status,
                          'booking_date', NEW.booking_date, 'customer_id', NEW.customer_id));
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql SECURITY DEFINER;
 CREATE TRIGGER booking_status_change_trigger
 AFTER UPDATE OF status ON bookings
 FOR EACH ROW EXECUTE FUNCTION log_booking_status_change();
 CREATE OR REPLACE FUNCTION log_order_status_change() RETURNS TRIGGER AS $$
 BEGIN
   IF OLD.status IS DISTINCT FROM NEW.status THEN
     INSERT INTO order_status_history (order_id, old_status, new_status, changed_by, notes)
     VALUES (NEW.id, OLD.status, NEW.status, auth.uid(), 'Status changed');
     PERFORM log_audit('order_status_change', 'order', NEW.id,
       jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status,
                          'customer_id', NEW.customer_id, 'total', NEW.total));
   END IF;
   RETURN NEW;
 END;
 $$ LANGUAGE plpgsql SECURITY DEFINER;
 CREATE TRIGGER order_status_change_trigger
 AFTER UPDATE OF status ON orders
 FOR EACH ROW EXECUTE FUNCTION log_order_status_change();
6.4 تدقيق عام للجداول الحساسة
CREATE OR REPLACE FUNCTION log_all_changes() RETURNS TRIGGER
 SECURITY DEFINER AS $$
 BEGIN
   INSERT INTO audit_logs (user_id, action, entity_type, entity_id, changes, ip_address, user_agent)
   VALUES (
     auth.uid(),
     CASE WHEN TG_OP = 'INSERT' THEN 'create'
          WHEN TG_OP = 'UPDATE' THEN 'update'
          ELSE 'delete' END,
     TG_TABLE_NAME,
     COALESCE(NEW.id, OLD.id),
     jsonb_build_object(
       'before', CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
       'after',  CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END
     ),
     inet_client_addr()::TEXT,
     current_setting('request.headers', true)::jsonb->>'user-agent'
   );
   RETURN COALESCE(NEW, OLD);
 END;
 $$ LANGUAGE plpgsql;
 CREATE TRIGGER log_businesses_changes
 AFTER INSERT OR UPDATE OR DELETE ON businesses
 FOR EACH ROW EXECUTE FUNCTION log_all_changes();
 CREATE TRIGGER log_bookings_changes
 AFTER INSERT OR UPDATE OR DELETE ON bookings
 FOR EACH ROW EXECUTE FUNCTION log_all_changes();
 CREATE TRIGGER log_orders_changes
 AFTER INSERT OR UPDATE OR DELETE ON orders
 FOR EACH ROW EXECUTE FUNCTION log_all_changes();
 CREATE TRIGGER log_transactions_changes
 AFTER INSERT OR UPDATE OR DELETE ON transactions
 FOR EACH ROW EXECUTE FUNCTION log_all_changes();
7. حماية البيانات الحساسة
// shared/utils/sanitize.js
export function maskPhone(phone) {
  if (!phone || phone.length < 8) return phone;
  return phone.substring(0, 3) + '****' + phone.substring(phone.length - 2);
}
export function maskEmail(email) {
  if (!email) return email;
  const [username, domain] = email.split('@');
  return `${username.substring(0, 2)}***@${domain}`;
}
export function maskRIB(rib) {
  if (!rib || rib.length < 10) return rib;
  return rib.substring(0, 4) + ' **** **** **** ' + rib.substring(rib.length - 4);
}
// ❌ خطأ: SELECT *
// ✅ صحيح: جلب الحقول المطلوبة فقط
const { data } = await supabase
  .from('profiles')
  .select('id, full_name, avatar_url, role')
  .eq('id', userId);
// قرار معماري: لا تُعرض معلومات تواصل مباشرة في الصفحات العامة
// زر "تواصل عبر المنصة" فقط (ينشئ/يفتح conversation)
8. تطبيق Rate Limiting في الواجهة
// auth/login.js
 async function login(credentials) {
   const { data: allowed } = await supabase.rpc('check_rate_limit', {
     p_key: `login:${credentials.email}`,
     p_max_attempts: 5,
     p_window_seconds: 900
   });
   if (!allowed) {
     showNotification('محاولات كثيرة. يرجى المحاولة بعد 15 دقيقة', 'error');
     return { success: false, error: 'rate_limit_exceeded' };
   }
   const { data, error } = await supabase.auth.signInWithPassword(credentials);
   if (error) {
     await supabase.rpc('log_audit', {
       p_action: 'login_failed',
       p_entity_type: 'user',
       p_changes: { email: credentials.email }
     });
     return { success: false, error };
   }
   return { success: true, data };
 }
9. Checklist الأمان النهائي
[ ] RLS مفعّل على جميع الجداول (القسم 2)
[ ] لا توجد سياسة `WITH CHECK (true)` أو `USING (true)` حساسة
[ ] لا استخدام لـ `NEW/OLD` داخل السياسات
[ ] الجداول الحساسة بلا إدراج/تحديث مباشر من العميل
[ ] جميع دوال العمليات المالية `SECURITY DEFINER` مع `SET search_path = public`
[ ] Triggers الحماية مفعّلة (reviews, subscriptions, verifications, conversations)
[ ] Rate Limiting على تسجيل الدخول والـ OTP
[ ] Masking للبيانات الحساسة في الواجهة
[ ] لا `SELECT *` في الاستعلامات الحساسة
[ ] اختبارات RLS منفذة قبل النشر
// tests/unit/rls.test.js (نمط اختبار معتمد)
 test('عميل لا يرى حجوزات عميل آخر', async () => {
   const { data } = await supabaseAs(customer1)
     .from('bookings').select('*').eq('id', bookingOfCustomer2.id).maybeSingle();
   expect(data).toBeNull();
 });
 test('مستخدم محظور لا يرسل رسائل', async () => {
   const { error } = await supabaseAs(bannedUser)
     .from('messages').insert({ conversation_id, sender_id: bannedUser.id, content: 'x' });
   expect(error).toBeDefined();
 });
 test('المالك لا يعدل تقييم عميل', async () => {
   const { error } = await supabaseAs(owner)
     .from('reviews').update({ rating: 5 }).eq('id', reviewId);
   expect(error).toBeDefined();
 });
هذا الملف هو المرجع الوحيد المعتمد لأمان قاعدة البيانات. أي تعديل يجب أن يتم هنا أولاً.