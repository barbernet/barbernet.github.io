/**
BarberFlow Pro - صفحة تأكيد البريد الإلكتروني
المسار: auth/verify-email.js
*/
import { supabase } from "../config/supabase-init.js";
import { showNotification } from "../shared/utils/notifications.js";
import { resolvePath } from "../shared/utils/paths.js";

// ============================================
// 1. نظام الحماية المدمج
// ============================================
const safetyTimer = setTimeout(() => {
    console.warn("⚠️ Safety Timer Triggered: Revealing verify page.");
    const loader = document.getElementById('pageLoader');
    if (loader) {
        loader.classList.add('hidden');
        setTimeout(() => loader.remove(), 400);
    }
}, 5000);

// ✅ متغير لتخزين الـ polling interval
let pollingInterval = null;

// التحقق من حالة المستخدم وتوجيهه إذا كان مفعلاً
const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
    clearTimeout(safetyTimer);
    
    // ✅ الحارس: إذا كان مسجلاً وبريده مفعل، وجهه للترحيب فوراً
    if (session?.user?.email_confirmed_at) {
        stopPolling(); // إيقاف المراقبة النشطة
        redirectToWelcome();
        return;
    }
    
    // ✅ إذا لم يكن هناك session أصلاً، توجيه لـ LOGIN
    if (!session?.user) {
        stopPolling();
        showNotification("يرجى تسجيل الدخول أولاً", "warning");
        setTimeout(() => window.location.replace(resolvePath('LOGIN')), 1500);
        return;
    }
    
    // إظهار الصفحة للمستخدمين الذين لم يفعلوا بريدهم بعد
    const loader = document.getElementById('pageLoader');
    if (loader) {
        loader.classList.add('hidden');
        setTimeout(() => loader.remove(), 400);
    }
    initializeVerifyPage();
});

// ============================================
// 2. دوال المراقبة النشطة (Polling)
// ============================================

/**
 * التحقق من حالة تفعيل البريد
 * تُستدعى كل 3 ثوانٍ لاكتشاف التفعيل من tab آخر
 */
async function checkEmailConfirmation() {
    try {
        const { data: { user }, error } = await supabase.auth.getUser();
        
        if (error || !user) {
            stopPolling();
            return;
        }
        
        // ✅ إذا تم تفعيل البريد، نوجه المستخدم فوراً
        if (user.email_confirmed_at) {
            console.log('✅ Email confirmed! Redirecting to welcome...');
            stopPolling();
            redirectToWelcome();
        }
    } catch (error) {
        console.error('Error checking email confirmation:', error);
    }
}

/**
 * بدء المراقبة النشطة (كل 3 ثوانٍ)
 */
function startPolling() {
    if (pollingInterval) return; // منع التكرار
    
    console.log('🔄 Starting email confirmation polling...');
    pollingInterval = setInterval(checkEmailConfirmation, 3000);
    
    // فحص فوري عند البدء
    checkEmailConfirmation();
}

/**
 * إيقاف المراقبة النشطة
 */
function stopPolling() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('⏹️ Polling stopped');
    }
}

/**
 * التوجيه لصفحة الترحيب مع تأثير بصري
 */
function redirectToWelcome() {
    const loader = document.getElementById('pageLoader');
    if (loader) {
        loader.innerHTML = `<div class="loader-logo"><i class="fas fa-cut"></i><span>BarberFlow Pro</span></div><div class="loader-spinner"></div><div class="loader-text">تم التفعيل! جاري الترحيب...</div>`;
        loader.classList.remove('hidden');
    } else {
        showNotification("تم تفعيل بريدك بنجاح! ✨", "success");
    }
    setTimeout(() => window.location.replace(resolvePath('WELCOME')), 1000);
}

// ============================================
// 3. تهيئة صفحة الانتظار
// ============================================
function initializeVerifyPage() {
    const resendBtn = document.getElementById('resendBtn');
    const emailDisplay = document.getElementById('emailDisplay');
    
    // عرض البريد الإلكتروني من الجلسة الحالية
    supabase.auth.getSession().then(({ data }) => {
        if (data.session?.user?.email) {
            emailDisplay.textContent = data.session.user.email;
        } else {
            emailDisplay.textContent = "بريدك الإلكتروني";
        }
    });
    
    // ✅ بدء المراقبة النشطة لاكتشاف التفعيل من tab آخر
    startPolling();
    
    // منطق إعادة إرسال البريد
    if (resendBtn) {
        resendBtn.addEventListener('click', async () => {
            resendBtn.disabled = true;
            resendBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> <span>جاري الإرسال...</span>';
            
            try {
                const { data: { user }, error } = await supabase.auth.getUser();
                if (error || !user) throw new Error("No active session");
                
                await supabase.auth.resend({ type: 'signup', email: user.email });
                showNotification("تم إرسال رابط التفعيل مجدداً!", "success");
                
                let seconds = 60;
                const originalText = resendBtn.innerHTML;
                const timer = setInterval(() => {
                    seconds--;
                    resendBtn.innerHTML = `<i class="fas fa-clock"></i> <span>انتظر ${seconds} ثانية</span>`;
                    if (seconds <= 0) {
                        clearInterval(timer);
                        resendBtn.disabled = false;
                        resendBtn.innerHTML = originalText;
                    }
                }, 1000);
            } catch (error) {
                console.error("Resend error:", error);
                showNotification("فشل إعادة الإرسال. تأكد من تسجيل دخولك أولاً.", "error");
                resendBtn.disabled = false;
                resendBtn.innerHTML = '<i class="fas fa-redo"></i> <span>إعادة إرسال البريد</span>';
            }
        });
    }
}

// ============================================
// 4. تنظيف عند مغادرة الصفحة
// ============================================
window.addEventListener('beforeunload', () => {
    stopPolling();
});