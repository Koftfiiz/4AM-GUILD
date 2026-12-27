export const DUNGEON_ATTENDANCE_IMAGE =
  "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/dungeon-attendance.gif";

export const DUNGEON_SIGNUP_DESCRIPTION = [
  "สมาชิกกดปุ่มด้านล่างเพื่อลงชื่อ",
  "",
  "**รายชื่อคนลงดัน**"
].join("\n");

export function formatDungeonDate(value: string | null | undefined): string {
  const parts = String(value || "").slice(0, 10).split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : "—";
}

export function formatDungeonTime(value: string | null | undefined): string {
  return String(value || "").slice(0, 5);
}

export function formatDungeonDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(value));
  const fields: Record<string, string> = {};
  for (const part of parts) fields[part.type] = part.value;
  return fields.day + "/" + fields.month + "/" + fields.year + " " + fields.hour + ":" + fields.minute;
}

export function getDungeonForumPostTitle(eventRow: Record<string, any>): string {
  const dungeon = String(eventRow.dungeon_name || "ลงดันประจำสัปดาห์").trim();
  const parts = String(eventRow.event_date || "").slice(0, 10).split("-");
  const date = parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0].slice(-2) : "";
  const boss = String(eventRow.boss_name || "").trim();
  const title = [dungeon, date, boss].filter(Boolean).join(" · ")
    .replace(/[\\r\n\\t]+/g, " ")
    .replace(/\\s{2,}/g, " ")
    .trim();
  return title.slice(0, 100) || "ลงดันประจำสัปดาห์";
}

export function buildDungeonSignupEmbed(
  eventRow: Record<string, any>,
  rounds: Array<Record<string, any>> = [],
  closed = false,
  signups: Array<Record<string, any>> = []
) {
  const boss = String(eventRow.boss_name || "").trim().slice(0, 100);
  const eventDetail = String(eventRow.description || "").trim().slice(0, 900);
  const closeAt = eventRow.signup_closes_at ? formatDungeonDateTime(eventRow.signup_closes_at) : "";
  const description = [
    boss ? "👹 บอส: **" + boss + "**　　📅 **" + formatDungeonDate(eventRow.event_date) + "**" : "📅 **" + formatDungeonDate(eventRow.event_date) + "**",
    ...(eventDetail ? ["", eventDetail] : []),
    ...(closeAt ? ["", "⏳ ปิดรับสมัคร: **" + closeAt + " น.**"] : []),
    "",
    "สมาชิกกดปุ่มด้านล่างเพื่อลงชื่อ",
    ...(closed ? ["", "🔒 **ปิดรับสมัครแล้ว**"] : []),
    "",
    "**รายชื่อคนลงดัน**"
  ].join("\n");

  const formatEntry = (signup: Record<string, any>, index: number) => {
    const className = String(signup.game_class_snapshot || "");
    const emoji = ({
      Ironclad: "<:4am_ironclad:1580650316599140442>",
      Bloodstrom: "<:4am_bloodstrom:1580650319598067792>",
      Celestune: "<:4am_celestune:1580650321942675486>",
      Numina: "<:4am_numina:1580650324782481561>",
      Sylph: "<:4am_sylph:1580650327617835038>",
      Nightwaker: "<:4am_nightwaker:1580650330780074035>",
      Dragonsvelte: "<:4am_dragonsvelte:1580650333028487452>",
      Mystech: "<:4am_mystech:1580650335502868490>"
    } as Record<string, string>)[className] || "";
    const name = String(signup.character_name_snapshot || "ไม่ทราบชื่อ").replace(/[\r\n]/g, " ").slice(0, 80);
    const dps = String(signup.dps_text || "—").replace(/[\r\n]/g, " ").slice(0, 24);
    return String(index + 1) + ". " + (emoji ? emoji + " " : "") + name + " · " + dps;
  };
  const entryLines = signups.slice(0, 80).map((item, index) => formatEntry(item, index));
  // Discord fields are capped at 1,024 characters. Keep the two roster
  // columns fixed: queues 1-40 on the left and 41-80 on the right.
  const splitColumn = (lines: string[]) => {
    const chunks: string[] = [];
    let current = "";
    for (const line of lines) {
      const candidate = current ? current + "\n" + line : line;
      if (candidate.length > 1024 && current) {
        chunks.push(current);
        current = line;
      } else {
        current = candidate;
      }
    }
    if (current) chunks.push(current);
    return chunks;
  };
  const leftChunks = splitColumn(entryLines.slice(0, 40));
  const rightChunks = splitColumn(entryLines.slice(40, 80));
  if (!leftChunks.length && !rightChunks.length) leftChunks.push("ยังไม่มีผู้ลงชื่อ");
  const columnPairs = Array.from(
    { length: Math.max(leftChunks.length, rightChunks.length, 1) },
    (_, index) => [
      leftChunks[index] || "\u200b",
      rightChunks[index] || "\u200b"
    ]
  );

  const footerText = (closed
    ? "4AM GUILD · Dungeon Center · ปิดรับสมัครแล้ว"
    : "4AM GUILD · Dungeon Center · ลงชื่อผ่านปุ่มด้านล่าง") +
    " · ผู้สมัคร " + signups.length + " คน" +
    (eventRow.id ? " · #" + String(eventRow.id).slice(0, 8) : "");
  // Discord lays out inline fields in groups of up to three. Never put
  // more than one left/right pair in the same embed, or a later left chunk
  // can be rendered as a third column instead of starting a new row.
  const embeds: Array<Record<string, any>> = columnPairs.map(([leftValue, rightValue], index) => ({
    title: index ? "รายชื่อคนลงดัน (ต่อ)" : "ลงดันประจำสัปดาห์",
    ...(index ? {} : {
      description,
      image: { url: DUNGEON_ATTENDANCE_IMAGE },
      footer: { text: footerText }
    }),
    color: closed ? 0x6B2732 : 0xD92D45,
    fields: [
      { name: "\u200b", value: leftValue, inline: true },
      { name: "\u200b", value: rightValue, inline: true }
    ]
  }));
  if (embeds.length > 10) {
    throw new Error("Dungeon signup roster exceeded Discord's 10-embed message limit");
  }
  return embeds;
}
export function getDungeonSignupComponents(eventId: string) {
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, label: "ลงชื่อเข้าร่วม", custom_id: "dungeon_signup_join:" + eventId },
      { type: 2, style: 4, label: "ถอนชื่อ", custom_id: "dungeon_signup_withdraw:" + eventId }
    ]
  }];
}
