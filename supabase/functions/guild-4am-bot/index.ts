import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const encoder = new TextEncoder();

function hexToBytes(value: string): Uint8Array {
  if (!/^[0-9a-f]+$/i.test(value) || value.length % 2 !== 0) {
    throw new Error("Invalid hexadecimal value");
  }
  return new Uint8Array(value.match(/.{2}/g)!.map((part) => parseInt(part, 16)));
}

async function verifyDiscordRequest(request: Request, rawBody: string): Promise<boolean> {
  const publicKey = Deno.env.get("DISCORD_APPLICATION_PUBLIC_KEY") || "";
  const signature = request.headers.get("x-signature-ed25519") || "";
  const timestamp = request.headers.get("x-signature-timestamp") || "";
  if (!publicKey || !signature || !timestamp) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexToBytes(signature),
      encoder.encode(timestamp + rawBody),
    );
  } catch (error) {
    console.error("[REWARD DEBUG] Signature verification exception:", error instanceof Error ? error.message : String(error));
    return false;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function syncWarSignupViaCanonical(supabaseUrl: string, serviceRoleKey: string, eventId: string, notifySignupOpen = false) {
  const baseUrl = supabaseUrl.endsWith("/") ? supabaseUrl.slice(0, -1) : supabaseUrl;
  const response = await fetch(baseUrl + "/functions/v1/discord-guild-activity-notify", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + serviceRoleKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ kind: "war_signup", event_id: eventId, internal_sync: true, notify_signup_open: notifySignupOpen }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true || result.skipped === true) {
    throw new Error(String(result.message || result.details || "Canonical Guild War Discord sync failed") + " (HTTP " + response.status + ")");
  }
  return result;
}

let websiteCommandRegistrationPromise: Promise<{ registered: boolean; commandId?: string }> | null = null;

async function ensureWebsiteSlashCommandRegistered(): Promise<{ registered: boolean; commandId?: string }> {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
  const guildId = Deno.env.get("DISCORD_GUILD_ID") || "";
  if (!botToken || !guildId) throw new Error("Discord bot configuration is incomplete");

  const headers = { Authorization: "Bot " + botToken, "Content-Type": "application/json" };
  const appResponse = await fetch("https://discord.com/api/v10/oauth2/applications/@me", { headers });
  if (!appResponse.ok) throw new Error("Could not resolve Discord application (" + appResponse.status + "): " + (await appResponse.text()).slice(0, 300));
  const application = await appResponse.json();
  let applicationId = String(application.id || "");
  if (!/^\d{17,20}$/.test(applicationId)) {
    try {
      const tokenPrefix = botToken.split(".")[0];
      const decodedId = atob(tokenPrefix.replace(/-/g, "+").replace(/_/g, "/"));
      if (/^\d{17,20}$/.test(decodedId)) applicationId = decodedId;
    } catch {
      // API response remains the primary source.
    }
  }
  if (!/^\d{17,20}$/.test(applicationId)) throw new Error("Discord application ID is unavailable");

  const commandsUrl = "https://discord.com/api/v10/applications/" + applicationId + "/guilds/" + guildId + "/commands";
  const commandsResponse = await fetch(commandsUrl, { headers });
  if (!commandsResponse.ok) throw new Error("Could not read Discord guild commands (" + commandsResponse.status + "): " + (await commandsResponse.text()).slice(0, 300));
  const commands = await commandsResponse.json();
  const desired = [
    { name: "website", description: "แสดงลิงก์เว็บไซต์ 4AM", type: 1, default_member_permissions: null },
    { name: "profile", description: "ดูข้อมูลสมาชิกของตัวเอง", type: 1 },
    { name: "war", description: "ดูรายการวอร์และสถานะลงชื่อของตัวเอง", type: 1 },
    { name: "war-signup", description: "เปิดเมนูลงชื่อเข้าร่วม Guild War หรือ SCRIM", type: 1 },
    { name: "portfolio-status", description: "ตรวจสอบสถานะการส่งแฟ้มรอบปัจจุบัน", type: 1 },
    { name: "guild-info", description: "ดูข้อมูลภาพรวม 4AM GUILD", type: 1 },
    { name: "h", description: "แสดงคำสั่งทั้งหมดของบอท 4AM GUILD", type: 1 },
    { name: "warleave", description: "เปิดเมนูแจ้งลาวอร์", type: 1, default_member_permissions: "0" },
    { name: "war-checkin", description: "เลือกอีเวนต์และเปิดระบบยืนยันความพร้อมวอร์", type: 1 },
    { name: "refresh-leave-center", description: "รีเฟรชประกาศ WAR LEAVE CENTER ในห้องแจ้งลาวอร์", type: 1 },
    {
      name: "edit-profile",
      description: "แก้ไขชื่อตัวละคร อาชีพ และสังกัดของตัวเอง",
      type: 1,
      // No slash-command options: /edit-profile opens a prefilled Discord modal.
      options: []
    }
  ];
  async function discordCommandRequest(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await fetch(url, init);
      if (response.status !== 429 || attempt === 3) return response;
      const rateLimit = await response.clone().json().catch(() => ({}));
      const retryAfter = Number(rateLimit.retry_after || 1);
      const waitMs = Math.min(6000, Math.max(250, retryAfter * 1000 + 200));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    throw new Error("Discord command request retry limit reached");
  }

  let helpCommandId = "";
  let changed = false;
  for (const payload of desired) {
    const existing = Array.isArray(commands) ? commands.find((command: any) => command.name === payload.name && Number(command.type || 1) === 1) : null;
    if (existing?.id) {
      const permissionsMatch = String(existing.default_member_permissions ?? "") === String(payload.default_member_permissions ?? "");
      const optionsMatch = !("options" in payload) || JSON.stringify(existing.options || []) === JSON.stringify(payload.options || []);
      const needsUpdate =
        existing.description !== payload.description ||
        Number(existing.type || 1) !== Number(payload.type || 1) ||
        !permissionsMatch ||
        !optionsMatch;
      if (needsUpdate) {
        const updateResponse = await discordCommandRequest(commandsUrl + "/" + existing.id, { method: "PATCH", headers, body: JSON.stringify(payload) });
        if (!updateResponse.ok) throw new Error("Could not update /" + payload.name + " command (" + updateResponse.status + "): " + (await updateResponse.text()).slice(0, 300));
        const updated = await updateResponse.json();
        changed = true;
        if (payload.name === "h") helpCommandId = String(updated.id || existing.id);
      } else if (payload.name === "h") {
        helpCommandId = String(existing.id);
      }
    } else {
      const createResponse = await discordCommandRequest(commandsUrl, { method: "POST", headers, body: JSON.stringify(payload) });
      if (!createResponse.ok) throw new Error("Could not create /" + payload.name + " command (" + createResponse.status + "): " + (await createResponse.text()).slice(0, 300));
      const created = await createResponse.json();
      changed = true;
      if (payload.name === "h") helpCommandId = String(created.id || "");
    }
  }

  // Discord does not allow bot tokens to call the guild command-permissions endpoint.
  // Keep command registration separate; configure role-specific access in Server Settings > Integrations.
  return { registered: changed, commandId: helpCommandId || undefined };
}

function discordMessage(content: string, eventId: string, count: number) {
  return {
    content,
    components: [{
      type: 1,
      components: [
        { type: 2, style: 3, label: "ลงชื่อเข้าร่วม", custom_id: "reward_join:" + eventId },
        { type: 2, style: 2, label: "ยกเลิกการลงชื่อ", custom_id: "reward_leave:" + eventId },
        { type: 2, style: 2, label: "ผู้ลงชื่อ " + count + " คน", custom_id: "reward_count:" + eventId, disabled: true },
      ],
    }],
  };
}

function getOption(options: Array<Record<string, unknown>>, name: string): string {
  const option = options.find((item) => item.name === name);
  return typeof option?.value === "string" ? option.value : "";
}

async function publishWarLeaveCenterPanel(admin: any, botToken: string) {
  const channelId = "1482757922625683686";
  if (!/^\d{17,20}$/.test(channelId) || !botToken) throw new Error("Discord leave-center configuration is incomplete");
  const { data: existing, error: lookupError } = await admin.from("discord_embed_messages")
    .select("channel_id,message_id")
    .eq("event_key", "war_leave_center_panel").eq("record_id", "global").eq("message_type", "primary").maybeSingle();
  if (lookupError) throw new Error("อ่าน Message ID เดิมไม่สำเร็จ: " + lookupError.message);

  const gifUrl = "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/leave-war-4am.gif";
  const payload = {
    // Clear any legacy GIF URL from message content; keep one embed with the GIF at its bottom.
    content: "",
    embeds: [{
      title: "4AM · WAR LEAVE CENTER",
      description: "ศูนย์กลางแจ้งลาวอร์ 4AM\n\nแจ้งลาผ่านปุ่มด้านล่างได้เลย ระบบจะบันทึกข้อมูลและเชื่อมโยงกับเว็บไซต์ 4AM โดยอัตโนมัติ",
      color: 0xD92D45,
      fields: [
        {
          name: "\n📌 วิธีแจ้งลา",
          value: "1. เลือกปุ่ม **แจ้งลา** ที่คุณต้องการ\n• **แจ้งลาวอร์** — แจ้งลาวอร์ Event ในสัปดาห์นั้นๆ\n• **แจ้งล่วงหน้า** — แจ้งลาวอร์ Event ในอนาคต\n• **แจ้งช่วงที่ไม่สะดวก** — แจ้งแบบระบุช่วงวันที่เท่าไหร่ถึงเท่าไหร่\n2. เลือกประเภทวอร์ ระบุวันที่และเหตุผลให้ครบถ้วน\n3. ตรวจสอบประวัติคำแจ้งของคุณได้ที่ **คำแจ้งของฉัน**",
          inline: false
        },
        {
          name: "\n⏰ กำหนดเวลาการแจ้งลา",
          value: "• **GUILD WAR / SCRIM:** แจ้งลาได้จนถึงกำหนดปิดแจ้งลาของ Event ที่เลือก ซึ่งแยกจากเวลาปิดรับสมัคร\n• สามารถแจ้งลาล่วงหน้าได้ เช่น วอร์ของสัปดาห์หน้า\n• สามารถแจ้งลาช่วงที่ไม่สะดวกได้ เช่น คุณติดงานไม่ว่าง 2 อาทิตย์ ก็เลือกช่วงวันที่เท่าไหร่ถึงวันที่เท่าไหร่",
          inline: false
        }
      ],
      footer: { text: "4AM GUILD · War Leave Center" },
      image: { url: gifUrl }
    }],
    components: [
      { type: 1, components: [
        { type: 2, style: 4, label: "แจ้งลาวอร์", custom_id: "warleave_submit", emoji: { name: "📝" } },
        { type: 2, style: 2, label: "แจ้งล่วงหน้า", custom_id: "warleave_future", emoji: { name: "📅" } },
        { type: 2, style: 2, label: "แจ้งช่วงไม่สะดวก", custom_id: "warleave_availability", emoji: { name: "📆" } },
        { type: 2, style: 2, label: "คำแจ้งของฉัน", custom_id: "warleave_mine", emoji: { name: "📂" } }
      ]}
    ],
    allowed_mentions: { parse: [] }
  };

  let method = "POST";
  let endpoint = "https://discord.com/api/v10/channels/" + channelId + "/messages";
  if (existing?.message_id) {
    const oldChannel = String(existing.channel_id || channelId);
    const oldMessageId = String(existing.message_id);
    const oldUrl = "https://discord.com/api/v10/channels/" + encodeURIComponent(oldChannel) + "/messages/" + encodeURIComponent(oldMessageId);
    const check = await fetch(oldUrl, { headers: { Authorization: "Bot " + botToken } });
    if (check.ok) {
      method = "PATCH";
      endpoint = oldUrl;
    } else if (check.status !== 404) {
      throw new Error("ตรวจสอบข้อความ WAR LEAVE CENTER เดิมไม่สำเร็จ (" + check.status + ") จึงหยุดเพื่อป้องกันการสร้างข้อความซ้ำ");
    }
  }

  const posted = await fetch(endpoint, {
    method,
    headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!posted.ok) throw new Error("Discord API " + posted.status + ": " + (await posted.text()).slice(0, 500));
  const message = await posted.json();
  const { error: registryError } = await admin.from("discord_embed_messages").upsert({
    event_key: "war_leave_center_panel", record_id: "global", message_type: "primary",
    channel_id: channelId, message_id: String(message.id), source: "automation",
    last_payload: message, linked_by: null, linked_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }, { onConflict: "event_key,record_id,message_type" });
  if (registryError) throw new Error("อัปเดตข้อความแล้ว แต่บันทึก Message ID ไม่สำเร็จ: " + registryError.message);
  return { action: method === "PATCH" ? "updated" : "posted", channel_id: channelId, message_id: String(message.id), gif: gifUrl };
}


const MEMBER_PROFILE_CHANNEL_ID = "1484069016413929542";
const MEMBER_PROFILE_LOG_CHANNEL_ID = "1580636946575917196";
const MEMBER_PROFILE_CLASSES = ["Ironclad","Bloodstrom","Celestune","Numina","Sylph","Nightwaker","Dragonsvelte","Mystech"];

function memberProfilePanelPayload() {
  return {
    content: "",
    embeds: [{
      author: { name: "4AM GUILD  /  MEMBER CENTER" },
      title: "จัดการข้อมูลตัวละคร",
      description: [
        "อัปเดตข้อมูลตัวละครของคุณให้ถูกต้องอยู่เสมอ",
        "",
        "เลือกเมนูที่ต้องการ ระบบจะแสดงข้อมูลเดิมและข้อมูลใหม่ให้ตรวจสอบก่อนยืนยันบันทึก"
      ].join("\n"),
      color: 0xA61E35,
      image: { url: "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/editcharacter-class.jpeg" },
      fields: [
        {
          name: "✏️  ชื่อตัวละคร",
          value: "แก้ไขชื่อที่ใช้ภายในเกม Sword of Justice",
          inline: false
        },
        {
          name: "🛡️  อาชีพ",
          value: "เลือกคลาสตัวละครจากทั้งหมด 8 คลาสของ 4AM",
          inline: false
        },
        {
          name: "⚡  อัปเดตพร้อมกัน",
          value: "เปลี่ยนทั้งชื่อตัวละครและอาชีพในรายการเดียว",
          inline: false
        }
      ],
      footer: { text: "4AM GUILD  •  ตรวจสอบข้อมูลก่อนยืนยันทุกครั้ง" }
    }],
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "แก้ไขชื่อตัวละคร", emoji: { name: "✏️" }, custom_id: "member_profile_start:name" },
      { type: 2, style: 2, label: "เปลี่ยนอาชีพ", emoji: { name: "🛡️" }, custom_id: "member_profile_start:class" },
      { type: 2, style: 4, label: "แก้ไขทั้งสองอย่าง", emoji: { name: "⚡" }, custom_id: "member_profile_start:both" }
    ]}],
    allowed_mentions: { parse: [] }
  };
}

function memberProfileBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function ensureMemberProfileClassEmojis(botToken: string, guildId: string): Promise<Record<string, {id:string;name:string}>> {
  const auth = { Authorization: "Bot " + botToken };
  const list = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/emojis", { headers: auth });
  if (!list.ok) { console.warn("[MEMBER PROFILE] Cannot read guild emoji list:", list.status); return {}; }
  const existing = await list.json();
  const found: Record<string, {id:string;name:string}> = {};
  for (const cls of MEMBER_PROFILE_CLASSES) {
    const name = "4am_" + cls.toLowerCase();
    const match = Array.isArray(existing) ? existing.find((e:any) => e.name === name) : null;
    if (match?.id) { found[cls] = { id: String(match.id), name }; continue; }
    try {
      const asset = await fetch("https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/class-icon/" + cls + ".png");
      if (!asset.ok) continue;
      const bytes = new Uint8Array(await asset.arrayBuffer());
      if (!bytes.length || bytes.length > 256 * 1024) continue;
      const created = await fetch("https://discord.com/api/v10/guilds/" + guildId + "/emojis", {
        method: "POST",
        headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
        body: JSON.stringify({ name, image: "data:image/png;base64," + memberProfileBytesToBase64(bytes), roles: [] })
      });
      if (created.ok) { const emoji = await created.json(); found[cls] = { id: String(emoji.id), name }; }
      else console.warn("[MEMBER PROFILE] Emoji upload unavailable:", cls, created.status);
    } catch (error) { console.warn("[MEMBER PROFILE] Emoji upload failed:", cls, String(error)); }
  }
  return found;
}

