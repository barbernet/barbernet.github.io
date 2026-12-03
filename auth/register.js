/**
BarberFlow Pro - صفحة إنشاء حساب جديد
المسار: auth/register.js
*/
import { supabase } from "../config/supabase-init.js";
import { showNotification } from "../shared/utils/notifications.js";
import { resolvePath } from "../shared/utils/paths.js";
import { sanitizeText, sanitizeEmail } from "../middleware/validation/index.js";

// ============================================
// 1. نظام الحماية المدمج
// ============================================
const safetyTimer = setTimeout(() => {
    console.warn("⚠️ Safety Timer Triggered: Revealing register page.");
    const loader = document.getElementById('pageLoader');
    if (loader) {
        loader.classList.add('hidden');
        setTimeout(() => loader.remove(), 400);
    }
}, 5000);

// ✅ الأدوار المسموحة فقط
const VALID_ROLES = ['customer', 'salon', 'store'];

// التحقق من حالة المستخدم
const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
    clearTimeout(safetyTimer);
    
    if (session?.user) {
        try {
            // ✅ الخطوة 1: التحقق من تفعيل البريد أولاً
            if (!session.user.email_confirmed_at) {
                console.log("⏳ User registered but email not confirmed yet");
                showNotification("يرجى تفعيل بريدك الإلكتروني للمتابعة", "info");
                const loader = document.getElementById('pageLoader');
                if (loader) {
                    loader.innerHTML = `<div class="loader-logo"><i class="fas fa-cut"></i><span>BarberFlow Pro</span></div><div class="loader-spinner"></div><div class="loader-text">جاري توجيهك لتفعيل البريد...</div>`;
                    loader.classList.remove('hidden');
                }
                setTimeout(() => window.location.replace(resolvePath('VERIFY_EMAIL')), 1500);
                return;
            }
            
            // ✅ الخطوة 2: البريد مفعل - نتحقق من profile
            const { data: profile, error } = await supabase
                .from('profiles')
                .select('role, onboarding_status')
                .eq('id', session.user.id)
                .single();
            
            if (!error && profile && profile.role && VALID_ROLES.includes(profile.role)) {
                // ✅ profile موجود + role صالح → توجيه حسب الدور
                const routes = {
                    'salon': resolvePath('PROFILE_SALON'),
                    'store': resolvePath('PROFILE_STORE'),
                    'customer': resolvePath('PROFILE_CUSTOMER')
                };
                const targetRoute = routes[profile.role] || resolvePath('WELCOME');
                
                showNotification("أنت مسجل دخولك بالفعل، جاري توجيهك...", "info");
                const loader = document.getElementById('pageLoader');
                if (loader) {
                    loader.innerHTML = `<div class="loader-logo"><i class="fas fa-cut"></i><span>BarberFlow Pro</span></div><div class="loader-spinner"></div><div class="loader-text">جاري توجيهك...</div>`;
                    loader.classList.remove('hidden');
                }
                setTimeout(() => window.location.replace(targetRoute), 1500);
                return;
            } else if (!error && profile) {
                // ⚠️ profile موجود لكن role غير صالح - نوجهه لـ welcome لمعالجة الخطأ
                console.warn("Profile exists but role is invalid:", profile.role);
                setTimeout(() => window.location.replace(resolvePath('WELCOME')), 1500);
                return;
            } else {
                // ⚠️ profile غير موجود (race condition) - نوجهه لـ welcome
                console.warn("Profile not found, redirecting to welcome");
                setTimeout(() => window.location.replace(resolvePath('WELCOME')), 1500);
                return;
            }
        } catch (error) {
            console.error("Error checking user status:", error);
            // في حالة الخطأ، نوجهه لـ welcome كإجراء احتياطي
            setTimeout(() => window.location.replace(resolvePath('WELCOME')), 1500);
            return;
        }
    }
    
    // إظهار الصفحة للمستخدمين غير المسجلين
    const loader = document.getElementById('pageLoader');
    if (loader) {
        loader.classList.add('hidden');
        setTimeout(() => loader.remove(), 400);
    }
    initializeRegisterPage();
});

