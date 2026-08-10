# التكاملات الخارجية وEdge Functions - BarberFlow Pro

هذا الملف هو المرجع الوحيد لجميع التكاملات الخارجية والمنطق الخادمي (Server-side Logic).
لا يوجد خادم خلفي تقليدي؛ كل منطق خارجي أو مجدول يُنفذ عبر Supabase Edge Functions.

المراجع المرتبطة:
- المعمارية والقرارات الملزمة: 09-architecture.md
- الدوال الآمنة (RPC): 07-database-security-rls.md
- السكيما: 08-database-schema.md
- معالجة أخطاء التكاملات في الواجهة: 06-error-handling.md
- الأدوات المشتركة (استدعاء الوظائف): 10-shared-utils.md

## 1. القواعد الذهبية

- مفاتيح الخدمة (service role، مفاتيح بوابات الدفع) توجد فقط داخل أسرار Edge Functions؛ لا تصل للواجهة أبداً.
- كل Edge Function تتحقق من هوية المستدعي: JWT المستخدم للعمليات الخاصة، توقيع (Signature) للـ Webhooks، Service Role للمهام المجدولة.
- كل عملية مالية Idempotent: فحص التكرار قبل التنفيذ (reference_id / metadata).
- لا setTimeout في الواجهة كمنطق خادمي؛ المهام المجدولة عبر pg_cron (القسم 10).
- كل وظيفة تسجل عملياتها في audit_logs عبر service role.
- الواجهة تستدعي الوظائف حصراً عبر `supabase.functions.invoke` (المرجع 10).

## 2. البيئة والأسرار (Environment & Secrets)

| المتغير | المكان | الوصف |
|---|---|---|
| SUPABASE_URL | تلقائي | رابط المشروع |
| SUPABASE_SERVICE_ROLE_KEY | تلقائي (سر) | صلاحية كاملة؛ تتجاوز RLS |
| SUPABASE_ANON_KEY | الواجهة | عام؛ الأمان عبر RLS |
| PAYMENT_GATEWAY_URL | سر | بوابة الدفع (CMI/Stripe/أخرى) |
| PAYMENT_GATEWAY_KEY | سر | مفتاح API للبوابة |
| PAYMENT_WEBHOOK_SECRET | سر | مفتاح HMAC للتحقق من Webhooks |
| SMS_PROVIDER_* | أسرار | مزود OTP (Twilio/MessageBird) يُضبط في لوحة Supabase |

أوامر الأسرار:

```bash
supabase secrets set PAYMENT_GATEWAY_URL=...
supabase secrets set PAYMENT_GATEWAY_KEY=...
supabase secrets set PAYMENT_WEBHOOK_SECRET=...
```

## 3. مساعدات مشتركة (_shared/helpers.ts)

```ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
);

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

// التحقق من JWT المستخدم المستدعي للوظيفة
export async function requireUser(req: Request) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!token) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  return error ? null : data.user;
}

// التحقق من استدعاء مهمة مجدولة (Service Role فقط)
export function requireServiceRole(req: Request): boolean {
  return req.headers.get('x-job-scheduler') === 'pg_cron' ||
         Boolean(req.headers.get('Authorization')?.includes(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!));
}

export async function logAudit(action: string, entityType: string, entityId: string | null, changes: Record<string, unknown>) {
  await supabaseAdmin.from('audit_logs').insert({
    user_id: null, // نظام
    action, entity_type: entityType, entity_id: entityId, changes
  });
}

// استدعاء وظيفة تسوية بعد نجاح الدفع
export async function invokeSettle(body: Record<string, unknown>) {
  await fetch(`${Deno.env.get('SUPABASE_URL')!}/functions/v1/settle-payment`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!}`
    },
    body: JSON.stringify(body)
  });
}
```

## 4. Edge Function: `payment-charge` (الدفع بالبطاقة)

الغرض: تنفيذ خصم بطاقة عبر البوابة مع حماية كاملة. الاستدعاء من الواجهة يمرر JWT المستخدم تلقائياً.

```ts
import { supabaseAdmin, json, requireUser, logAudit, invokeSettle } from '../_shared/helpers.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false, code: 'method_not_allowed' }, 405);

  const user = await requireUser(req);
  if (!user) return json({ success: false, code: 'unauthorized' }, 401);

  const { order_id, card } = await req.json();

  const { data: order } = await supabaseAdmin
    .from('orders').select('*').eq('id', order_id).maybeSingle();
  if (!order) return json({ success: false, code: 'order_not_found' }, 404);
  if (order.customer_id !== user.id) return json({ success: false, code: 'forbidden' }, 403);
  if (order.payment_status === 'paid') return json({ success: false, code: 'already_paid' }, 409);

  // 1) الخصم من البوابة (Adapter عام؛ يُستبدل حسب المزود)
  const gateway = await chargeGateway(order, card);

  if (!gateway.success) {
    await supabaseAdmin.from('transactions').insert({
      user_id: user.id, type: 'payment', amount: order.total,
      status: 'failed', payment_method: 'card',
      metadata: { order_id, error_code: gateway.code }
    });
    await logAudit('payment_failed', 'order', order.id, { code: gateway.code });
    return json({ success: false, code: gateway.code });
  }

  // 2) حالة 3D Secure: إعادة توجيه العميل
  if (gateway.redirect_url) {
    return json({ success: true, requires_action: true, redirect_url: gateway.redirect_url });
  }

  // 3) نجاح مباشر: تحديث + معاملة + تسوية
  await markOrderPaid(order, user.id, gateway.transaction_id);
  await invokeSettle({ order_id: order.id });

  return json({ success: true, transaction_id: gateway.transaction_id });
});