async function syncMemberProfileStickyPanel(admin: any, botToken: string, guildId: string) {
  const registry = await admin.from("discord_embed_messages").select("channel_id,message_id,last_payload")
    .eq("event_key","member_profile_sticky_panel").eq("record_id","global").eq("message_type","primary").maybeSingle();
  if (registry.error) throw new Error(registry.error.message);
  const emojis = await ensureMemberProfileClassEmojis(botToken, guildId);
  const channelState = await fetch("https://discord.com/api/v10/channels/" + MEMBER_PROFILE_CHANNEL_ID, { headers: { Authorization: "Bot " + botToken } });
  if (!channelState.ok) throw new Error("อ่านสถานะห้องแจ้งเปลี่ยนชื่อไม่สำเร็จ (" + channelState.status + ")");
  const latest = await channelState.json();
  const latestId = String(latest.last_message_id || "");
  const oldId = String(registry.data?.message_id || "");
  const oldEmojis = registry.data?.last_payload?._4am_class_emojis || {};
  if (oldId && latestId === oldId && JSON.stringify(oldEmojis) === JSON.stringify(emojis))
    return { success: true, action: "unchanged", message_id: oldId, class_emojis: Object.keys(emojis).length };
  if (oldId) {
    const del = await fetch("https://discord.com/api/v10/channels/" + MEMBER_PROFILE_CHANNEL_ID + "/messages/" + oldId, { method: "DELETE", headers: { Authorization: "Bot " + botToken } });
    if (!del.ok && del.status !== 404) throw new Error("ย้าย Sticky Embed ไม่สำเร็จ (" + del.status + ")");
  }
  const posted = await fetch("https://discord.com/api/v10/channels/" + MEMBER_PROFILE_CHANNEL_ID + "/messages", {
    method: "POST", headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
    body: JSON.stringify(memberProfilePanelPayload())
  });
  if (!posted.ok) throw new Error("สร้าง Sticky Embed ไม่สำเร็จ (" + posted.status + "): " + (await posted.text()).slice(0,300));
  const message = await posted.json();
  const saved = await admin.from("discord_embed_messages").upsert({
    event_key:"member_profile_sticky_panel", record_id:"global", message_type:"primary",
    channel_id:MEMBER_PROFILE_CHANNEL_ID, message_id:String(message.id), source:"automation",
    last_payload:{...message,_4am_class_emojis:emojis}, linked_by:null, linked_at:new Date().toISOString(), updated_at:new Date().toISOString()
  }, { onConflict:"event_key,record_id,message_type" });
  if (saved.error) throw new Error("ส่ง Embed แล้วแต่บันทึก Message ID ไม่สำเร็จ: " + saved.error.message);
  return { success:true, action:"reposted", message_id:String(message.id), class_emojis:Object.keys(emojis).length };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method === "GET") {
    const requestUrl = new URL(request.url);
    if (requestUrl.searchParams.get("action") === "publish-war-leave-panel") {
      const secret = request.headers.get("x-war-signup-cron-secret") || "";
      if (!secret) return jsonResponse({ success: false, error: "Unauthorized" }, 401);
      const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
      const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
      if (!supabaseUrl || !serviceRoleKey || !botToken) return jsonResponse({ success: false, error: "Missing server configuration" }, 500);
      const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const authCheck = await admin.rpc("verify_war_signup_cron_secret", { p_secret: secret });
      if (authCheck.error || authCheck.data !== true) return jsonResponse({ success: false, error: "Unauthorized" }, 401);
      try {
        const result = await publishWarLeaveCenterPanel(admin, botToken);
        return jsonResponse({ success: true, ...result });
      } catch (error) {
        console.error("[WAR LEAVE CENTER] Publish failed:", error instanceof Error ? error.message : String(error));
        return jsonResponse({ success: false, error: error instanceof Error ? error.message : "Publish failed" }, 502);
      }
    }
    try {
      const result = await ensureWebsiteSlashCommandRegistered();
      return jsonResponse({ success: true, command: "/website", ...result });
    } catch (error) {
      console.error("[DISCORD COMMAND REGISTRATION] /website failed:", error instanceof Error ? error.message : String(error));
      return jsonResponse({ success: false, error: error instanceof Error ? error.message : "Command registration failed" }, 502);
    }
  }
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);


  // Scheduled war-signup deadline sync. Authenticated with a Vault-backed secret.
  const cronSecret = request.headers.get("x-war-signup-cron-secret");
  if (cronSecret) {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    if (!supabaseUrl || !serviceRoleKey || !botToken) {
      return jsonResponse({ success: false, error: "Missing required server configuration" }, 500);
    }
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const authCheck = await admin.rpc("verify_war_signup_cron_secret", { p_secret: cronSecret });
    if (authCheck.error || authCheck.data !== true) {
      return jsonResponse({ success: false, error: "Unauthorized" }, 401);
    }
    const cronBody = await request.json().catch(() => ({}));

    if (String(cronBody.kind || "") === "member_profile_sticky_sync") {
      const guildId = Deno.env.get("DISCORD_GUILD_ID") || "";
      if (!guildId) return jsonResponse({ success:false, error:"DISCORD_GUILD_ID is missing" },500);
      try { return jsonResponse(await syncMemberProfileStickyPanel(admin, botToken, guildId)); }
      catch (error) {
        console.error("[MEMBER PROFILE STICKY] Sync failed:", error instanceof Error ? error.message : String(error));
        return jsonResponse({ success:false, error:error instanceof Error ? error.message : "Sticky sync failed" },502);
      }
    }


    // Supabase leave-request triggers enqueue notifications through this authenticated endpoint.
    if (String(cronBody.kind || "") === "war_leave_notice") {
      const requestType = String(cronBody.request_type || "");
      const requestId = String(cronBody.request_id || "");
      if (!["event", "future"].includes(requestType) || !/^[0-9a-f-]{36}$/i.test(requestId)) {
        return jsonResponse({ success: false, error: "Invalid war leave notification payload" }, 400);
      }
      const { data: sentAlready, error: sentCheckError } = await admin.from("discord_embed_messages")
        .select("message_id").eq("event_key", "war_leave_notice").eq("record_id", requestId).eq("message_type", "primary").maybeSingle();
      if (sentCheckError) return jsonResponse({ success: false, error: sentCheckError.message }, 500);
      if (sentAlready?.message_id) return jsonResponse({ success: true, already_sent: true, message_id: sentAlready.message_id });

      let leave: any = null;
      let event: any = null;
      let member: any = null;
      if (requestType === "future") {
        const q = await admin.from("war_leave_future_requests")
          .select("id,member_id,event_date,registration_type,reason,created_at,cancelled_at")
          .eq("id", requestId).maybeSingle();
        if (q.error || !q.data || q.data.cancelled_at) return jsonResponse({ success: false, error: q.error?.message || "Future leave request not found or cancelled" }, 404);
        leave = q.data;
        const m = await admin.from("guild_members").select("character_name,nickname").eq("user_id", leave.member_id).maybeSingle();
        if (m.error || !m.data) return jsonResponse({ success: false, error: m.error?.message || "Guild member not found" }, 404);
        member = m.data;
      } else {
        const q = await admin.from("war_leave_requests")
          .select("id,member_id,event_id,reason,status,created_at,withdrawn_at")
          .eq("id", requestId).maybeSingle();
        if (q.error || !q.data || q.data.withdrawn_at) return jsonResponse({ success: false, error: q.error?.message || "War leave request not found or withdrawn" }, 404);
        leave = q.data;
        const [e, m] = await Promise.all([
          admin.from("war_events").select("event_name,event_date,registration_type,start_time").eq("id", leave.event_id).maybeSingle(),
          admin.from("guild_members").select("character_name,nickname").eq("user_id", leave.member_id).maybeSingle()
        ]);
        if (e.error || !e.data || m.error || !m.data) return jsonResponse({ success: false, error: e.error?.message || m.error?.message || "Leave event/member not found" }, 404);
        event = e.data;
        member = m.data;
      }

      const channelId = "1577369859275104307";
      const dateValue = requestType === "future" ? leave.event_date : event.event_date;
      const dateLabel = String(dateValue || "").split("-").reverse().join("/");
      const registrationType = requestType === "future" ? leave.registration_type : event.registration_type;
      const activityLabel = registrationType === "practice" ? "SCRIM" : "GUILD WAR";
      const memberName = String(member.character_name || member.nickname || "สมาชิก 4AM");
      const noticePayload = {
        embeds: [{
          title: requestType === "future" ? "4AM GUILD · แจ้งลาวอร์ล่วงหน้า" : "4AM GUILD · แจ้งลาวอร์",
          description: "**" + memberName.slice(0, 100) + "**\n" + activityLabel + " · " + dateLabel +
            (event?.event_name ? "\nกิจกรรม: " + String(event.event_name).slice(0, 150) : ""),
          color: 0xD92D45,
          fields: [{ name: "เหตุผล", value: String(leave.reason || "ไม่ได้ระบุ").slice(0, 1000), inline: false }],
          footer: { text: "4AM GUILD · War Leave Notifications" },
          timestamp: new Date().toISOString()
        }],
        allowed_mentions: { parse: [] }
      };
      const posted = await fetch("https://discord.com/api/v10/channels/" + channelId + "/messages", {
        method: "POST",
        headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
        body: JSON.stringify(noticePayload)
      });
      if (!posted.ok) return jsonResponse({ success: false, error: "Discord leave notification failed (" + posted.status + "): " + (await posted.text()).slice(0, 400) }, 502);
      const message = await posted.json();
      const saved = await admin.from("discord_embed_messages").upsert({
        event_key: "war_leave_notice", record_id: requestId, message_type: "primary",
        channel_id: channelId, message_id: String(message.id), source: "automation",
        last_payload: message, linked_by: null, linked_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }, { onConflict: "event_key,record_id,message_type" });
      if (saved.error) return jsonResponse({ success: false, error: "ส่งแจ้งเตือนแล้วแต่บันทึก Message ID ไม่สำเร็จ: " + saved.error.message, message_id: String(message.id) }, 500);
      return jsonResponse({ success: true, message_id: String(message.id), channel_id: channelId, request_type: requestType });
    }

    const forcedEventId = String(cronBody.event_id || "");
    if (forcedEventId && !/^[0-9a-f-]{36}$/i.test(forcedEventId)) {
      return jsonResponse({ success: false, error: "Invalid event_id" }, 400);
    }
    // Publish/refresh each signup announcement exactly once when its scheduled opening time arrives.
    // Existing Discord messages are patched so scheduled opening mentions are not lost.
    const dueOpeningsQ = await admin.from("war_events")
      .select("id,event_name,signup_opens_at")
      .eq("status", "open")
      .in("registration_type", ["official", "practice"])
      .is("discord_signup_open_notified_at", null)
      .not("signup_opens_at", "is", null)
      .lte("signup_opens_at", new Date().toISOString());
    let opened = 0;
    const openingFailures: Array<{ event_id: string; status: string; detail: string }> = [];
    if (dueOpeningsQ.error) {
      openingFailures.push({ event_id: "scheduled_openings", status: "DATABASE", detail: dueOpeningsQ.error.message });
    } else {
      for (const dueEvent of dueOpeningsQ.data || []) {
        try {
          await syncWarSignupViaCanonical(supabaseUrl, serviceRoleKey, String(dueEvent.id), true);
          opened++;
        } catch (openingError) {
          const detail = openingError instanceof Error ? openingError.message : String(openingError);
          openingFailures.push({ event_id: String(dueEvent.id), status: "OPEN_PUBLISH_FAILED", detail: detail.slice(0, 400) });
          console.error("[WAR SIGNUP OPEN] Scheduled Discord publication failed", dueEvent.id, detail);
        }
      }
    }

    let eventsQuery = admin.from("war_events")
      .select("id,event_name,event_date,start_time,discord_message_id,discord_channel_id,signup_closes_at,status,discord_signup_is_closed,discord_signup_closed_notified_at")
      .not("discord_message_id", "is", null)
      .not("signup_closes_at", "is", null);
    if (forcedEventId) eventsQuery = eventsQuery.eq("id", forcedEventId);

    const [eventsQ, routeQ, closedRouteQ, settingsQ] = await Promise.all([
      eventsQuery,
      admin.from("guild_discord_event_routes")
        .select("channel_id,enabled")
        .eq("event_key", "war_signup_opened")
        .maybeSingle(),
      admin.from("guild_discord_event_routes")
        .select("channel_id,enabled")
        .eq("event_key", "war_signup_closed")
        .maybeSingle(),
      admin.from("guild_discord_integration_settings")
        .select("mode,test_channel_id,production_enabled")
        .eq("id", 1)
        .maybeSingle(),
    ]);
    if (eventsQ.error) return jsonResponse({ success: false, error: eventsQ.error.message }, 500);
    if (settingsQ.error || !settingsQ.data) {
      return jsonResponse({ success: false, error: "Discord integration settings are unavailable" }, 503);
    }
    const mode = String(settingsQ.data.mode || "");
    let fallbackChannelId = "";
    if (mode === "test" && routeQ.data?.enabled === true) {
      fallbackChannelId = String(settingsQ.data.test_channel_id || "");
    } else if (mode === "production" && settingsQ.data.production_enabled === true && routeQ.data?.enabled === true) {
      fallbackChannelId = String(routeQ.data.channel_id || "");
    }

    let updated = 0;
    let skipped = 0;
    const failures: Array<{ event_id: string; status: number | string; detail: string }> = openingFailures.slice();
    for (const event of eventsQ.data || []) {
      // Always update an existing Discord message in the channel where it was
      // originally created. The fallback is only for legacy rows without it.
      const channelId = String(event.discord_channel_id || fallbackChannelId || "");
      if (!/^\d{17,20}$/.test(channelId)) {
        failures.push({ event_id: event.id, status: "NO_ROUTE", detail: "No valid channel is stored for this signup message" });
        continue;
      }
      const deadline = new Date(event.signup_closes_at).getTime();
      const shouldBeClosed = event.status === "cancelled" || !Number.isFinite(deadline) || Date.now() >= deadline;
      if (event.discord_signup_is_closed === shouldBeClosed && !forcedEventId) {
        skipped++;
        continue;
      }
      try {
        await syncWarSignupViaCanonical(supabaseUrl, serviceRoleKey, String(event.id));
      } catch (syncError) {
        const detail = syncError instanceof Error ? syncError.message : String(syncError);
        failures.push({ event_id: event.id, status: "CANONICAL_SYNC_FAILED", detail: detail.slice(0, 400) });
        console.error("[WAR SIGNUP DEADLINE] Canonical Discord sync failed", event.id, detail);
        continue;
      }
      const saved = await admin.from("war_events")
        .update({ discord_signup_is_closed: shouldBeClosed })
        .eq("id", event.id);
      if (saved.error) {
        failures.push({ event_id: event.id, status: "database", detail: saved.error.message });
        console.error("[WAR SIGNUP DEADLINE] State save failed", event.id, saved.error.message);
        continue;
      }
      updated++;

      // Only announce the transition that this cron run actually closed.
      // This avoids replaying closure notices for historical events.
      if (shouldBeClosed && event.discord_signup_is_closed !== true && !event.discord_signup_closed_notified_at && closedRouteQ.data?.enabled === true) {
        const { data: existingClosedMessage } = await admin.from("discord_embed_messages").select("channel_id,message_id")
          .eq("event_key", "war_signup_closed").eq("record_id", event.id).eq("message_type", "primary").maybeSingle();
        let closedChannelId = "";
        if (existingClosedMessage?.channel_id) closedChannelId = String(existingClosedMessage.channel_id);
        else if (mode === "test") closedChannelId = String(settingsQ.data.test_channel_id || "");
        else if (mode === "production" && settingsQ.data.production_enabled === true && closedRouteQ.data?.enabled === true) closedChannelId = String(closedRouteQ.data.channel_id || "");
        if (!/^\d{17,20}$/.test(closedChannelId)) {
          const detail = "No valid Production route configured for war_signup_closed";
          failures.push({ event_id: event.id, status: "CLOSED_ROUTE_MISSING", detail });
          await admin.from("war_events").update({ discord_signup_closed_error: detail }).eq("id", event.id);
        } else {
          const dateLabel = event.event_date ? String(event.event_date).split("-").reverse().join("/") : "-";
          const timeLabel = String(event.start_time || "").slice(0, 5);
          const noticePayload = {
            embeds: [{
              title: "4AM GUILD · ปิดรับสมัคร Guild War",
              description: "**" + String(event.event_name || "Guild War").slice(0, 180) + "**\\n" + dateLabel + (timeLabel ? " · " + timeLabel : ""),
              color: 0xD92D45,
              fields: [{ name: "สถานะ", value: "🔒 ปิดรับสมัครแล้ว", inline: true }],
              footer: { text: "4AM GUILD · War Signup" },
              timestamp: new Date().toISOString(),
            }],
            allowed_mentions: { parse: [] },
          };
          const noticeUrl = "https://discord.com/api/v10/channels/" + encodeURIComponent(closedChannelId) + "/messages" +
            (existingClosedMessage?.message_id ? "/" + existingClosedMessage.message_id : "");
          if (existingClosedMessage?.message_id) {
            const existingCheck = await fetch(noticeUrl, { headers: { Authorization: "Bot " + botToken } });
            if (!existingCheck.ok) {
              const detail = "ข้อความประกาศปิดรับสมัครเดิมไม่พบ ระบบจะไม่สร้างข้อความทดแทน";
              failures.push({ event_id: event.id, status: "CLOSED_MESSAGE_MISSING", detail });
              await admin.from("war_events").update({ discord_signup_closed_error: detail }).eq("id", event.id);
              continue;
            }
          } else {
            let before = "";
            let searchComplete = false;
            let legacyFound: any = null;
            for (let page = 0; page < 5; page++) {
              const historyResponse = await fetch("https://discord.com/api/v10/channels/" + encodeURIComponent(closedChannelId) + "/messages?limit=100" + (before ? "&before=" + before : ""), { headers: { Authorization: "Bot " + botToken } });
              if (!historyResponse.ok) break;
              const history = await historyResponse.json();
              if (!Array.isArray(history) || !history.length) { searchComplete = true; break; }
              searchComplete = history.length < 100;
              for (const oldMessage of history) {
                const oldText = (oldMessage.embeds || []).map((e: any) => [e.title,e.description].filter(Boolean).join(" ")).join(" ").toLowerCase();
                if (oldText.includes("ปิดรับสมัคร guild war") && oldText.includes(String(event.event_name || "").toLowerCase())) { legacyFound = oldMessage; break; }
              }
              if (legacyFound || history.length < 100) break;
              before = history[history.length - 1]?.id || "";
            }
            if (legacyFound || !searchComplete) {
              const detail = legacyFound
                ? "พบข้อความประกาศปิดรับสมัครที่อาจเป็นข้อความเดิม (Message ID " + legacyFound.id + ") กรุณาผูกใน Embed Studio"
                : "ตรวจประวัติ Channel ไม่ครบ 500 ข้อความ ระบบหยุดเพื่อป้องกันข้อความซ้ำ";
              failures.push({ event_id: event.id, status: "CLOSED_LEGACY_REVIEW", detail });
              await admin.from("war_events").update({ discord_signup_closed_error: detail }).eq("id", event.id);
              continue;
            }
          }
          const noticeResponse = await fetch(noticeUrl, {
            method: existingClosedMessage?.message_id ? "PATCH" : "POST",
            headers: { "Authorization": "Bot " + botToken, "Content-Type": "application/json" },
            body: JSON.stringify(noticePayload),
          });
          if (!noticeResponse.ok) {
            const detail = (await noticeResponse.text()).slice(0, 400);
            failures.push({ event_id: event.id, status: noticeResponse.status, detail });
            await admin.from("war_events").update({ discord_signup_closed_error: detail }).eq("id", event.id);
          } else {
            const noticeMessage = await noticeResponse.json();
            const { error: registryError } = await admin.from("discord_embed_messages").upsert({
              event_key: "war_signup_closed", record_id: event.id, message_type: "primary",
              channel_id: closedChannelId, message_id: String(noticeMessage.id), source: "automation",
              last_payload: noticeMessage, linked_by: null, linked_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }, { onConflict: "event_key,record_id,message_type" });
            if (registryError) {
              const detail = "ส่ง Discord แล้วแต่บันทึก Message ID ไม่สำเร็จ ห้ามส่งซ้ำ: " + registryError.message;
              failures.push({ event_id: event.id, status: "CLOSED_REGISTRY", detail });
              await admin.from("war_events").update({ discord_signup_closed_error: detail }).eq("id", event.id);
              continue;
            }
            await admin.from("war_events").update({
              discord_signup_closed_notified_at: new Date().toISOString(),
              discord_signup_closed_error: null,
            }).eq("id", event.id);
          }
        }
      }
    }
    // Disable each published leave-form button after its Event closes, is cancelled, or is deleted.
    let leaveFormsDisabled = 0;
    const leaveFormsQ = await admin.from("discord_embed_messages")
      .select("record_id,channel_id,message_id")
      .eq("event_key", "war_leave_form_published")
      .eq("message_type", "primary");
    if (leaveFormsQ.error) {
      failures.push({ event_id: "leave_forms", status: "database", detail: leaveFormsQ.error.message });
    } else {
      const formRows = leaveFormsQ.data || [];
      const formEventIds = [...new Set(formRows.map((row: any) => String(row.record_id)).filter((id: string) => /^[0-9a-f-]{36}$/i.test(id)))];
      const formEventsQ = formEventIds.length
        ? await admin.from("war_events").select("id,event_date,registration_type,signup_closes_at,status,is_published").in("id", formEventIds)
        : { data: [], error: null };
      if (formEventsQ.error) {
        failures.push({ event_id: "leave_forms", status: "database", detail: formEventsQ.error.message });
      } else {
        const formEvents = new Map((formEventsQ.data || []).map((event: any) => [String(event.id), event]));
        for (const formRow of formRows) {
          const formEvent = formEvents.get(String(formRow.record_id));
          let shouldDisable = !formEvent || formEvent.is_published !== true || formEvent.status === "cancelled";
          if (formEvent && !shouldDisable) {
            const deadline = formEvent.registration_type === "official"
              ? new Date(String(formEvent.event_date) + "T14:00:00+07:00").getTime()
              : new Date(formEvent.signup_closes_at || "").getTime();
            shouldDisable = !Number.isFinite(deadline) || Date.now() >= deadline;
          }
          if (!shouldDisable) continue;
          const channelId = String(formRow.channel_id || "");
          const messageId = String(formRow.message_id || "");
          if (!/^\d{17,20}$/.test(channelId) || !/^\d{17,20}$/.test(messageId)) {
            failures.push({ event_id: String(formRow.record_id), status: "LEAVE_FORM_ROUTE_INVALID", detail: "Leave-form message has no valid Discord channel/message ID" });
            continue;
          }
          const messageUrl = "https://discord.com/api/v10/channels/" + encodeURIComponent(channelId) + "/messages/" + encodeURIComponent(messageId);
          const messageCheck = await fetch(messageUrl, { headers: { Authorization: "Bot " + botToken } });
          if (messageCheck.status === 404) continue;
          if (!messageCheck.ok) {
            failures.push({ event_id: String(formRow.record_id), status: messageCheck.status, detail: "Could not read leave-form message before disabling" });
            continue;
          }
          const messageData = await messageCheck.json();
          const components = Array.isArray(messageData.components) ? messageData.components : [];
          let foundButton = false;
          let changedButton = false;
          for (const actionRow of components) {
            for (const component of (actionRow.components || [])) {
              if (String(component.custom_id || "").startsWith("war_leave_form:")) {
                foundButton = true;
                if (component.disabled !== true) {
                  component.disabled = true;
                  changedButton = true;
                }
              }
            }
          }
          if (!foundButton || !changedButton) continue;
          const updateResponse = await fetch(messageUrl, {
            method: "PATCH",
            headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
            body: JSON.stringify({ components })
          });
          if (!updateResponse.ok) {
            failures.push({ event_id: String(formRow.record_id), status: updateResponse.status, detail: (await updateResponse.text()).slice(0, 300) });
            continue;
          }
          leaveFormsDisabled++;
        }
      }
    }
    return jsonResponse({ success: failures.length === 0, scheduled_openings_checked: dueOpeningsQ.data?.length || 0, scheduled_openings_published: opened, checked: (eventsQ.data || []).length, updated, skipped, leave_forms_disabled: leaveFormsDisabled, failures });
  }

  const rawBody = await request.text();

  // TEMPORARY DIAGNOSTICS: never log the signature, public key, body, or any secret value.
  console.log("[REWARD DEBUG] Request received");
  console.log("[REWARD DEBUG] Method:", request.method);
  console.log("[REWARD DEBUG] Has signature:", !!request.headers.get("x-signature-ed25519"));
  console.log("[REWARD DEBUG] Has timestamp:", !!request.headers.get("x-signature-timestamp"));
  console.log("[REWARD DEBUG] Public key configured:", !!Deno.env.get("DISCORD_APPLICATION_PUBLIC_KEY"));
  console.log("[REWARD DEBUG] Public key format valid:", /^[0-9a-f]{64}$/i.test(Deno.env.get("DISCORD_APPLICATION_PUBLIC_KEY") || ""));

  const signatureValid = await verifyDiscordRequest(request, rawBody);
  console.log("[REWARD DEBUG] Signature verification:", signatureValid ? "VALID" : "INVALID");

  if (!signatureValid) {
    console.error("[REWARD DEBUG] Request rejected: invalid Discord request signature");
    return jsonResponse({ error: "Invalid Discord request signature" }, 401);
  }

  let interaction: Record<string, any>;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  // Keep the guild-scoped /website command registered without replacing any existing commands.
  if (!websiteCommandRegistrationPromise) {
    websiteCommandRegistrationPromise = ensureWebsiteSlashCommandRegistered().catch((error) => {
      console.error("[DISCORD COMMAND REGISTRATION] /website background registration failed:", error instanceof Error ? error.message : String(error));
      websiteCommandRegistrationPromise = null;
      return { registered: false };
    });
    const edgeRuntime = (globalThis as any).EdgeRuntime;
    if (edgeRuntime && typeof edgeRuntime.waitUntil === "function") edgeRuntime.waitUntil(websiteCommandRegistrationPromise);
    else void websiteCommandRegistrationPromise;
  }

  // Process the interaction separately so component clicks can be acknowledged
  // to Discord before any Supabase reads or writes begin.
  const processInteraction = async (): Promise<Response> => {
    const respond = (body: unknown, status = 200): Response => jsonResponse(body, status);

  // Discord PING handshake.
  if (interaction.type === 1) return respond({ type: 1 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return respond({ type: 4, data: { content: "ระบบยังตั้งค่า Supabase Secret ไม่ครบ", flags: 64 } });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";

  const expectedGuildId = Deno.env.get("DISCORD_GUILD_ID") || "";
  if (expectedGuildId && interaction.guild_id !== expectedGuildId) {
    return respond({ type: 4, data: { content: "คำสั่งนี้ใช้ได้เฉพาะ Discord Server ของ 4AM เท่านั้น", flags: 64 } });
  }

  const discordUserId = String(interaction.member?.user?.id || interaction.user?.id || "");
  if (!discordUserId) {
    return respond({ type: 4, data: { content: "ไม่พบ Discord User ID", flags: 64 } });
  }

  if (interaction.type === 2 && interaction.data?.name === "h") {
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    const guildId = Deno.env.get("DISCORD_GUILD_ID") || "";
    if (!botToken || !guildId) return respond({ type: 4, data: { content: "ระบบคำสั่งยังตั้งค่าไม่ครบ", flags: 64 } });
    try {
      const appResponse = await fetch("https://discord.com/api/v10/oauth2/applications/@me", { headers: { Authorization: "Bot " + botToken } });
      if (!appResponse.ok) throw new Error("อ่านข้อมูล Discord Application ไม่สำเร็จ (" + appResponse.status + ")");
      const app = await appResponse.json();
      const commandsResponse = await fetch("https://discord.com/api/v10/applications/" + app.id + "/guilds/" + guildId + "/commands", { headers: { Authorization: "Bot " + botToken } });
      if (!commandsResponse.ok) throw new Error("อ่านรายการคำสั่งไม่สำเร็จ (" + commandsResponse.status + ")");
      const commands = await commandsResponse.json();
      const slashCommands = (Array.isArray(commands) ? commands : [])
        .filter((command: any) => Number(command.type || 1) === 1)
        .sort((a: any, b: any) => {
          const commandOrder = ["h", "profile", "edit-profile", "war", "war-signup", "portfolio-status", "guild-info", "war-checkin", "refresh-leave-center", "warleave", "website"];
          const aIndex = commandOrder.indexOf(String(a.name));
          const bIndex = commandOrder.indexOf(String(b.name));
          const safeA = aIndex < 0 ? commandOrder.length : aIndex;
          const safeB = bIndex < 0 ? commandOrder.length : bIndex;
          return safeA - safeB || String(a.name).localeCompare(String(b.name));
        });
      const lines = slashCommands.map((command: any) => {
        const options = Array.isArray(command.options) && command.options.length
          ? "\n   ตัวเลือก: " + command.options.map((option: any) => String(option.name) + (option.required ? " (จำเป็น)" : "")).join(", ")
          : "";
        return "**/" + String(command.name) + "** — " + String(command.description || "ไม่มีคำอธิบาย") + options;
      });
      return respond({ type: 4, data: {
        embeds: [{
          title: "📖 คำสั่งบอท 4AM GUILD",
          description: lines.length ? lines.join("\n") : "ยังไม่มี Slash Commands ที่ลงทะเบียนไว้",
          color: 0xD92D45,
          footer: { text: "4AM GUILD · Command Help · " + slashCommands.length + " commands" }
        }],
        allowed_mentions: { parse: [] },
        flags: 64
      }});
    } catch (error) {
      return respond({ type: 4, data: { content: "แสดงรายการคำสั่งไม่สำเร็จ: " + (error instanceof Error ? error.message : String(error)), flags: 64 } });
    }
  }

  if (interaction.type === 2 && interaction.data?.name === "website") {
    const allowedRoleIds = ["1482073441501970513","1571418707664568393","1486243901684846722","1482056711010517154","1482628986558222440"];
    const memberRoleIds = Array.isArray(interaction.member?.roles) ? interaction.member.roles.map((id: unknown) => String(id)) : [];
    if (!allowedRoleIds.some((id) => memberRoleIds.includes(id))) {
      return respond({ type: 4, data: { content: "คำสั่ง /website สงวนสิทธิ์สำหรับสมาชิก 4AM, ทีมงาน 4AM, นักพัฒนา, Admin และหัวหน้ากิลด์เท่านั้น", flags: 64 } });
    }
    return respond({
      type: 4,
      data: {
        embeds: [{
          title: "🌐 4AM GUILD",
          description: "เว็บไซต์ทางการของ 4AM GUILD\n[เปิดเว็บไซต์ 4AM GUILD](https://4am-guild.vercel.app/)",
          url: "https://4am-guild.vercel.app/",
          color: 0xD92D45,
          footer: { text: "4AM GUILD · Official Website" }
        }],
        components: [{
          type: 1,
          components: [{
            type: 2,
            style: 5,
            label: "เปิดเว็บไซต์",
            url: "https://4am-guild.vercel.app/"
          }]
        }],
        allowed_mentions: { parse: [] }
      }
    });
  }

  async function linkedMember() {
    const link = await supabase.from("discord_accounts").select("user_id,verified,guild_member_verified").eq("discord_user_id", discordUserId).maybeSingle();
    if (link.error || !link.data || link.data.verified !== true || link.data.guild_member_verified !== true) return null;
    const member = await supabase.from("guild_members").select("user_id,character_name,nickname,game_class,role,active,membership_status").eq("user_id", link.data.user_id).eq("active", true).eq("membership_status", "active").maybeSingle();
    return member.error ? null : member.data;
  }


  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("member_profile_start:")) {
    const actor = await linkedMember();
    if (!actor) return respond({type:4,data:{content:"กรุณาเชื่อมและยืนยันบัญชี Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน",flags:64}});
    const operation = String(interaction.data.custom_id).split(":")[1];
    if (!["name","class","both"].includes(operation)) return respond({type:4,data:{content:"ประเภทการแก้ไขไม่ถูกต้อง",flags:64}});
    const reg = await supabase.from("discord_embed_messages").select("last_payload").eq("event_key","member_profile_sticky_panel").eq("record_id","global").eq("message_type","primary").maybeSingle();
    const emojis = reg.data?.last_payload?._4am_class_emojis || {};
    const options = MEMBER_PROFILE_CLASSES.map((value:string) => ({label:value,value,...(emojis[value]?.id?{emoji:{id:String(emojis[value].id),name:String(emojis[value].name)}}:{})}));
    const components:any[] = [];
    if (operation !== "class") components.push({type:18,label:"ชื่อตัวละครใหม่",description:"กรอกชื่อ 2–40 ตัวอักษร",component:{type:4,custom_id:"new_character_name",style:1,min_length:2,max_length:40,required:true,placeholder:"ชื่อตัวละครใหม่"}});
    if (operation !== "name") components.push({type:18,label:"อาชีพใหม่",description:"เลือกอาชีพที่ต้องการ",component:{type:3,custom_id:"new_game_class",placeholder:"เลือกอาชีพ",options,min_values:1,max_values:1,required:true}});
    return respond({type:9,data:{custom_id:"member_profile_change_modal:"+operation,title:"แก้ไขโปรไฟล์สมาชิก",components}});
  }

  if (interaction.type === 5 && String(interaction.data?.custom_id || "").startsWith("member_profile_change_modal:")) {
    const actor = await linkedMember();
    if (!actor) return respond({type:4,data:{content:"กรุณาเชื่อมและยืนยันบัญชี Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน",flags:64}});
    const operation = String(interaction.data.custom_id).split(":")[1];
    if (!["name","class","both"].includes(operation)) return respond({type:4,data:{content:"ประเภทการแก้ไขไม่ถูกต้อง",flags:64}});
    const find=(items:any[],id:string):any=>{for(const x of Array.isArray(items)?items:[]){if(x?.custom_id===id)return x;if(x?.component){if(x.component.custom_id===id)return x.component;const n=find([x.component],id);if(n)return n;}const n=find(x?.components||[],id);if(n)return n;}return null;};
    const submitted=interaction.data?.components||[];
    const name=String(find(submitted,"new_character_name")?.value||"").trim();
    const values=find(submitted,"new_game_class")?.values;
    const cls=Array.isArray(values)&&values.length?String(values[0]):"";
    if(operation!=="class"&&(name.length<2||name.length>40))return respond({type:4,data:{content:"ชื่อตัวละครต้องมีความยาว 2–40 ตัวอักษร",flags:64}});
    if(operation!=="name"&&!MEMBER_PROFILE_CLASSES.includes(cls))return respond({type:4,data:{content:"กรุณาเลือกอาชีพจากรายการที่กำหนด",flags:64}});
    const newName=operation==="class"?String(actor.character_name||""):name;
    const newClass=operation==="name"?String(actor.game_class||""):cls;
    const nameChanged=newName!==String(actor.character_name||"");
    const classChanged=newClass!==String(actor.game_class||"");
    if(!nameChanged&&!classChanged)return respond({type:4,data:{content:"ข้อมูลใหม่เหมือนกับข้อมูลปัจจุบัน จึงไม่มีการเปลี่ยนแปลง",flags:64}});
    const created=await supabase.from("discord_member_profile_change_requests").insert({
      user_id:actor.user_id,discord_user_id:discordUserId,operation,
      old_character_name:actor.character_name,new_character_name:newName,old_game_class:actor.game_class,new_game_class:newClass,
      status:"pending",expires_at:new Date(Date.now()+600000).toISOString()
    }).select("id").single();
    if(created.error||!created.data?.id)return respond({type:4,data:{content:"สร้างรายการยืนยันไม่สำเร็จ กรุณาลองใหม่",flags:64}});
    const fields:any[]=[];
    if(nameChanged)fields.push({name:"ชื่อตัวละคร",value:"**เดิม:** "+String(actor.character_name||"—")+"\n**ใหม่:** "+newName,inline:false});
    if(classChanged)fields.push({name:"อาชีพ",value:"**เดิม:** "+String(actor.game_class||"—")+"\n**ใหม่:** "+newClass,inline:false});
    return respond({type:4,data:{
      embeds:[{title:"ตรวจสอบข้อมูลก่อนยืนยัน",description:"ตรวจสอบข้อมูลเดิมและข้อมูลใหม่ให้ถูกต้อง รายการหมดอายุใน 10 นาที และยังไม่บันทึกจนกว่าจะกดยืนยัน",color:0xD92D45,fields,footer:{text:"4AM GUILD · Member Profile Confirmation"}}],
      components:[{type:1,components:[{type:2,style:4,label:"ยืนยันการเปลี่ยนแปลง",custom_id:"member_profile_confirm:"+created.data.id},{type:2,style:2,label:"ยกเลิก",custom_id:"member_profile_cancel:"+created.data.id}]}],
      flags:64,allowed_mentions:{parse:[]}
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("member_profile_cancel:")) {
    const actor=await linkedMember(); if(!actor)return respond({type:4,data:{content:"ไม่สามารถยืนยันบัญชีสมาชิกได้",flags:64}});
    const id=String(interaction.data.custom_id).split(":")[1];
    const q=await supabase.from("discord_member_profile_change_requests").update({status:"cancelled",updated_at:new Date().toISOString()}).eq("id",id).eq("user_id",actor.user_id).eq("discord_user_id",discordUserId).eq("status","pending");
    if(q.error)return respond({type:4,data:{content:"ยกเลิกรายการไม่สำเร็จ",flags:64}});
    return respond({type:7,data:{content:"ยกเลิกรายการแล้ว ไม่มีการเปลี่ยนแปลงข้อมูล",embeds:[],components:[],allowed_mentions:{parse:[]}}});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("member_profile_confirm:")) {
    const actor=await linkedMember(); if(!actor)return respond({type:4,data:{content:"ไม่สามารถยืนยันบัญชีสมาชิกได้ กรุณาเชื่อม Discord ใหม่",flags:64}});
    const id=String(interaction.data.custom_id).split(":")[1];
    if(!/^[0-9a-f-]{36}$/i.test(id))return respond({type:4,data:{content:"รายการยืนยันไม่ถูกต้อง",flags:64}});
    const q=await supabase.from("discord_member_profile_change_requests").select("*").eq("id",id).eq("user_id",actor.user_id).eq("discord_user_id",discordUserId).eq("status","pending").maybeSingle();
    if(q.error||!q.data)return respond({type:4,data:{content:"ไม่พบรายการยืนยัน หรือรายการนี้ถูกใช้งานไปแล้ว",flags:64}});
    const r=q.data;
    if(new Date(r.expires_at).getTime()<=Date.now()){await supabase.from("discord_member_profile_change_requests").update({status:"expired"}).eq("id",id);return respond({type:4,data:{content:"รายการยืนยันหมดอายุ กรุณาเริ่มใหม่",flags:64}});}
    if(String(actor.character_name||"")!==String(r.old_character_name||"")||String(actor.game_class||"")!==String(r.old_game_class||"")){await supabase.from("discord_member_profile_change_requests").update({status:"failed"}).eq("id",id);return respond({type:4,data:{content:"ข้อมูลสมาชิกเปลี่ยนระหว่างรอยืนยัน กรุณาเริ่มรายการใหม่",flags:64}});}
    const claim=await supabase.from("discord_member_profile_change_requests").update({status:"confirmed",confirmed_at:new Date().toISOString()}).eq("id",id).eq("status","pending").select("id").maybeSingle();
    if(claim.error||!claim.data)return respond({type:4,data:{content:"รายการนี้กำลังถูกดำเนินการหรือถูกใช้ไปแล้ว",flags:64}});
    const nameChanged=String(r.new_character_name||"")!==String(r.old_character_name||"");
    const classChanged=String(r.new_game_class||"")!==String(r.old_game_class||"");
    const saved=await supabase.rpc("update_my_guild_profile_from_discord",{p_discord_user_id:discordUserId,p_character_name:nameChanged?r.new_character_name:null,p_game_class:classChanged?r.new_game_class:null,p_guild_code:null,p_reason:null});
    if(saved.error||!saved.data?.success){await supabase.from("discord_member_profile_change_requests").update({status:"failed"}).eq("id",id);return respond({type:4,data:{content:"บันทึกข้อมูลไม่สำเร็จ: "+(saved.error?.message||"กรุณาลองใหม่"),flags:64}});}
    let nickStatus="not_required",nickError=null;
    if(nameChanged){
      const guildId=Deno.env.get("DISCORD_GUILD_ID")||"";
      const n=await fetch("https://discord.com/api/v10/guilds/"+guildId+"/members/"+discordUserId,{method:"PATCH",headers:{Authorization:"Bot "+botToken,"Content-Type":"application/json"},body:JSON.stringify({nick:String(r.new_character_name)})});
      if(n.ok)nickStatus="synced";else{nickStatus="failed";nickError="Discord nickname update failed ("+n.status+"): "+(await n.text()).slice(0,250);}
    }
    const logPayload={embeds:[{title:"4AM GUILD · บันทึกการเปลี่ยนโปรไฟล์สมาชิก",color:0xD92D45,description:"<@"+discordUserId+"> · Discord ID: "+discordUserId,fields:[
      {name:"ชื่อตัวละคร",value:"**เดิม:** "+String(r.old_character_name||"—")+"\n**ใหม่:** "+String(r.new_character_name||"—"),inline:false},
      {name:"อาชีพ",value:"**เดิม:** "+String(r.old_game_class||"—")+"\n**ใหม่:** "+String(r.new_game_class||"—"),inline:false},
      {name:"ซิงก์ชื่อ Discord",value:nickStatus==="synced"?"สำเร็จ":nickStatus==="failed"?"ไม่สำเร็จ":"ไม่จำเป็น",inline:true},
      {name:"รายการ",value:nameChanged&&classChanged?"เปลี่ยนชื่อและอาชีพ":nameChanged?"เปลี่ยนชื่อตัวละคร":"เปลี่ยนอาชีพ",inline:true}
    ],footer:{text:"4AM GUILD · Member Profile Audit"},timestamp:new Date().toISOString()}],allowed_mentions:{parse:[]}};
    const log=await fetch("https://discord.com/api/v10/channels/"+MEMBER_PROFILE_LOG_CHANNEL_ID+"/messages",{method:"POST",headers:{Authorization:"Bot "+botToken,"Content-Type":"application/json"},body:JSON.stringify(logPayload)});
    let logStatus="sent",logError=null,logMessageId=null;
    if(log.ok){const m=await log.json();logMessageId=String(m.id);}else{logStatus="failed";logError="Management log failed ("+log.status+"): "+(await log.text()).slice(0,250);}
    const partial=nickStatus==="failed"||logStatus==="failed";
    await supabase.from("discord_member_profile_change_requests").update({
      status:partial?"partial_failure":"completed",nickname_sync_status:nickStatus,management_log_status:logStatus,
      nickname_sync_error:nickError,management_log_error:logError,management_message_id:logMessageId,
      completed_at:new Date().toISOString(),updated_at:new Date().toISOString()
    }).eq("id",id);
    const lines=[];
    if(nameChanged)lines.push("**ชื่อตัวละคร:** "+String(r.old_character_name)+" → "+String(r.new_character_name));
    if(classChanged)lines.push("**อาชีพ:** "+String(r.old_game_class)+" → "+String(r.new_game_class));
    if(nickStatus==="failed")lines.push("⚠️ บันทึกชื่อในเว็บไซต์แล้ว แต่ซิงก์ชื่อเล่น Discord ไม่สำเร็จ ต้องตรวจสิทธิ์ Manage Nicknames");
    if(logStatus==="failed")lines.push("⚠️ บันทึกข้อมูลแล้ว แต่ส่งบันทึกไปห้องจัดการไม่สำเร็จ");
    return respond({type:7,data:{content:partial?"บันทึกข้อมูลแล้ว แต่มีบางขั้นตอนที่ต้องให้ทีมงานตรวจสอบ":"ยืนยันและบันทึกข้อมูลเรียบร้อยแล้ว",embeds:[{title:partial?"บันทึกโปรไฟล์แล้ว · มีขั้นตอนที่ต้องตรวจสอบ":"เปลี่ยนโปรไฟล์เรียบร้อย",description:lines.join("\n"),color:0xD92D45}],components:[],allowed_mentions:{parse:[]}}});
  }


  if (interaction.type === 2 && interaction.data?.name === "profile") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเป็นสมาชิกก่อนใช้งาน", flags: 64 } });
    const affiliationQ = await supabase.from("guild_member_affiliations").select("guild_id").eq("user_id", actor.user_id).is("ended_at", null).maybeSingle();
    if (affiliationQ.error) return respond({ type: 4, data: { content: "อ่านข้อมูลสังกัดไม่สำเร็จ: " + affiliationQ.error.message, flags: 64 } });
    let affiliation = "ยังไม่ระบุสังกัด";
    if (affiliationQ.data?.guild_id) {
      const guildQ = await supabase.from("guilds").select("code,name").eq("id", affiliationQ.data.guild_id).maybeSingle();
      if (guildQ.error) return respond({ type: 4, data: { content: "อ่านข้อมูลสังกัดไม่สำเร็จ: " + guildQ.error.message, flags: 64 } });
      affiliation = String(guildQ.data?.code || guildQ.data?.name || affiliation);
    }
    return respond({ type: 4, data: {
      embeds: [{
        title: "👤 โปรไฟล์สมาชิก 4AM",
        color: 0xD92D45,
        fields: [
          { name: "ชื่อตัวละคร", value: String(actor.character_name || "—"), inline: true },
          { name: "อาชีพ", value: String(actor.game_class || "—"), inline: true },
          { name: "สังกัด", value: affiliation, inline: true },
          { name: "ชื่อเล่น", value: String(actor.nickname || "—"), inline: true },
          { name: "สิทธิ์ในเว็บไซต์", value: String(actor.role || "member"), inline: true }
        ],
        footer: { text: "ข้อมูลจากฐานข้อมูลกลาง 4AM GUILD" }
      }],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "war-signup") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนลงชื่อวอร์", flags: 64 } });
    const eventsQ = await supabase.from("war_events")
      .select("id,event_name,event_date,registration_type,signup_closes_at")
      .eq("is_published", true).eq("status", "open")
      .order("event_date", { ascending: true }).limit(25);
    if (eventsQ.error) return respond({ type: 4, data: { content: "โหลดรายการวอร์ไม่สำเร็จ: " + eventsQ.error.message, flags: 64 } });
    const events = eventsQ.data || [];
    if (!events.length) return respond({ type: 4, data: { content: "ยังไม่มีกิจกรรมวอร์ที่เปิดรับสมัคร", flags: 64 } });
    const options = events.map((event: any) => {
      const parts = String(event.event_date || "").split("-");
      const date = parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : String(event.event_date || "");
      const type = event.registration_type === "practice" ? "SCRIM" : "GUILD WAR";
      return { label: (type + " · " + String(event.event_name || "ไม่ระบุชื่อ")).slice(0, 100), value: String(event.id), description: date.slice(0, 100) };
    });
    return respond({ type: 4, data: {
      embeds: [{ title: "⚔️ ลงชื่อเข้าร่วมวอร์", description: "เลือกกิจกรรมที่ต้องการลงชื่อ ระบบจะบันทึกลงฐานข้อมูลกลางและอัปเดตประกาศ Discord ให้", color: 0xD92D45 }],
      components: [{ type: 1, components: [{ type: 3, custom_id: "guild_war_signup_event_select", placeholder: "เลือก GUILD WAR หรือ SCRIM", min_values: 1, max_values: 1, options }] }],
      flags: 64
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "guild_war_signup_event_select") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนลงชื่อวอร์", flags: 64 } });
    const eventId = String(interaction.data?.values?.[0] || "");
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return respond({ type: 4, data: { content: "รายการกิจกรรมที่เลือกไม่ถูกต้อง", flags: 64 } });
    const eventQ = await supabase.from("war_events")
      .select("id,event_name,event_date,start_time,registration_type,signup_closes_at,status,is_published")
      .eq("id", eventId).maybeSingle();
    if (eventQ.error || !eventQ.data || eventQ.data.status !== "open" || eventQ.data.is_published !== true) {
      return respond({ type: 4, data: { content: "กิจกรรมนี้ไม่พร้อมให้ลงชื่อแล้ว กรุณาใช้ /war-signup เพื่อโหลดรายการใหม่", flags: 64 } });
    }
    const event = eventQ.data;
    const parts = String(event.event_date || "").split("-");
    const date = parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : String(event.event_date || "");
    const type = event.registration_type === "practice" ? "SCRIM" : "GUILD WAR";
    return respond({ type: 4, data: {
      embeds: [{ title: "⚔️ " + type + " · " + String(event.event_name || ""), description: date + (event.start_time ? " เวลา " + String(event.start_time).slice(0,5) : "") + "\nกดปุ่มด้านล่างเพื่อลงชื่อหรือถอนชื่อ ระบบจะตรวจสอบกำหนดปิดรับสมัครให้อัตโนมัติ", color: 0xD92D45 }],
      components: [{ type: 1, components: [
        { type: 2, style: 3, label: "ลงชื่อเข้าร่วม", custom_id: "war_signup_join:" + eventId },
        { type: 2, style: 4, label: "ถอนชื่อออก", custom_id: "war_signup_withdraw:" + eventId }
      ]}],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "war") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนตรวจสอบสถานะวอร์", flags: 64 } });
    const eventsQ = await supabase.from("war_events")
      .select("id,event_name,event_date,start_time,registration_type,signup_closes_at,status")
      .eq("is_published", true).eq("status", "open")
      .order("event_date", { ascending: true }).order("start_time", { ascending: true }).limit(5);
    if (eventsQ.error) return respond({ type: 4, data: { content: "โหลดรายการวอร์ไม่สำเร็จ: " + eventsQ.error.message, flags: 64 } });
    const events = eventsQ.data || [];
    if (!events.length) return respond({ type: 4, data: { content: "ขณะนี้ยังไม่มีกิจกรรมวอร์ที่เปิดใช้งาน", flags: 64 } });
    const ids = events.map((event: any) => String(event.id));
    const [signupsQ, mineQ] = await Promise.all([
      supabase.from("war_signups").select("event_id,status").in("event_id", ids).neq("status", "cancelled"),
      supabase.from("war_signups").select("event_id,status,raid,available_rounds").eq("member_id", actor.user_id).in("event_id", ids).neq("status", "cancelled")
    ]);
    if (signupsQ.error || mineQ.error) return respond({ type: 4, data: { content: "อ่านสถานะการลงชื่อวอร์ไม่สำเร็จ: " + (signupsQ.error?.message || mineQ.error?.message), flags: 64 } });
    const countByEvent = new Map<string, number>();
    for (const row of signupsQ.data || []) countByEvent.set(String(row.event_id), (countByEvent.get(String(row.event_id)) || 0) + 1);
    const mineByEvent = new Map((mineQ.data || []).map((row: any) => [String(row.event_id), row]));
    const dateLabel = (value: string) => {
      const parts = String(value || "").split("-");
      return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : String(value || "—");
    };
    const fields = events.map((event: any) => {
      const mine: any = mineByEvent.get(String(event.id));
      const typeLabel = event.registration_type === "practice" ? "SCRIM" : "GUILD WAR";
      const timeLabel = String(event.start_time || "").slice(0, 5);
      const signupLabel = mine ? "ลงชื่อแล้ว" + (mine.raid ? " · Raid " + mine.raid : "") : "ยังไม่ได้ลงชื่อ";
      return {
        name: typeLabel + " · " + String(event.event_name || "ไม่ระบุชื่อ"),
        value: dateLabel(event.event_date) + (timeLabel ? " เวลา " + timeLabel : "") + "\n" + signupLabel + " · ผู้ลงชื่อ " + (countByEvent.get(String(event.id)) || 0) + " คน",
        inline: false
      };
    });
    return respond({ type: 4, data: {
      embeds: [{ title: "⚔️ สถานะ Guild War ของคุณ", color: 0xD92D45, fields, footer: { text: "แสดงกิจกรรมที่เปิดอยู่สูงสุด 5 รายการ · เวลาไทย" } }],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "portfolio-status") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนตรวจสอบแฟ้ม", flags: 64 } });
    const roundQ = await supabase.from("portfolio_update_rounds")
      .select("id,round_name,starts_at,closes_at,status")
      .eq("status", "open").is("archived_at", null)
      .order("starts_at", { ascending: false }).limit(1).maybeSingle();
    if (roundQ.error) return respond({ type: 4, data: { content: "โหลดรอบส่งแฟ้มไม่สำเร็จ: " + roundQ.error.message, flags: 64 } });
    if (!roundQ.data) return respond({ type: 4, data: { content: "ขณะนี้ยังไม่มีรอบส่งแฟ้มที่เปิดรับอยู่", flags: 64 } });
    const submissionQ = await supabase.from("portfolio_update_submissions")
      .select("category_key,updated_at").eq("round_id", roundQ.data.id).eq("member_id", actor.user_id)
      .order("updated_at", { ascending: false });
    if (submissionQ.error) return respond({ type: 4, data: { content: "อ่านสถานะการส่งแฟ้มไม่สำเร็จ: " + submissionQ.error.message, flags: 64 } });
    const categories = [...new Set((submissionQ.data || []).map((row: any) => String(row.category_key || "").trim()).filter(Boolean))];
    const closeAt = roundQ.data.closes_at ? new Date(roundQ.data.closes_at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "ไม่ระบุกำหนดปิด";
    return respond({ type: 4, data: {
      embeds: [{
        title: "📁 สถานะแฟ้มสมาชิก",
        color: 0xD92D45,
        fields: [
          { name: "รอบปัจจุบัน", value: String(roundQ.data.round_name || "รอบส่งแฟ้ม"), inline: true },
          { name: "กำหนดปิดรับ", value: closeAt, inline: true },
          { name: "รายการที่ส่งแล้ว", value: categories.length ? categories.map((key) => "• " + key).join("\n") : "ยังไม่มีรายการส่งในรอบนี้", inline: false }
        ],
        description: "ตรวจสอบรายการที่บันทึกไว้ในรอบปัจจุบัน หากต้องการเพิ่มหรือแก้ไขแฟ้ม ให้เปิดเว็บไซต์ 4AM GUILD",
        footer: { text: "ข้อมูลจากระบบ Portfolio เดิม" }
      }],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "เปิดหน้าเว็บไซต์", url: "https://4am-guild.vercel.app/" }] }],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "guild-info") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "คำสั่งนี้สำหรับสมาชิก 4AM ที่เชื่อมบัญชี Discord แล้วเท่านั้น", flags: 64 } });
    const membersQ = await supabase.from("guild_members").select("game_class")
      .eq("active", true).eq("membership_status", "active");
    if (membersQ.error) return respond({ type: 4, data: { content: "โหลดข้อมูลกิลด์ไม่สำเร็จ: " + membersQ.error.message, flags: 64 } });
    const rows = membersQ.data || [];
    const classCounts = new Map<string, number>();
    for (const row of rows) {
      const key = String(row.game_class || "ไม่ระบุอาชีพ");
      classCounts.set(key, (classCounts.get(key) || 0) + 1);
    }
    const classSummary = [...classCounts.entries()].sort((a,b) => b[1]-a[1]).map(([name,count]) => "• " + name + ": " + count + " คน").join("\n");
    return respond({ type: 4, data: {
      embeds: [{
        title: "🏰 ภาพรวม 4AM GUILD",
        color: 0xD92D45,
        fields: [
          { name: "สมาชิกที่ใช้งานอยู่", value: String(rows.length) + " คน", inline: true },
          { name: "จำนวนอาชีพ", value: String(classCounts.size) + " อาชีพ", inline: true },
          { name: "จำนวนสมาชิกแยกตามอาชีพ", value: classSummary || "ยังไม่มีข้อมูล", inline: false }
        ],
        footer: { text: "ไม่นับสมาชิกที่ถูกระงับหรือไม่ใช้งาน" }
      }],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }



  async function auditWarSignupInteraction(args: {
    eventId?: string | null;
    action: "join" | "withdraw";
    actor?: any;
    outcome: string;
    responseMessage?: string;
    errorDetail?: string;
  }) {
    try {
      let interactionCreatedAt: string | null = null;
      try {
        const snowflake = BigInt(String(interaction.id || ""));
        interactionCreatedAt = new Date(Number((snowflake >> 22n) + 1420070400000n)).toISOString();
      } catch {
        interactionCreatedAt = null;
      }
      const { error } = await supabase.from("war_signup_interaction_audit").insert({
        interaction_id: String(interaction.id || crypto.randomUUID()),
        discord_user_id: discordUserId,
        guild_id: interaction.guild_id ? String(interaction.guild_id) : null,
        channel_id: interaction.channel_id ? String(interaction.channel_id) : null,
        event_id: args.eventId || null,
        member_id: args.actor?.user_id || null,
        character_name: args.actor?.character_name || null,
        action: args.action,
        custom_id: String(interaction.data?.custom_id || ""),
        outcome: args.outcome,
        response_message: args.responseMessage ? String(args.responseMessage).slice(0, 1000) : null,
        error_detail: args.errorDetail ? String(args.errorDetail).slice(0, 2000) : null,
        interaction_created_at: interactionCreatedAt,
      });
      if (error) console.error("[WAR SIGNUP AUDIT] Insert failed:", error.message);
    } catch (error) {
      console.error("[WAR SIGNUP AUDIT] Unexpected failure:", error instanceof Error ? error.message : String(error));
    }
  }

  if (interaction.type === 2 && interaction.data?.name === "edit-profile") {
    // A Discord modal must be the initial acknowledgement within 3 seconds.
    // Do not perform network/database reads before opening it; profile validation
    // and current-value comparison happen after submission, which is deferred.
    const classOptions = ["Ironclad", "Bloodstrom", "Celestune", "Numina", "Sylph", "Nightwaker", "Dragonsvelte", "Mystech"];
    const affiliationChoices = [
      { label: "4AM", value: "4AM" },
      { label: "4PM", value: "4PM" },
      { label: "ยังไม่ระบุสังกัด", value: "unassigned" }
    ];

    return respond({
      type: 9,
      data: {
        custom_id: "edit_profile_modal",
        title: "แก้ไขโปรไฟล์สมาชิก",
        components: [
          {
            type: 18,
            label: "ชื่อตัวละคร",
            description: "กรอกเฉพาะเมื่อต้องการเปลี่ยนชื่อ (2–40 ตัวอักษร)",
            component: {
              type: 4,
              custom_id: "character_name",
              style: 1,
              min_length: 2,
              max_length: 40,
              placeholder: "เว้นว่างหากไม่ต้องการเปลี่ยนชื่อ",
              required: false
            }
          },
          {
            type: 18,
            label: "อาชีพ",
            description: "เลือกเฉพาะเมื่อต้องการเปลี่ยนอาชีพ",
            component: {
              type: 3,
              custom_id: "game_class",
              placeholder: "ไม่เปลี่ยนอาชีพ",
              options: classOptions.map((value) => ({ label: value, value })),
              min_values: 0,
              max_values: 1,
              required: false
            }
          },
          {
            type: 18,
            label: "สังกัด",
            description: "เลือกเฉพาะเมื่อต้องการเปลี่ยนสังกัด",
            component: {
              type: 3,
              custom_id: "affiliation",
              placeholder: "ไม่เปลี่ยนสังกัด",
              options: affiliationChoices,
              min_values: 0,
              max_values: 1,
              required: false
            }
          },
          {
            type: 18,
            label: "เหตุผลในการเปลี่ยนสังกัด",
            description: "จำเป็นเฉพาะเมื่อเปลี่ยนสังกัด",
            component: {
              type: 4,
              custom_id: "affiliation_reason",
              style: 2,
              max_length: 500,
              placeholder: "ระบุเหตุผล (ถ้ามีการเปลี่ยนสังกัด)",
              required: false
            }
          }
        ]
      }
    });
  }

  if (interaction.type === 5 && interaction.data?.custom_id === "edit_profile_modal") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "ไม่สามารถยืนยันบัญชีสมาชิกได้ กรุณาเชื่อม Discord กับ 4AM GUILD อีกครั้ง", flags: 64 } });

    const findSubmitted = (items: any[], customId: string): any => {
      for (const item of Array.isArray(items) ? items : []) {
        if (item?.custom_id === customId) return item;
        // Discord Components V2 modal fields are wrapped by Label (type 18)
        // and the submitted field is under "component", not "components".
        const singleChild = item?.component;
        if (singleChild) {
          if (singleChild?.custom_id === customId) return singleChild;
          const nestedSingle = findSubmitted([singleChild], customId);
          if (nestedSingle) return nestedSingle;
        }
        const nested = findSubmitted(item?.components || [], customId);
        if (nested) return nested;
      }
      return null;
    };
    const submitted = interaction.data?.components || [];
    const characterName = String(findSubmitted(submitted, "character_name")?.value || "").trim();
    const classValues = findSubmitted(submitted, "game_class")?.values;
    const affiliationValues = findSubmitted(submitted, "affiliation")?.values;
    const gameClass = Array.isArray(classValues) && classValues.length ? String(classValues[0]) : "";
    const affiliation = Array.isArray(affiliationValues) && affiliationValues.length ? String(affiliationValues[0]) : "";
    const reason = String(findSubmitted(submitted, "affiliation_reason")?.value || "").trim();

    const { data: affiliationRow, error: affiliationError } = await supabase
      .from("guild_member_affiliations")
      .select("guild_id")
      .eq("user_id", actor.user_id)
      .is("ended_at", null)
      .maybeSingle();
    if (affiliationError) return respond({ type: 4, data: { content: "อ่านข้อมูลสังกัดปัจจุบันไม่สำเร็จ: " + affiliationError.message, flags: 64 } });
    let currentAffiliation = "unassigned";
    if (affiliationRow?.guild_id) {
      const { data: guildRow, error: guildError } = await supabase.from("guilds").select("code").eq("id", affiliationRow.guild_id).maybeSingle();
      if (guildError) return respond({ type: 4, data: { content: "อ่านข้อมูลสังกัดปัจจุบันไม่สำเร็จ: " + guildError.message, flags: 64 } });
      currentAffiliation = String(guildRow?.code || "unassigned");
    }

    const normalizedName = characterName || "";
    const nameChanged = !!normalizedName && normalizedName !== String(actor.character_name || "");
    const classChanged = !!gameClass && gameClass !== String(actor.game_class || "");
    const affiliationChanged = !!affiliation && affiliation !== currentAffiliation;
    if (!nameChanged && !classChanged && !affiliationChanged) {
      return respond({ type: 4, data: { content: "ไม่มีข้อมูลที่เปลี่ยนแปลง จึงไม่ได้บันทึกข้อมูล", flags: 64 } });
    }
    if (affiliationChanged && !reason) {
      return respond({ type: 4, data: { content: "กรุณาระบุเหตุผลในการเปลี่ยนสังกัดก่อนบันทึก", flags: 64 } });
    }

    const saved = await supabase.rpc("update_my_guild_profile_from_discord", {
      p_discord_user_id: discordUserId,
      p_character_name: nameChanged ? normalizedName : null,
      p_game_class: classChanged ? gameClass : null,
      p_guild_code: affiliationChanged ? affiliation : null,
      p_reason: affiliationChanged ? reason : null
    });
    if (saved.error || !saved.data?.success) {
      return respond({ type: 4, data: { content: "แก้ไขข้อมูลไม่สำเร็จ: " + (saved.error?.message || "กรุณาลองใหม่อีกครั้ง"), flags: 64 } });
    }

    const changed = saved.data.changed || {};
    const lines = [];
    if (changed.character_name) lines.push("**ชื่อตัวละคร:** " + String(changed.character_name));
    if (changed.game_class) lines.push("**อาชีพ:** " + String(changed.game_class));
    if (Object.prototype.hasOwnProperty.call(changed, "affiliation")) {
      const label = changed.affiliation === "unassigned" ? "ยังไม่ระบุสังกัด" : String(changed.affiliation);
      lines.push("**สังกัด:** " + label);
    }
    return respond({ type: 4, data: {
      embeds: [{
        title: "✅ แก้ไขข้อมูลสมาชิกเรียบร้อย",
        description: lines.join("\\n") + "\\n\\nข้อมูลถูกบันทึกลงฐานข้อมูลกลางของ 4AM GUILD แล้ว เว็บไซต์จะอ่านข้อมูลชุดเดียวกันนี้",
        color: 0xD92D45,
        footer: { text: "4AM GUILD · Member Profile" }
      }],
      flags: 64,
      allowed_mentions: { parse: [] }
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "warleave") {
    const allowedRoleIds = ["1571418707664568393","1486243901684846722","1482056711010517154","1482628986558222440"];
    const memberRoleIds = Array.isArray(interaction.member?.roles) ? interaction.member.roles.map((id: unknown) => String(id)) : [];
    if (!allowedRoleIds.some((id) => memberRoleIds.includes(id))) {
      return respond({ type: 4, data: { content: "คำสั่ง /warleave สงวนสิทธิ์สำหรับทีมงาน 4AM, นักพัฒนา, Admin และหัวหน้ากิลด์เท่านั้น", flags: 64 } });
    }
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนใช้งาน /warleave", flags: 64 } });
    return respond({ type: 4, data: {
      embeds: [{
        title: "📝 4AM GUILD · WAR LEAVE",
        description: "เลือกประเภทการแจ้งลาที่ต้องการ ระบบจะบันทึกข้อมูลร่วมกับเว็บไซต์ 4AM GUILD",
        color: 0xD92D45,
        fields: [
          { name: "แจ้งลาวอร์", value: "เลือก GUILD WAR / SCRIM ที่เปิดอยู่ แล้วระบุเหตุผล", inline: false },
          { name: "แจ้งล่วงหน้า", value: "แจ้งล่วงหน้าได้ไม่เกิน 14 วัน แม้ยังไม่มี Event เปิดอยู่", inline: false },
          { name: "แจ้งช่วงเวลาที่ไม่สะดวก", value: "ระบุช่วงวันที่ไม่สามารถเข้าร่วมกิจกรรมได้", inline: false },
          { name: "คำแจ้งของฉัน", value: "ดูประวัติการแจ้งลาของตัวเอง", inline: false }
        ],
        footer: { text: "4AM GUILD · War Leave Menu" }
      }],
      components: [
        { type: 1, components: [
          { type: 2, style: 4, label: "แจ้งลาวอร์", custom_id: "warleave_submit", emoji: { name: "📝" } },
          { type: 2, style: 2, label: "แจ้งล่วงหน้า", custom_id: "warleave_future", emoji: { name: "📅" } }
        ]},
        { type: 1, components: [
          { type: 2, style: 2, label: "แจ้งช่วงไม่สะดวก", custom_id: "warleave_availability", emoji: { name: "⏳" } },
          { type: 2, style: 2, label: "คำแจ้งของฉัน", custom_id: "warleave_mine", emoji: { name: "📋" } }
        ]}
      ],
    }});
  }

  if (interaction.type === 2 && interaction.data?.name === "refresh-leave-center") {
    const allowedRoleIds = ["1571418707664568393","1486243901684846722","1482056711010517154","1482628986558222440"];
    const memberRoleIds = Array.isArray(interaction.member?.roles) ? interaction.member.roles.map((id: unknown) => String(id)) : [];
    if (!allowedRoleIds.some((id) => memberRoleIds.includes(id))) {
      return respond({ type: 4, data: { content: "คำสั่งนี้สงวนสิทธิ์สำหรับ Admin, Leader, Developer และ Management ที่เชื่อม Discord กับบัญชี 4AM แล้วเท่านั้น", flags: 64 } });
    }
    try {
      const result = await publishWarLeaveCenterPanel(supabase, botToken);
      return respond({ type: 4, data: {
        content: (result.action === "updated" ? "อัปเดต" : "เผยแพร่") + " WAR LEAVE CENTER ในห้อง Discord เดิมเรียบร้อยแล้ว\nMessage ID: " + result.message_id,
        flags: 64
      }});
    } catch (error) {
      console.error("[WAR LEAVE CENTER] Slash refresh failed:", error instanceof Error ? error.message : String(error));
      return respond({ type: 4, data: { content: "รีเฟรช WAR LEAVE CENTER ไม่สำเร็จ: " + (error instanceof Error ? error.message : String(error)), flags: 64 } });
    }
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "warleave_future") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อม Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน", flags: 64 } });
    return respond({ type: 4, data: {
      content: "เลือกประเภทกิจกรรมที่ต้องการแจ้งลาล่วงหน้า (จำกัด 14 วัน)",
      flags: 64,
      components: [{ type: 1, components: [{
        type: 3, custom_id: "warleave_future_type", placeholder: "ประเภทวอร์ (วอร์จริง หรือ ซ้อมวอร์)", min_values: 1, max_values: 1,
        options: [
          { label: "GUILD WAR", value: "official", description: "วอร์จริง · วันเสาร์" },
          { label: "SCRIM", value: "practice", description: "วอร์ซ้อม · ตามกำหนดกิจกรรม" }
        ]
      }]}]
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "warleave_future_type") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อม Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน", flags: 64 } });
    const registrationType = String(interaction.data?.values?.[0] || "");
    if (!["official", "practice"].includes(registrationType)) return respond({ type: 4, data: { content: "ประเภทกิจกรรมไม่ถูกต้อง", flags: 64 } });
    return respond({ type: 9, data: {
      custom_id: "warleave_future_modal:" + registrationType,
      title: "แจ้งลาวอร์ล่วงหน้า",
      components: [
        { type: 1, components: [{ type: 4, custom_id: "event_date", label: registrationType === "official" ? "วันที่วอร์ 🔴 ใส่วันที่ที่เป็นวันเสาร์เท่านั้น" : "วันที่ซ้อมวอร์", style: 1, min_length: 10, max_length: 10, required: true, placeholder: "DD-MM-YYYY" }] },
        { type: 1, components: [{ type: 4, custom_id: "reason", label: "เหตุผลในการแจ้งลา", style: 2, min_length: 1, max_length: 1000, required: true, placeholder: "ระบุเหตุผลที่ไม่สามารถเข้าร่วมได้" }] }
      ]
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "warleave_availability") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อม Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน", flags: 64 } });
    return respond({ type: 9, data: {
      custom_id: "warleave_availability_modal",
      title: "แจ้งช่วงเวลาที่ไม่สะดวก",
      components: [
        { type: 1, components: [{ type: 4, custom_id: "start_date", label: "วันที่เริ่มต้น (YYYY-MM-DD)", style: 1, min_length: 10, max_length: 10, required: true, placeholder: "2026-12-10" }] },
        { type: 1, components: [{ type: 4, custom_id: "end_date", label: "วันที่สิ้นสุด (YYYY-MM-DD)", style: 1, min_length: 10, max_length: 10, required: true, placeholder: "2026-12-12" }] },
        { type: 1, components: [{ type: 4, custom_id: "reason", label: "เหตุผล / ช่วงเวลาที่ไม่สะดวก", style: 2, min_length: 1, max_length: 1000, required: true, placeholder: "ระบุรายละเอียดที่ต้องการแจ้ง" }] }
      ]
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "warleave_mine") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อม Discord กับสมาชิก 4AM GUILD ก่อนใช้งาน", flags: 64 } });
    const [eventQ, futureQ, availabilityQ] = await Promise.all([
      supabase.from("war_leave_requests").select("reason,status,created_at,withdrawn_at,event:war_events(event_name,event_date,registration_type)").eq("member_id", actor.user_id).order("created_at", { ascending: false }).limit(8),
      supabase.from("war_leave_future_requests").select("event_date,registration_type,reason,created_at,cancelled_at,matched_event_id").eq("member_id", actor.user_id).order("created_at", { ascending: false }).limit(8),
      supabase.from("war_leave_availability").select("start_date,end_date,reason,created_at,cancelled_at").eq("member_id", actor.user_id).order("created_at", { ascending: false }).limit(8)
    ]);
    if (eventQ.error || futureQ.error || availabilityQ.error) return respond({ type: 4, data: { content: "โหลดประวัติคำแจ้งไม่สำเร็จ กรุณาลองอีกครั้ง", flags: 64 } });
    const lines: string[] = [];
    for (const row of eventQ.data || []) {
      const ev: any = row.event || {};
      const d = String(ev.event_date || "").split("-").reverse().join("/");
      lines.push("• **" + (ev.registration_type === "practice" ? "SCRIM" : "GUILD WAR") + " · " + d + "** — " + (row.withdrawn_at ? "ถอนคำแจ้งแล้ว" : row.status === "approved" ? "รับทราบแล้ว" : row.status === "rejected" ? "ไม่อนุมัติ" : "รอตรวจสอบ") + "\n  " + String(row.reason || "").slice(0, 180));
    }
    for (const row of futureQ.data || []) {
      const d = String(row.event_date || "").split("-").reverse().join("/");
      lines.push("• **แจ้งล่วงหน้า · " + (row.registration_type === "practice" ? "SCRIM" : "GUILD WAR") + " · " + d + "** — " + (row.cancelled_at ? "ยกเลิกแล้ว" : row.matched_event_id ? "จับคู่ Event แล้ว" : "รอ Event") + "\n  " + String(row.reason || "").slice(0, 180));
    }
    for (const row of availabilityQ.data || []) {
      const a = String(row.start_date || "").split("-").reverse().join("/");
      const b = String(row.end_date || "").split("-").reverse().join("/");
      lines.push("• **ช่วงไม่สะดวก · " + a + "–" + b + "** — " + (row.cancelled_at ? "ยกเลิกแล้ว" : "บันทึกแล้ว") + "\n  " + String(row.reason || "").slice(0, 180));
    }
    const description = lines.length ? lines.slice(0, 10).join("\n\n").slice(0, 3900) : "ยังไม่มีประวัติการแจ้งลา";
    return respond({ type: 4, data: { embeds: [{ title: "📋 คำแจ้งลาของฉัน · " + String(actor.character_name || actor.nickname || "สมาชิก"), description, color: 0xD92D45, footer: { text: "แสดงรายการล่าสุดสูงสุด 10 รายการ" } }], flags: 64 } });
  }

  if (interaction.type === 5 && String(interaction.data?.custom_id || "").startsWith("warleave_future_modal:")) {
    const registrationType = String(interaction.data.custom_id).slice("warleave_future_modal:".length);
    if (!["official", "practice"].includes(registrationType)) return respond({ type: 4, data: { content: "ประเภทกิจกรรมไม่ถูกต้อง", flags: 64 } });
    const inputs = (interaction.data.components || []).flatMap((row: any) => row.components || []);
    const dateInput = String(inputs.find((x: any) => x.custom_id === "event_date")?.value || "").trim();
    const reason = String(inputs.find((x: any) => x.custom_id === "reason")?.value || "").trim();
    const dateMatch = dateInput.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!dateMatch || !reason) return respond({ type: 4, data: { content: "กรุณาระบุวันที่รูปแบบ DD-MM-YYYY และเหตุผลให้ครบ", flags: 64 } });
    const [, dayText, monthText, yearText] = dateMatch;
    const day = Number(dayText), month = Number(monthText), year = Number(yearText);
    const parsedDate = new Date(Date.UTC(year, month - 1, day));
    if (parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day) {
      return respond({ type: 4, data: { content: "วันที่ไม่ถูกต้อง กรุณาตรวจสอบและกรอกใหม่ในรูปแบบ DD-MM-YYYY", flags: 64 } });
    }
    if (registrationType === "official" && parsedDate.getUTCDay() !== 6) {
      return respond({ type: 4, data: { content: "GUILD WAR ต้องระบุวันที่เป็นวันเสาร์เท่านั้น กรุณาตรวจสอบวันที่อีกครั้ง", flags: 64 } });
    }
    const eventDate = yearText + "-" + monthText + "-" + dayText;
    const saved = await supabase.rpc("submit_future_war_leave_from_discord", { p_event_date: eventDate, p_registration_type: registrationType, p_discord_user_id: discordUserId, p_reason: reason });
    if (saved.error) return respond({ type: 4, data: { content: "บันทึกแจ้งลาล่วงหน้าไม่สำเร็จ: " + saved.error.message, flags: 64 } });
    return respond({ type: 4, data: { content: "บันทึกแจ้งลาล่วงหน้าเรียบร้อยแล้ว\nประเภท: **" + (registrationType === "practice" ? "SCRIM" : "GUILD WAR") + "**\nวันที่: **" + dateInput + "**\nระบบจะจับคู่กับ Event อัตโนมัติเมื่อมีการสร้างกิจกรรมตรงกัน", flags: 64 } });
  }

  if (interaction.type === 5 && String(interaction.data?.custom_id || "") === "warleave_availability_modal") {
    const inputs = (interaction.data.components || []).flatMap((row: any) => row.components || []);
    const startDate = String(inputs.find((x: any) => x.custom_id === "start_date")?.value || "").trim();
    const endDate = String(inputs.find((x: any) => x.custom_id === "end_date")?.value || "").trim();
    const reason = String(inputs.find((x: any) => x.custom_id === "reason")?.value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || !reason) return respond({ type: 4, data: { content: "กรุณาระบุวันที่รูปแบบ YYYY-MM-DD และเหตุผลให้ครบ", flags: 64 } });
    const saved = await supabase.rpc("submit_war_leave_availability_from_discord", { p_start_date: startDate, p_end_date: endDate, p_discord_user_id: discordUserId, p_reason: reason });
    if (saved.error) return respond({ type: 4, data: { content: "บันทึกช่วงเวลาที่ไม่สะดวกไม่สำเร็จ: " + saved.error.message, flags: 64 } });
    return respond({ type: 4, data: { content: "บันทึกช่วงเวลาที่ไม่สะดวกเรียบร้อยแล้ว\nวันที่: **" + startDate.split("-").reverse().join("/") + " – " + endDate.split("-").reverse().join("/") + "**", flags: 64 } });
  }
  async function getRoster(eventId: string) {
    const eventQ = await supabase.from("war_events")
      .select("id,event_name,event_date,is_published,status,description,registration_type,start_time,signup_closes_at,discord_checkin_channel_id,discord_checkin_message_id")
      .eq("id", eventId).maybeSingle();
    if (eventQ.error || !eventQ.data || !eventQ.data.is_published || eventQ.data.status !== "open") {
      throw new Error("ไม่พบกิจกรรมวอร์ที่เผยแพร่ หรือกิจกรรมไม่ได้อยู่ในสถานะเปิดใช้งาน");
    }
    const configMatch = String(eventQ.data.description || "").match(/\[\[WAR_CONFIG:(\{.*?\})\]\]/);
    let roundTimes = ["20:00", "20:30"];
    if (configMatch) {
      try {
        const config = JSON.parse(configMatch[1]);
        if (Array.isArray(config.rounds) && config.rounds.length >= 1 && config.rounds.length <= 2) {
          roundTimes = config.rounds.map((value: unknown) => String(value).slice(0, 5));
        }
      } catch {
        // Keep the legacy two-round default for older published events.
      }
    }
    const event = { ...eventQ.data, round_times: roundTimes, round_numbers: roundTimes.map((_: string, index: number) => index + 1) };
    // Read every non-cancelled signup, including members who have not yet been assigned to parties.
    const signupsQ = await supabase.from("war_signups")
      .select("member_id,status,queue_position,available_rounds,raid")
      .eq("event_id", eventId).neq("status", "cancelled")
      .order("queue_position", { ascending: true, nullsFirst: false });
    if (signupsQ.error) throw new Error("โหลดรายชื่อผู้ลงชื่อวอร์ไม่สำเร็จ: " + signupsQ.error.message);
    const signupRows = signupsQ.data || [];
    const ids = [...new Set(signupRows.map((x: any) => String(x.member_id)))];
    const [membersQ, checkinsQ] = await Promise.all([
      ids.length
        ? supabase.from("guild_members").select("user_id,character_name,nickname,active,membership_status").in("user_id", ids).eq("active", true).eq("membership_status", "active")
        : Promise.resolve({ data: [], error: null }),
      supabase.from("war_round_checkins").select("member_id,round_number,checked_in_at").eq("event_id", eventId)
    ]);
    if (membersQ.error || checkinsQ.error) {
      throw new Error("โหลดรายชื่อสมาชิกหรือสถานะ READY ไม่สำเร็จ: " + (membersQ.error?.message || checkinsQ.error?.message || "Database error"));
    }
    const members = new Map((membersQ.data || []).map((m: any) => [m.user_id, m]));
    const roster = signupRows.filter((x: any) => members.has(x.member_id)).map((x: any) => ({
      ...x,
      available_rounds: Array.isArray(x.available_rounds) && x.available_rounds.length ? x.available_rounds.map(Number) : event.round_numbers.slice(),
      member: members.get(x.member_id)
    }));
    return { event, roster, checkins: checkinsQ.data || [] };
  }

  function buildMessage(data: any) {
    const { event, roster, checkins } = data;
    const checkMap = new Map(checkins.map((x: any) => [x.round_number + ":" + x.member_id, x]));
    const rounds = Array.isArray(event.round_numbers) ? event.round_numbers : [1, 2];
    const eligible = (round: number) => roster.filter((x: any) => x.available_rounds.includes(round));
    const readyCount = (round: number) => eligible(round).filter((x: any) => checkMap.has(round + ":" + x.member_id)).length;
    const lines = roster.map((x: any) => {
      const name = String(x.member.character_name || x.member.nickname || "สมาชิก").replace(/[\r\n]/g, " ").slice(0, 48);
      const marks = rounds.map((round: number) => {
        if (!x.available_rounds.includes(round)) return "—R" + round;
        return (checkMap.has(round + ":" + x.member_id) ? "✓" : "○") + "R" + round;
      }).join("  ");
      const reserve = x.status === "standby" || Number(x.queue_position) > 60 ? " [สำรอง]" : "";
      return name + reserve + "  " + marks;
    });
    const fields: any[] = [];
    const chunkSize = 12;
    if (!lines.length) fields.push({ name: "รายชื่อผู้ลงชื่อ", value: "ยังไม่มีสมาชิกลงชื่อเข้าร่วมกิจกรรมนี้", inline: false });
    else for (let i = 0; i < lines.length; i += chunkSize) {
      fields.push({
        name: "รายชื่อผู้ลงชื่อ " + (Math.floor(i / chunkSize) + 1) + "/" + Math.ceil(lines.length / chunkSize),
        value: lines.slice(i, i + chunkSize).join("\n").slice(0, 1024),
        inline: false
      });
    }
    const dateLabel = String(event.event_date || "").split("-").reverse().join("/");
    const summary = rounds.map((round: number) => "R" + round + " READY " + readyCount(round) + "/" + eligible(round).length).join(" · ");
    return {
      content: "📋 **4AM GUILD — WAR CHECK-IN**\nกิจกรรม: **" + event.event_name + "** · " + dateLabel +
        "\nผู้ลงชื่อ " + roster.length + " คน · " + summary,
      embeds: [{
        color: 0xD92D45,
        title: "WAR READINESS",
        description: "รายชื่อดึงจากผู้ลงชื่อในเว็บไซต์ 4AM GUILD โดยตรง\n**✓ = READY · ○ = ยังไม่ยืนยัน · — = ไม่ได้ลงชื่อรอบนั้น**\nกดปุ่ม READY ด้านล่างเพื่อยืนยัน ระบบจะแสดง ✓ ข้างสถานะรอบของตัวละครทันที",
        fields,
        footer: { text: "4AM GUILD · Discord Check-in" }
      }],
      components: [{ type: 1, components: rounds.map((round: number) => ({
        type: 2, style: 3,
        label: "READY · ROUND 0" + round + " (" + readyCount(round) + "/" + eligible(round).length + ")",
        custom_id: "war_checkin:" + event.id + ":" + round
      })) }]
    };
  }

  async function refreshWarSignupAnnouncement(eventId: string) {
    return await syncWarSignupViaCanonical(supabaseUrl, serviceRoleKey, eventId);
  }

  // Management-only approval actions for new member review messages.
  if (interaction.type === 3) {
    const reviewMatch = String(interaction.data?.custom_id || "").match(/^member_review_(approve|reject):([0-9a-f-]{36})$/i);
    if (reviewMatch) {
      const decision = reviewMatch[1].toLowerCase();
      const targetUserId = reviewMatch[2];
      const actor = await linkedMember();
      if (!actor || !["admin", "leader", "developer", "management"].includes(String(actor.role || "").toLowerCase())) {
        return respond({ type: 4, data: { content: "ปุ่มนี้สงวนสิทธิ์สำหรับ Admin, Leader, Developer และ Management ที่เชื่อม Discord กับบัญชี 4AM แล้วเท่านั้น", flags: 64 } });
      }

      const { data: target, error: targetError } = await supabase.from("guild_members")
        .select("user_id,character_name,membership_status")
        .eq("user_id", targetUserId)
        .eq("membership_status", "pending_review")
        .maybeSingle();
      if (targetError || !target) {
        return respond({ type: 4, data: { content: "คำขอนี้ถูกดำเนินการไปแล้ว หรือไม่พบสมาชิกที่รออนุมัติ", flags: 64 } });
      }

      const approved = decision === "approve";
      const reviewedAt = new Date().toISOString();
      let updatedMember: any = null;
      let updateError: any = null;
      if (approved) {
        const { data, error } = await supabase.rpc("approve_guild_member_to_4am", {
          p_target_user_id: targetUserId,
          p_actor_user_id: actor.user_id
        });
        updatedMember = data;
        updateError = error;
      } else {
        const { data, error } = await supabase.from("guild_members")
          .update({
            membership_status: "suspended",
            active: false,
            reviewed_at: reviewedAt,
            reviewed_by: actor.user_id,
            suspension_reason: "Registration rejected via Discord",
            updated_at: reviewedAt
          })
          .eq("user_id", targetUserId)
          .eq("membership_status", "pending_review")
          .select("user_id,membership_status")
          .maybeSingle();
        updatedMember = data;
        updateError = error;
      }
      if (updateError || !updatedMember) {
        console.error("[MEMBER REVIEW] Discord decision save failed", updateError);
        return respond({ type: 4, data: { content: "บันทึกผลการตรวจสอบไม่สำเร็จ กรุณาลองใหม่", flags: 64 } });
      }

      const { data: registry, error: registryError } = await supabase.from("discord_embed_messages")
        .select("channel_id,message_id,last_payload")
        .eq("event_key", "member_pending_review")
        .eq("record_id", targetUserId)
        .eq("message_type", "primary")
        .maybeSingle();
      if (registryError || !registry?.message_id) {
        return respond({ type: 4, data: { content: (approved ? "อนุมัติ" : "ไม่อนุมัติ") + "สมาชิกเรียบร้อยแล้ว แต่ไม่พบข้อความแจ้งเตือนเดิมสำหรับอัปเดต", flags: 64 } });
      }

      const payload = registry.last_payload && typeof registry.last_payload === "object"
        ? JSON.parse(JSON.stringify(registry.last_payload))
        : {};
      const embeds = Array.isArray(payload.embeds) ? payload.embeds : [];
      const embed = embeds[0] || { title: "🆕 คำขอสมัครสมาชิก 4AM GUILD", fields: [] };
      const fields = Array.isArray(embed.fields) ? embed.fields : [];
      const statusLabel = approved ? "✅ อนุมัติแล้ว" : "❌ ไม่อนุมัติ";
      const statusField = fields.find((field: any) => field.name === "สถานะ");
      if (statusField) statusField.value = statusLabel;
      else fields.push({ name: "สถานะ", value: statusLabel, inline: true });
      embed.fields = fields;
      embed.description = "คำขอสมัครสมาชิกนี้ได้รับการตรวจสอบแล้วโดย " + String(actor.character_name || actor.nickname || "ทีมงาน");
      embed.color = approved ? 0x248046 : 0xD92D45;
      embed.footer = { text: "4AM GUILD · Membership Review · " + statusLabel };
      const components = [{
        type: 1,
        components: [{
          type: 2,
          style: approved ? 3 : 4,
          label: approved ? "อนุมัติแล้ว" : "ไม่อนุมัติแล้ว",
          custom_id: "member_review_done:" + targetUserId,
          disabled: true
        }]
      }];
      const updatedPayload = { embeds: [embed], components, allowed_mentions: { parse: [] } };
      const discordUpdate = await fetch(
        "https://discord.com/api/v10/channels/" + registry.channel_id + "/messages/" + registry.message_id,
        {
          method: "PATCH",
          headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
          body: JSON.stringify(updatedPayload)
        }
      );
      if (!discordUpdate.ok) {
        const detail = (await discordUpdate.text()).slice(0, 400);
        console.error("[MEMBER REVIEW] Discord message update failed after database decision", discordUpdate.status, detail);
        return respond({ type: 4, data: { content: (approved ? "บันทึกการอนุมัติแล้ว" : "บันทึกผลไม่อนุมัติแล้ว") + " แต่แก้ไขข้อความ Discord ไม่สำเร็จ กรุณาตรวจสอบข้อความในเว็บไซต์", flags: 64 } });
      }
      const updatedMessage = await discordUpdate.json();
      const { error: registryUpdateError } = await supabase.from("discord_embed_messages")
        .update({ last_payload: updatedMessage, updated_at: reviewedAt })
        .eq("event_key", "member_pending_review")
        .eq("record_id", targetUserId)
        .eq("message_type", "primary");
      if (registryUpdateError) console.warn("[MEMBER REVIEW] Could not update Discord message registry", registryUpdateError);
      return respond({ type: 4, data: { content: (approved ? "อนุมัติ" : "ไม่อนุมัติ") + "สมาชิก " + String(target.character_name || "") + " เรียบร้อยแล้ว", flags: 64 } });
    }
  }

  // Slash command: /reward-open title:<name> signup_closes_at:<ISO timestamp> (uses the latest published Guild War)
  if (interaction.type === 2 && interaction.data?.name === "reward-open") {
    const options = Array.isArray(interaction.data.options) ? interaction.data.options : [];
    const title = getOption(options, "title").trim();
    const closesAt = getOption(options, "signup_closes_at").trim();

    const closeDate = new Date(closesAt);
    if (!title || title.length > 120 || !closesAt || Number.isNaN(closeDate.getTime()) || closeDate.getTime() <= Date.now()) {
      return respond({ type: 4, data: { content: "กรุณาระบุชื่อกิจกรรมและเวลาปิดรับสมัครในอนาคตให้ถูกต้อง", flags: 64 } });
    }

    const { data, error } = await supabase.rpc("create_reward_event_from_discord", {
      p_discord_user_id: discordUserId,
      p_war_event_id: null,
      p_title: title,
      p_description: "",
      p_signup_closes_at: closeDate.toISOString(),
    });
    if (error || !data?.success) {
      return respond({ type: 4, data: { content: error?.message || data?.message || "เปิดกิจกรรมไม่สำเร็จ หรือไม่มีสิทธิ์ฝ่ายบริหาร", flags: 64 } });
    }

    const eventId = String(data.event_id);
    const warName = String(data.war_event_name || "Guild War");
    const closeLabel = closeDate.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" });
    const content = "🎁 **4AM GUILD — " + title + "**\nอ้างอิงรายชื่อจาก: **" + warName + "**\nปิดรับลงชื่อ: **" + closeLabel + " น.**\n\nผู้มีสิทธิ์: สมาชิกที่อยู่ในรายชื่อ Guild War ทั้งตัวจริงและตัวสำรองเท่านั้น\nกดปุ่มด้านล่างเพื่อลงชื่อหรือยกเลิกได้ก่อนปิดรับสมัคร.";
    return respond({ type: 4, data: discordMessage(content, eventId, 0) });
  }

  // Buttons: join, cancel, or refresh the participant count.
  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("reward_")) {
    const customId = String(interaction.data?.custom_id || "");
    const [action, eventId] = customId.split(":");
    if (!eventId || !["reward_join", "reward_leave", "reward_count"].includes(action)) {
      return respond({ type: 4, data: { content: "ปุ่มกิจกรรมไม่ถูกต้อง", flags: 64 } });
    }

    let result: any = { success: true, message: "จำนวนผู้ลงทะเบียนปัจจุบัน" };
    if (action === "reward_join") {
      const { data, error } = await supabase.rpc("register_reward_event_from_discord", {
        p_event_id: eventId,
        p_discord_user_id: discordUserId,
      });
      if (error) result = { success: false, message: error.message };
      else result = data || result;
    } else if (action === "reward_leave") {
      const { data, error } = await supabase.rpc("cancel_reward_event_from_discord", {
        p_event_id: eventId,
        p_discord_user_id: discordUserId,
      });
      if (error) result = { success: false, message: error.message };
      else result = data || result;
    }

    const { count, error: countError } = await supabase
      .from("reward_event_signups")
      .select("id", { count: "exact", head: true })
      .eq("event_id", eventId)
      .eq("status", "registered");
    const participantCount = countError ? 0 : (count || 0);
    const { data: eventRow } = await supabase
      .from("reward_events")
      .select("title,signup_closes_at,status")
      .eq("id", eventId)
      .maybeSingle();

    if (!eventRow) {
      return respond({ type: 4, data: { content: "ไม่พบกิจกรรมนี้", flags: 64 } });
    }
    const closed = eventRow.status !== "open" || !eventRow.signup_closes_at || new Date(eventRow.signup_closes_at).getTime() <= Date.now();
    const content = (result.success === false ? "⚠️ " : "✅ ") +
      String(result.message || (action === "reward_join" ? "ลงชื่อเข้าร่วมสำเร็จ" : action === "reward_leave" ? "ยกเลิกการลงชื่อแล้ว" : "จำนวนผู้ลงทะเบียน")) +
      "\n🎁 **" + String(eventRow.title || "กิจกรรมแจกของรางวัล") + "**" +
      "\nสถานะ: **" + (closed ? "ปิดรับสมัคร" : "เปิดรับสมัคร") + "**";
    const message = discordMessage(content, eventId, participantCount);
    if (closed) {
      message.components[0].components[0].disabled = true;
      message.components[0].components[1].disabled = true;
    }
    return respond({ type: 7, data: message });
  }



  if (interaction.type === 3 && ["war_leave_center_open", "warleave_submit"].includes(String(interaction.data?.custom_id || ""))) {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนแจ้งลา", flags: 64 } });
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const future = new Date(Date.now() + 14 * 86400000);
    const maxDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(future);
    const { data: events, error: eventsError } = await supabase.from("war_events")
      .select("id,event_name,event_date,start_time,registration_type,status,signup_closes_at,is_published,discord_message_id")
      .gte("event_date", today).lte("event_date", maxDate).neq("status", "cancelled")
      .order("event_date", { ascending: true }).limit(25);
    if (eventsError) return respond({ type: 4, data: { content: "โหลดรายการ Event ไม่สำเร็จ: " + eventsError.message, flags: 64 } });
    const selectable = (events || []).filter((event: any) => event.is_published === true || Boolean(event.discord_message_id));
    if (!selectable.length) return respond({ type: 4, data: { content: "ยังไม่มี Event ที่เปิดให้แจ้งลาในช่วง 14 วันข้างหน้า กรุณาลองใหม่เมื่อมีการเปิด Event", flags: 64 } });
    const options = selectable.map((event: any) => {
      const dateLabel = String(event.event_date || "").split("-").reverse().join("/");
      const kind = event.registration_type === "practice" ? "SCRIM" : "GUILD WAR";
      const timeLabel = String(event.start_time || "").slice(0, 5);
      return { label: (kind + " · " + dateLabel + " · " + String(event.event_name || "War")).slice(0, 100), value: String(event.id), description: (timeLabel ? "เริ่ม " + timeLabel + " น." : "เลือกกิจกรรมนี้เพื่อแจ้งลา").slice(0, 100) };
    });
    return respond({ type: 4, data: { content: "เลือก Event ที่ต้องการแจ้งลา (แสดง Event ใน 14 วันข้างหน้า)", flags: 64, components: [{ type: 1, components: [{ type: 3, custom_id: "war_leave_center_event_select", placeholder: "เลือก GUILD WAR / SCRIM", min_values: 1, max_values: 1, options }] }] } });
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "war_leave_center_event_select") {
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนแจ้งลา", flags: 64 } });
    const eventId = String(interaction.data?.values?.[0] || "");
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return respond({ type: 4, data: { content: "กรุณาเลือก Event ที่ถูกต้อง", flags: 64 } });
    const { data: leaveEvent, error: leaveEventError } = await supabase.from("war_events")
      .select("id,event_name,event_date,start_time,registration_type,is_published,status,signup_closes_at,discord_message_id")
      .eq("id", eventId).maybeSingle();
    if (leaveEventError || !leaveEvent || (leaveEvent.is_published !== true && !leaveEvent.discord_message_id) || leaveEvent.status === "cancelled") {
      return respond({ type: 4, data: { content: "Event นี้ไม่พร้อมให้แจ้งลาหรือถูกยกเลิกแล้ว", flags: 64 } });
    }
    return respond({ type: 9, data: {
      custom_id: "war_leave_modal:" + eventId,
      title: leaveEvent.registration_type === "practice" ? "แจ้งลาซ้อมวอร์" : "แจ้งลากิลด์วอร์",
      components: [{ type: 1, components: [{ type: 4, custom_id: "reason", label: "เหตุผลในการแจ้งลา", style: 2, min_length: 1, max_length: 1000, required: true, placeholder: "ระบุเหตุผลที่ไม่สามารถเข้าร่วมกิจกรรมได้" }] }]
    } });
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("war_leave_form:")) {
    const eventId = String(interaction.data.custom_id).slice("war_leave_form:".length);
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return respond({ type: 4, data: { content: "ปุ่มแจ้งลาไม่ถูกต้อง", flags: 64 } });
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนแจ้งลา", flags: 64 } });
    const { data: leaveEvent, error: leaveEventError } = await supabase.from("war_events")
      .select("id,event_name,event_date,start_time,registration_type,is_published,status,signup_closes_at,discord_message_id")
      .eq("id", eventId).maybeSingle();
    if (leaveEventError || !leaveEvent || (leaveEvent.is_published !== true && !leaveEvent.discord_message_id) || leaveEvent.status === "cancelled") {
      return respond({ type: 4, data: { content: "ไม่พบ Event ที่เปิดให้แจ้งลา หรือ Event ถูกยกเลิก/ลบแล้ว", flags: 64 } });
    }
    return respond({
      type: 9,
      data: {
        custom_id: "war_leave_modal:" + eventId,
        title: leaveEvent.registration_type === "practice" ? "แจ้งลาซ้อมวอร์" : "แจ้งลากิลด์วอร์",
        components: [{ type: 1, components: [{
          type: 4, custom_id: "reason", label: "เหตุผลในการแจ้งลา", style: 2,
          min_length: 1, max_length: 1000, required: true,
          placeholder: "ระบุเหตุผลที่ไม่สามารถเข้าร่วมกิจกรรมได้"
        }]}]
      }
    });
  }

  if (interaction.type === 5 && String(interaction.data?.custom_id || "").startsWith("war_leave_modal:")) {
    const eventId = String(interaction.data.custom_id).slice("war_leave_modal:".length);
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return respond({ type: 4, data: { content: "ข้อมูล Event สำหรับแจ้งลาไม่ถูกต้อง", flags: 64 } });
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "ไม่พบการเชื่อมบัญชี Discord ที่ยืนยันแล้ว หรือบัญชีสมาชิกถูกระงับ", flags: 64 } });
    const rows = Array.isArray(interaction.data?.components) ? interaction.data.components : [];
    const reason = String(rows[0]?.components?.[0]?.value || "").trim();
    if (!reason || reason.length > 1000) return respond({ type: 4, data: { content: "กรุณาระบุเหตุผลการแจ้งลา 1–1000 ตัวอักษร", flags: 64 } });
    const { data: leaveEvent, error: leaveEventError } = await supabase.from("war_events")
      .select("id,event_name,event_date,registration_type,is_published,status,signup_closes_at,discord_message_id")
      .eq("id", eventId).maybeSingle();
    if (leaveEventError || !leaveEvent || (leaveEvent.is_published !== true && !leaveEvent.discord_message_id) || leaveEvent.status === "cancelled") {
      return respond({ type: 4, data: { content: "ไม่สามารถส่งคำแจ้งลาได้ เพราะ Event ไม่พบ ถูกยกเลิก หรือยังไม่ได้เผยแพร่", flags: 64 } });
    }
    const saved = await supabase.rpc("submit_war_leave_from_discord", {
      p_event_id: eventId,
      p_discord_user_id: discordUserId,
      p_reason: reason
    });
    if (saved.error || !saved.data) {
      console.error("[WAR LEAVE MODAL] Save failed:", saved.error?.message || "empty response");
      return respond({ type: 4, data: { content: saved.error?.message || "บันทึกคำแจ้งลาไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", flags: 64 } });
    }
    try {
      await refreshWarSignupAnnouncement(eventId);
    } catch (e) {
      console.error("[WAR LEAVE MODAL] Public announcement refresh failed:", e instanceof Error ? e.message : String(e));
    }
    return respond({ type: 4, data: { content: "ส่งคำแจ้งลาวอร์เรียบร้อยแล้ว\\nกิจกรรม: **" + String(leaveEvent.event_name || "กิจกรรมวอร์").slice(0,180) + "**\\nตัวละคร: **" + String(actor.character_name || "สมาชิก 4AM").slice(0,100) + "**", flags: 64 } });
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("war_signup_join:")) {
    const eventId = String(interaction.data.custom_id).slice("war_signup_join:".length);
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) {
      await auditWarSignupInteraction({ action: "join", outcome: "invalid_event_id", responseMessage: "ปุ่มเข้าร่วมวอร์ไม่ถูกต้อง" });
      return respond({ type: 4, data: { content: "ปุ่มเข้าร่วมวอร์ไม่ถูกต้อง", flags: 64 } });
    }
    const actor = await linkedMember();
    if (!actor) {
      await auditWarSignupInteraction({ eventId, action: "join", outcome: "unlinked_or_inactive_member", responseMessage: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนลงชื่อวอร์" });
      return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนลงชื่อวอร์", flags: 64 } });
    }
    const { data: eventRow, error: eventError } = await supabase
      .from("war_events")
      .select("event_name,signup_opens_at,signup_closes_at,status")
      .eq("id", eventId).maybeSingle();
    if (eventError || !eventRow) {
      await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "event_lookup_failed", errorDetail: eventError?.message || "Event not found", responseMessage: "ไม่พบกิจกรรม Guild War นี้" });
      return respond({ type: 4, data: { content: "ไม่พบกิจกรรม Guild War นี้", flags: 64 } });
    }
    if (eventRow.status === "cancelled") {
      await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "event_cancelled", responseMessage: "กิจกรรม Guild War นี้ถูกยกเลิกแล้ว" });
      return respond({ type: 4, data: { content: "กิจกรรม Guild War นี้ถูกยกเลิกแล้ว", flags: 64 } });
    }
    const now = Date.now();
    const opens = new Date(eventRow.signup_opens_at || 0).getTime();
    const closes = new Date(eventRow.signup_closes_at || 0).getTime();
    if (!Number.isFinite(opens) || now < opens) {
      const label = eventRow.signup_opens_at ? new Date(eventRow.signup_opens_at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }) : "ยังไม่กำหนด";
      const message = "ยังไม่ถึงเวลาเปิดรับสมัคร Guild War · เปิดรับสมัคร " + label + " น.";
      await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "blocked_before_open", responseMessage: message });
      return respond({ type: 4, data: { content: message, flags: 64 } });
    }
    if (!Number.isFinite(closes) || now >= closes) {
      try {
        await refreshWarSignupAnnouncement(eventId);
        const message = "กิจกรรมนี้ปิดรับสมัครแล้ว และอัปเดตสถานะประกาศเรียบร้อย";
        await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "blocked_after_close", responseMessage: message });
        return respond({ type: 4, data: { content: message, flags: 64 } });
      } catch (e) {
        const message = e instanceof Error ? e.message : "ปิดรับสมัครแล้ว";
        await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "blocked_after_close_refresh_failed", errorDetail: message, responseMessage: message });
        return respond({ type: 4, data: { content: message, flags: 64 } });
      }
    }
    const { data: joined, error: joinError } = await supabase.rpc("join_war_signup_from_discord", {
      p_event_id: eventId,
      p_discord_user_id: discordUserId
    });
    if (joinError || !joined?.success) {
      const message = joinError?.message || joined?.message || "ลงชื่อเข้าร่วมวอร์ไม่สำเร็จ";
      await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "rpc_failed_or_rejected", errorDetail: joinError?.message || joined?.message || "RPC returned success=false", responseMessage: message });
      return respond({ type: 4, data: { content: message, flags: 64 } });
    }
    await auditWarSignupInteraction({ eventId, action: "join", actor, outcome: "success", responseMessage: joined.message || "ลงชื่อเข้าร่วมวอร์สำเร็จ" });
    try {
      await refreshWarSignupAnnouncement(eventId);
    } catch (e) {
      console.error("[WAR SIGNUP] Public announcement refresh failed:", e instanceof Error ? e.message : String(e));
    }
    return respond({
      type: 4,
      data: {
        content: String(joined.message || "ลงชื่อเข้าร่วมวอร์สำเร็จ"),
        flags: 64,
        components: [{
          type: 1,
          components: [{
            type: 2,
            style: 4,
            label: "ถอนชื่อออก",
            custom_id: "war_signup_withdraw:" + eventId
          }]
        }]
      }
    });
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("war_signup_withdraw:")) {
    const eventId = String(interaction.data.custom_id).slice("war_signup_withdraw:".length);
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) {
      await auditWarSignupInteraction({ action: "withdraw", outcome: "invalid_event_id", responseMessage: "ปุ่มถอนชื่อออกไม่ถูกต้อง" });
      return respond({ type: 4, data: { content: "ปุ่มถอนชื่อออกไม่ถูกต้อง", flags: 64 } });
    }
    const actor = await linkedMember();
    if (!actor) {
      await auditWarSignupInteraction({ eventId, action: "withdraw", outcome: "unlinked_or_inactive_member", responseMessage: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนถอนชื่อ" });
      return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD ก่อนถอนชื่อ", flags: 64 } });
    }
    const { data: eventRow, error: eventError } = await supabase.from("war_events")
      .select("signup_closes_at,status").eq("id", eventId).maybeSingle();
    if (eventError || !eventRow) {
      await auditWarSignupInteraction({ eventId, action: "withdraw", actor, outcome: "event_lookup_failed", errorDetail: eventError?.message || "Event not found", responseMessage: "ไม่พบกิจกรรม Guild War นี้" });
      return respond({ type: 4, data: { content: "ไม่พบกิจกรรม Guild War นี้", flags: 64 } });
    }
    const deadline = new Date(eventRow.signup_closes_at || "").getTime();
    if (eventRow.status === "cancelled" || !Number.isFinite(deadline) || Date.now() >= deadline) {
      await auditWarSignupInteraction({ eventId, action: "withdraw", actor, outcome: "blocked_after_close_or_cancelled", responseMessage: "ปิดรับถอนชื่อแล้ว" });
      return respond({ type: 4, data: { content: "ปิดรับถอนชื่อแล้ว", flags: 64 } });
    }
    const { data: cancelled, error: cancelError } = await supabase.rpc("cancel_war_signup_from_discord", {
      p_event_id: eventId,
      p_discord_user_id: discordUserId
    });
    if (cancelError || !cancelled?.success) {
      const message = cancelError?.message || cancelled?.message || "ถอนชื่อออกไม่สำเร็จ";
      await auditWarSignupInteraction({ eventId, action: "withdraw", actor, outcome: "rpc_failed_or_rejected", errorDetail: cancelError?.message || cancelled?.message || "RPC returned success=false", responseMessage: message });
      return respond({ type: 4, data: { content: message, flags: 64 } });
    }
    await auditWarSignupInteraction({ eventId, action: "withdraw", actor, outcome: "success", responseMessage: "ถอนชื่อออกจาก Guild War เรียบร้อยแล้ว" });
    try {
      await refreshWarSignupAnnouncement(eventId);
    } catch (e) {
      console.error("[WAR SIGNUP] Public announcement refresh failed after withdrawal:", e instanceof Error ? e.message : String(e));
    }
    return respond({ type: 4, data: { content: "ถอนชื่อออกจาก Guild War เรียบร้อยแล้ว · คุณสามารถกดเข้าร่วมใหม่ได้หากยังเปิดรับสมัคร", flags: 64 } });
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "").startsWith("war_signup_leave:")) {
    const eventId = String(interaction.data.custom_id).slice("war_signup_leave:".length);
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) {
      return respond({ type: 4, data: { content: "ปุ่มถอนชื่อออกไม่ถูกต้อง", flags: 64 } });
    }
    const actor = await linkedMember();
    if (!actor) {
      return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อนถอนชื่อ", flags: 64 } });
    }
    const { data: leaveEvent, error: leaveEventError } = await supabase
      .from("war_events")
      .select("signup_closes_at,status")
      .eq("id", eventId).maybeSingle();
    if (leaveEventError || !leaveEvent) {
      return respond({ type: 4, data: { content: "ไม่พบกิจกรรม Guild War นี้", flags: 64 } });
    }
    const leaveDeadline = new Date(leaveEvent.signup_closes_at || "").getTime();
    if (leaveEvent.status === "cancelled" || !Number.isFinite(leaveDeadline) || Date.now() >= leaveDeadline) {
      try {
        await refreshWarSignupAnnouncement(eventId);
        return respond({ type: 4, data: { content: "ปิดรับถอนชื่อแล้ว และอัปเดตประกาศ Guild War เรียบร้อย", flags: 64 } });
      } catch (e) {
        return respond({ type: 4, data: { content: "ปิดการลงชื่อแล้ว", flags: 64 } });
      }
    }
    const { data: cancelled, error: cancelError } = await supabase.rpc("cancel_war_signup_from_discord", {
      p_event_id: eventId,
      p_discord_user_id: discordUserId
    });
    if (cancelError || !cancelled?.success) {
      return respond({ type: 4, data: { content: cancelError?.message || cancelled?.message || "ถอนชื่อออกไม่สำเร็จ", flags: 64 } });
    }
    try {
      await refreshWarSignupAnnouncement(eventId);
      return respond({ type: 4, data: { content: "ถอนชื่อออกจาก Guild War เรียบร้อยแล้ว และอัปเดตรายชื่อในประกาศแล้ว", flags: 64 } });
    } catch (e) {
      return respond({ type: 4, data: { content: "ถอนชื่อสำเร็จ แต่รีเฟรชรายชื่อใน Discord ไม่สำเร็จ: " + (e instanceof Error ? e.message : "unknown error"), flags: 64 } });
    }
  }

  if (interaction.type === 2 && interaction.data?.name === "war-checkin") {
    const actor = await linkedMember();
    if (!actor || !["developer", "leader", "management"].includes(String(actor.role).toLowerCase())) {
      return respond({ type: 4, data: { content: "คำสั่งนี้สงวนสิทธิ์สำหรับ Management ขึ้นไป และต้องเชื่อม Discord กับบัญชี 4AM GUILD แล้ว", flags: 64 } });
    }
    const eventsQ = await supabase.from("war_events").select("id,event_name,event_date,registration_type")
      .eq("is_published", true).eq("status", "open").order("event_date", { ascending: true }).limit(25);
    if (eventsQ.error) return respond({ type: 4, data: { content: "โหลดรายการอีเวนต์วอร์ไม่สำเร็จ: " + eventsQ.error.message, flags: 64 } });
    const events = eventsQ.data || [];
    if (!events.length) return respond({ type: 4, data: { content: "ยังไม่มีกิจกรรมวอร์ที่เผยแพร่และเปิดใช้งานอยู่", flags: 64 } });
    const ids = events.map((x: any) => x.id);
    const signupsQ = await supabase.from("war_signups").select("event_id,status").in("event_id", ids).neq("status", "cancelled");
    if (signupsQ.error) return respond({ type: 4, data: { content: "โหลดจำนวนผู้ลงชื่อไม่สำเร็จ: " + signupsQ.error.message, flags: 64 } });
    const counts = new Map<string, number>();
    for (const row of signupsQ.data || []) counts.set(row.event_id, (counts.get(row.event_id) || 0) + 1);
    const options = events.map((event: any) => ({
      label: ((event.registration_type === "practice" ? "SCRIM" : "GUILD WAR") + " · " + event.event_name + " · " + String(event.event_date || "").split("-").reverse().join("/")).slice(0, 100),
      value: String(event.id),
      description: "ผู้ลงชื่อ " + (counts.get(event.id) || 0) + " คน"
    }));
    return respond({ type: 4, data: {
      flags: 64,
      embeds: [{ title: "4AM GUILD · WAR CHECK-IN", description: "เลือกอีเวนต์ที่ต้องการเปิดระบบยืนยันความพร้อม\nระบบจะดึงรายชื่อผู้ลงชื่อจากเว็บไซต์ให้อัตโนมัติ", color: 0xD92D45 }],
      components: [{ type: 1, components: [{ type: 3, custom_id: "war_checkin_event_select", placeholder: "เลือกอีเวนต์วอร์", min_values: 1, max_values: 1, options }] }]
    }});
  }

  if (interaction.type === 3 && String(interaction.data?.custom_id || "") === "war_checkin_event_select") {
    const actor = await linkedMember();
    if (!actor || !["developer", "leader", "management"].includes(String(actor.role).toLowerCase())) {
      return respond({ type: 4, data: { content: "เมนูนี้สงวนสิทธิ์สำหรับ Management ขึ้นไปเท่านั้น", flags: 64 } });
    }
    const eventId = String(interaction.data?.values?.[0] || "");
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return respond({ type: 4, data: { content: "กรุณาเลือกอีเวนต์วอร์ที่ถูกต้อง", flags: 64 } });
    try {
      const data = await getRoster(eventId);
      const channelId = String(data.event.discord_checkin_channel_id || interaction.channel_id || "");
      if (!/^\\d{17,20}$/.test(channelId)) throw new Error("ไม่พบ Channel ID กรุณาใช้คำสั่งนี้ภายในห้อง Discord ที่ต้องการใช้เป็นห้องเช็กชื่อ");
      const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
      if (!botToken) throw new Error("ไม่พบ DISCORD_BOT_TOKEN ในระบบบอท");
      const existingId = String(data.event.discord_checkin_message_id || "");
      let method = existingId ? "PATCH" : "POST";
      let endpoint = "https://discord.com/api/v10/channels/" + channelId + "/messages" + (existingId ? "/" + existingId : "");
      let posted = await fetch(endpoint, {
        method, headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildMessage(data), allowed_mentions: { parse: [] } })
      });
      if (existingId && posted.status === 404) {
        method = "POST";
        endpoint = "https://discord.com/api/v10/channels/" + channelId + "/messages";
        posted = await fetch(endpoint, {
          method, headers: { Authorization: "Bot " + botToken, "Content-Type": "application/json" },
          body: JSON.stringify({ ...buildMessage(data), allowed_mentions: { parse: [] } })
        });
      }
      if (!posted.ok) throw new Error("ส่งหรืออัปเดตข้อความ Check-in ไม่สำเร็จ (" + posted.status + "): " + (await posted.text()).slice(0, 500));
      const message = await posted.json();
      const saved = await supabase.from("war_events").update({
        discord_checkin_channel_id: channelId,
        discord_checkin_message_id: String(message.id),
        discord_checkin_sent_at: new Date().toISOString()
      }).eq("id", eventId);
      if (saved.error) throw new Error("ส่งข้อความแล้ว แต่บันทึกข้อมูลอีเวนต์ไม่สำเร็จ: " + saved.error.message);
      return respond({ type: 4, data: {
        flags: 64,
        content: (method === "PATCH" ? "อัปเดต" : "เผยแพร่") + " WAR CHECK-IN ของ **" + data.event.event_name + "** แล้วในห้อง <#" + channelId + ">\\nรายชื่อผู้ลงชื่อ " + data.roster.length + " คน"
      }});
    } catch (error) {
      return respond({ type: 4, data: { content: error instanceof Error ? error.message : "เปิดระบบเช็กชื่อไม่สำเร็จ", flags: 64 } });
    }
  }

  if (interaction.type === 3) {
    const customId = String(interaction.data?.custom_id || "");
    const match = customId.match(/^war_checkin:([0-9a-f-]{36}):(1|2)$/i);
    if (!match) return respond({ type: 4, data: { content: "ปุ่มเช็กชื่อไม่ถูกต้อง", flags: 64 } });
    const [, eventId, roundText] = match;
    const round = Number(roundText);
    const actor = await linkedMember();
    if (!actor) return respond({ type: 4, data: { content: "กรุณาเชื่อมบัญชี Discord กับสมาชิก 4AM GUILD และยืนยันการเชื่อมต่อก่อน", flags: 64 } });
    try {
      const data = await getRoster(eventId);
      if (!data.event.round_numbers.includes(round)) {
        return respond({ type: 4, data: { content: "กิจกรรมนี้ไม่มี Round 0" + round, flags: 64 } });
      }
      const rosterMember = data.roster.find((x: any) => x.member_id === actor.user_id);
      if (!rosterMember || !rosterMember.available_rounds.includes(round)) {
        return respond({ type: 4, data: { content: "คุณไม่มีรายชื่อผู้ลงชื่อที่พร้อมสำหรับ Round 0" + round + " ของอีเวนต์นี้ จึงไม่สามารถกด READY ได้", flags: 64 } });
      }
      const saved = await supabase.from("war_round_checkins").upsert({
        event_id: eventId, round_number: round, member_id: actor.user_id,
        discord_user_id: discordUserId, checked_in_at: new Date().toISOString()
      }, { onConflict: "event_id,round_number,member_id" });
      if (saved.error) throw saved.error;
      const refreshed = await getRoster(eventId);
      return respond({ type: 7, data: buildMessage(refreshed) });
    } catch (e) {
      return respond({ type: 4, data: { content: e instanceof Error ? e.message : "บันทึกการยืนยันไม่สำเร็จ", flags: 64 } });
    }
  }

  return respond({ type: 4, data: { content: "ไม่รองรับคำสั่งนี้", flags: 64 } });
  };

  const customInteractionId = String(interaction.data?.custom_id || "");
  const leaveCenterImmediate = interaction.type === 3 && (
    customInteractionId === "war_leave_center_open" ||
    customInteractionId === "war_leave_center_event_select" ||
    customInteractionId === "warleave_future_type" ||
    customInteractionId === "warleave_availability"
  );
  const leaveFormButton = interaction.type === 3 && customInteractionId.startsWith("war_leave_form:");
  const refreshLeaveDeferred = interaction.type === 2 && interaction.data?.name === "refresh-leave-center";
  const checkinCommandDeferred = interaction.type === 2 && interaction.data?.name === "war-checkin";
  if ((interaction.type === 3 && !leaveFormButton && !leaveCenterImmediate) || interaction.type === 5 || refreshLeaveDeferred || checkinCommandDeferred) {
    const edgeRuntime = (globalThis as any).EdgeRuntime;
    if (!edgeRuntime || typeof edgeRuntime.waitUntil !== "function") {
      console.error("[DISCORD INTERACTION] EdgeRuntime.waitUntil unavailable");
      return jsonResponse({ type: 4, data: { content: "ระบบตอบสนอง Discord ยังไม่พร้อม กรุณาลองอีกครั้ง", flags: 64 } });
    }

    const task = (async () => {
      const resultResponse = await processInteraction();
      const result = await resultResponse.json() as Record<string, any>;
      const webhookUrl = "https://discord.com/api/v10/webhooks/" +
        encodeURIComponent(String(interaction.application_id)) + "/" +
        encodeURIComponent(String(interaction.token));

      if (result?.type === 7 && result.data) {
        const response = await fetch(webhookUrl + "/messages/@original", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(result.data),
        });
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 500);
          throw new Error("Discord original-message update failed (" + response.status + "): " + detail);
        }
      } else if (result?.type === 4 && result.data) {
        const response = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...result.data, flags: 64 }),
        });
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 500);
          throw new Error("Discord ephemeral follow-up failed (" + response.status + "): " + detail);
        }
      } else {
        throw new Error("Unexpected deferred component response type: " + String(result?.type));
      }
    })().catch((error) => {
      console.error("[DISCORD INTERACTION] Background processing failed:", error instanceof Error ? error.message : String(error));
    });

    edgeRuntime.waitUntil(task);
    // Discord receives the deferred acknowledgement immediately; database
    // work and message refresh continue in the Edge Runtime background.
    return jsonResponse(interaction.type === 5 || refreshLeaveDeferred || checkinCommandDeferred ? { type: 5, data: { flags: 64 } } : { type: 6 });
  }

  return await processInteraction();
});