import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" }
});

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, message: "Method not allowed" }, 405);

  try {
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ success: false, message: "กรุณาเข้าสู่ระบบก่อนดึงรายชื่อ" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const guildId = Deno.env.get("DISCORD_GUILD_ID") || "";
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !guildId) {
      return json({ success: false, message: "ระบบดึงรายชื่อยังตั้งค่าไม่ครบ" }, 503);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) {
      return json({ success: false, message: "Session ไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่" }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: member, error: memberError } = await admin.from("guild_members")
      .select("user_id,role,active")
      .eq("user_id", authData.user.id)
      .maybeSingle();

    if (memberError || !member || member.active !== true) {
      return json({ success: false, message: "ต้องเป็นสมาชิกกิลด์ที่ยัง active เท่านั้น" }, 403);
    }
    const role = String(member.role || "").toLowerCase();
    if (!["developer", "leader", "management"].includes(role)) {
      return json({ success: false, message: "เฉพาะทีมงานที่มีสิทธิ์จัดการ Duck Race เท่านั้นที่ดึงรายชื่อได้" }, 403);
    }

    const { data: registration, error: registrationError } = await admin
      .from("duck_race_registration_sessions")
      .select("id,closed_at,created_at")
      .eq("guild_id", guildId)
      .eq("status", "closed")
      .not("closed_at", "is", null)
      .order("closed_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (registrationError) throw registrationError;
    if (!registration) {
      return json({ success: false, message: "ยังไม่พบรอบ Duck Race ที่ปิดรับสมัครแล้ว กรุณาใช้ /duckrace close ก่อน" }, 404);
    }

    const { data: entries, error: entriesError, count } = await admin
      .from("duck_race_registration_entries")
      .select("discord_user_id,display_name,queue_number,joined_at", { count: "exact" })
      .eq("session_id", registration.id)
      .eq("status", "joined")
      .is("withdrawn_at", null)
      .order("queue_number", { ascending: true })
      .order("joined_at", { ascending: true })
      .limit(120);

    if (entriesError) throw entriesError;
    const normalizedEntries = (entries || [])
      .map((entry: any) => ({
        display_name: String(entry.display_name || "").replace(/[\r\n\t]/g, " ").trim().slice(0, 32),
        discord_user_id: /^\\d{17,20}$/.test(String(entry.discord_user_id || "")) ? String(entry.discord_user_id) : null
      }))
      .filter((entry: any) => entry.display_name.length > 0);
    const names = normalizedEntries.map((entry: any) => entry.display_name);

    if (names.length < 2) {
      return json({ success: false, message: "รอบที่ปิดรับสมัครมีรายชื่อไม่เพียงพอสำหรับเริ่มแข่ง (ต้องมีอย่างน้อย 2 คน)" }, 409);
    }

    return json({
      success: true,
      names,
      entries: normalizedEntries,
      imported_count: names.length,
      total_count: count ?? names.length,
      truncated: (count ?? names.length) > names.length,
      closed_at: registration.closed_at
    });
  } catch (error) {
    console.error("Duck Race registration import error:", error);
    return json({ success: false, message: "ดึงรายชื่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" }, 500);
  }
});