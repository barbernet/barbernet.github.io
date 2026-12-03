// =====================================================================
// Edge Function: payment-webhook
// الغرض: استقبال تأكيدات البوابة (نجاح/3DS/فشل) بتحقق توقيع وIdempotency
// =====================================================================

import {
  supabaseAdmin,
  json,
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
    return json({ received: false }, 405, corsHeaders());
  }

  try {
    // 1. التحقق من التوقيع
    const raw = await req.text();
    const signature = req.headers.get('x-gateway-signature') || '';

    if (!(await verifySignature(raw, signature))) {
      await logAudit('webhook_invalid_signature', 'system', null, {
        signature_received: signature
      });
      return json({ received: false, code: 'invalid_signature' }, 401, corsHeaders());
    }

    // 2. تحليل الحدث
    const event = JSON.parse(raw);
    const orderId = event.data?.reference;
    const gatewayTxId = event.data?.id;

    if (!orderId || !gatewayTxId) {
      return json({ received: false, code: 'missing_data' }, 400, corsHeaders());
    }

    // 3. Idempotency: تجاهل المكرر
    const { data: existing } = await supabaseAdmin
      .from('transactions')
      .select('id')
      .eq('reference_id', gatewayTxId)
      .maybeSingle();

    if (existing) {
      return json({ received: true, duplicate: true }, 200, corsHeaders());
    }

    // 4. جلب الطلب
    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) {
      await logAudit('webhook_order_not_found', 'order', orderId, {
        gateway_tx: gatewayTxId
      });
      return json({ received: false, code: 'order_not_found' }, 404, corsHeaders());
    }

    // 5. معالجة الحدث
    if (event.type === 'charge.succeeded') {
      await handleChargeSucceeded(order, gatewayTxId);
    } else if (event.type === 'charge.failed') {
      await handleChargeFailed(order, gatewayTxId, event.data?.error?.code);
    } else if (event.type === 'charge.pending' || event.type === 'charge.requires_action') {
      // 3DS pending - لا إجراء، ننتظر webhook لاحق
      await logAudit('webhook_pending', 'order', orderId, {
        gateway_tx: gatewayTxId,
        event_type: event.type
      });
    } else {
      console.warn('[Webhook] Unknown event type:', event.type);
    }

    return json({ received: true }, 200, corsHeaders());

  } catch (error) {
    console.error('[payment-webhook] Error:', error);
    await logAudit('webhook_error', 'system', null, {
      error: error.message
    });
    return json({ received: false, code: 'internal_error' }, 500, corsHeaders());
  }
});

// =====================================================================
// Charge Succeeded
// =====================================================================
async function handleChargeSucceeded(
  order: Record<string, unknown>,
  gatewayTxId: string
) {
  if (order.payment_status === 'paid') {
    // Idempotency على مستوى الطلب
    return;
  }

  // تحديث حالة الطلب
  await supabaseAdmin.from('orders').update({
    payment_status: 'paid',
    payment_method: 'card',
    payment_id: gatewayTxId
  }).eq('id', order.id);

  // تسجيل المعاملة
  await supabaseAdmin.from('transactions').insert({
    user_id: order.customer_id,
    type: 'payment',
    amount: order.total,
    currency: 'MAD',
    status: 'completed',
    payment_method: 'card',
    reference_id: gatewayTxId,
    description: 'دفع طلب بالبطاقة (عبر webhook)',
    metadata: { order_id: order.id, source: 'webhook' }
  });

  await logAudit('payment_success', 'order', order.id as string, {
    source: 'webhook',
    gateway_tx: gatewayTxId
  }, order.customer_id as string);

  // استدعاء التسوية
  await invokeSettle({ order_id: order.id });
}

// =====================================================================
// Charge Failed
// =====================================================================
async function handleChargeFailed(
  order: Record<string, unknown>,
  gatewayTxId: string,
  errorCode?: string
) {
  await supabaseAdmin.from('transactions').insert({
    user_id: order.customer_id,
    type: 'payment',
    amount: order.total,
    currency: 'MAD',
    status: 'failed',
    payment_method: 'card',
    reference_id: gatewayTxId,
    description: 'فشل الدفع بالبطاقة (عبر webhook)',
    metadata: {
      order_id: order.id,
      source: 'webhook',
      error_code: errorCode
    }
  });

  await logAudit('payment_failed', 'order', order.id as string, {
    source: 'webhook',
    gateway_tx: gatewayTxId,
    error_code: errorCode
  }, order.customer_id as string);
}

// =====================================================================
// Signature Verification (HMAC SHA-256)
// =====================================================================
async function verifySignature(payload: string, signature: string): Promise<boolean> {
  const secret = Deno.env.get('PAYMENT_WEBHOOK_SECRET');
  if (!secret || !signature) return false;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const sig = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(payload)
    );

    const expected = Array.from(new Uint8Array(sig))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');

    // مقارنة آمنة ضد timing attacks
    if (expected.length !== signature.length) return false;
    let result = 0;
    for (let i = 0; i < expected.length; i++) {
      result |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    }
    return result === 0;
  } catch (error) {
    console.error('[Signature] Error:', error);
    return false;
  }
}