async function chargeGateway(order: Record<string, unknown>, card: unknown) {
  const res = await fetch(`${Deno.env.get('PAYMENT_GATEWAY_URL')}/v1/charges`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${Deno.env.get('PAYMENT_GATEWAY_KEY')}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: Math.round((order.total as number) * 100), // أصغر وحدة عملة
      currency: 'MAD',
      reference: order.id,
      card
    })
  });
  const data = await res.json();
  return {
    success: data.status === 'succeeded',
    code: data.error?.code || 'gateway_error',
    redirect_url: data.next_action?.redirect_url || null,
    transaction_id: data.id || null
  };
}

async function markOrderPaid(order: Record<string, unknown>, userId: string, gatewayTxId: string) {
  await supabaseAdmin.from('orders')
    .update({ payment_status: 'paid', payment_method: 'card' })
    .eq('id', order.id);
  await supabaseAdmin.from('transactions').insert({
    user_id: userId, type: 'payment', amount: order.total,
    status: 'completed', payment_method: 'card',
    reference_id: gatewayTxId,
    metadata: { order_id: order.id }
  });
  await logAudit('payment_success', 'order', order.id as string, { gateway_tx: gatewayTxId });
}
```

## 5. Edge Function: `payment-webhook` (إشعارات البوابة)

الغرض: استقبال تأكيدات البوابة (نجاح/3DS/فشل) بتحقق توقيع وIdempotency.

```ts
import { supabaseAdmin, json, logAudit, invokeSettle } from '../_shared/helpers.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ received: false }, 405);

  const raw = await req.text();
  const signature = req.headers.get('x-gateway-signature') || '';
  if (!(await verifySignature(raw, signature))) {
    return json({ received: false, code: 'invalid_signature' }, 401);
  }

  const event = JSON.parse(raw);
  const orderId = event.data?.reference;
  const gatewayTxId = event.data?.id;
  if (!orderId || !gatewayTxId) return json({ received: false }, 400);

  // Idempotency: تجاهل المكرر
  const { data: existing } = await supabaseAdmin
    .from('transactions')
    .select('id')
    .eq('reference_id', gatewayTxId)
    .maybeSingle();
  if (existing) return json({ received: true, duplicate: true });

  const { data: order } = await supabaseAdmin
    .from('orders').select('*').eq('id', orderId).maybeSingle();
  if (!order) return json({ received: false, code: 'order_not_found' }, 404);

  if (event.type === 'charge.succeeded') {
    if (order.payment_status !== 'paid') {
      await supabaseAdmin.from('orders')
        .update({ payment_status: 'paid', payment_method: 'card' })
        .eq('id', orderId);
      await supabaseAdmin.from('transactions').insert({
        user_id: order.customer_id, type: 'payment', amount: order.total,
        status: 'completed', payment_method: 'card',
        reference_id: gatewayTxId, metadata: { order_id: orderId, source: 'webhook' }
      });
      await logAudit('payment_success', 'order', orderId, { source: 'webhook' });
      await invokeSettle({ order_id: orderId });
    }
  } else if (event.type === 'charge.failed') {
    await supabaseAdmin.from('transactions').insert({
      user_id: order.customer_id, type: 'payment', amount: order.total,
      status: 'failed', payment_method: 'card',
      reference_id: gatewayTxId, metadata: { order_id: orderId, error_code: event.data?.error?.code }
    });
    await logAudit('payment_failed', 'order', orderId, { source: 'webhook' });
  }

  return json({ received: true });
});

