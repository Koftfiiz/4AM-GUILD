import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildDungeonSignupEmbed,
  getDungeonForumPostTitle,
  getDungeonSignupComponents
} from "../_shared/dungeon-discord.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" }
});

function bangkokDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short"
  }).formatToParts(date);
  const value: Record<string, string> = {};
  for (const part of parts) value[part.type] = part.value;
  const weekdayMap: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
  };
  return {
    year: Number(value.year),
    month: Number(value.month),
    day: Number(value.day),
    weekday: weekdayMap[value.weekday] ?? 1
  };
}

function weeklyDraftStartDate() {
  const parts = bangkokDateParts();
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const offset = parts.weekday === 0 ? 1 : -((parts.weekday + 6) % 7);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function thaiDate(value: string) {
  const [year, month, day] = String(value || "").slice(0, 10).split("-");
  return year && month && day ? day + "/" + month + "/" + year : "—";
}

function bangkokClock(value: string | null | undefined) {
  if (!value) return "19:00";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(value));
  const values: Record<string, string> = {};
  for (const part of parts) values[part.type] = part.value;
  const clock = (values.hour || "19") + ":" + (values.minute || "00");
  return clock > "05:00" ? clock : "19:00";
}

async function weeklyTemplate(admin: ReturnType<typeof createClient>, monday: string) {
  const result = await admin.from("dungeon_events")
    .select("dungeon_name,boss_name,description,signup_closes_at")
    .not("weekly_start_date", "is", null)
    .lt("weekly_start_date", monday)
    .order("weekly_start_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw new Error("Unable to load previous weekly Dungeon template: " + result.error.message);
  return result.data;
}

async function ensureWeeklyDraft(admin: ReturnType<typeof createClient>) {
  const monday = weeklyDraftStartDate();
  // One-time transition: 28 Dec 2026 remains at 05:00; all following Mondays open at 00:00 Bangkok time.
  const openingClock = monday === "2026-12-28" ? "05:00" : "00:00";
  const opensAt = new Date(monday + "T" + openingClock + ":00+07:00").toISOString();
  const existing = await admin.from("dungeon_events")
    .select("id,status,signup_opens_at,signup_closes_at,is_published")
    .eq("weekly_start_date", monday)
    .maybeSingle();
  if (existing.error) throw new Error("Unable to check weekly Dungeon draft: " + existing.error.message);

  if (existing.data) {
    if (existing.data.status !== "draft") {
      return { created: false, event_id: existing.data.id, weekly_start_date: monday };
    }
    const patch: Record<string, unknown> = {
      signup_opens_at: opensAt,
      is_published: true,
      updated_at: new Date().toISOString()
    };
    if (!existing.data.signup_closes_at || new Date(existing.data.signup_closes_at).getTime() <= new Date(opensAt).getTime()) {
      const template = await weeklyTemplate(admin, monday);
      const closeClock = bangkokClock(template?.signup_closes_at);
      patch.signup_closes_at = new Date(monday + "T" + closeClock + ":00+07:00").toISOString();
    }
    const updated = await admin.from("dungeon_events").update(patch).eq("id", existing.data.id);
    if (updated.error) throw new Error("Unable to schedule weekly Dungeon event: " + updated.error.message);
    return { created: false, event_id: existing.data.id, weekly_start_date: monday, scheduled: true };
  }

  const template = await weeklyTemplate(admin, monday);
  const closeClock = bangkokClock(template?.signup_closes_at);
  const inserted = await admin.from("dungeon_events").insert({
    dungeon_name: String(template?.dungeon_name || "ลงดันประจำสัปดาห์"),
    boss_name: template?.boss_name || null,
    description: template?.description || null,
    event_date: monday,
    weekly_start_date: monday,
    signup_opens_at: opensAt,
    signup_closes_at: new Date(monday + "T" + closeClock + ":00+07:00").toISOString(),
    status: "draft",
    is_published: true
  }).select("id").single();

  if (inserted.error) {
    if (inserted.error.code === "23505") {
      const raced = await admin.from("dungeon_events")
        .select("id")
        .eq("weekly_start_date", monday)
        .maybeSingle();
      if (raced.error || !raced.data) {
        throw new Error(raced.error?.message || "Weekly Dungeon draft was concurrently created but could not be loaded");
      }
      return { created: false, event_id: raced.data.id, weekly_start_date: monday };
    }
    throw new Error("Unable to create weekly Dungeon draft: " + inserted.error.message);
  }

  return { created: true, event_id: inserted.data.id, weekly_start_date: monday, scheduled: true };
}

async function discordError(response: Response, label: string) {
  const detail = (await response.clone().text().catch(() => "")).slice(0, 1200);
  return label + ": " + response.status + " " + response.statusText +
    (detail ? " — " + detail : "");
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ success: false, message: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceKey) {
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

    // Ensure one editable weekly Draft exists. Sunday creates next Monday's event;
    // the other days repair a missed current-week Draft without creating duplicates.
    const weeklyDraft = await ensureWeeklyDraft(admin);

    const integrationQ = await admin.from("guild_discord_integration_settings")
      .select("mode,test_channel_id,production_enabled")
      .eq("id", 1)
      .maybeSingle();
    if (integrationQ.error || !integrationQ.data) {
      return json({
        success: true,
        weekly_draft: weeklyDraft,
        skipped: "Discord Integration Settings are not configured"
      });
    }

    const integration = integrationQ.data;
    if (integration.mode === "production" && integration.production_enabled !== true) {
      return json({
        success: true,
        weekly_draft: weeklyDraft,
        skipped: "Production Discord publishing is disabled"
      });
    }

    const routeQ = await admin.from("guild_discord_event_routes")
      .select("enabled,channel_id")
      .eq("event_key", "dungeon_signup_opened")
      .maybeSingle();
    if (routeQ.error || !routeQ.data || routeQ.data.enabled !== true) {
      return json({
        success: true,
        weekly_draft: weeklyDraft,
        skipped: "Dungeon signup Forum route is not enabled"
      });
    }

    const forumChannelId = integration.mode === "test"
      ? String(integration.test_channel_id || "")
      : String(routeQ.data.channel_id || "");
    if (!/^\d{17,20}$/.test(forumChannelId)) {
      return json({
        success: true,
        weekly_draft: weeklyDraft,
        skipped: "Invalid Discord Forum channel ID"
      });
    }

    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    if (!botToken) {
      return json({ success: true, weekly_draft: weeklyDraft, skipped: "Discord bot token is not configured" });
    }

    const discordHeaders = {
      Authorization: "Bot " + botToken,
      "Content-Type": "application/json"
    };
    const forumApi = "https://discord.com/api/v10/channels/" + forumChannelId;
    const claimed = await admin.rpc("claim_due_dungeon_events", { p_limit: 20 });
    if (claimed.error) {
      return json({ success: false, message: "Unable to claim due Dungeon events: " + claimed.error.message }, 500);
    }

    const opened: string[] = [];
    const failed: Array<{ event_id: string; message: string }> = [];
    let refreshedEmbedMessageId: string | null = null;
    let refreshedSignupCount = 0;

    // Refresh the requested existing Dungeon signup embed in place.
    const requestedEmbedMessageId = "1584313067963949228";
    const requestedEventQ = await admin.from("dungeon_events")
      .select("id,dungeon_name,boss_name,event_date,status,discord_channel_id,discord_forum_channel_id,discord_embed_message_id")
      .eq("discord_embed_message_id", requestedEmbedMessageId)
      .maybeSingle();
    if (requestedEventQ.error) throw new Error("Unable to load requested Dungeon event: " + requestedEventQ.error.message);
    if (requestedEventQ.data) {
      const eventRow = requestedEventQ.data;
      const threadId = String(eventRow.discord_channel_id || "");
      if (threadId.length !== 19 || String(eventRow.discord_forum_channel_id || "") !== forumChannelId) {
        throw new Error("Requested Dungeon embed is not linked to the configured production Forum");
      }
      const [roundsQ, signupsQ] = await Promise.all([
        admin.from("dungeon_rounds").select("round_number,start_time,team_preset").eq("event_id", eventRow.id).order("round_number"),
        admin.from("dungeon_signups").select("queue_position,character_name_snapshot,game_class_snapshot,dps_text")
          .eq("event_id", eventRow.id).eq("status", "registered").order("queue_position", { ascending: true }).limit(80)
      ]);
      if (roundsQ.error || signupsQ.error) throw new Error("Unable to load Dungeon roster for embed refresh");
      const embeds = buildDungeonSignupEmbed(eventRow, roundsQ.data || [], eventRow.status === "closed", signupsQ.data || []);
      const updateResponse = await fetch("https://discord.com/api/v10/channels/" + threadId + "/messages/" + requestedEmbedMessageId, {
        method: "PATCH",
        headers: discordHeaders,
        body: JSON.stringify({
          embeds,
          components: eventRow.status === "closed" ? [] : getDungeonSignupComponents(String(eventRow.id)),
          allowed_mentions: { parse: [] }
        })
      });
      if (!updateResponse.ok) throw new Error("Requested Dungeon embed update failed: " + await discordError(updateResponse, "Discord API error"));
      refreshedEmbedMessageId = requestedEmbedMessageId;
      refreshedSignupCount = (signupsQ.data || []).length;
    } else {
      throw new Error("Requested Dungeon event was not found for message ID " + requestedEmbedMessageId);
    }

    // Backfill the separate role-notification message for already-open Dungeon events.
    const mentionBackfill = await admin.from("dungeon_events")
      .select("id,discord_channel_id,discord_mention_message_id")
      .eq("status", "open")
      .not("discord_channel_id", "is", null)
      .is("discord_mention_message_id", null)
      .limit(20);
    if (mentionBackfill.error) {
      console.error("[DUNGEON] Unable to load pending role notifications:", mentionBackfill.error.message);
    } else {
      for (const event of (mentionBackfill.data || []) as Array<Record<string, any>>) {
        const threadId = String(event.discord_channel_id || "");
        const eventId = String(event.id || "");
        if (!/^\d{17,20}$/.test(threadId)) continue;
        try {
          const roleIds = ["1482073441501970513","1571418707664568393","1486243901684846722"];
          const mentionResponse = await fetch("https://discord.com/api/v10/channels/" + threadId + "/messages", {
            method: "POST",
            headers: discordHeaders,
            body: JSON.stringify({
              content: "📣 เปิดรับสมัครลงดันประจำสัปดาห์\n<@&1482073441501970513> <@&1571418707664568393> <@&1486243901684846722>",
              allowed_mentions: { parse: [], roles: roleIds }
            })
          });
          if (!mentionResponse.ok) throw new Error(await discordError(mentionResponse, "Dungeon signup role notification failed"));
          const mentionMessage = await mentionResponse.json();
          const mentionSaved = await admin.from("dungeon_events")
            .update({ discord_mention_message_id: String(mentionMessage.id), updated_at: new Date().toISOString() })
            .eq("id", eventId)
            .is("discord_mention_message_id", null);
          if (mentionSaved.error) throw new Error(mentionSaved.error.message);
        } catch (mentionError) {
          failed.push({ event_id: eventId, message: mentionError instanceof Error ? mentionError.message : String(mentionError) });
        }
      }
    }

    for (const eventRow of (claimed.data || []) as Array<Record<string, any>>) {
      const eventId = String(eventRow.id || "");
      try {
        if (!eventRow.signup_closes_at || new Date(eventRow.signup_closes_at).getTime() <= new Date(eventRow.signup_opens_at).getTime()) {
          throw new Error("กรุณากำหนดเวลาปิดรับสมัครให้หลังเวลาเปิดรับสมัคร");
        }
        if (!String(eventRow.dungeon_name || "").trim() || !eventRow.event_date) {
          throw new Error("กรุณาระบุชื่อดันเจี้ยนและวันที่จัดกิจกรรม");
        }

        const roundsQ = await admin.from("dungeon_rounds")
          .select("round_number,start_time,team_preset")
          .eq("event_id", eventId)
          .order("round_number");
        if (roundsQ.error) throw new Error("Unable to load Dungeon rounds: " + roundsQ.error.message);

        const embed = buildDungeonSignupEmbed(eventRow, roundsQ.data || [], false);
        const components = getDungeonSignupComponents(eventId);
        const threadName = getDungeonForumPostTitle(eventRow);
        let threadId = String(eventRow.discord_channel_id || "");
        let messageId = String(eventRow.discord_embed_message_id || "");

        if (threadId && messageId) {
          const rename = await fetch("https://discord.com/api/v10/channels/" + threadId, {
            method: "PATCH",
            headers: discordHeaders,
            body: JSON.stringify({ name: threadName })
          });
          if (!rename.ok) throw new Error(await discordError(rename, "Discord Forum thread rename failed"));

          const patch = await fetch(
            "https://discord.com/api/v10/channels/" + threadId + "/messages/" + messageId,
            {
              method: "PATCH",
              headers: discordHeaders,
              body: JSON.stringify({ embeds: embed, components, allowed_mentions: { parse: [] } })
            }
          );
          if (!patch.ok) throw new Error(await discordError(patch, "Discord signup Embed update failed"));
        } else {
          // If Discord accepted a post but the database write failed, recover the
          // existing active Forum thread by its deterministic title before retrying.
          const forumChannelResponse = await fetch(forumApi, {
            headers: { Authorization: "Bot " + botToken }
          });
          if (!forumChannelResponse.ok) throw new Error(await discordError(forumChannelResponse, "Unable to inspect Dungeon Forum channel"));
          const forumChannel = await forumChannelResponse.json();
          const availableForumTags = Array.isArray(forumChannel.available_tags)
            ? forumChannel.available_tags.filter((tag: any) => /^\d{17,20}$/.test(String(tag.id || "")))
            : [];
          const requiredForumTag = availableForumTags.find((tag: any) =>
            /dungeon|ดัน|weekly|ประจำสัปดาห์/i.test(String(tag.name || ""))
          ) || availableForumTags[0] || null;
          const guildId = String(forumChannel.guild_id || "");
          if (!/^\d{17,20}$/.test(guildId)) throw new Error("Discord Forum channel did not return a valid guild ID");
          const activeResponse = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/threads/active", {
            headers: { Authorization: "Bot " + botToken }
          });
          if (!activeResponse.ok) throw new Error(await discordError(activeResponse, "Unable to check active Dungeon Forum posts"));
          const activeThreads = await activeResponse.json();
          const sameNameThreads = (activeThreads.threads || []).filter(
            (thread: any) => String(thread.name || "") === threadName
          );
          let existingThread: any = null;
          for (const candidate of sameNameThreads) {
            const starterResponse = await fetch(
              "https://discord.com/api/v10/channels/" + String(candidate.id) + "/messages/" + String(candidate.id),
              { headers: { Authorization: "Bot " + botToken } }
            );
            if (!starterResponse.ok) {
              throw new Error(await discordError(starterResponse, "Unable to verify matching Dungeon Forum post"));
            }
            const starterMessage = await starterResponse.json();
            const footerText = String(starterMessage.embeds?.[0]?.footer?.text || "");
            if (footerText.includes("#" + eventId.slice(0, 8))) {
              existingThread = candidate;
              break;
            }
          }

          if (existingThread?.id) {
            threadId = String(existingThread.id);
            messageId = threadId;
            const patch = await fetch(
              "https://discord.com/api/v10/channels/" + threadId + "/messages/" + messageId,
              {
                method: "PATCH",
                headers: discordHeaders,
                body: JSON.stringify({ embeds: embed, components, allowed_mentions: { parse: [] } })
              }
            );
            if (!patch.ok) throw new Error(await discordError(patch, "Existing Dungeon Forum post recovery failed"));
          } else {
            const post = await fetch(forumApi + "/threads", {
              method: "POST",
              headers: discordHeaders,
              body: JSON.stringify({
                name: threadName,
                auto_archive_duration: 10080,
                ...(requiredForumTag ? { applied_tags: [String(requiredForumTag.id)] } : {}),
                message: {
                  embeds: embed,
                  components,
                  allowed_mentions: { parse: [] }
                }
              })
            });
            if (!post.ok) throw new Error(await discordError(post, "Discord Dungeon Forum post failed"));
            const createdPost = await post.json();
            threadId = String(createdPost.id || "");
            messageId = String(createdPost.message?.id || createdPost.id || "");
            if (!/^\d{17,20}$/.test(threadId) || !/^\d{17,20}$/.test(messageId)) {
              throw new Error("Discord returned an invalid Forum post response");
            }
          }
        }

        const saved = await admin.from("dungeon_events").update({
          status: "open",
          discord_channel_id: threadId,
          discord_forum_channel_id: forumChannelId,
          discord_embed_message_id: messageId,
          discord_posting_at: null,
          discord_publish_error: null,
          updated_at: new Date().toISOString()
        }).eq("id", eventId);
        if (saved.error) throw new Error("Forum post exists but event link could not be saved: " + saved.error.message);

        const mentionMessageId = String(eventRow.discord_mention_message_id || "");
        if (!mentionMessageId) {
          const roleIds = ["1482073441501970513","1571418707664568393","1486243901684846722"];
          const mentionResponse = await fetch("https://discord.com/api/v10/channels/" + threadId + "/messages", {
            method: "POST",
            headers: discordHeaders,
            body: JSON.stringify({
              content: "📣 เปิดรับสมัครลงดันประจำสัปดาห์\n<@&1482073441501970513> <@&1571418707664568393> <@&1486243901684846722>",
              allowed_mentions: { parse: [], roles: roleIds }
            })
          });
          if (!mentionResponse.ok) throw new Error(await discordError(mentionResponse, "Dungeon signup role notification failed"));
          const mentionMessage = await mentionResponse.json();
          const mentionSaved = await admin.from("dungeon_events")
            .update({ discord_mention_message_id: String(mentionMessage.id), updated_at: new Date().toISOString() })
            .eq("id", eventId);
          if (mentionSaved.error) throw new Error("Role notification sent but Message ID could not be saved: " + mentionSaved.error.message);
        }
        opened.push(eventId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await admin.from("dungeon_events").update({
          discord_posting_at: null,
          discord_publish_error: message.slice(0, 1000),
          updated_at: new Date().toISOString()
        }).eq("id", eventId);
        failed.push({ event_id: eventId, message });
      }
    }

    // Close signup automatically when its Bangkok-configured deadline is reached.
    const dueCloseQ = await admin.from("dungeon_events")
      .select("id,dungeon_name,boss_name,event_date,description,status,discord_channel_id,discord_forum_channel_id,discord_embed_message_id")
      .eq("status", "open")
      .not("signup_closes_at", "is", null)
      .lte("signup_closes_at", new Date().toISOString())
      .not("discord_channel_id", "is", null)
      .not("discord_embed_message_id", "is", null)
      .limit(20);
    if (dueCloseQ.error) {
      return json({
        success: false,
        message: "Unable to load Dungeon events due to close: " + dueCloseQ.error.message,
        weekly_draft: weeklyDraft,
        opened,
        failed
      }, 500);
    }

    const closed: string[] = [];
    for (const eventRow of (dueCloseQ.data || []) as Array<Record<string, any>>) {
      const threadId = String(eventRow.discord_channel_id);
      const messageId = String(eventRow.discord_embed_message_id);
      try {
        const roundsQ = await admin.from("dungeon_rounds")
          .select("round_number,start_time,team_preset")
          .eq("event_id", eventRow.id)
          .order("round_number");
        if (roundsQ.error) throw new Error("Unable to load Dungeon rounds for close: " + roundsQ.error.message);

        const signupsQ = await admin.from("dungeon_signups")
          .select("queue_position,character_name_snapshot,game_class_snapshot,dps_text")
          .eq("event_id", eventRow.id)
          .eq("status", "registered")
          .order("queue_position", { ascending: true })
          .limit(80);
        if (signupsQ.error) throw new Error("Unable to load Dungeon signups for close: " + signupsQ.error.message);

        const embeds = buildDungeonSignupEmbed(eventRow, roundsQ.data || [], true, signupsQ.data || []);
        const patch = await fetch(
          "https://discord.com/api/v10/channels/" + threadId + "/messages/" + messageId,
          {
            method: "PATCH",
            headers: discordHeaders,
            body: JSON.stringify({ embeds, components: [], allowed_mentions: { parse: [] } })
          }
        );
        if (!patch.ok) throw new Error(await discordError(patch, "Discord Dungeon signup close failed"));

        const saved = await admin.from("dungeon_events")
          .update({ status: "closed", updated_at: new Date().toISOString() })
          .eq("id", eventRow.id)
          .eq("status", "open");
        if (saved.error) throw new Error("Discord post closed but database status update failed: " + saved.error.message);
        closed.push(String(eventRow.id));
      } catch (error) {
        failed.push({
          event_id: String(eventRow.id),
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return json({
      success: failed.length === 0,
      weekly_draft: weeklyDraft,
      refreshed_embed_message_id: refreshedEmbedMessageId,
      refreshed_signup_count: refreshedSignupCount,
      opened,
      closed,
      failed
    }, failed.length ? 207 : 200);
  } catch (error) {
    console.error("[DUNGEON WEEKLY SCHEDULER]", error);
    return json({ success: false, message: error instanceof Error ? error.message : String(error) }, 500);
  }
});
