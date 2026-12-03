// =====================================================================
// Edge Function: payment-charge
// الغرض: تنفيذ خصم بطاقة عبر البوابة مع حماية كاملة
// =====================================================================

import {
  supabaseAdmin,
  json,
  requireUser,
  logAudit,
  invokeSettle,
  corsHeaders,
  handleCors
} from '../_shared/helpers.ts';

// =====================================================================
// Main Handler
// =====================================================================
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  
  if (req.method !== 'POST') {
    return json({ success: false, code: 'method_not_allowed' }, 405, corsHeaders());
  }
  
  // 1. التحقق من هوية المستخدم
  const user = await requireUser(req);
  if (!user) {
    return json({ success: false, code: 'unauthorized' }, 401, corsHeaders());
  }
  
  try {
    const { order_id, card } = await req.json();
    if (!order_id || !card) {
      return json({ success: false, code: 'missing_params' }, 400, corsHeaders());
    }
    
    // 2. جلب الطلب والتحقق
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('id', order_id)
      .maybeSingle();
    
    if (orderError || !order) {
      return json({ success: false, code: 'order_not_found' }, 404, corsHeaders());
    }
    
    if (order.customer_id !== user.id) {
      return json({ success: false, code: 'forbidden' }, 403, corsHeaders());
    }
    
    if (order.payment_status === 'paid') {
      return json({ success: false, code: 'already_paid' }, 409, corsHeaders());
    }
    
    if (order.payment_status === 'failed') {
      return json({ success: false, code: 'previously_failed' }, 409, corsHeaders());
    }
    
    // 3. الخصم من البوابة (Adapter عام)
    const gateway = await chargeGateway(order, card);
    
    if (!gateway.success) {
      // تسجيل المعاملة الفاشلة
      await supabaseAdmin.from('transactions').insert({
        user_id: user.id,
        type: 'payment',
        amount: order.total,
        status: 'failed',
        payment_method: 'card',
        reference_id: gateway.transaction_id || null,
        description: 'فشل الدفع بالبطاقة',
        metadata: { order_id: order.id, error_code: gateway.code }
      });
      
      await logAudit('payment_failed', 'order', order.id, {
        code: gateway.code,
        user_id: user.id
      }, user.id);
      
      return json({ success: false, code: gateway.code }, 400, corsHeaders());
    }
    
    // 4. حالة 3D Secure: إعادة توجيه العميل
    if (gateway.requires_action && gateway.redirect_url) {
      await supabaseAdmin.from('orders').update({
        payment_status: 'pending'
      }).eq('id', order.id);
      
      return json({
        success: true,
        requires_action: true,
        redirect_url: gateway.redirect_url,
        transaction_id: gateway.transaction_id
      }, 200, corsHeaders());
    }
    
    // 5. نجاح مباشر: تحديث + معاملة + تسوية
    await markOrderPaid(order, user.id, gateway.transaction_id);
    await invokeSettle({ order_id: order.id });
    
    await logAudit('payment_success', 'order', order.id, {
      gateway_tx: gateway.transaction_id,
      user_id: user.id
    }, user.id);
    
    return json({
      success: true,
      transaction_id: gateway.transaction_id
    }, 200, corsHeaders());
    
  } catch (error) {
    console.error('[payment-charge] Error:', error);
    await logAudit('payment_error', 'order', null, {
      error: error.message,
      user_id: user?.id
    }, user?.id);
    
    return json({ success: false, code: 'internal_error' }, 500, corsHeaders());
  }
});

// =====================================================================
// Gateway Adapter (يُستبدل حسب المزود: CMI / Stripe / أخرى)
// =====================================================================
async function chargeGateway(order: Record < string, unknown > , card: unknown) {
  const GATEWAY_URL = Deno.env.get('PAYMENT_GATEWAY_URL');
  const GATEWAY_KEY = Deno.env.get('PAYMENT_GATEWAY_KEY');
  
  if (!GATEWAY_URL || !GATEWAY_KEY) {
    throw new Error('Payment gateway not configured');
  }
  
  try {
    const res = await fetch(`${GATEWAY_URL}/v1/charges`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${GATEWAY_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: Math.round((order.total as number) * 100), // أصغر وحدة عملة
        currency: 'MAD',
        reference: order.id,
        card,
        metadata: {
          customer_id: order.customer_id,
          business_id: order.business_id
        }
      })
    });
    
    const data = await res.json();
    
    return {
      success: data.status === 'succeeded',
      code: data.error?.code || 'gateway_error',
      requires_action: data.requires_action || false,
      redirect_url: data.next_action?.redirect_url || null,
      transaction_id: data.id || null
    };
  } catch (error) {
    console.error('[Gateway] Error:', error);
    return {
      success: false,
      code: 'gateway_unreachable',
      requires_action: false,
      redirect_url: null,
      transaction_id: null
    };
  }
}

// =====================================================================
// Mark Order Paid
// =====================================================================
async function markOrderPaid(
  order: Record < string, unknown > ,
  userId: string,
  gatewayTxId: string | null
) {
  const { error } = await supabaseAdmin
    .from('orders')
    .update({
      payment_status: 'paid',
      payment_method: 'card',
      payment_id: gatewayTxId
    })
    .eq('id', order.id);
  
  if (error) throw error;
  
  // تسجيل المعاملة
  await supabaseAdmin.from('transactions').insert({
    user_id: userId,
    type: 'payment',
    amount: order.total,
    currency: 'MAD',
    status: 'completed',
    payment_method: 'card',
    reference_id: gatewayTxId,
    description: 'دفع طلب بالبطاقة',
    metadata: { order_id: order.id, source: 'payment-charge' }
  });
}