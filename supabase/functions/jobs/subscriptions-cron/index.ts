// =====================================================================
// Edge Function: jobs/subscriptions-cron
// الغرض: يومياً - تجديد الاشتراكات تلقائياً، تحويل past_due إلى expired بعد 7 أيام
// تُستدعى عبر pg_cron يومياً الساعة 02:00
// =====================================================================

import {
  supabaseAdmin,
  json,
  requireServiceRole,
  logAudit,
  corsHeaders,
  handleCors
} from '../../_shared/helpers.ts';

// =====================================================================
// دوال مساعدة للتاريخ
// =====================================================================
function addMonths(dateISO: string, months: number): string {
  const d = new Date(dateISO);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().split('T')[0];
}

function addYears(dateISO: string, years: number): string {
  const d = new Date(dateISO);
  d.setFullYear(d.getFullYear() + years);
  return d.toISOString().split('T')[0];
}

// =====================================================================
// محاولة التجديد التلقائي
// =====================================================================
async function tryAutoRenew(subscription: Record<string, unknown>): Promise<boolean> {
  // جلب تفاصيل الخطة
  const { data: plan, error: planError } = await supabaseAdmin
    .from('subscription_plans')
    .select('*')
    .eq('id', subscription.plan_id)
    .single();

  if (planError || !plan) {
    console.error(`[Subscriptions] Plan not found for subscription ${subscription.id}`);
    return false;
  }

  // حساب المبلغ المطلوب
  const amount = subscription.billing_cycle === 'yearly' ? plan.price_yearly : plan.price_monthly;

  // التحقق من رصيد المحفظة
  const { data: wallet, error: walletError } = await supabaseAdmin
    .from('wallets')
    .select('balance')
    .eq('user_id', subscription.user_id)
    .single();

  if (walletError || !wallet || wallet.balance < amount) {
    // رصيد غير كافٍ → تحويل إلى past_due
    await supabaseAdmin
      .from('subscriptions')
      .update({ status: 'past_due' })
      .eq('id', subscription.id);

    // إشعار المستخدم
    await supabaseAdmin
      .from('notifications')
      .insert({
        user_id: subscription.user_id,
        type: 'subscription',
        title: 'فشل تجديد الاشتراك تلقائياً',
        message: `رصيد محفظتك غير كافٍ لتجديد اشتراكك (${amount} MAD). يرجى شحن المحفظة أو التجديد يدوياً.`,
        data: {
          subscription_id: subscription.id,
          amount,
          action: 'topup_wallet'
        }
      });

    return false;
  }

  // خصم المبلغ من المحفظة
  const { error: deductError } = await supabaseAdmin.rpc('update_wallet_balance', {
    p_user_id: subscription.user_id,
    p_amount: -amount,
    p_type: 'subscription',
    p_reference_id: subscription.id,
    p_description: `تجديد اشتراك ${plan.name} - ${subscription.billing_cycle}`
  });

  if (deductError) {
    console.error(`[Subscriptions] Failed to deduct for subscription ${subscription.id}:`, deductError);
    return false;
  }

  // حساب تاريخ الانتهاء الجديد
  const currentEndDate = subscription.end_date as string;
  const newEndDate = subscription.billing_cycle === 'yearly'
    ? addYears(currentEndDate, 1)
    : addMonths(currentEndDate, 1);

  // تحديث الاشتراك
  await supabaseAdmin
    .from('subscriptions')
    .update({
      end_date: newEndDate,
      status: 'active'
    })
    .eq('id', subscription.id);

  // إشعار النجاح
  await supabaseAdmin
    .from('notifications')
    .insert({
      user_id: subscription.user_id,
      type: 'subscription',
      title: 'تم تجديد اشتراكك تلقائياً',
      message: `تم تجديد اشتراك ${plan.name} بنجاح. تاريخ الانتهاء الجديد: ${newEndDate}`,
      data: {
        subscription_id: subscription.id,
        new_end_date: newEndDate,
        amount
      }
    });

  await logAudit('subscription_renewed', 'subscription', subscription.id as string, {
    amount,
    new_end_date: newEndDate,
    billing_cycle: subscription.billing_cycle
  });

  return true;
}