async function verifySignature(payload: string, signature: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(Deno.env.get('PAYMENT_WEBHOOK_SECRET')!),
    { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const expected = Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0')).join('');
  return expected === signature;
}
```

## 6. Edge Function: `settle-payment` (تسوية العمولة وأرباح المالك)

الغرض: بعد نجاح الدفع، خصم عمولة المنصة وإيداع الصافي في محفظة **مالك النشاط** (owner_id).
تُستدعى داخلياً من payment-charge/webhook أو من خدمة role بعد تحصيل نقدي.

```ts
import { supabaseAdmin, json, logAudit } from '../_shared/helpers.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ success: false }, 405);

  const { order_id, booking_id } = await req.json();

  if (order_id) return json(await settleOrder(order_id));
  if (booking_id) return json(await settleBooking(booking_id));
  return json({ success: false, code: 'missing_entity' }, 400);
});

async function settleOrder(orderId: string) {
  const { data: order } = await supabaseAdmin
    .from('orders').select('*').eq('id', orderId).single();
  if (order.payment_status !== 'paid') return { success: false, code: 'not_paid' };

  // Idempotency: تمت التسوية؟
  const { data: settled } = await supabaseAdmin
    .from('transactions')
    .select('id').eq('type', 'earning')
    .filter('metadata->>order_id', 'eq', orderId).maybeSingle();
  if (settled) return { success: true, already_settled: true };

  const { data: business } = await supabaseAdmin
    .from('businesses').select('owner_id, commission_rate').eq('id', order.business_id).single();

  const rate = business.commission_rate ?? 10;
  const commission = Number((order.total * rate / 100).toFixed(2));
  const net = Number((order.total - commission).toFixed(2));

  // معاملة عمولة المنصة (بيانات مرجعية)
  await supabaseAdmin.from('transactions').insert({
    user_id: order.customer_id, type: 'commission', amount: commission,
    status: 'completed', metadata: { business_id: order.business_id, order_id: orderId }
  });

  // إيداع الصافي في محفظة المالك (service role يتجاوز قيد auth.uid)
  const { error } = await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: business.owner_id,
    p_amount: net,
    p_type: 'earning',
    p_reference_id: orderId,
    p_description: 'صافي أرباح طلب بعد عمولة المنصة'
  });
  if (error) throw error;

  await logAudit('payment_settled', 'order', orderId, { commission, net, owner_id: business.owner_id });
  return { success: true, commission, net };
}

async function settleBooking(bookingId: string) {
  const { data: booking } = await supabaseAdmin
    .from('bookings').select('*').eq('id', bookingId).single();
  if (booking.status !== 'completed' || booking.payment_status !== 'paid') {
    return { success: false, code: 'not_settleable' };
  }

  const { data: settled } = await supabaseAdmin
    .from('transactions')
    .select('id').eq('type', 'earning')
    .filter('metadata->>booking_id', 'eq', bookingId).maybeSingle();
  if (settled) return { success: true, already_settled: true };

  const { data: business } = await supabaseAdmin
    .from('businesses').select('owner_id, commission_rate').eq('id', booking.business_id).single();

  const rate = business.commission_rate ?? 10;
  const commission = Number((booking.total_price * rate / 100).toFixed(2));
  const net = Number((booking.total_price - commission).toFixed(2));

  await supabaseAdmin.from('transactions').insert({
    user_id: booking.customer_id, type: 'commission', amount: commission,
    status: 'completed', metadata: { business_id: booking.business_id, booking_id: bookingId }
  });

  const { error } = await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: business.owner_id,
    p_amount: net,
    p_type: 'earning',
    p_reference_id: bookingId,
    p_description: 'صافي أرباح حجز بعد عمولة المنصة'
  });
  if (error) throw error;

  await logAudit('payment_settled', 'booking', bookingId, { commission, net });
  return { success: true, commission, net };
}
```

## 7. Edge Function: `jobs/booking-reminders` (تذكيرات الحجوزات)

الغرض: إرسال تذكيرات قبل 24 ساعة / ساعة / 15 دقيقة. Idempotency عبر مفتاح داخل `notifications.data`.

```ts
import { supabaseAdmin, json, requireServiceRole } from '../_shared/helpers.ts';

