import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" }
});

const POST_DESCRIPTION = [
  "ลงชื่อลงดันเจี้ยนประจำสัปดาห์ สมาชิกกดปุ่มด้านล่างเพื่อลงชื่อ",
  "",
  "**วิธีลงชื่อ**",
  "",
  "1. กดปุ่ม `ลงชื่อเข้าร่วม` เพื่อสมัครเข้าร่วมดันเจี้ยน",
  "2. ตรวจสอบและยืนยันชื่อตัวละครกับคลาสอาชีพที่ระบบแสดง จากนั้นกรอกค่า DPS",
  "3. หากต้องการถอนชื่อ ให้กดปุ่ม `ถอนชื่อ`",
  "4. สามารถกลับมาลงชื่อใหม่ได้ โดยจะได้รับคิวใหม่ต่อท้ายสมาชิกคนอื่น"
].join("\n");

function bangkokDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const value: Record<string, string> = {};
  for (const part of parts) value[part.type] = part.value;
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day) };
}

function mondayOfBangkokWeek() {
  const { year, month, day } = bangkokDateParts();
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function thaiDate(value: string) {
  const [year, month, day] = value.split("-");
  return day + "/" + month + "/" + year;
}

function weeklyEmbed(rounds: any[] = [], closed = false) {
  const roundsText = rounds.length
    ? rounds.map((round: any) =>
      "รอบ " + String(round.round_number).padStart(2, "0") + " · " + String(round.start_time || "").slice(0, 5) + " น. · " + (round.team_preset === "two_tank" ? "Tank 2 คน" : "Tank 1 คน")
    ).join("\n")
    : "ยังไม่มีรอบ · ฝ่ายบริหารจะเพิ่มรอบในภายหลัง";
  return {
    title: "ลงดันประจำสัปดาห์",
    description: POST_DESCRIPTION + (closed ? "\n\n🔒 **ปิดรับสมัครแล้ว**" : ""),
    color: closed ? 0x6B2732 : 0xD92D45,
    fields: [{ name: "รอบที่เปิดรับสมัคร", value: roundsText.slice(0, 1024), inline: false }],
    image: {
      url: "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/dungeon-attendance.gif"
    },
    footer: { text: closed ? "4AM GUILD · Dungeon Center · ปิดรับสมัครแล้ว" : "4AM GUILD · Dungeon Center" }
  };
}

function signupComponents(eventId: string) {
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, label: "ลงชื่อเข้าร่วม", custom_id: "dungeon_signup_join:" + eventId },
      { type: 2, style: 4, label: "ถอนชื่อ", custom_id: "dungeon_signup_withdraw:" + eventId }
    ]
  }];
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ success: false, message: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    if (!supabaseUrl || !serviceKey || !botToken) {
      return json({ success: false, message: "Server configuration is incomplete" }, 503);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const cronSecret = request.headers.get("x-war-signup-cron-secret") || "";
    if (!cronSecret) return json({ success: false, message: "Unauthorized" }, 401);
    const authCheck = await admin.rpc("verify_war_signup_cron_secret", { p_secret: cronSecret });
    if (authCheck.error || authCheck.data !== true) return json({ success: false, message: "Unauthorized" }, 401);

    const body = await request.json().catch(() => ({}));
    if (String(body.kind || "") !== "create_weekly_dungeon_post") {
      return json({ success: false, message: "Unknown scheduled action" }, 400);
    }

    const integrationQ = await admin.from("guild_discord_integration_settings")
      .select("mode,test_channel_id,production_enabled").eq("id", 1).maybeSingle();
    if (integrationQ.error || !integrationQ.data) {
      return json({ success: false, message: "Discord Integration Settings are not configured" }, 503);
    }
    const integration = integrationQ.data;
    if (integration.mode === "production" && integration.production_enabled !== true) {
      return json({ success: false, message: "Production Discord publishing is disabled" }, 409);
    }

    const routeQ = await admin.from("guild_discord_event_routes")
      .select("enabled,channel_id").eq("event_key", "dungeon_signup_opened").maybeSingle();
    if (routeQ.error || !routeQ.data || routeQ.data.enabled !== true) {
      return json({ success: false, message: "Dungeon signup Forum route is not enabled" }, 409);
    }

    const forumChannelId = integration.mode === "test"
      ? String(integration.test_channel_id || "")
      : String(routeQ.data.channel_id || "");
    if (!/^\d{17,20}$/.test(forumChannelId)) {
      return json({ success: false, message: "Invalid Discord Forum channel ID" }, 409);
    }

    const monday = mondayOfBangkokWeek();
    let eventQ = await admin.from("dungeon_events").select("*")
      .eq("weekly_start_date", monday).maybeSingle();
    if (eventQ.error) return json({ success: false, message: eventQ.error.message }, 500);

    let eventRow = eventQ.data;
    let created = false;
    if (!eventRow) {
      const inserted = await admin.from("dungeon_events").insert({
        dungeon_name: "ลงดันประจำสัปดาห์",
        event_date: monday,
        weekly_start_date: monday,
        description: POST_DESCRIPTION,
        status: "open"
      }).select("*").single();
      if (inserted.error) {
        if (inserted.error.code !== "23505") return json({ success: false, message: inserted.error.message }, 500);
        eventQ = await admin.from("dungeon_events").select("*").eq("weekly_start_date", monday).maybeSingle();
        if (eventQ.error || !eventQ.data) return json({ success: false, message: eventQ.error?.message || "Unable to load weekly event" }, 500);
        eventRow = eventQ.data;
      } else {
        eventRow = inserted.data;
        created = true;
      }
    }

    const discordHeaders = {
      Authorization: "Bot " + botToken,
      "Content-Type": "application/json"
    };
    const forumApi = "https://discord.com/api/v10/channels/" + forumChannelId;
    const roundsQ = await admin.from("dungeon_rounds").select("round_number,start_time,team_preset")
      .eq("event_id", eventRow.id).order("round_number");
    if (roundsQ.error) return json({ success: false, message: "Unable to load weekly dungeon rounds: " + roundsQ.error.message }, 500);
    const signupIsOpen = eventRow.status === "open";
    const embed = weeklyEmbed(roundsQ.data || [], !signupIsOpen);
    const components = signupIsOpen ? signupComponents(String(eventRow.id)) : [];

    if (eventRow.discord_channel_id && eventRow.discord_embed_message_id
      && eventRow.discord_forum_channel_id === forumChannelId) {
      const patch = await fetch(
        "https://discord.com/api/v10/channels/" + eventRow.discord_channel_id + "/messages/" + eventRow.discord_embed_message_id,
        {
          method: "PATCH",
          headers: discordHeaders,
          body: JSON.stringify({ embeds: [embed], components, allowed_mentions: { parse: [] } })
        }
      );
      if (!patch.ok) return json({ success: false, message: "Discord post update failed: " + patch.status + " " + (await patch.text()).slice(0, 400) }, 502);
      return json({ success: true, created: false, event_id: eventRow.id, weekly_start_date: monday, thread_id: eventRow.discord_channel_id });
    }

    const threadName = "ลงดันประจำสัปดาห์ " + thaiDate(monday);
    // Recover a post created before a transient database failure, preventing duplicate weekly Forum posts.
    const [activeThreadsResponse, archivedThreadsResponse] = await Promise.all([
      fetch(forumApi + "/threads/active", { headers: { Authorization: "Bot " + botToken } }),
      fetch(forumApi + "/threads/archived/public?limit=100", { headers: { Authorization: "Bot " + botToken } })
    ]);
    const activeThreads = activeThreadsResponse.ok ? await activeThreadsResponse.json() : { threads: [] };
    const archivedThreads = archivedThreadsResponse.ok ? await archivedThreadsResponse.json() : { threads: [] };
    const existingThread = [...(activeThreads.threads || []), ...(archivedThreads.threads || [])]
      .find((thread: any) => String(thread.name || "") === threadName);
    if (existingThread?.id) {
      const recoveredThreadId = String(existingThread.id);
      const recoveredMessageId = recoveredThreadId;
      const patched = await fetch("https://discord.com/api/v10/channels/" + recoveredThreadId + "/messages/" + recoveredMessageId, {
        method: "PATCH",
        headers: discordHeaders,
        body: JSON.stringify({ embeds: [embed], components, allowed_mentions: { parse: [] } })
      });
      if (!patched.ok) return json({ success: false, message: "Existing weekly Forum post recovery failed: " + patched.status + " " + (await patched.text()).slice(0, 400) }, 502);
      const recoveredSave = await admin.from("dungeon_events").update({
        status: "open",
        discord_channel_id: recoveredThreadId,
        discord_forum_channel_id: forumChannelId,
        discord_embed_message_id: recoveredMessageId,
        updated_at: new Date().toISOString()
      }).eq("id", eventRow.id);
      if (recoveredSave.error) return json({ success: false, message: "Existing Forum post recovered but event link could not be saved: " + recoveredSave.error.message }, 500);
      return json({ success: true, created: false, recovered: true, event_id: eventRow.id, weekly_start_date: monday, thread_id: recoveredThreadId });
    }

    const post = await fetch(forumApi + "/threads", {
      method: "POST",
      headers: discordHeaders,
      body: JSON.stringify({
        name: threadName,
        auto_archive_duration: 10080,
        message: {
          embeds: [embed],
          components,
          allowed_mentions: { parse: [] }
        }
      })
    });
    if (!post.ok) return json({ success: false, message: "Discord Forum post failed: " + post.status + " " + (await post.text()).slice(0, 500) }, 502);

    const createdPost = await post.json();
    const threadId = String(createdPost.id || "");
    const starterMessageId = String(createdPost.message?.id || createdPost.id || "");
    if (!/^\d{17,20}$/.test(threadId) || !/^\d{17,20}$/.test(starterMessageId)) {
      return json({ success: false, message: "Discord returned an invalid Forum post response" }, 502);
    }

    const saved = await admin.from("dungeon_events").update({
      status: created ? "open" : eventRow.status,
      discord_channel_id: threadId,
      discord_forum_channel_id: forumChannelId,
      discord_embed_message_id: starterMessageId,
      updated_at: new Date().toISOString()
    }).eq("id", eventRow.id);
    if (saved.error) return json({ success: false, message: "Forum post created but event link could not be saved: " + saved.error.message }, 500);

    return json({
      success: true,
      created,
      event_id: eventRow.id,
      weekly_start_date: monday,
      thread_id: threadId,
      starter_message_id: starterMessageId
    });
  } catch (error) {
    console.error("[DUNGEON WEEKLY SCHEDULER]", error);
    return json({ success: false, message: error instanceof Error ? error.message : String(error) }, 500);
  }
});
