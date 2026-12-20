import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildDungeonSignupEmbed,
  getDungeonForumPostTitle,
  getDungeonSignupComponents
} from "../_shared/dungeon-discord.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" }
});
const CLASS_EMOJI: Record<string, string> = {
  Ironclad: "<:4am_ironclad:1580650316599140442>",
  Bloodstrom: "<:4am_bloodstrom:1580650319598067792>",
  Celestune: "<:4am_celestune:1580650321942675486>",
  Numina: "<:4am_numina:1580650324782481561>",
  Sylph: "<:4am_sylph:1580650327617835038>",
  Nightwaker: "<:4am_nightwaker:1580650330780074035>",
  Dragonsvelte: "<:4am_dragonsvelte:1580650333028487452>",
  Mystech: "<:4am_mystech:1580650335502868490>"
};
const classRole = (value: string) => value === "Ironclad" ? "tank" : value === "Sylph" ? "sylph" : "dps";
const dateLabel = (value: string) => {
  const parts = String(value || "").slice(0, 10).split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : "—";
};
const timeLabel = (value: string) => String(value || "").slice(0, 5);

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ success: false, message: "Method not allowed" }, 405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    if (!supabaseUrl || !anonKey || !serviceKey || !botToken) return json({ success: false, message: "Discord integration is not configured" }, 503);

    const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ success: false, message: "Authentication required" }, 401);
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ success: false, message: "Invalid session" }, 401);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: requester, error: memberError } = await admin.from("guild_members")
      .select("user_id,role,active,membership_status")
      .eq("user_id", authData.user.id).maybeSingle();
    if (memberError || !requester || requester.active !== true || requester.membership_status !== "active"
      || !["developer", "leader", "management"].includes(String(requester.role || "").toLowerCase())) {
      return json({ success: false, message: "Management permission required" }, 403);
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "");
    const integrationQ = await admin.from("guild_discord_integration_settings")
      .select("mode,test_channel_id,production_enabled").eq("id", 1).maybeSingle();
    if (integrationQ.error || !integrationQ.data) return json({ success: false, message: "Discord Integration Settings are not configured" }, 503);
    const integration = integrationQ.data;
    if (integration.mode === "production" && integration.production_enabled !== true) return json({ success: false, message: "Production Discord publishing is disabled" }, 409);

    const routeKey = action === "open_signup" || action === "close_signup" ? "dungeon_signup_opened" : action === "publish_round" ? "dungeon_party_published" : "";
    if (!routeKey) return json({ success: false, message: "Unknown dungeon publishing action" }, 400);
    const routeQ = await admin.from("guild_discord_event_routes").select("enabled,channel_id")
      .eq("event_key", routeKey).maybeSingle();
    if (routeQ.error || !routeQ.data || routeQ.data.enabled !== true) return json({ success: false, message: "กรุณาเปิดใช้งานและกำหนดห้อง Discord สำหรับรายการนี้ใน Discord Integration Settings ก่อน" }, 409);
    const channelId = integration.mode === "test" ? String(integration.test_channel_id || "") : String(routeQ.data.channel_id || "");
    if (!/^\d{17,20}$/.test(channelId)) return json({ success: false, message: "ไม่พบห้อง Discord ปลายทางที่ถูกต้อง" }, 409);

    const headers = { Authorization: "Bot " + botToken, "Content-Type": "application/json" };
    let discordUrl = "https://discord.com/api/v10/channels/" + channelId + "/messages";

    if (action === "open_signup") {
      const eventId = String(body.event_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(eventId)) return json({ success: false, message: "Invalid dungeon event" }, 400);
      const { data: eventRow, error: eventError } = await admin.from("dungeon_events")
        .select("id,dungeon_name,boss_name,event_date,description,status,signup_opens_at,signup_closes_at,discord_channel_id,discord_forum_channel_id,discord_embed_message_id,discord_mention_message_id,discord_post_title,is_published")
        .eq("id", eventId).maybeSingle();
      if (eventError || !eventRow) return json({ success: false, message: "Dungeon event not found" }, 404);
      if (eventRow.status === "cancelled" || eventRow.status === "published") return json({ success: false, message: "กิจกรรมนี้ไม่สามารถเปิดรับสมัครได้" }, 409);
      if (!eventRow.discord_channel_id || !/^\d{17,20}$/.test(String(eventRow.discord_channel_id))
        || String(eventRow.discord_forum_channel_id || "") !== channelId) {
        return json({ success: false, message: "ยังไม่มีโพสต์ประจำสัปดาห์ใน Discord Forum ที่เชื่อมกับกิจกรรมนี้" }, 409);
      }
      const threadId = String(eventRow.discord_channel_id);
      discordUrl = "https://discord.com/api/v10/channels/" + threadId + "/messages";
      const roundsQ = await admin.from("dungeon_rounds").select("round_number,start_time,team_preset")
        .eq("event_id", eventId).order("round_number");
      if (roundsQ.error) return json({ success: false, message: "Unable to load dungeon rounds" }, 500);
      const signupsQ = await admin.from("dungeon_signups").select("queue_position,character_name_snapshot,game_class_snapshot,dps_text")
        .eq("event_id", eventId).eq("status", "registered").order("queue_position", { ascending: true }).limit(80);
      if (signupsQ.error) return json({ success: false, message: "Unable to load dungeon signups" }, 500);
      const embed = buildDungeonSignupEmbed(eventRow, roundsQ.data || [], false, signupsQ.data || []);
      const payload = {
        embeds: [embed],
        components: getDungeonSignupComponents(eventId),
        allowed_mentions: { parse: [] }
      };
      const oldMessageId = eventRow.discord_embed_message_id ? String(eventRow.discord_embed_message_id) : "";
      const response = await fetch(discordUrl + (oldMessageId ? "/" + oldMessageId : ""), {
        method: oldMessageId ? "PATCH" : "POST", headers, body: JSON.stringify(payload)
      });
      if (!response.ok) return json({ success: false, message: "Discord API " + response.status + ": " + (await response.text()).slice(0, 500) }, 502);
      const message = await response.json();
      const rename = await fetch("https://discord.com/api/v10/channels/" + threadId, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name: getDungeonForumPostTitle(eventRow) })
      });
      if (!rename.ok) return json({ success: false, message: "Discord Forum title update failed: " + rename.status + ": " + (await rename.text()).slice(0, 400) }, 502);
      const saved = await admin.from("dungeon_events").update({
        status: "open", discord_channel_id: threadId, discord_forum_channel_id: channelId, discord_embed_message_id: String(message.id),
        updated_at: new Date().toISOString()
      }).eq("id", eventId);
      if (saved.error) return json({ success: false, message: "ประกาศแล้ว แต่บันทึก Message ID ไม่สำเร็จ: " + saved.error.message }, 500);
      let mentionMessageId = String(eventRow.discord_mention_message_id || "");
      if (!mentionMessageId) {
        const roleIds = ["1482073441501970513","1571418707664568393","1486243901684846722"];
        const mentionResponse = await fetch("https://discord.com/api/v10/channels/" + threadId + "/messages", {
          method: "POST",
          headers,
          body: JSON.stringify({
            content: "📣 เปิดรับสมัครลงดันประจำสัปดาห์\n<@&1482073441501970513> <@&1571418707664568393> <@&1486243901684846722>",
            allowed_mentions: { parse: [], roles: roleIds }
          })
        });
        if (!mentionResponse.ok) return json({ success: false, message: "Embed published, but Dungeon role notification failed: " + mentionResponse.status + ": " + (await mentionResponse.text()).slice(0, 400) }, 502);
        const mentionMessage = await mentionResponse.json();
        mentionMessageId = String(mentionMessage.id);
        const mentionSaved = await admin.from("dungeon_events")
          .update({ discord_mention_message_id: mentionMessageId, updated_at: new Date().toISOString() })
          .eq("id", eventId);
        if (mentionSaved.error) return json({ success: false, message: "Role notification sent but Message ID could not be saved: " + mentionSaved.error.message }, 500);
      }
      return json({ success: true, action: oldMessageId ? "updated" : "posted", message_id: String(message.id), mention_message_id: mentionMessageId });
    }

    if (action === "close_signup") {
      const eventId = String(body.event_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(eventId)) return json({ success: false, message: "Invalid dungeon event" }, 400);
      const { data: eventRow, error: eventError } = await admin.from("dungeon_events")
        .select("id,dungeon_name,boss_name,event_date,description,status,discord_channel_id,discord_forum_channel_id,discord_embed_message_id,discord_post_title")
        .eq("id", eventId).maybeSingle();
      if (eventError || !eventRow) return json({ success: false, message: "Dungeon event not found" }, 404);
      if (!eventRow.discord_channel_id || !/^\d{17,20}$/.test(String(eventRow.discord_channel_id))
        || String(eventRow.discord_forum_channel_id || "") !== channelId
        || !eventRow.discord_embed_message_id) {
        return json({ success: false, message: "ไม่พบโพสต์เปิดลงชื่อประจำสัปดาห์ที่เชื่อมกับกิจกรรมนี้" }, 409);
      }
      const roundsQ = await admin.from("dungeon_rounds").select("round_number,start_time,team_preset")
        .eq("event_id", eventId).order("round_number");
      if (roundsQ.error) return json({ success: false, message: "Unable to load dungeon rounds" }, 500);
      const signupsQ = await admin.from("dungeon_signups").select("queue_position,character_name_snapshot,game_class_snapshot,dps_text")
        .eq("event_id", eventId).eq("status", "registered").order("queue_position", { ascending: true }).limit(80);
      if (signupsQ.error) return json({ success: false, message: "Unable to load dungeon signups" }, 500);
      const embed = buildDungeonSignupEmbed(eventRow, roundsQ.data || [], true, signupsQ.data || []);
      const threadId = String(eventRow.discord_channel_id);
      const closeUrl = "https://discord.com/api/v10/channels/" + threadId + "/messages/" + String(eventRow.discord_embed_message_id);
      const response = await fetch(closeUrl, {
        method: "PATCH", headers, body: JSON.stringify({ embeds: [embed], components: [], allowed_mentions: { parse: [] } })
      });
      if (!response.ok) return json({ success: false, message: "Discord API " + response.status + ": " + (await response.text()).slice(0, 500) }, 502);
      const rename = await fetch("https://discord.com/api/v10/channels/" + threadId, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name: getDungeonForumPostTitle(eventRow) })
      });
      if (!rename.ok) return json({ success: false, message: "Discord Forum title update failed: " + rename.status + ": " + (await rename.text()).slice(0, 400) }, 502);
      const saved = await admin.from("dungeon_events").update({ status: "closed", updated_at: new Date().toISOString() }).eq("id", eventId);
      if (saved.error) return json({ success: false, message: "ปิด Embed แล้ว แต่บันทึกสถานะกิจกรรมไม่สำเร็จ: " + saved.error.message }, 500);
      return json({ success: true, action: "closed", message_id: String(eventRow.discord_embed_message_id) });
    }

    const roundId = String(body.round_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(roundId)) return json({ success: false, message: "Invalid dungeon round" }, 400);
    const { data: round, error: roundError } = await admin.from("dungeon_rounds")
      .select("id,event_id,round_number,start_time,team_preset,discord_channel_id,discord_embed_message_id,discord_mention_message_id,published_at")
      .eq("id", roundId).maybeSingle();
    if (roundError || !round) return json({ success: false, message: "Dungeon round not found" }, 404);
    const { data: eventRow, error: eventError } = await admin.from("dungeon_events")
      .select("id,dungeon_name,boss_name,event_date,discord_channel_id,discord_forum_channel_id").eq("id", round.event_id).maybeSingle();
    if (eventError || !eventRow) return json({ success: false, message: "Dungeon event not found" }, 404);
    if (!eventRow.discord_channel_id || !/^\d{17,20}$/.test(String(eventRow.discord_channel_id))
      || String(eventRow.discord_forum_channel_id || "") !== channelId) {
      return json({ success: false, message: "กิจกรรมนี้ยังไม่มีโพสต์ประจำสัปดาห์ใน Discord Forum" }, 409);
    }
    const threadId = String(eventRow.discord_channel_id);
    discordUrl = "https://discord.com/api/v10/channels/" + threadId + "/messages";

    const assignmentsQ = await admin.from("dungeon_party_members")
      .select("party_number,position,signup_id,member_id")
      .eq("round_id", roundId).order("party_number").order("position");
    if (assignmentsQ.error) return json({ success: false, message: "Unable to load party assignments" }, 500);
    const assignments = assignmentsQ.data || [];
    if (assignments.length !== 12 || new Set(assignments.map((x: any) => x.member_id)).size !== 12) return json({ success: false, message: "กรุณาจัดสมาชิกให้ครบ 12 คนโดยไม่ซ้ำกันก่อนประกาศ" }, 409);
    const signupIds = assignments.map((x: any) => x.signup_id);
    const memberIds = assignments.map((x: any) => x.member_id);
    const [signupsQ, accountsQ] = await Promise.all([
      admin.from("dungeon_signups").select("id,member_id,character_name_snapshot,game_class_snapshot,dps_text,status")
        .in("id", signupIds).eq("status", "registered"),
      admin.from("discord_accounts").select("user_id,discord_user_id,verified,guild_member_verified").in("user_id", memberIds)
    ]);
    if (signupsQ.error || accountsQ.error) return json({ success: false, message: "Unable to load signup or Discord account data" }, 500);
    const signupMap = new Map((signupsQ.data || []).map((x: any) => [x.id, x]));
    const accountMap = new Map((accountsQ.data || []).filter((x: any) => x.verified === true && x.guild_member_verified === true).map((x: any) => [x.user_id, x.discord_user_id]));
    const partyLines: Record<number, string[]> = { 1: [], 2: [] };
    const mentions: string[] = [];
    for (const party of [1, 2]) {
      const rows = assignments.filter((x: any) => Number(x.party_number) === party).sort((a: any, b: any) => Number(a.position) - Number(b.position));
      if (rows.length !== 6 || rows.some((x: any, i: number) => Number(x.position) !== i + 1)) return json({ success: false, message: "แต่ละ Party ต้องมีตำแหน่งครบ 1–6" }, 409);
      const classes = rows.map((x: any) => String(signupMap.get(x.signup_id)?.game_class_snapshot || ""));
      const tanks = classes.filter(c => classRole(c) === "tank").length;
      const sylphs = classes.filter(c => classRole(c) === "sylph").length;
      const dps = classes.filter(c => classRole(c) === "dps").length;
      const expectedTanks = round.team_preset === "two_tank" ? 1 : party === 1 ? 1 : 0;
      if (tanks !== expectedTanks || sylphs !== 1 || dps !== 5 - expectedTanks) return json({ success: false, message: "องค์ประกอบ Party " + party + " ไม่ตรงรูปแบบ Tank / Sylph / DPS ที่กำหนด" }, 409);
      partyLines[party] = rows.map((x: any, i: number) => {
        const signup: any = signupMap.get(x.signup_id);
        if (!signup || signup.member_id !== x.member_id) throw new Error("Signup snapshot is no longer valid");
        const icon = CLASS_EMOJI[String(signup.game_class_snapshot || "")] || "";
        const account = accountMap.get(x.member_id);
        if (!account || !/^\d{17,20}$/.test(String(account))) throw new Error("สมาชิก " + signup.character_name_snapshot + " ยังไม่มีบัญชี Discord ที่ยืนยันแล้ว");
        mentions.push(String(account));
        return (i + 1) + ". " + (icon ? icon + " " : "") + String(signup.character_name_snapshot || "สมาชิก").slice(0, 70);
      });
    }
    const field1 = partyLines[1].join("\n");
    const field2 = partyLines[2].join("\n");
    if (field1.length > 1024 || field2.length > 1024) return json({ success: false, message: "รายชื่อ Party ยาวเกินขีดจำกัด Embed ของ Discord" }, 413);
    const embed = {
      title: "DUNGEON PARTY — ROUND " + String(round.round_number).padStart(2, "0"),
      description: "**" + String(eventRow.dungeon_name || "Dungeon").slice(0, 160) + (eventRow.boss_name ? " · " + String(eventRow.boss_name).slice(0, 100) : "") + "**\n📅 " + dateLabel(eventRow.event_date) + "　🕒 " + timeLabel(round.start_time) + " น.",
      color: 0xD92D45,
      fields: [
        { name: "PARTY 1", value: field1, inline: true },
        { name: "PARTY 2", value: field2, inline: true }
      ],
      footer: { text: "4AM GUILD · Dungeon Center" },
      timestamp: new Date().toISOString()
    };
    const oldMessageId = round.discord_embed_message_id && round.discord_channel_id === threadId ? String(round.discord_embed_message_id) : "";
    const embedResponse = await fetch(discordUrl + (oldMessageId ? "/" + oldMessageId : ""), {
      method: oldMessageId ? "PATCH" : "POST", headers, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } })
    });
    if (!embedResponse.ok) return json({ success: false, message: "Discord Embed API " + embedResponse.status + ": " + (await embedResponse.text()).slice(0, 500) }, 502);
    const embedMessage = await embedResponse.json();
    await admin.from("dungeon_rounds").update({
      discord_channel_id: threadId, discord_embed_message_id: String(embedMessage.id)
    }).eq("id", roundId);

    let mentionMessageId = round.discord_mention_message_id ? String(round.discord_mention_message_id) : "";
    if (!mentionMessageId) {
      const pingResponse = await fetch(discordUrl, {
        method: "POST", headers,
        body: JSON.stringify({
          content: mentions.map(id => "<@" + id + ">").join(" "),
          allowed_mentions: { parse: [], users: mentions }
        })
      });
      if (!pingResponse.ok) return json({ success: false, message: "Embed ส่งแล้ว แต่การแท็กสมาชิกไม่สำเร็จ: " + (await pingResponse.text()).slice(0, 500) }, 502);
      const pingMessage = await pingResponse.json();
      mentionMessageId = String(pingMessage.id);
      await admin.from("dungeon_rounds").update({ discord_mention_message_id: mentionMessageId }).eq("id", roundId);
    }
    const completed = await admin.from("dungeon_rounds").update({ published_at: new Date().toISOString() }).eq("id", roundId);
    if (completed.error) return json({ success: false, message: "ส่ง Discord แล้ว แต่บันทึกสถานะประกาศไม่สำเร็จ: " + completed.error.message }, 500);
    return json({ success: true, embed_message_id: String(embedMessage.id), mention_message_id: mentionMessageId });
  } catch (error) {
    console.error("[DUNGEON DISCORD PUBLISH]", error);
    return json({ success: false, message: error instanceof Error ? error.message : String(error) }, 500);
  }
});