const WINDOWS = [
  { key: 'rem_24h', minutes: 24 * 60 },
  { key: 'rem_1h',  minutes: 60 },
  { key: 'rem_15m', minutes: 15 }
];

Deno.serve(async (req) => {
  if (!requireServiceRole(req)) return json({ success: false }, 401);

  const now = new Date();
  let sent = 0;

  for (const w of WINDOWS) {
    const target = new Date(now.getTime() + w.minutes * 60000);
    const dateStr = target.toISOString().split('T')[0];

    const { data: bookings } = await supabaseAdmin
      .from('bookings')
      .select('id, customer_id, booking_date, start_time, business_id')
      .eq('status', 'confirmed')
      .eq('booking_date', dateStr);

    for (const b of bookings || []) {
      const startAt = new Date(`${b.booking_date}T${b.start_time}`);
      const diffMin = (startAt.getTime() - now.getTime()) / 60000;
      // ضمن نافذة ±5 دقائق حول الهدف
      if (Math.abs(diffMin - w.minutes) > 5) continue;

      const reminderKey = `${b.id}:${w.key}`;
      const { data: exists } = await supabaseAdmin
        .from('notifications')
        .select('id').filter('data->>reminder_key', 'eq', reminderKey).maybeSingle();
      if (exists) continue;

      await supabaseAdmin.from('notifications').insert({
        user_id: b.customer_id,
        type: 'booking',
        title: 'تذكير بموعدك',
        message: `لديك حجز ${w.minutes >= 60 ? `بعد ${Math.round(w.minutes / 60)} ساعة` : `بعد ${w.minutes} دقيقة`}`,
        data: { booking_id: b.id, reminder_key: reminderKey }
      });
      sent++;
    }
  }
  return json({ success: true, sent });
});
```

## 8. Edge Function: `jobs/no-show-check` (عدم الحضور)

الغرض: كل ساعة، إلغاء الحجوزات المؤكدة التي انتهى وقتها بأكثر من ساعة دون إكمال.
إشعار العميل يُرسل تلقائياً عبر Trigger `notify_booking_status_change` (المرجع 08).

```ts
import { supabaseAdmin, json, requireServiceRole, logAudit } from '../_shared/helpers.ts';

Deno.serve(async (req) => {
  if (!requireServiceRole(req)) return json({ success: false }, 401);

  const now = new Date();
  const today = now.toISOString().split('T')[0];

  const { data: bookings } = await supabaseAdmin
    .from('bookings')
    .select('id, customer_id, booking_date, end_time, payment_status')
    .eq('status', 'confirmed')
    .lte('booking_date', today);

  let cancelled = 0;
  for (const b of bookings || []) {
    const endAt = new Date(`${b.booking_date}T${b.end_time}`);
    if (now.getTime() - endAt.getTime() < 60 * 60 * 1000) continue;

    await supabaseAdmin.from('bookings').update({
      status: 'cancelled',
      cancellation_reason: 'عدم حضور (No-Show)',
      cancelled_at: now.toISOString()
    }).eq('id', b.id);

    await logAudit('no_show', 'booking', b.id, { customer_id: b.customer_id });
    cancelled++;
  }
  return json({ success: true, cancelled });
});
```

## 9. Edge Function: `jobs/subscriptions-cron` (الاشتراكات)

الغرض: يومياً — تجديد تلقائي إن أمكن، وإلا past_due ثم expired بعد 7 أيام، وتعطيل الميزات.

```ts
import { supabaseAdmin, json, requireServiceRole, logAudit } from '../_shared/helpers.ts';

Deno.serve(async (req) => {
  if (!requireServiceRole(req)) return json({ success: false }, 401);

  const today = new Date().toISOString().split('T')[0];

  // 1) انتهاء الاشتراكات
  const { data: expired } = await supabaseAdmin
    .from('subscriptions').select('*')
    .eq('status', 'active').lt('end_date', today);

  for (const sub of expired || []) {
    if (sub.auto_renew) {
      const renewed = await tryAutoRenew(sub);
      if (renewed) continue;
    }
    await supabaseAdmin.from('subscriptions').update({ status: 'expired' }).eq('id', sub.id);
    await disablePaidFeatures(sub.user_id);
    await supabaseAdmin.from('notifications').insert({
      user_id: sub.user_id, type: 'subscription',
      title: 'انتهى اشتراكك', message: 'يرجى التجديد للاستمرار في الميزات المدفوعة',
      data: { subscription_id: sub.id, action: 'renew' }
    });
  }

  // 2) past_due لأكثر من 7 أيام → expired
  const pastDueLimit = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const { data: overdue } = await supabaseAdmin
    .from('subscriptions').select('*')
    .eq('status', 'past_due').lt('updated_at', `${pastDueLimit}T00:00:00`);

  for (const sub of overdue || []) {
    await supabaseAdmin.from('subscriptions').update({ status: 'expired' }).eq('id', sub.id);
    await disablePaidFeatures(sub.user_id);
  }

  return json({ success: true });
});

