// =====================================================================
// Edge Function: jobs/booking-reminders
// الغرض: إرسال تذكيرات قبل 24 ساعة / ساعة / 15 دقيقة من موعد الحجز
// تُستدعى عبر pg_cron كل 15 دقيقة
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
// نوافذ التذكير المعتمدة
// =====================================================================
const REMINDER_WINDOWS = [
  { key: 'rem_24h', minutes: 24 * 60, label: '24 ساعة' },
  { key: 'rem_1h', minutes: 60, label: 'ساعة' },
  { key: 'rem_15m', minutes: 15, label: '15 دقيقة' }
];

// =====================================================================
// Main Handler
// =====================================================================
Deno.serve(async (req) => {
  const cors = handleCors(req);
  if (cors) return cors;
  
  if (req.method !== 'POST') {
    return json({ success: false }, 405, corsHeaders());
  }
  
  // التحقق من أن الاستدعاء من pg_cron أو service role
  if (!requireServiceRole(req)) {
    return json({ success: false, code: 'unauthorized' }, 401, corsHeaders());
  }
  
  try {
    const now = new Date();
    let sentCount = 0;
    
    for (const window of REMINDER_WINDOWS) {
      // حساب التاريخ المستهدف
      const targetTime = new Date(now.getTime() + window.minutes * 60000);
      const targetDate = targetTime.toISOString().split('T')[0];
      
      // جلب الحجوزات المؤكدة في هذا التاريخ
      const { data: bookings, error } = await supabaseAdmin
        .from('bookings')
        .select(`
          id, customer_id, booking_date, start_time, total_price,
          business:businesses(name),
          service:services(name, duration_min),
          staff:staff(full_name)
        `)
        .eq('status', 'confirmed')
        .eq('payment_status', 'paid')
        .eq('booking_date', targetDate)
        .eq('reminder_sent', false);
      
      if (error) {
        console.error(`[Reminders] Error fetching bookings for ${window.key}:`, error);
        continue;
      }
      
      if (!bookings || bookings.length === 0) continue;
      
      for (const booking of bookings) {
        // حساب الفرق بالدقائق بين الآن ووقت الحجز
        const bookingDateTime = new Date(`${booking.booking_date}T${booking.start_time}`);
        const diffMinutes = (bookingDateTime.getTime() - now.getTime()) / 60000;
        
        // التحقق من أن الحجز ضمن النافذة الزمنية (±5 دقائق)
        if (Math.abs(diffMinutes - window.minutes) > 5) continue;
        
        // Idempotency: التحقق من عدم إرسال التذكير مسبقاً
        const reminderKey = `${booking.id}:${window.key}`;
        const { data: exists } = await supabaseAdmin
          .from('notifications')
          .select('id')
          .filter('data->>reminder_key', 'eq', reminderKey)
          .maybeSingle();
        
        if (exists) continue;
        
        // بناء رسالة التذكير
        const businessName = booking.business?.name || 'الصالون';
        const serviceName = booking.service?.name || 'الخدمة';
        const staffName = booking.staff?.full_name || '';
        const timeStr = booking.start_time;
        
        const title = `تذكير بموعدك - ${window.label}`;
        const message = `لديك حجز ${window.label} في ${businessName} - ${serviceName} الساعة ${timeStr}${staffName ? ` مع ${staffName}` : ''}`;
        
        // إرسال الإشعار
        const { error: notifError } = await supabaseAdmin
          .from('notifications')
          .insert({
            user_id: booking.customer_id,
            type: 'booking',
            title,
            message,
            data: {
              booking_id: booking.id,
              reminder_key: reminderKey,
              business_name: businessName,
              service_name: serviceName,
              staff_name: staffName,
              booking_date: booking.booking_date,
              start_time: booking.start_time,
              window: window.key
            }
          });
        
        if (notifError) {
          console.error(`[Reminders] Failed to send notification for booking ${booking.id}:`, notifError);
          continue;
        }
        
        // تحديث reminder_sent فقط بعد آخر نافذة (15 دقيقة)
        if (window.key === 'rem_15m') {
          await supabaseAdmin
            .from('bookings')
            .update({ reminder_sent: true })
            .eq('id', booking.id);
        }
        
        sentCount++;
        console.log(`[Reminders] Sent ${window.key} reminder for booking ${booking.id}`);
      }
    }
    
    await logAudit('booking_reminders_sent', 'system', null, {
      sent_count: sentCount,
      timestamp: now.toISOString()
    });
    
    return json({ success: true, sent: sentCount }, 200, corsHeaders());
    
  } catch (error) {
    console.error('[booking-reminders] Error:', error);
    await logAudit('booking_reminders_error', 'system', null, {
      error: error.message
    });
    return json({ success: false, code: 'internal_error' }, 500, corsHeaders());
  }
});