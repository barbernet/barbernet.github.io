// =====================================================================
// BarberFlow Pro - Shared Helpers for Edge Functions
// =====================================================================
// ⚠️ هذا الملف يُستورد من جميع Edge Functions
// يحتوي على: Supabase Admin Client, JSON Response, Auth Checks, Audit
// =====================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// =====================================================================
// 1. Supabase Admin Client (Service Role - يتجاوز RLS)
// =====================================================================
export const supabaseAdmin = createClient(
  Deno.env.get('SUPABASE_URL') !,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') !,
  {
    auth: { persistSession: false, autoRefreshToken: false }
  }
);

// =====================================================================
// 2. JSON Response Helper
// =====================================================================
export function json(body: unknown, status = 200, headers: Record < string, string > = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  });
}

// =====================================================================
// 3. Auth Verification
// =====================================================================

/**
 * التحقق من JWT المستخدم المستدعي للوظيفة
 * @returns المستخدم أو null
 */
export async function requireUser(req: Request) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '');
  if (!token) return null;
  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return error ? null : data.user;
  } catch {
    return null;
  }
}

/**
 * التحقق من استدعاء مهمة مجدولة (Service Role فقط)
 * يُستخدم في jobs/*
 */
export function requireServiceRole(req: Request): boolean {
  const schedulerHeader = req.headers.get('x-job-scheduler');
  if (schedulerHeader === 'pg_cron') return true;
  
  const authHeader = req.headers.get('Authorization');
  if (authHeader && authHeader.includes(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') !)) {
    return true;
  }
  return false;
}

// =====================================================================
// 4. Audit Logging (عبر service role - لا يعتمد على auth.uid)
// =====================================================================
export async function logAudit(
  action: string,
  entityType: string,
  entityId: string | null,
  changes: Record < string, unknown > ,
  userId: string | null = null
) {
  try {
    await supabaseAdmin.from('audit_logs').insert({
      user_id: userId, // NULL = نظام
      action,
      entity_type: entityType,
      entity_id: entityId,
      changes,
      ip_address: null,
      user_agent: 'Edge Function'
    });
  } catch (error) {
    console.error(`[Audit] فشل تسجيل: ${action}`, error);
  }
}

// =====================================================================
// 5. Invoke Settle (استدعاء داخلي لـ settle-payment)
// =====================================================================
export async function invokeSettle(body: Record < string, unknown > ) {
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL') !;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') !;
  
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/settle-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SERVICE_ROLE_KEY}`
      },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    console.log('[Settle] Result:', data);
    return data;
  } catch (error) {
    console.error('[Settle] Failed:', error);
    throw error;
  }
}

// =====================================================================
// 6. CORS Headers Helper
// =====================================================================
export function corsHeaders(): Record < string, string > {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

// =====================================================================
// 7. Handle CORS Preflight
// =====================================================================
export function handleCors(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  return null;
}