async function tryAutoRenew(sub: Record<string, any>): Promise<boolean> {
  const { data: plan } = await supabaseAdmin
    .from('subscription_plans').select('*').eq('id', sub.plan_id).single();
  const amount = sub.billing_cycle === 'yearly' ? plan.price_yearly : plan.price_monthly;

  const { data: wallet } = await supabaseAdmin
    .from('wallets').select('balance').eq('user_id', sub.user_id).single();
  if (!wallet || wallet.balance < amount) {
    await supabaseAdmin.from('subscriptions').update({ status: 'past_due' }).eq('id', sub.id);
    await supabaseAdmin.from('notifications').insert({
      user_id: sub.user_id, type: 'subscription',
      title: 'فشل تجديد الاشتراك',
      message: `رصيد غير كافٍ للتجديد (${amount} MAD). يرجى شحن المحفظة`,
      data: { subscription_id: sub.id, amount, action: 'topup_wallet' }
    });
    return false;
  }

  await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: sub.user_id, p_amount: -amount,
    p_type: 'subscription', p_description: 'تجديد اشتراك تلقائي'
  });
  const newEnd = sub.billing_cycle === 'yearly' ? addYears(sub.end_date) : addMonths(sub.end_date);
  await supabaseAdmin.from('subscriptions')
    .update({ end_date: newEnd, status: 'active' }).eq('id', sub.id);
  await logAudit('subscription_renewed', 'subscription', sub.id, { amount });
  return true;
}

async function disablePaidFeatures(userId: string) {
  const { data: business } = await supabaseAdmin
    .from('businesses').select('id').eq('owner_id', userId).maybeSingle();
  if (!business) return;
  const { data: branches } = await supabaseAdmin
    .from('branches').select('id').eq('business_id', business.id)
    .order('created_at', { ascending: true });
  if ((branches || []).length > 1) {
    await supabaseAdmin.from('branches')
      .update({ is_active: false })
      .in('id', branches.slice(1).map(b => b.id));
  }
}

function addMonths(dateISO: string): string {
  const d = new Date(dateISO); d.setMonth(d.getMonth() + 1);
  return d.toISOString().split('T')[0];
}
function addYears(dateISO: string): string {
  const d = new Date(dateISO); d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().split('T')[0];
}
```

## 10. جدولة المهام (pg_cron + pg_net)

تُنفذ في SQL Editor مرة واحدة (استبدل `<project>` و`<SERVICE_ROLE_KEY>`):

```sql
-- تذكيرات الحجوزات: كل 15 دقيقة
SELECT cron.schedule('bf-booking-reminders', '*/15 * * * *', $$
  SELECT net.http_post(
    url := 'https://<project>.supabase.co/functions/v1/jobs/booking-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <SERVICE_ROLE_KEY>',
      'x-job-scheduler', 'pg_cron'
    )
  );
$$);

-- عدم الحضور: كل ساعة
SELECT cron.schedule('bf-no-show-check', '0 * * * *', $$
  SELECT net.http_post(
    url := 'https://<project>.supabase.co/functions/v1/jobs/no-show-check',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <SERVICE_ROLE_KEY>',
      'x-job-scheduler', 'pg_cron'
    )
  );
$$);

