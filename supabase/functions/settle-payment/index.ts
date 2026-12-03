// =====================================================================
// Edge Function: settle-payment
// الغرض: بعد نجاح الدفع، خصم عمولة المنصة وإيداع الصافي في محفظة مالك النشاط
// تُستدعى داخلياً من payment-charge/webhook أو من service role
// =====================================================================

import {
  supabaseAdmin,
  json,
  logAudit,
  corsHeaders,
  handleCors,
  requireServiceRole
} from '../_shared/helpers.ts';

// =====================================================================
// Main Handler
// =====================================================================
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  
  if (req.method !== 'POST') {
    return json({ success: false }, 405, corsHeaders());
  }
  
  // التحقق: يجب أن يكون الاستدعاء من service role أو pg_cron
  if (!requireServiceRole(req)) {
    return json({ success: false, code: 'unauthorized' }, 401, corsHeaders());
  }
  
  try {
    const { order_id, booking_id } = await req.json();
    
    if (order_id) {
      const result = await settleOrder(order_id);
      return json(result, 200, corsHeaders());
    }
    
    if (booking_id) {
      const result = await settleBooking(booking_id);
      return json(result, 200, corsHeaders());
    }
    
    return json({ success: false, code: 'missing_entity' }, 400, corsHeaders());
    
  } catch (error) {
    console.error('[settle-payment] Error:', error);
    return json({ success: false, code: 'internal_error' }, 500, corsHeaders());
  }
});

// =====================================================================
// Settle Order
// =====================================================================
async function settleOrder(orderId: string) {
  // 1. جلب الطلب
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .single();
  
  if (error || !order) {
    return { success: false, code: 'order_not_found' };
  }
  
  // 2. التحقق من حالة الدفع
  if (order.payment_status !== 'paid') {
    return { success: false, code: 'not_paid' };
  }
  
  // 3. Idempotency: هل تمت التسوية مسبقاً؟
  const { data: settled } = await supabaseAdmin
    .from('transactions')
    .select('id')
    .eq('type', 'earning')
    .filter('metadata->>order_id', 'eq', orderId)
    .maybeSingle();
  
  if (settled) {
    return { success: true, already_settled: true };
  }
  
  // 4. جلب بيانات النشاط
  const { data: business } = await supabaseAdmin
    .from('businesses')
    .select('owner_id, commission_rate')
    .eq('id', order.business_id)
    .single();
  
  if (!business) {
    return { success: false, code: 'business_not_found' };
  }
  
  // 5. حساب العمولة والصافي
  const rate = business.commission_rate ?? 10;
  const commission = Number((order.total * rate / 100).toFixed(2));
  const net = Number((order.total - commission).toFixed(2));
  
  // 6. معاملة عمولة المنصة
  await supabaseAdmin.from('transactions').insert({
    user_id: order.customer_id,
    type: 'commission',
    amount: commission,
    currency: 'MAD',
    status: 'completed',
    description: `عمولة المنصة على طلب #${order.id}`,
    metadata: {
      business_id: order.business_id,
      order_id: orderId,
      commission_rate: rate
    }
  });
  
  // 7. إيداع الصافي في محفظة المالك
  const { error: walletError } = await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: business.owner_id,
    p_amount: net,
    p_type: 'earning',
    p_reference_id: orderId,
    p_description: `صافي أرباح طلب #${order.id} بعد عمولة المنصة (${rate}%)`
  });
  
  if (walletError) {
    console.error('[Settle] Wallet error:', walletError);
    throw walletError;
  }
  
  // 8. تسجيل التدقيق
  await logAudit('payment_settled', 'order', orderId, {
    commission,
    net,
    owner_id: business.owner_id,
    commission_rate: rate
  });
  
  return { success: true, commission, net, owner_id: business.owner_id };
}

// =====================================================================
// Settle Booking
// =====================================================================
async function settleBooking(bookingId: string) {
  // 1. جلب الحجز
  const { data: booking, error } = await supabaseAdmin
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .single();
  
  if (error || !booking) {
    return { success: false, code: 'booking_not_found' };
  }
  
  // 2. التحقق من الحالة
  if (booking.status !== 'completed' || booking.payment_status !== 'paid') {
    return { success: false, code: 'not_settleable' };
  }
  
  // 3. Idempotency
  const { data: settled } = await supabaseAdmin
    .from('transactions')
    .select('id')
    .eq('type', 'earning')
    .filter('metadata->>booking_id', 'eq', bookingId)
    .maybeSingle();
  
  if (settled) {
    return { success: true, already_settled: true };
  }
  
  // 4. جلب بيانات النشاط
  const { data: business } = await supabaseAdmin
    .from('businesses')
    .select('owner_id, commission_rate')
    .eq('id', booking.business_id)
    .single();
  
  if (!business) {
    return { success: false, code: 'business_not_found' };
  }
  
  // 5. حساب العمولة والصافي
  const rate = business.commission_rate ?? 10;
  const commission = Number((booking.total_price * rate / 100).toFixed(2));
  const net = Number((booking.total_price - commission).toFixed(2));
  
  // 6. معاملة عمولة المنصة
  await supabaseAdmin.from('transactions').insert({
    user_id: booking.customer_id,
    type: 'commission',
    amount: commission,
    currency: 'MAD',
    status: 'completed',
    description: `عمولة المنصة على حجز #${booking.id}`,
    metadata: {
      business_id: booking.business_id,
      booking_id: bookingId,
      commission_rate: rate
    }
  });
  
  // 7. إيداع الصافي في محفظة المالك
  const { error: walletError } = await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: business.owner_id,
    p_amount: net,
    p_type: 'earning',
    p_reference_id: bookingId,
    p_description: `صافي أرباح حجز #${booking.id} بعد عمولة المنصة (${rate}%)`
  });
  
  if (walletError) throw walletError;
  
  // 8. تسجيل التدقيق
  await logAudit('payment_settled', 'booking', bookingId, {
    commission,
    net,
    owner_id: business.owner_id,
    commission_rate: rate
  });
  
  return { success: true, commission, net, owner_id: business.owner_id };
}