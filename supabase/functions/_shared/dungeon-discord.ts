export const DUNGEON_ATTENDANCE_IMAGE =
  "https://raw.githubusercontent.com/Koftfiiz/4AM-GUILD/main/assets/dungeon-attendance.gif";

export const DUNGEON_SIGNUP_DESCRIPTION = [
  "ลงชื่อลงดันเจี้ยนประจำสัปดาห์ สมาชิกกดปุ่มด้านล่างเพื่อลงชื่อ",
  "",
  "**วิธีลงชื่อ**",
  "",
  "1. กดปุ่ม `ลงชื่อเข้าร่วม` เพื่อสมัครเข้าร่วมดันเจี้ยน",
  "2. ตรวจสอบและยืนยันชื่อตัวละครกับคลาสอาชีพที่ระบบแสดง จากนั้นกรอกค่า DPS",
  "3. หากต้องการถอนชื่อ ให้กดปุ่ม `ถอนชื่อ`",
  "4. สามารถกลับมาลงชื่อใหม่ได้ โดยจะได้รับคิวใหม่ต่อท้ายสมาชิกคนอื่น"
].join("\n");

export function formatDungeonDate(value: string | null | undefined): string {
  const parts = String(value || "").slice(0, 10).split("-");
  return parts.length === 3 ? parts[2] + "/" + parts[1] + "/" + parts[0] : "—";
}

export function formatDungeonTime(value: string | null | undefined): string {
  return String(value || "").slice(0, 5);
}

export function getDungeonForumPostTitle(eventRow: Record<string, any>): string {
  const override = String(eventRow.discord_post_title || "").trim();
  const dungeon = String(eventRow.dungeon_name || "ลงดันประจำสัปดาห์").trim();
  const boss = String(eventRow.boss_name || "").trim();
  const dateSuffix = formatDungeonDate(eventRow.event_date);
  const generated = (boss ? dungeon + " — " + boss : dungeon) +
    (dateSuffix !== "—" ? " · " + dateSuffix : "");
  const title = (override || generated || ("ลงดันประจำสัปดาห์ " + formatDungeonDate(eventRow.event_date)))
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return title.slice(0, 100) || "ลงดันประจำสัปดาห์";
}

export function buildDungeonSignupEmbed(
  eventRow: Record<string, any>,
  rounds: Array<Record<string, any>> = [],
  closed = false
) {
  const roundsText = rounds.length
    ? rounds.map((round) =>
      "รอบ " + String(round.round_number).padStart(2, "0") +
      " · " + formatDungeonTime(round.start_time) + " น. · " +
      (round.team_preset === "two_tank" ? "Tank 2 คน" : "Tank 1 คน")
    ).join("\n")
    : "ยังไม่มีรอบ · ฝ่ายบริหารจะเพิ่มรอบในภายหลัง";

  const dungeon = String(eventRow.dungeon_name || "ลงดันประจำสัปดาห์").slice(0, 180);
  const boss = String(eventRow.boss_name || "").trim().slice(0, 100);
  const details = [
    "**" + dungeon + "**" + (boss ? "\n👹 บอส: **" + boss + "**" : ""),
    "📅 **" + formatDungeonDate(eventRow.event_date) + "**"
  ].join("\n");
  const rawDescription = String(eventRow.description || "").trim();
  const customDescription = rawDescription === DUNGEON_SIGNUP_DESCRIPTION ? "" : rawDescription.slice(0, 1800);

  return {
    title: "ลงดันประจำสัปดาห์",
    description: DUNGEON_SIGNUP_DESCRIPTION +
      (customDescription ? "\n\n" + customDescription : "") +
      "\n\n" + details +
      (closed ? "\n\n🔒 **ปิดรับสมัครแล้ว**" : ""),
    color: closed ? 0x6B2732 : 0xD92D45,
    fields: [{
      name: closed ? "รอบของกิจกรรมนี้" : "รอบที่เปิดรับสมัคร",
      value: roundsText.slice(0, 1024),
      inline: false
    }],
    image: { url: DUNGEON_ATTENDANCE_IMAGE },
    footer: {
      text: (closed
        ? "4AM GUILD · Dungeon Center · ปิดรับสมัครแล้ว"
        : "4AM GUILD · Dungeon Center · ลงชื่อผ่านปุ่มด้านล่าง") +
        (eventRow.id ? " · #" + String(eventRow.id).slice(0, 8) : "")
    }
  };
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