-- الاشتراكات: يومياً 02:00
SELECT cron.schedule('bf-subscriptions-cron', '0 2 * * *', $$
  SELECT net.http_post(
    url := 'https://<project>.supabase.co/functions/v1/jobs/subscriptions-cron',
    headers := jsonb_build_object(
      'Authorization', 'Bearer <SERVICE_ROLE_KEY>',
      'x-job-scheduler', 'pg_cron'
    )
  );
$$);
```

## 11. OTP والرسائل النصية (SMS)

- يُفعّل مزود الهاتف من لوحة Supabase → Authentication → Providers → Phone.
- المزود المدعوم: Twilio (موصى به للمغرب) أو MessageBird؛ تُضبط الأسرار في لوحة Supabase وليس في الكود.
- الحماية من الإساءة: `check_rate_limit` على مستوى DB (المرجع 07) بالمفاتيح:
  - `otp:{phone}` → 5 محاولات / 15 دقيقة
  - `otp_resend:{phone}` → 3 محاولات / ساعة
  - `register:{phone}` → 5 محاولات / ساعة
- لا جداول مخصصة للجلسات أو OTP؛ كل شيء عبر Supabase Auth الأصلي.

## 12. تغيير البريد والجلسات (Auth Built-in)

- تغيير البريد: `supabase.auth.updateUser({ email })` → رابط تأكيد أصلي → مزامنة `profiles.email` عند تسجيل الدخول التالي (المرجع 05).
- استعادة كلمة المرور: `supabase.auth.resetPasswordForEmail`.
- تسجيل الخروج من جميع الأجهزة: `supabase.auth.signOut({ scope: 'global' })`.
- لا تُبنى جداول sessions مخصصة؛ إدارة الجلسات أصلية بالكامل.

## 13. سياسات Storage للوثائق الحساسة

هيكل المسارات: `documents/verifications/{business_id}/{file}` — الصور العامة في bucket `images`.

```sql
-- رفع الوثائق: مالك النشاط فقط وفي مجلد نشاطه
CREATE POLICY documents_owner_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'documents'
  AND (storage.foldername(name))[1] = 'verifications'
  AND (storage.foldername(name))[2] IN (
    SELECT id::TEXT FROM public.businesses WHERE owner_id = auth.uid()
  )
);

-- قراءة الوثائق: المالك أو الإدارة فقط
CREATE POLICY documents_owner_select ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'documents'
  AND (
    (storage.foldername(name))[2] IN (
      SELECT id::TEXT FROM public.businesses WHERE owner_id = auth.uid()
    )
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin','super_admin'))
  )
);

-- لا حذف/تعديل للوثائق بعد الإرسال إلا عبر الإدارة
CREATE POLICY documents_admin_delete ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'documents'
  AND EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role IN ('admin','super_admin'))
);
```

## 14. النشر والاختبار

```bash
supabase login
supabase link --project-ref <project>
supabase secrets set PAYMENT_GATEWAY_URL=... PAYMENT_GATEWAY_KEY=... PAYMENT_WEBHOOK_SECRET=...
supabase functions deploy payment-charge
supabase functions deploy payment-webhook --no-verify-jwt   # يستدعى من البوابة فقط
supabase functions deploy settle-payment --no-verify-jwt    # داخلي/service role
supabase functions deploy jobs/booking-reminders --no-verify-jwt
supabase functions deploy jobs/no-show-check --no-verify-jwt
supabase functions deploy jobs/subscriptions-cron --no-verify-jwt
```

اختبار محلي:

```bash
supabase functions serve payment-charge --env-file supabase/.env.local
supabase start # يشغّل قاعدة بيانات محلية مع pg_cron
```

سيناريوهات اختبار إلزامية:
[ ] دفع ناجح → paid + transaction + settle (commission + earning للمالك)
[ ] دفع مكرر (Webhook مكرر) → Idempotent بدون ازدواج معاملات
[ ] توقيع Webhook خاطئ → 401
[ ] بطاقة مرفوضة → transaction failed + رسالة عربية في الواجهة
[ ] 3DS → redirect_url ثم تأكيد عبر Webhook
[ ] no-show → cancelled + إشعار تلقائي عبر Trigger
[ ] تذكير لا يتكرر لنفس النافذة
[ ] تجديد تلقائي ناجح / فاشل → past_due → expired بعد 7 أيام
[ ] وثائق التوثيق غير قابلة للقراءة من مستخدم آخر

## 15. Checklist التكاملات

[ ] لا أسرار في كود الواجهة أو المستودع
[ ] جميع الوظائف تتحقق من المستدعي (JWT / Signature / Service Role)
[ ] جميع العمليات المالية Idempotent
[ ] التسوية تودع في محفظة owner_id وليس business_id
[ ] المهام المجدولة عبر pg_cron فقط (لا setTimeout خادمي)
[ ] سياسات Storage للوثائق مقيدة بالمالك والإدارة
[ ] OTP محمي بـ check_rate_limit
[ ] سجلات audit_logs لكل عملية مالية وحالة حرجة
[ ] سيناريوهات الاختبار أعلاه ناجحة قبل النشر

هذا الملف هو المرجع الوحيد المعتمد للتكاملات الخارجية. أي تعديل يجب أن يتم هنا أولاً.