// ============================================
// 2. تهيئة واجهة التسجيل
// ============================================
function initializeRegisterPage() {
    const registerForm = document.getElementById('registerForm');
    const submitBtn = document.getElementById('submitBtn');
    const fullNameInput = document.getElementById('fullName');
    const emailInput = document.getElementById('email');
    const passwordInput = document.getElementById('password');
    const confirmPasswordInput = document.getElementById('confirmPassword');
    const matchIndicator = document.getElementById('matchIndicator');
    const backToHomeBtn = document.getElementById('backToHomeBtn');
    const googleBtn = document.getElementById('googleBtn');
    
    // ✅ متغير لمنع النقر المزدوج
    let isSubmitting = false;
    
    // التحقق من تطابق كلمات المرور
    function checkPasswordMatch() {
        const pass = passwordInput.value;
        const confirmPass = confirmPasswordInput.value;
        
        if (confirmPass === '') {
            matchIndicator.textContent = '';
            matchIndicator.className = 'match-indicator';
            return false;
        }
        
        if (pass === confirmPass) {
            matchIndicator.innerHTML = '<i class="fas fa-check-circle"></i> كلمتا المرور متطابقتان';
            matchIndicator.className = 'match-indicator match';
            return true;
        } else {
            matchIndicator.innerHTML = '<i class="fas fa-times-circle"></i> كلمتا المرور غير متطابقتين';
            matchIndicator.className = 'match-indicator no-match';
            return false;
        }
    }
    
    passwordInput.addEventListener('input', checkPasswordMatch);
    confirmPasswordInput.addEventListener('input', checkPasswordMatch);
    
    // ✅ إصلاح زر إظهار/إخفاء كلمة المرور
    document.querySelectorAll('.toggle-password').forEach(btn => {
        btn.addEventListener('click', () => {
            const wrapper = btn.closest('.password-wrapper');
            const input = wrapper ? wrapper.querySelector('input') : null;
            const icon = btn.querySelector('i');
            
            if (input && icon) {
                if (input.type === 'password') {
                    input.type = 'text';
                    icon.classList.remove('fa-eye');
                    icon.classList.add('fa-eye-slash');
                } else {
                    input.type = 'password';
                    icon.classList.remove('fa-eye-slash');
                    icon.classList.add('fa-eye');
                }
            }
        });
    });
    
    if (registerForm) {
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            // ✅ حماية من النقر المزدوج
            if (isSubmitting) {
                showNotification("جاري معالجة طلبك، يرجى الانتظار...", "warning");
                return;
            }
            
            const fullName = sanitizeText(fullNameInput.value.trim());
            const email = sanitizeEmail(emailInput.value.trim());
            const password = passwordInput.value;
            
            // ✅ التحقق من اختيار الدور
            const roleInput = document.querySelector('input[name="role"]:checked');
            if (!roleInput) {
                return showNotification("يرجى اختيار نوع الحساب (زبون، صالون، أو متجر)", "error");
            }
            const selectedRole = roleInput.value;
            
            // ✅ التحقق من صلاحية الدور
            if (!VALID_ROLES.includes(selectedRole)) {
                return showNotification("نوع الحساب المختار غير صالح", "error");
            }
            
            if (!fullName || fullName.length < 3) {
                return showNotification("يرجى إدخال اسم صحيح (3 أحرف على الأقل)", "error");
            }
            
            if (!email) {
                return showNotification("صيغة البريد الإلكتروني غير صحيحة", "error");
            }
            
            if (!checkPasswordMatch()) {
                return showNotification("كلمتا المرور غير متطابقتين", "error");
            }
            
            if (password.length < 6) {
                return showNotification("كلمة المرور يجب أن تكون 6 أحرف على الأقل", "error");
            }
            
            // ✅ تفعيل حالة الإرسال
            isSubmitting = true;
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> جاري إنشاء الحساب...';
            
            try {
                // ✅ تسجيل الدخول بالبريد فقط حالياً
                const { data, error } = await supabase.auth.signUp({
                    email: email,
                    password: password,
                    options: {
                        data: {
                            full_name: fullName,
                            role: selectedRole
                        },
                        // ✅ تحديد صفحة العودة بعد تفعيل البريد
                        emailRedirectTo: window.location.origin + resolvePath('WELCOME')
                    }
                });
                
                if (error) throw error;
                
                // ✅ التوجيه المباشر لصفحة الانتظار بدلاً من LOGIN
                showNotification("تم إنشاء الحساب بنجاح! يرجى تفعيل بريدك الإلكتروني", "success");
                setTimeout(() => {
                    window.location.href = resolvePath('VERIFY_EMAIL');
                }, 1500);
                
            } catch (error) {
                console.error("Registration error:", error);
                
                let msg = "فشل إنشاء الحساب، يرجى المحاولة مرة أخرى.";
                
                if (error.message.includes("invalid_email")) {
                    msg = "صيغة البريد الإلكتروني غير صحيحة";
                } else if (error.code === "User already registered" || error.message.includes("already registered")) {
                    msg = "هذا البريد الإلكتروني مستخدم مسبقاً";
                } else if (error.message.includes("password")) {
                    msg = "كلمة المرور ضعيفة جداً، يرجى استخدام كلمة مرور أقوى";
                }
                
                showNotification(msg, "error");
                
                // ✅ إعادة تفعيل الزر بعد الخطأ
                isSubmitting = false;
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<span>إنشاء الحساب</span><i class="fas fa-arrow-left"></i>';
            }
        });
    }
    
    if (googleBtn) {
        googleBtn.onclick = () => {
            showNotification("التسجيل عبر Google قيد التطوير حالياً، يرجى استخدام البريد الإلكتروني.", "warning");
        };
    }
    
    if (backToHomeBtn) {
        backToHomeBtn.onclick = () => window.location.href = resolvePath('INDEX');
    }
}