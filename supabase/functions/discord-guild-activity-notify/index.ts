// Supabase Edge Function: discord-guild-activity-notify
// Uses the Developer-managed guild_discord_integration_settings and event routes. TEST MODE is the safe default.
// Verify JWT (legacy) must be OFF; this function validates the access token.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" }
});
const plainText = (value: string) => String(value || "")
  .replace(/\[\[WAR_CONFIG:[\s\S]*?\]\]/g, "")
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/<\/(p|div|li)>/gi, "\n")
  .replace(/<[^>]*>/g, " ")
  .replace(/&nbsp;/g, " ")
  .replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 850);
const warRoundLabel = (description: string, startTime: string | null) => {
  const match = String(description || "").match(/\[\[WAR_CONFIG:(\{.*?\})\]\]/);
  if (match) {
    try {
      const config = JSON.parse(match[1]);
      if (Array.isArray(config.rounds) && config.rounds.length) {
        const rounds = config.rounds.map((value: unknown) => String(value).slice(0, 5));
        return rounds.length >= 2
          ? "รอบแรก " + rounds[0] + " น. | รอบสอง " + rounds[1] + " น."
          : "วอร์รอบเดียว " + rounds[0] + " น.";
      }
    } catch {
      // Fall back to the event's stored start time for legacy events.
    }
  }
  return "วอร์รอบเดียว " + String(startTime || "-").slice(0, 5) + " น.";
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, message: "Method not allowed" }, 405);

  try {
    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    if (!supabaseUrl || !anonKey || !serviceRoleKey || !botToken) {
      return json({ success: false, message: "Missing Supabase or Discord function secrets" }, 500);
    }

    const body = await request.json().catch(() => ({}));
    const kind = String(body.kind || "");
    const internalSync = body.internal_sync === true && token === serviceRoleKey;
    if (!token) return json({ success: false, message: "Missing access token" }, 401);
    if (body.internal_sync === true && !internalSync) return json({ success: false, message: "Internal sync authorization failed" }, 401);
    if (internalSync && kind !== "war_signup") return json({ success: false, message: "Internal sync only supports Guild War signup" }, 400);
    const notifySignupOpen = internalSync && body.notify_signup_open === true && kind === "war_signup";

    let authData: any = { user: null };
    if (!internalSync) {
      const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await authClient.auth.getUser(token);
      if (error || !data.user) return json({ success: false, message: "Invalid session" }, 401);
      authData = data;
    }
    const recordId = String(kind === "activity" ? body.activity_id || "" : kind === "comment" ? body.comment_id || "" : body.event_id || "");
    if (!["activity", "comment", "war_signup"].includes(kind) || !/^[0-9a-f-]{36}$/i.test(recordId)) {
      return json({ success: false, message: "Invalid notification request" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    let requester: any = null;
    if (!internalSync) {
      const { data, error } = await admin.from("guild_members")
        .select("user_id,character_name,nickname,discord_name,role,active")
        .eq("user_id", authData.user.id).maybeSingle();
      if (error || !data || data.active !== true) return json({ success: false, message: "Active guild member required" }, 403);
      requester = data;
    }
    const role = String(requester?.role || "").toLowerCase();
    const isManager = internalSync || ["developer", "leader", "admin", "management"].includes(role);
    const manualSend = body.manual_send === true;
    if (manualSend && (kind !== "war_signup" || !isManager || internalSync)) {
      return json({ success: false, message: "Management permission required for manual Discord publishing" }, 403);
    }
    let existingWarMessage: any = null;
    if (kind === "war_signup") {
      const { data, error } = await admin.from("war_events")
        .select("discord_message_id,discord_channel_id").eq("id", recordId).maybeSingle();
      if (error) return json({ success: false, message: "Unable to read existing War signup announcement" }, 500);
      existingWarMessage = data;
      if (!existingWarMessage?.discord_message_id) {
        const { data: registry, error: registryError } = await admin.from("discord_embed_messages")
          .select("message_id,channel_id").eq("event_key", "war_signup_opened")
          .eq("record_id", recordId).eq("message_type", "primary").maybeSingle();
        if (registryError) return json({ success: false, message: "Unable to read the Discord signup message registry" }, 500);
        if (registry?.message_id && registry?.channel_id) {
          existingWarMessage = { discord_message_id: registry.message_id, discord_channel_id: registry.channel_id };
        }
      }
    }
    const eventKey = kind === "activity" ? "guild_activity_published"
      : kind === "comment" ? "guild_activity_comment"
      : "war_signup_opened";
    const { data: integrationSettings, error: integrationError } = await admin.from("guild_discord_integration_settings")
      .select("mode,test_channel_id,production_enabled").eq("id", 1).maybeSingle();
    if (integrationError || !integrationSettings) return json({ success: false, message: "Discord integration settings are not configured" }, 503);
    const { data: route, error: routeError } = await admin.from("guild_discord_event_routes")
      .select("enabled,channel_id").eq("event_key", eventKey).maybeSingle();
    if (routeError) return json({ success: false, message: "Unable to read Discord event route" }, 503);
    if (route?.enabled !== true && !internalSync) {
      return json({ success: true, skipped: true, message: "ปิดการแจ้งเตือน Event นี้ไว้ใน Discord Integration Settings" });
    }
    let channelId = "";
    // Keep every existing signup announcement in its original channel.
    // A changed route must never create a second post for the same Event.
    if (kind === "war_signup" && existingWarMessage?.discord_message_id && existingWarMessage?.discord_channel_id) {
      channelId = String(existingWarMessage.discord_channel_id);
    } else if (integrationSettings.mode === "test") {
      channelId = String(integrationSettings.test_channel_id || "");
    } else if (integrationSettings.mode === "production" && integrationSettings.production_enabled === true) {
      channelId = String(route.channel_id || "");
    }
    // Scheduled first publication is allowed when no Discord message exists yet.
    // The scheduler only selects due events with no stored message ID; after POST,
    // this function persists the Discord message ID so later cron runs cannot duplicate it.
    if (!/^\d{17,20}$/.test(channelId)) return json({ success: false, message: "No valid destination configured for this Discord event; notification was not sent" }, 503);
    const requesterName = requester?.character_name || requester?.nickname || requester?.discord_name || "ระบบ Guild War";

    let record: any;
    let activity: any = null;
    let author: any = null;
    let table = "";
    if (kind === "war_signup") {
      table = "war_events";
      const { data, error } = await admin.from(table)
         .select("id,event_name,event_date,start_time,registration_type,signup_opens_at,signup_closes_at,description,status,discord_message_id,discord_channel_id,discord_sent_at,discord_signup_open_notified_at")
        .eq("id", recordId).maybeSingle();
      if (error || !data) return json({ success: false, message: "War Signup Event not found" }, 404);
      record = data;
      if (!record.discord_message_id && existingWarMessage?.discord_message_id) record.discord_message_id = existingWarMessage.discord_message_id;
      if (!record.discord_channel_id && existingWarMessage?.discord_channel_id) record.discord_channel_id = existingWarMessage.discord_channel_id;
      if (!isManager) {
        if (!record.discord_message_id) {
          return json({ success: true, skipped: true, message: "No Discord signup announcement has been published yet" });
        }
        const { data: ownSignup, error: ownSignupError } = await admin.from("war_signups")
          .select("id").eq("event_id", recordId).eq("member_id", authData.user.id).maybeSingle();
        if (ownSignupError || !ownSignup) {
          return json({ success: false, message: "Only a member who has joined this event can refresh its Discord signup message" }, 403);
        }
      }
      if (record.status === "cancelled" && !internalSync) return json({ success: false, message: "This Guild War event has been cancelled" }, 409);
    } else if (kind === "activity") {
      table = "guild_activities";
      const { data, error } = await admin.from(table)
        .select("id,title,content_html,starts_at,ends_at,created_by,created_at,discord_notified_at")
        .eq("id", recordId).maybeSingle();
      if (error || !data) return json({ success: false, message: "Activity not found" }, 404);
      record = data;
      if (!isManager) return json({ success: false, message: "Management permission required" }, 403);
      if (record.discord_notified_at) return json({ success: true, already_notified: true });
      const { data: member } = await admin.from("guild_members")
        .select("character_name,nickname,discord_name").eq("user_id", record.created_by).maybeSingle();
      author = member || requester;
    } else {
      table = "guild_activity_comments";
      const { data, error } = await admin.from(table)
        .select("id,activity_id,user_id,content,created_at,discord_notified_at")
        .eq("id", recordId).maybeSingle();
      if (error || !data) return json({ success: false, message: "Comment not found" }, 404);
      record = data;
      if (record.user_id !== authData.user.id && !isManager) return json({ success: false, message: "Not allowed" }, 403);
      if (record.discord_notified_at) return json({ success: true, already_notified: true });
      const { data: activityData, error: activityError } = await admin.from("guild_activities")
        .select("id,title").eq("id", record.activity_id).maybeSingle();
      if (activityError || !activityData) return json({ success: false, message: "Related activity not found" }, 404);
      activity = activityData;
      const { data: member } = await admin.from("guild_members")
        .select("character_name,nickname,discord_name").eq("user_id", record.user_id).maybeSingle();
      author = member || requester;
    }

    const authorName = author?.character_name || author?.nickname || author?.discord_name || requesterName;
    let warSignupRows: any[] = [];
    let warSignupMembers: any[] = [];
    let signupStatusCounts = { joined: 0, leave: 0, noResponse: 0 };
    if (kind === "war_signup") {
      const [signupResult, memberResult, affiliationResult, snapshotResult, leaveResult] = await Promise.all([
        admin.from("war_signups").select("member_id,queue_position,status,created_at").eq("event_id", recordId).neq("status", "cancelled").order("queue_position", { ascending: true }).order("created_at", { ascending: true }),
        admin.from("guild_members").select("user_id,character_name,nickname,game_class,active,membership_status").eq("active", true),
        admin.from("guild_member_affiliations").select("user_id,guilds!inner(code)").is("ended_at", null).eq("guilds.code", "4AM"),
        admin.from("war_event_roster_snapshots").select("member_id,roster_status").eq("event_id", recordId),
        admin.from("war_leave_requests").select("member_id,status,withdrawn_at").eq("event_id", recordId)
      ]);
      if (signupResult.error || memberResult.error || affiliationResult.error || snapshotResult.error || leaveResult.error) return json({ success: false, message: "Unable to load the authoritative Guild War signup, leave, and member status data" }, 500);
      const memberMap = new Map((memberResult.data || []).map((m: any) => [m.user_id, m]));
      const current4amIds = new Set((affiliationResult.data || []).map((row: any) => row.user_id));
      const managementAddedIds = new Set((snapshotResult.data || [])
        .filter((row: any) => row.roster_status === "added_by_management")
        .map((row: any) => row.member_id));
      const eligibleMemberIds = new Set((memberResult.data || [])
        .filter((member: any) => member.active === true && member.membership_status === "active"
          && (current4amIds.has(member.user_id) || managementAddedIds.has(member.user_id)))
        .map((member: any) => member.user_id));
      warSignupRows = (signupResult.data || []).filter(row => eligibleMemberIds.has(row.member_id));
      warSignupMembers = warSignupRows.map(row => ({ ...row, member: memberMap.get(row.member_id) }));
      const joinedMemberIds = new Set(warSignupRows.map(row => row.member_id));
      const leaveMemberIds = new Set((leaveResult.data || [])
        .filter((row: any) => row.status === "approved" && !row.withdrawn_at
          && eligibleMemberIds.has(row.member_id) && !joinedMemberIds.has(row.member_id))
        .map((row: any) => row.member_id));
      signupStatusCounts = {
        joined: joinedMemberIds.size,
        leave: leaveMemberIds.size,
        noResponse: Math.max(0, eligibleMemberIds.size - joinedMemberIds.size - leaveMemberIds.size)
      };
    }
    const now = Date.now();
    const deadlineMs = record?.signup_closes_at
      ? new Date(record.signup_closes_at).getTime()
      : NaN;
    const isSignupClosed = record?.status === "cancelled" || !Number.isFinite(deadlineMs) || now >= deadlineMs;
    const isSignupOpen = Boolean(record?.signup_opens_at) && now >= new Date(record.signup_opens_at).getTime() && !isSignupClosed && record.status !== "cancelled";
    const roleForClass = (value: unknown) => {
      const gameClass = String(value || "").trim().toLowerCase();
      if (gameClass === "ironclad") return "Tank";
      if (gameClass === "sylph") return "Healer";
      if (gameClass === "bloodstrom") return "Bloodstrom";
      if (gameClass === "mystech") return "DPS";
      return "DPS";
    };
    const roleOrder = ["Tank", "DPS", "Bloodstrom", "Healer"];
    const roleGroups = new Map<string, any[]>(roleOrder.map(role => [role, []]));
    for (const row of warSignupMembers) roleGroups.get(roleForClass(row.member.game_class))!.push(row);
    const formatDate = (value: string | null) => {
      if (!value) return "-";
      const parts = String(value).slice(0, 10).split("-");
      return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : "-";
    };
    const formatDateTime = (value: string | null) => {
      if (!value) return "-";
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return "-";
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).format(date).replace(",", "");
    };
    const signupFields: any[] = [
      // Keep the total on its own full-width row; queue columns follow directly underneath.
      { name: "**ผู้ลงชื่อทั้งหมด**", value: String(warSignupRows.length) + " / 80 คน", inline: false }
    ];
    const roleIcons: Record<string, string> = { Tank: "🛡️", DPS: "⚔️", Bloodstrom: "🩸", Healer: "💚" };
    const roleSummary = ["Tank", "DPS", "Bloodstrom", "Healer"].map((role) => {
      const roleRows = roleGroups.get(role) || [];
      return roleIcons[role] + " **" + role + " · " + roleRows.length + " คน**";
    });
    const classDiscordEmoji: Record<string, string> = {
      Ironclad: "<:4am_ironclad:1580650316599140442>",
      Bloodstrom: "<:4am_bloodstrom:1580650319598067792>",
      Celestune: "<:4am_celestune:1580650321942675486>",
      Numina: "<:4am_numina:1580650324782481561>",
      Sylph: "<:4am_sylph:1580650327617835038>",
      Nightwaker: "<:4am_nightwaker:1580650330780074035>",
      Dragonsvelte: "<:4am_dragonsvelte:1580650333028487452>",
      Mystech: "<:4am_mystech:1580650335502868490>"
    };
    const rosterLines = warSignupMembers
      .map(x => {
        const className = String(x.member.game_class || "");
        const icon = classDiscordEmoji[className] || "";
        return {
          position: Number(x.queue_position || 0),
          line: String(x.queue_position) + ". " + (icon ? icon + " " : "") + String(x.member.character_name || x.member.nickname || "สมาชิก")
        };
      })
      .sort((a, b) => a.position - b.position);
    // Keep the roster in two visual columns (1–40 / 41–80).
    // Split each side into 10-name inline fields so custom class emoji markup
    // cannot exceed Discord's 1024-character limit for a single field.
    for (let chunk = 0; chunk < 4; chunk++) {
      const leftStart = chunk * 10 + 1;
      const rightStart = 41 + chunk * 10;
      const leftRows = rosterLines.filter(item => item.position >= leftStart && item.position < leftStart + 10);
      const rightRows = rosterLines.filter(item => item.position >= rightStart && item.position < rightStart + 10);
      const leftValue = leftRows.map(item => item.line).join("\\n") || "\\u200b";
      const rightValue = rightRows.map(item => item.line).join("\\n") || "\\u200b";
      if (leftValue.length > 1024 || rightValue.length > 1024) {
        throw new Error("A 10-member Guild War queue segment exceeds Discord's 1024-character field limit.");
      }
      signupFields.push(
        { name: "QUEUE " + String(leftStart).padStart(2, "0") + "–" + String(leftStart + 9).padStart(2, "0"), value: leftValue, inline: true },
        { name: "QUEUE " + String(rightStart).padStart(2, "0") + "–" + String(rightStart + 9).padStart(2, "0"), value: rightValue, inline: true }
      );
      if (chunk < 3) signupFields.push({ name: "\\u200b", value: "\\u200b", inline: false });
    }
    signupFields.push(
      { name: "\u200b", value: roleSummary[0] + "　" + roleSummary[1] + "\n" + roleSummary[2] + "　" + roleSummary[3] + "\n\n**ผู้ลงชื่อ (" + rosterLines.length + " คน)**", inline: false },
      { name: "\u200b", value: leftQueue || "\u200b", inline: true },
      { name: "\u200b", value: rightQueue || "\u200b", inline: true }
    );
    signupFields.push(
      {
        name: "สถานะการตอบรับ",
        value: "✅ เข้าร่วม **" + signupStatusCounts.joined + " คน**　　🟦 ลาวอร์ **" + signupStatusCounts.leave + " คน**　　❌ ไม่มีการตอบรับ **" + signupStatusCounts.noResponse + " คน**",
        inline: false
      }
    );
    const kindLabel = record.registration_type === "practice" ? "SCRIM" : "GUILD WAR";
    const closeLabel = formatDateTime(record.signup_closes_at);
    const startTimeLabel = String(record.start_time || "-").slice(0, 5);
    const roundLabel = warRoundLabel(String(record.description || ""), record.start_time);
    const hasOfficialRoundLabel = record.registration_type === "official";
    const eventDateLine = hasOfficialRoundLabel
      ? "**" + String(record.event_name || "Guild War") + " · " + formatDate(record.event_date) + "** · " + roundLabel
      : "**" + String(record.event_name || "4AM SIGN-UP") + "**";
    const leaveDeadlineLine = record.registration_type === "practice"
      ? "🚨 สมาชิกสามารถแจ้งลา **ซ้อมวอร์** ได้จนถึงวัน/เวลาปิดรับสมัครที่กำหนดไว้"
      : "🚨 สมาชิกสามารถแจ้งลา **วอร์จริง** ได้ถึงวันเสาร์ 14:00 น. ของสัปดาห์นั้นๆ";
    const embed = kind === "war_signup" ? {
      title: "4AM SIGN-UP",
      description: "**◥◣④AM◥◣ " + kindLabel + "**" +
        "\n\n" + eventDateLine +
        (hasOfficialRoundLabel ? "" : "\n\n📅 **" + formatDate(record.event_date) + "**　🕒 **" + startTimeLabel + " น.**") +
        "\n\n⏳ **ปิดรับสมัคร:** " + closeLabel + " น." +
        "\n\n" + leaveDeadlineLine +
        (isSignupClosed ? "" : "\n\nหากไม่สะดวกเข้าร่วมแล้ว กรุณากดปุ่ม [ถอนชื่อออก] ด้านล่าง") +
        "\n\n[เปิดดูรายละเอียดบนเว็บไซต์ 4AM GUILD](https://4am-guild.vercel.app/guildwar/signup)",
      color: record.registration_type === "practice" ? 0x3488D8 : 0xD92D45,
      fields: signupFields,
      image: { url: "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/animated-4am-logo.gif" },
      footer: { text: "4AM GUILD · รายชื่อซิงก์กับเว็บไซต์" },
      timestamp: new Date().toISOString()
    } : kind === "activity" ? {
      title: "มีกิจกรรมใหม่จาก 4AM GUILD",
      color: 0xC52B3B,
      fields: [
        { name: "หัวข้อ", value: String(record.title || "-").slice(0, 250), inline: false },
        { name: "รายละเอียด", value: plainText(record.content_html) || "ไม่มีรายละเอียด", inline: false },
        { name: "ผู้ประกาศ", value: String(authorName).slice(0, 200), inline: true },
        { name: "เริ่ม", value: record.starts_at ? new Date(record.starts_at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "ไม่ระบุ", inline: true },
        { name: "สิ้นสุด", value: record.ends_at ? new Date(record.ends_at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "ไม่ระบุ", inline: true }
      ],
      footer: { text: "4AM GUILD · Community Board" },
      timestamp: record.created_at
    } : {
      title: "มีความคิดเห็นใหม่ในกิจกรรม 4AM GUILD",
      color: 0xC49A54,
      fields: [
        { name: "กิจกรรม", value: String(activity?.title || "กิจกรรมกิลด์").slice(0, 250), inline: false },
        { name: "ผู้แสดงความคิดเห็น", value: String(authorName).slice(0, 200), inline: true },
        { name: "ความคิดเห็น", value: String(record.content || "ไม่มีข้อความ").slice(0, 1000), inline: false }
      ],
      footer: { text: "4AM GUILD · Activity Comments" },
      timestamp: record.created_at
    };

    const isFirstSignupPost = kind === "war_signup" && !record.discord_message_id;
    const signupOpeningHasArrived = kind === "war_signup" && !!record.signup_opens_at
      && new Date(record.signup_opens_at).getTime() <= Date.now();
    const shouldMentionSignupRoles = kind === "war_signup"
      && (notifySignupOpen || (!record.discord_signup_open_notified_at && isFirstSignupPost && signupOpeningHasArrived));
    const signupMentionRoles = ["1482073441501970513", "1571418707664568393", "1486243901684846722"];
    const messagePayload: any = { embeds: [embed], allowed_mentions: { parse: [] } };
    // Mention the configured Member + Management roles once when signup actually opens.
    // Early/manual drafts do not ping; routine refreshes always clear all mentions.
    if (kind === "war_signup") {
      // Role notifications are posted separately after the signup Embed.
      messagePayload.content = "";
      messagePayload.allowed_mentions = { parse: [] };
    }
    if (kind === "war_signup") {
      const signupClosed = isSignupClosed || record.status === "cancelled";
      if (signupClosed) {
        // Keep the closure notice immediately before the three live signup-status totals.
        // The GIF remains the final visual element of this original Embed.
        embed.fields.splice(Math.max(0, embed.fields.length - 3), 0, {
          name: "🔒 ปิดการลงชื่อแล้ว",
          value: "การลงชื่อสำหรับกิจกรรมนี้สิ้นสุดแล้ว",
          inline: false
        });
        // Explicitly clear the previous action row when updating an existing Discord post.
        messagePayload.components = [];
      } else {
        messagePayload.components = [{
          type: 1,
          components: [
            { type: 2, style: 3, label: "เข้าร่วมวอร์", custom_id: "war_signup_join:" + recordId },
            { type: 2, style: 4, label: "แจ้งลาวอร์", custom_id: "war_leave_form:" + recordId }
          ]
        }];
      }
    }
    if (kind === "war_signup") {
      const fields = Array.isArray(embed.fields) ? embed.fields : [];
      const authorName = String(embed.author?.name || "");
      const footerText = String(embed.footer?.text || "");
      const embedCharacterCount = String(embed.title || "").length
        + String(embed.description || "").length
        + authorName.length + footerText.length
        + fields.reduce((total: number, field: any) => total + String(field.name || "").length + String(field.value || "").length, 0);
      const invalidField = fields.some((field: any) =>
        String(field.name || "").length > 256 || String(field.value || "").length > 1024
      );
      if (fields.length > 25 || String(embed.title || "").length > 256
        || String(embed.description || "").length > 4096 || authorName.length > 256
        || footerText.length > 2048 || embedCharacterCount > 6000 || invalidField) {
        return json({
          success: false,
          message: "Guild War signup Embed exceeds Discord's single-message limits after all fields and closed status were composed. No message was sent; reduce the exact field(s) that exceed the limits."
        }, 413);
      }
    }

    const discordMessagesUrl = "https://discord.com/api/v10/channels/" + channelId + "/messages";
    const hasPreviousWarMessage = kind === "war_signup"
      && Boolean(record.discord_message_id)
      && String(record.discord_channel_id || "") === channelId;
    let discordResponse = await fetch(
      discordMessagesUrl + (hasPreviousWarMessage ? "/" + record.discord_message_id : ""),
      {
        method: hasPreviousWarMessage ? "PATCH" : "POST",
        headers: { "Authorization": "Bot " + botToken, "Content-Type": "application/json" },
        body: JSON.stringify(messagePayload)
      }
    );
    let recreatedDeletedWarMessage = false;

    // If a manager manually deleted the bot's old Discord announcement,
    // Discord returns 404 / code 10008 (Unknown Message). Re-create it instead
    // of leaving the database pointing at a message that no longer exists.
    if (!discordResponse.ok && hasPreviousWarMessage && discordResponse.status === 404) {
      const previousDetails = await discordResponse.text();
      let discordErrorCode = 0;
      try {
        discordErrorCode = Number(JSON.parse(previousDetails).code || 0);
      } catch {
        // Keep the original response as the failure detail below.
      }

      if (discordErrorCode === 10008) {
        discordResponse = await fetch(discordMessagesUrl, {
          method: "POST",
          headers: { "Authorization": "Bot " + botToken, "Content-Type": "application/json" },
          body: JSON.stringify(messagePayload)
        });
        recreatedDeletedWarMessage = true;
      } else {
        await admin.from(table).update({ discord_send_error: previousDetails.slice(0, 1000) }).eq("id", recordId);
        return json({ success: false, message: "Discord API rejected the message", details: previousDetails.slice(0, 500) }, 502);
      }
    }

    if (!discordResponse.ok) {
      const details = await discordResponse.text();
      await admin.from(table).update(kind === "war_signup"
        ? { discord_send_error: details.slice(0, 1000), ...(notifySignupOpen ? { discord_signup_open_error: details.slice(0, 1000) } : {}) }
        : { discord_notification_error: details.slice(0, 1000) }).eq("id", recordId);
      return json({ success: false, message: "Discord API rejected the message", details: details.slice(0, 500) }, 502);
    }

    const discordMessage = await discordResponse.json();
    const updatePayload = kind === "war_signup"
      ? {
          discord_message_id: String(discordMessage.id),
          discord_channel_id: channelId,
          discord_sent_at: new Date().toISOString(),
          discord_send_error: null,
          // The signup-open marker is saved only after the separate role ping succeeds.
        }
      : { discord_notified_at: new Date().toISOString(), discord_notification_error: null };
    if (kind === "war_signup") {
      const { data: previousRegistry } = await admin.from("discord_embed_messages")
        .select("last_payload").eq("event_key", "war_signup_opened").eq("record_id", recordId).eq("message_type", "primary").maybeSingle();
      const nowIso = new Date().toISOString();
      const { error: registryError } = await admin.from("discord_embed_messages").upsert({
        event_key: "war_signup_opened", record_id: recordId, message_type: "primary",
        channel_id: channelId, message_id: String(discordMessage.id),
        source: "discord-guild-activity-notify", last_payload: messagePayload,
        linked_by: authData.user?.id || null, linked_at: nowIso, updated_at: nowIso
      }, { onConflict: "event_key,record_id,message_type" });
      if (registryError) return json({ success: false, message: "Discord message was sent but the message registry could not be saved; do not publish again until reconciled", details: registryError.message }, 500);
      const { error: updateError } = await admin.from(table).update(updatePayload).eq("id", recordId);
      if (updateError) return json({ success: false, message: "Discord message and registry were saved, but War Event state could not be saved", details: updateError.message }, 500);
      const { error: historyError } = await admin.from("discord_embed_history").insert({
        event_key: "war_signup_opened", record_id: recordId, message_type: "primary",
        channel_id: channelId, message_id: String(discordMessage.id),
        action: recreatedDeletedWarMessage ? "recreated" : (hasPreviousWarMessage ? "updated" : "created"),
        before_payload: previousRegistry?.last_payload || null, after_payload: messagePayload,
        actor_id: authData.user?.id || null,
        details: { source: "discord-guild-activity-notify", internal_sync: internalSync, method: hasPreviousWarMessage ? "PATCH" : "POST" }
      });
      if (historyError) console.error("[WAR SIGNUP] Embed history write failed:", historyError.message);
    } else {
      const { error: updateError } = await admin.from(table).update(updatePayload).eq("id", recordId);
      if (updateError) return json({ success: false, message: "Discord sent, but notification state could not be saved" }, 500);
    }
    let roleMentionMessageId: string | null = null;
    if (kind === "war_signup" && shouldMentionSignupRoles) {
      const { data: existingMention, error: mentionLookupError } = await admin.from("discord_embed_messages")
        .select("message_id").eq("event_key", "war_signup_opened").eq("record_id", recordId).eq("message_type", "mention").maybeSingle();
      if (mentionLookupError) return json({ success: false, message: "Embed posted, but role mention lookup failed", details: mentionLookupError.message }, 500);
      if (existingMention?.message_id) {
        roleMentionMessageId = String(existingMention.message_id);
      } else {
        const mentionContent = signupMentionRoles.map((roleId) => "<@&" + roleId + ">").join(" ");
        const mentionResponse = await fetch("https://discord.com/api/v10/channels/" + channelId + "/messages", {
          method: "POST",
          headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
          body: JSON.stringify({
            content: mentionContent,
            allowed_mentions: { parse: [], roles: signupMentionRoles }
          })
        });
        if (!mentionResponse.ok) {
          const detail = (await mentionResponse.text()).slice(0, 500);
          await admin.from("war_events").update({ discord_signup_open_error: "Embed posted, but role mention failed: " + detail }).eq("id", recordId);
          return json({ success: false, message: "Embed posted, but role mention failed", details: detail, message_id: String(discordMessage.id) }, 502);
        }
        const mentionMessage = await mentionResponse.json();
        roleMentionMessageId = String(mentionMessage.id);
        const mentionSaved = await admin.from("discord_embed_messages").upsert({
          event_key: "war_signup_opened", record_id: recordId, message_type: "mention",
          channel_id: channelId, message_id: roleMentionMessageId,
          source: "discord-guild-activity-notify", last_payload: { content: mentionContent, allowed_mentions: { parse: [], roles: signupMentionRoles } },
          linked_by: authData.user?.id || null, linked_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }, { onConflict: "event_key,record_id,message_type" });
        if (mentionSaved.error) {
          const detail = "Role ping was sent (" + roleMentionMessageId + ") but registry save failed: " + mentionSaved.error.message;
          await admin.from("war_events").update({
            discord_signup_open_notified_at: new Date().toISOString(),
            discord_signup_open_error: detail.slice(0, 1000)
          }).eq("id", recordId);
          return json({ success: false, message: "Role mention sent but registry save failed; reconcile before retrying", details: mentionSaved.error.message, mention_message_id: roleMentionMessageId }, 500);
        }
      }
      const openedStateSaved = await admin.from("war_events").update({
        discord_signup_open_notified_at: new Date().toISOString(),
        discord_signup_open_error: null
      }).eq("id", recordId);
      if (openedStateSaved.error) {
        return json({ success: false, message: "Role mention was sent, but signup-open state could not be saved", details: openedStateSaved.error.message, role_mention_message_id: roleMentionMessageId }, 500);
      }
    }
    return json({
      success: true,
      updated: hasPreviousWarMessage && !recreatedDeletedWarMessage,
      recreated: recreatedDeletedWarMessage,
      message_id: String(discordMessage.id),
      role_mention_message_id: roleMentionMessageId,
      channel_id: channelId
    });
  } catch (error) {
    console.error("discord-guild-activity-notify:", error);
    return json({ success: false, message: error instanceof Error ? error.message : "Unexpected error" }, 500);
  }
});