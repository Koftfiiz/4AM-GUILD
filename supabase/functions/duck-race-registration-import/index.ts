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

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "");

    if (action === "resolve_manual_names") {
      const requestedNames = Array.isArray(body.names)
        ? body.names.slice(0, 80).map((value: unknown) => String(value || "").replace(/[\r\n\t]/g, " ").trim().slice(0, 80))
        : [];

      if (requestedNames.length < 2 || requestedNames.some((name: string) => !name)) {
        return json({ success: false, message: "กรุณาระบุรายชื่อสมาชิกอย่างน้อย 2 คน" }, 400);
      }

      const [guildResult, discordResult, manualResult, affiliationResult] = await Promise.all([
        admin.from("guild_members")
          .select("user_id,character_name,nickname,discord_name,active")
          .eq("active", true),
        admin.from("discord_accounts")
          .select("user_id,discord_user_id,discord_username,discord_global_name,verified,guild_member_verified,discord_connection_status")
          .eq("verified", true)
          .eq("guild_member_verified", true),
        admin.from("guild_manual_members")
          .select("id,character_name,nickname,discord_name,discord_user_id,discord_username,discord_global_name,discord_server_nickname,linked_user_id,active")
          .eq("active", true),
        admin.from("guild_member_affiliations")
          .select("user_id,manual_member_id,guilds!inner(code)")
          .is("ended_at", null)
          .eq("guilds.code", "4AM")
      ]);

      if (guildResult.error) throw guildResult.error;
      if (discordResult.error) throw discordResult.error;
      if (manualResult.error) throw manualResult.error;
      if (affiliationResult.error) throw affiliationResult.error;

      const activeUserIds = new Set((affiliationResult.data || []).map((row: any) => String(row.user_id || "")).filter(Boolean));
      const activeManualIds = new Set((affiliationResult.data || []).map((row: any) => String(row.manual_member_id || "")).filter(Boolean));
      const discordByUser = new Map<string, string>();
      const aliasesByName = new Map<string, Set<string>>();
      const addAliases = (values: unknown[], discordId: string) => {
        if (!/^\d{17,20}$/.test(discordId)) return;
        for (const value of values) {
          const key = String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
          if (!key) continue;
          if (!aliasesByName.has(key)) aliasesByName.set(key, new Set<string>());
          aliasesByName.get(key)!.add(discordId);
        }
      };

      for (const account of (discordResult.data || []) as any[]) {
        const userId = String(account.user_id || "");
        const id = String(account.discord_user_id || "");
        if (activeUserIds.has(userId) && /^\d{17,20}$/.test(id) && account.discord_connection_status !== "disconnected") {
          discordByUser.set(userId, id);
          addAliases([account.discord_username, account.discord_global_name], id);
        }
      }

      for (const row of (guildResult.data || []) as any[]) {
        const discordId = discordByUser.get(String(row.user_id)) || "";
        if (activeUserIds.has(String(row.user_id))) {
          addAliases([row.character_name, row.nickname, row.discord_name], discordId);
        }
      }
      for (const row of (manualResult.data || []) as any[]) {
        if (!activeManualIds.has(String(row.id))) continue;
        const discordId = String(row.discord_user_id || "") || discordByUser.get(String(row.linked_user_id || "")) || "";
        addAliases([
          row.character_name, row.nickname, row.discord_name,
          row.discord_username, row.discord_global_name, row.discord_server_nickname
        ], discordId);
      }

      const entries = requestedNames.map((display_name: string) => {
        const key = display_name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
        const matches = aliasesByName.get(key);
        const ids = matches ? [...matches] : [];
        return {
          display_name,
          discord_user_id: ids.length === 1 ? ids[0] : null,
          match_status: ids.length === 1 ? "matched" : ids.length > 1 ? "ambiguous" : "not_found"
        };
      });

      return json({
        success: true,
        entries,
        matched_count: entries.filter((entry: any) => entry.match_status === "matched").length,
        unresolved_count: entries.filter((entry: any) => entry.match_status !== "matched").length
      });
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
        discord_user_id: /^\d{17,20}$/.test(String(entry.discord_user_id || "")) ? String(entry.discord_user_id) : null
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