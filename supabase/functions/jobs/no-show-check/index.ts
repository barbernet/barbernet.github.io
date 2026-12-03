// =====================================================================
// Edge Function: jobs/no-show-check
// الغرض: إلغاء الحجوزات المؤكدة التي انتهى وقتها بأكثر من ساعة دون إكمال
// تُستدعى عبر pg_cron كل ساعة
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
    const now = new Date();
    const today = now.toISOString().split('T')[0];
    let cancelledCount = 0;
    
    // جلب الحجوزات المؤكدة التي انتهت منذ أكثر من ساعة
    const { data: bookings, error } = await supabaseAdmin
      .from('bookings')
      .select(`
        id, customer_id, booking_date, end_time, total_price, payment_status,
        business:businesses(name, owner_id)
      `)
      .eq('status', 'confirmed')
      .lte('booking_date', today);
    
    if (error) {
      console.error('[No-Show] Error fetching bookings:', error);
      return json({ success: false, code: 'fetch_error' }, 500, corsHeaders());
    }
    
    if (!bookings || bookings.length === 0) {
      return json({ success: true, cancelled: 0 }, 200, corsHeaders());
    }
    
    for (const booking of bookings) {
      // حساب وقت انتهاء الحجز
      const endDateTime = new Date(`${booking.booking_date}T${booking.end_time}`);
      const hoursSinceEnd = (now.getTime() - endDateTime.getTime()) / (1000 * 60 * 60);
      
      // تجاوز الحجز ساعة كاملة من وقت الانتهاء
      if (hoursSinceEnd < 1) continue;
      
      // تحديث حالة الحجز إلى ملغي
      const { error: updateError } = await supabaseAdmin
        .from('bookings')
        .update({
          status: 'cancelled',
          cancellation_reason: 'عدم حضور (No-Show)',
          cancelled_at: now.toISOString()
        })
        .eq('id', booking.id);
      
      if (updateError) {
        console.error(`[No-Show] Failed to cancel booking ${booking.id}:`, updateError);
        continue;
      }
      
      // إرسال إشعار للعميل
      await supabaseAdmin
        .from('notifications')
        .insert({
          user_id: booking.customer_id,
          type: 'booking',
          title: 'تم إلغاء حجزك - عدم حضور',
          message: `تم إلغاء حجزك في ${booking.business?.name || 'الصالون'} بتاريخ ${booking.booking_date} بسبب عدم الحضور.`,
          data: {
            booking_id: booking.id,
            reason: 'no_show',
            business_name: booking.business?.name
          }
        });
      
      // تسجيل التدقيق
      await logAudit('no_show', 'booking', booking.id, {
        customer_id: booking.customer_id,
        business_id: booking.business?.id,
        booking_date: booking.booking_date,
        hours_since_end: hoursSinceEnd
      });
      
      cancelledCount++;
      console.log(`[No-Show] Cancelled booking ${booking.id} (No-Show)`);
    }
    
    return json({ success: true, cancelled: cancelledCount }, 200, corsHeaders());
    
  } catch (error) {
    console.error('[no-show-check] Error:', error);
    await logAudit('no_show_check_error', 'system', null, {
      error: error.message
    });
    return json({ success: false, code: 'internal_error' }, 500, corsHeaders());
  }
});