// =====================================================================
// تعطيل الميزات المدفوعة
// =====================================================================
async function disablePaidFeatures(userId: string) {
  // جلب النشاط التجاري
  const { data: business } = await supabaseAdmin
    .from('businesses')
    .select('id')
    .eq('owner_id', userId)
    .maybeSingle();

  if (!business) return;

  // تعطيل الفروع الإضافية (الاحتفاظ بالفرع الرئيسي فقط)
  const { data: branches } = await supabaseAdmin
    .from('branches')
    .select('id')
    .eq('business_id', business.id)
    .eq('is_active', true)
    .order('created_at', { ascending: true });

  if (branches && branches.length > 1) {
    const branchesToDisable = branches.slice(1).map(b => b.id);
    await supabaseAdmin
      .from('branches')
      .update({ is_active: false })
      .in('id', branchesToDisable);
  }

  await logAudit('paid_features_disabled', 'business', business.id, {
    user_id: userId,
    reason: 'subscription_expired'
  });
}

// =====================================================================
// Main Handler
// =====================================================================
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;

  if (req.method !== 'POST') {
    return json({ success: false }, 405, corsHeaders());
  }

  if (!requireServiceRole(req)) {
    return json({ success: false, code: 'unauthorized' }, 401, corsHeaders());
  }

  try {
    const today = new Date().toISOString().split('T')[0];
    let expiredCount = 0;
    let renewedCount = 0;
    let overdueExpiredCount = 0;

    // ========================================
    // 1. معالجة الاشتراكات المنتهية (active → expired أو renewal)
    // ========================================
    const { data: expiredSubs, error: expiredError } = await supabaseAdmin
      .from('subscriptions')
      .select('*')
      .eq('status', 'active')
      .lt('end_date', today);

    if (expiredError) {
      console.error('[Subscriptions] Error fetching expired subscriptions:', expiredError);
    } else if (expiredSubs && expiredSubs.length > 0) {
      for (const sub of expiredSubs) {
        // محاولة التجديد التلقائي إذا كان مفعلاً
        if (sub.auto_renew) {
          const renewed = await tryAutoRenew(sub);
          if (renewed) {
            renewedCount++;
            continue;
          }
        }

        // فشل التجديد أو لم يكن مفعلاً → تحويل إلى expired
        await supabaseAdmin
          .from('subscriptions')
          .update({ status: 'expired' })
          .eq('id', sub.id);

        // تعطيل الميزات المدفوعة
        await disablePaidFeatures(sub.user_id as string);

        // إشعار المستخدم
        await supabaseAdmin
          .from('notifications')
          .insert({
            user_id: sub.user_id,
            type: 'subscription',
            title: 'انتهى اشتراكك',
            message: 'انتهى اشتراكك. يرجى التجديد للاستمرار في استخدام الميزات المدفوعة.',
            data: {
              subscription_id: sub.id,
              action: 'renew'
            }
          });

        await logAudit('subscription_expired', 'subscription', sub.id, {
          user_id: sub.user_id,
          end_date: sub.end_date
        });

        expiredCount++;
      }
    }

    // ========================================
    // 2. معالجة past_due لأكثر من 7 أيام → expired
    // ========================================
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    const { data: overdueSubs, error: overdueError } = await supabaseAdmin
      .from('subscriptions')
      .select('*')
      .eq('status', 'past_due')
      .lt('updated_at', `${sevenDaysAgo}T00:00:00`);

    if (overdueError) {
      console.error('[Subscriptions] Error fetching overdue subscriptions:', overdueError);
    } else if (overdueSubs && overdueSubs.length > 0) {
      for (const sub of overdueSubs) {
        await supabaseAdmin
          .from('subscriptions')
          .update({ status: 'expired' })
          .eq('id', sub.id);

        await disablePaidFeatures(sub.user_id as string);

        await supabaseAdmin
          .from('notifications')
          .insert({
            user_id: sub.user_id,
            type: 'subscription',
            title: 'تم إلغاء اشتراكك',
            message: 'مر 7 أيام على فشل التجديد. تم إلغاء اشتراكك. يرجى الاشتراك مجدداً.',
            data: {
              subscription_id: sub.id,
              action: 'resubscribe'
            }
          });

        await logAudit('subscription_overdue_expired', 'subscription', sub.id, {
          user_id: sub.user_id,
          past_due_since: sub.updated_at
        });

        overdueExpiredCount++;
      }
    }

    // ========================================
    // 3. تسجيل النتيجة
    // ========================================
    await logAudit('subscriptions_cron_completed', 'system', null, {
      expired_count: expiredCount,
      renewed_count: renewedCount,
      overdue_expired_count: overdueExpiredCount,
      timestamp: new Date().toISOString()
    });

    return json({
      success: true,
      expired: expiredCount,
      renewed: renewedCount,
      overdue_expired: overdueExpiredCount
    }, 200, corsHeaders());

  } catch (error) {
    console.error('[subscriptions-cron] Error:', error);
    await logAudit('subscriptions_cron_error', 'system', null, {
      error: error.message
    });
    return json({ success: false, code: 'internal_error' }, 500, corsHeaders());
  }
});