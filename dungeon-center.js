(() => {
"use strict";
const $=id=>document.getElementById(id), esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const C={Ironclad:["#e9c84a","Tank"],Bloodstrom:["#e34b55","DPS"],Celestune:["#5b9bff","DPS"],Numina:["#c17bff","DPS"],Sylph:["#f3a7d9","Sylph"],Nightwaker:["#83cfff","DPS"],Dragonsvelte:["#72cf87","DPS"],Mystech:["#e8dc82","DPS"]};
const icon=c=>"/assets/class-icon/"+encodeURIComponent(c)+".png";
let partyRealtimeChannel=null,partyRealtimeEventId=null;
const S={events:[],event:null,rounds:[],signups:[],publicRoster:[],publishedRounds:[],publishedRoster:[],round:null,slots:{},loadedRound:null,tab:"signup",myAssignments:[],publicSignups:[],discordLinked:false,joiningEventId:null,editor:null,editorIsNew:false,bound:false,expandedEvents:{},showPastPartyEvents:false,managingEventId:null,poolClass:"all",poolSearch:"",dragPayload:null,selectedSignupId:null,pendingRounds:[],roundSlots:{}};
const db=()=>window.supabaseClient;
const memberId=()=>window.currentMember?.user_id||window.currentUser?.id||"";
const manager=()=>{const m=window.currentMember||{};return !!window.currentUser&&m.active===true&&m.membership_status==="active"&&["developer","leader","management"].includes(String(m.role||"").toLowerCase())&&!(window.isRolePreviewActive&&window.isRolePreviewActive());};
const canViewParty=()=>{const m=window.currentMember||{};return !!window.currentUser&&m.active===true&&m.membership_status==="active"&&["management","leader","developer"].includes(String(m.role||"").toLowerCase())&&!(window.isRolePreviewActive&&window.isRolePreviewActive());};
const msg=(s,bad)=>{const n=$("dungeon-status");if(n){n.textContent=s;n.className="dc-status"+(bad?" bad":"");}};
const date=s=>s?String(s).slice(8,10)+"/"+String(s).slice(5,7)+"/"+String(s).slice(0,4):"—";
const shortDate=s=>s?String(s).slice(8,10)+"/"+String(s).slice(5,7)+"/"+String(s).slice(2,4):"—";
const partyEventTitle=e=>"ลงดัน · "+shortDate(e?.event_date)+" · "+String(e?.boss_name||"ไม่ระบุชื่อบอส").trim();
const statusLabel=v=>({open:"เปิดรับสมัคร",closed:"ปิดรับสมัคร",published:"ประกาศผลแล้ว",draft:"ฉบับร่าง",cancelled:"ยกเลิก"}[v]||v||"-");
const bangkokDateTime=s=>{if(!s)return"—";const p=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Bangkok",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(s));const v={};p.forEach(x=>v[x.type]=x.value);return v.day+"/"+v.month+"/"+v.year+" "+v.hour+":"+v.minute;};
const parseBangkokDate=s=>{const m=String(s||"").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(!m)return null;const d=Number(m[1]),mo=Number(m[2]),y=Number(m[3]);const check=new Date(Date.UTC(y,mo-1,d));return y>=1000&&y<=9999&&check.getUTCFullYear()===y&&check.getUTCMonth()===mo-1&&check.getUTCDate()===d?y+"-"+m[2]+"-"+m[1]:null;};
const parseBangkokDateTime=s=>{const m=String(s||"").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);if(!m)return null;const date=parseBangkokDate(m[1]+"/"+m[2]+"/"+m[3]),hh=Number(m[4]),mm=Number(m[5]);if(!date||hh>23||mm>59)return null;return new Date(date+"T"+m[4]+":"+m[5]+":00+07:00").toISOString();};
const parseDungeonTime=s=>{const v=String(s||"").trim();const m=v.match(/^(\d{2}):(\d{2})$/);if(!m||Number(m[1])>23||Number(m[2])>59)return null;return v+":00";};

const timePicker=(kind,id,value)=>'<input class="dc-field dc-time-input" type="text" autocomplete="off" spellcheck="false" data-'+kind+'-time="'+id+'" aria-label="เวลาเริ่มรอบ" value="'+String(value||"").slice(0,5)+'">';
const readTimePicker=(root,kind,id)=>root.querySelector('[data-'+kind+'-time="'+id+'"]')?.value||"";

const eventPostTitle=e=>((String(e?.dungeon_name||"ลงดันประจำสัปดาห์").trim())+(e?.boss_name?" · "+String(e.boss_name).trim():"")).slice(0,100);
function styles(){const x=$("dc-style")||document.createElement("style");x.id="dc-style";x.textContent="#page-dungeon-center{color:var(--text)}.dc-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}.dc-head h2{margin:5px 0;color:#fff}.dc-muted{color:#b9a6aa;font-size:15px}.dc-panel{padding:18px;margin:14px 0;border:1px solid #d9364844;border-radius:10px;background:linear-gradient(145deg,#170d11,#090809)}.dc-tabs,.dc-actions{display:flex;gap:8px;flex-wrap:wrap}.dc-tabs{padding:8px;margin:18px 0;border:1px solid #d9364844;border-radius:9px;background:#0c080a}.dc-tabs button,.dc-btn{min-height:39px;padding:8px 13px;border:1px solid #ffffff24;border-radius:6px;background:#ffffff08;color:#fff;font:600 15px inherit;cursor:pointer}.dc-tabs button.active,.dc-btn.primary{border-color:#e54858;background:#8f1e2b;color:#fff}.dc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.dc-stat{padding:14px;border:1px solid #ffffff18;border-radius:8px}.dc-stat span{display:block;color:#b9a6aa;font-size:15px}.dc-stat strong{display:block;color:#fff;font-size:24px}.dc-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.dc-field{width:100%;min-width:0;min-height:42px;padding:9px;border:1px solid #ffffff25;border-radius:6px;background:#100d0f;color:#fff;font:15px inherit}.dc-label{display:grid;gap:6px;color:#ddd;font-size:15px}.dc-event{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px;margin:8px 0;border:1px solid #ffffff18;border-radius:8px}.dc-event strong{color:#fff}.dc-event small{display:block;color:#b9a6aa;margin-top:4px;font-size:14px}.dc-round small{font-size:14px}.dc-rounds{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px}.dc-round{padding:12px;border:1px solid #ffffff20;border-radius:8px;background:#ffffff08;color:#fff;text-align:left;cursor:pointer}.dc-round.active{border-color:#e54858;background:#d936481c}.dc-round small{display:block;color:#b9a6aa;margin-top:4px}.dc-table{width:100%;border-collapse:collapse;min-width:600px}.dc-table th,.dc-table td{padding:9px;border-bottom:1px solid #ffffff16;text-align:left;font-size:15px}.dc-table th{color:#ff8793}.dc-scroll{overflow:auto}.dc-class{display:inline-flex;align-items:center;gap:6px;color:var(--cc);font-weight:800}.dc-class img{width:24px;height:24px;object-fit:contain}.dc-parties{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.dc-party{padding:12px;border:1px solid #ffffff1c;border-radius:8px}.dc-party h3{color:#fff}.dc-slot{display:flex;align-items:center;gap:8px;margin:7px 0;padding:7px;border:1px solid color-mix(in srgb,var(--cc) 40%,transparent);border-radius:7px;background:color-mix(in srgb,var(--cc) 8%,transparent)}.dc-slot img{width:25px;height:25px}.dc-slot select{width:100%;min-width:0;padding:7px;background:#100d0f;color:#fff;border:1px solid #ffffff25;border-radius:5px}.dc-member-slot{display:grid;grid-template-columns:58px minmax(0,1fr);gap:5px 13px;align-items:center;min-width:0;min-height:112px;padding:12px 10px;border:1px solid color-mix(in srgb,var(--cc) 92%,transparent);border-radius:11px;background:color-mix(in srgb,var(--cc) 17%,rgba(18,17,30,.92));box-shadow:inset 0 1px rgba(255,255,255,.035);transition:border-color .16s,background .16s,box-shadow .16s}.dc-member-slot:hover{border-color:var(--cc);background:color-mix(in srgb,var(--cc) 22%,rgba(18,17,30,.92));box-shadow:0 0 14px color-mix(in srgb,var(--cc) 20%,transparent)}.dc-member-slot>img{grid-column:1;grid-row:1;width:58px;height:58px;object-fit:contain}.dc-member-identity{display:grid;gap:4px;min-width:0}.dc-member-identity strong{overflow:hidden;color:#fff;font-size:15px;line-height:1.25;font-weight:850;text-overflow:ellipsis;white-space:nowrap}.dc-member-identity small:first-of-type{color:var(--cc);font-size:15px;line-height:1.15;font-weight:950;letter-spacing:1px;text-transform:uppercase}.dc-member-meta{color:#d7cbd0!important;font-size:14px!important;font-weight:500!important}.dc-member-slot select{grid-column:1/-1;width:100%;min-width:0;min-height:38px;padding:7px;background:#100d0f;color:#fff;border:1px solid color-mix(in srgb,var(--cc) 55%,transparent);border-radius:5px;font-size:14px}.dc-status{min-height:22px;color:#9be0ad;font-size:15px}.dc-status.bad{color:#ff929b}.dc-empty{padding:24px;text-align:center;color:#aaa}.dc-preview{display:grid;gap:7px;padding:12px;border:1px solid #d9364844;border-radius:8px;background:#0c080a}.dc-preview strong{color:#fff;font-size:16px;overflow-wrap:anywhere}@media(max-width:650px){.dc-grid,.dc-form,.dc-parties{grid-template-columns:1fr}.dc-panel{padding:13px}}";x.textContent += `
#page-dungeon-center .dc-event-card{display:grid;gap:10px;padding:14px;margin:10px 0;border:1px solid #ffffff1c;border-radius:10px;background:linear-gradient(145deg,#1b1014,#0c090a)}
#page-dungeon-center .dc-event-card.war-signup-card{display:grid;align-items:stretch;justify-content:initial;padding:18px;margin:14px 0;border:1px solid rgba(190,45,60,.35);border-radius:10px;background:linear-gradient(145deg,rgba(27,13,17,.92),rgba(8,7,8,.94))}
#page-dungeon-center .dc-event-card.war-signup-card h3{margin:5px 0;color:var(--cream,#f3e8e8);font-size:19px}
#page-dungeon-center .dc-event-card.war-signup-card .dc-event-card-title p{margin:0;color:var(--muted,#aaa);font-size:15px}
#page-dungeon-center .dc-event-card.war-signup-card .dc-event-details{border-top:1px solid rgba(190,25,48,.16)}
#page-dungeon-center .dc-roster-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
#page-dungeon-center .dc-roster-column{display:grid;gap:6px;min-width:0}
#page-dungeon-center .dc-roster-row{border-color:rgba(190,25,48,.16);background:rgba(10,10,12,.4)}
#page-dungeon-center .dc-roster-person>small{min-width:22px;color:#ff8993;font-size:14px;font-weight:700}
#page-dungeon-center .dc-roster-meta>span:first-child{color:var(--muted,#aaa)}
@media(max-width:600px){#page-dungeon-center .dc-roster-columns{grid-template-columns:1fr}}

#page-dungeon-center .dc-event-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
#page-dungeon-center .dc-event-card-title{display:grid;gap:5px;min-width:0}
#page-dungeon-center .dc-event-card-title h3{margin:0;color:#fff;font-size:17px}
#page-dungeon-center .dc-event-card-actions{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
#page-dungeon-center .dc-detail-toggle{min-height:36px;padding:7px 11px;border:1px solid #ffffff24;border-radius:6px;background:#ffffff08;color:#f1dfe2;font-size:14px;font-weight:700;cursor:pointer}
#page-dungeon-center .dc-event-details{display:grid;gap:10px;padding-top:10px;border-top:1px solid #ffffff16}
#page-dungeon-center .dc-event-details[hidden]{display:none!important}
#page-dungeon-center .dc-event-details-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#page-dungeon-center .dc-detail-toggle{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:0 0 auto;min-height:36px;padding:7px 12px;border:1px solid #ffffff24;border-radius:6px;background:#ffffff08;color:#f1dfe2;font-size:14px;font-weight:700;white-space:nowrap;cursor:pointer}
#page-dungeon-center .dc-war-event-card{display:flex;align-items:center;justify-content:space-between;gap:18px}
#page-dungeon-center .dc-party-event-details{padding-top:0;border-top:0}
#page-dungeon-center .dc-party-inline-panel{margin-top:8px}
#page-dungeon-center .dc-roster-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
#page-dungeon-center .dc-roster-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;padding:8px 10px;border:1px solid #ffffff14;border-radius:7px;background:#ffffff05}
#page-dungeon-center .dc-roster-person{display:flex;align-items:center;gap:8px;min-width:0}
#page-dungeon-center .dc-roster-person img{width:18px;height:18px;flex:0 0 18px;object-fit:contain}
#page-dungeon-center .dc-roster-person strong{overflow:hidden;color:#f7eff0;font-size:15px;line-height:1.25;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-roster-meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap;color:#b9a6aa;font-size:14px;white-space:nowrap}
#page-dungeon-center .dc-party-admin{display:grid;grid-template-columns:minmax(250px,.85fr) minmax(0,1.7fr);gap:12px;align-items:start}
#page-dungeon-center .dc-roster-pool,#page-dungeon-center .dc-party-workspace{min-width:0;padding:13px;border:1px solid #ffffff1c;border-radius:9px;background:#0d090b}
#page-dungeon-center .dc-pool-toolbar{display:grid;gap:9px;margin-bottom:10px}
#page-dungeon-center .dc-pool-toolbar .dc-filter-caption{color:#c5aeb3;font-size:14px;font-weight:800;letter-spacing:.08em}#page-dungeon-center .dc-class-filters{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
#page-dungeon-center .dc-class-filter{display:inline-flex;align-items:center;gap:5px;min-width:40px;min-height:36px;padding:5px 8px;border:1px solid #ffffff20;border-radius:7px;background:#ffffff07;color:#fff;cursor:pointer}
#page-dungeon-center .dc-class-filter.active{border-color:#e54858;background:#8f1e2b55}
#page-dungeon-center .dc-class-filter img{width:21px;height:21px;object-fit:contain}
#page-dungeon-center .dc-class-filter span{font-size:14px}
#page-dungeon-center .dc-pool-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;max-height:640px;overflow:auto}
#page-dungeon-center .dc-pool-member{display:flex;align-items:center;gap:7px;min-width:0;min-height:46px;padding:7px;border:1px solid color-mix(in srgb,var(--cc) 35%,transparent);border-radius:7px;background:color-mix(in srgb,var(--cc) 9%,#100c0e);color:#fff;text-align:left;cursor:grab}
#page-dungeon-center .dc-pool-member img{width:23px;height:23px;flex:0 0 23px;object-fit:contain}
#page-dungeon-center .dc-pool-member strong{overflow:hidden;font-size:14px;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-pool-member.is-selected{outline:2px solid #ef596b;background:#541923}
#page-dungeon-center .dc-party-round-settings{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}
#page-dungeon-center .dc-party-round-settings .dc-field{width:auto;min-width:110px}
#page-dungeon-center .dc-party-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#page-dungeon-center .dc-party-admin-card{min-width:0;padding:10px;border:1px solid #ffffff20;border-radius:9px;background:#141014}
#page-dungeon-center .dc-party-admin-card h3{margin:2px 0 10px;color:#fff;font-size:17px}
#page-dungeon-center .dc-slot-wrap{position:relative;min-width:0;margin:7px 0}#page-dungeon-center .dc-slot-wrap .dc-drop-slot{width:100%;margin:0;padding-right:42px}#page-dungeon-center .dc-slot-remove{position:absolute;z-index:3;right:7px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid #b94b59;border-radius:5px;background:#42151d;color:#ffb0b8;font-size:20px;font-weight:900;line-height:1;cursor:pointer}#page-dungeon-center .dc-slot-remove:hover{background:#782331;color:#fff}#page-dungeon-center .dc-drop-slot{display:flex;align-items:center;gap:8px;min-height:58px;margin:7px 0;padding:8px;border:1px dashed #ffffff28;border-radius:8px;background:#ffffff04}
#page-dungeon-center .dc-drop-slot.is-filled{border-style:solid;border-color:color-mix(in srgb,var(--cc) 55%,transparent);background:color-mix(in srgb,var(--cc) 10%,#100c0e)}
#page-dungeon-center .dc-drop-slot.is-over{border-color:#ff687a;background:#7c1b2b55}
#page-dungeon-center .dc-slot-number{color:#9d8b90;font-size:13px;font-weight:800;flex:0 0 18px}#page-dungeon-center .dc-drop-slot img{width:20px;height:20px;flex:0 0 20px;object-fit:contain}
#page-dungeon-center .dc-drop-slot strong{flex:1;min-width:0;overflow:hidden;color:#fff;font-size:15px;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-drop-slot small{color:#c9b7bb;font-size:13px}
#page-dungeon-center .dc-drop-slot button{padding:4px 7px;border:1px solid #ffffff20;border-radius:5px;background:#ffffff08;color:#fff;cursor:pointer}
#page-dungeon-center .dc-round-config-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:10px 0}
#page-dungeon-center .dc-round-pending-card{min-width:0;padding:12px;border:1px solid #ffffff1c;border-radius:10px;background:linear-gradient(145deg,#1b1014,#0d090b)}
#page-dungeon-center .dc-round-pending-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}
#page-dungeon-center .dc-round-pending-head h3{margin:0;color:#fff;font-size:17px}
#page-dungeon-center .dc-round-pending-card>.dc-label{margin-bottom:8px}
#page-dungeon-center .dc-round-pending-card .dc-party-grid{gap:8px}
#page-dungeon-center .dc-round-pending-card .dc-party-admin-card{padding:8px}
#page-dungeon-center .dc-round-pending-card .dc-party-admin-card h3{font-size:14px;margin:0 0 6px}
#page-dungeon-center .dc-round-pending-card .dc-drop-slot{min-height:37px;margin:4px 0;padding:5px 8px;gap:7px}
#page-dungeon-center .dc-round-pending-card .dc-slot-empty{color:#88777c;font-size:13px}
@media(max-width:600px){#page-dungeon-center .dc-round-config-list{grid-template-columns:1fr}}
#page-dungeon-center .dc-pool-drop-hint{padding:8px;border:1px dashed #ffffff20;border-radius:7px;color:#b9a6aa;font-size:14px;text-align:center}
@media(max-width:850px){#page-dungeon-center .dc-party-admin{grid-template-columns:1fr}#page-dungeon-center .dc-pool-list{grid-template-columns:repeat(3,minmax(0,1fr));max-height:360px}}
@media(max-width:600px){#page-dungeon-center .dc-roster-list,#page-dungeon-center .dc-party-grid{grid-template-columns:1fr}#page-dungeon-center .dc-pool-list{grid-template-columns:repeat(2,minmax(0,1fr))}#page-dungeon-center .dc-round-config-row{grid-template-columns:1fr 1fr}#page-dungeon-center .dc-round-config-row strong{grid-column:1/-1}}
#page-dungeon-center .dc-round-boards{display:grid;gap:12px;min-width:0}
#page-dungeon-center .dc-round-board{min-width:0;padding:12px;border:1px solid #ffffff1c;border-radius:10px;background:linear-gradient(145deg,#1b1014,#0d090b)}
#page-dungeon-center .dc-round-board-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}
#page-dungeon-center .dc-round-board-head h3{margin:0;color:#fff;font-size:17px}
#page-dungeon-center .dc-round-board-head .dc-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
#page-dungeon-center .dc-round-board-head .dc-label{font-size:13px}
#page-dungeon-center .dc-round-board-head .dc-field{min-width:80px;width:95px;padding:6px;font-size:14px}
#page-dungeon-center .dc-round-board .dc-party-grid{gap:8px}
#page-dungeon-center .dc-round-board .dc-party-admin-card{padding:8px}
#page-dungeon-center .dc-round-board .dc-party-admin-card h3{font-size:14px;margin:0 0 6px}
#page-dungeon-center .dc-round-board .dc-drop-slot{min-height:37px;margin:4px 0;padding:5px 8px;gap:7px}
#page-dungeon-center .dc-round-board .dc-drop-slot img{width:18px;height:18px;flex:0 0 18px}
#page-dungeon-center .dc-round-board .dc-drop-slot strong{font-size:14px;font-weight:600}
#page-dungeon-center .dc-round-board .dc-drop-slot .dc-slot-empty{color:#88777c;font-size:13px}
#page-dungeon-center .dc-round-board .dc-drop-slot button,#page-dungeon-center .dc-round-board .dc-drop-slot small{display:none}
#page-dungeon-center .dc-round-board .dc-party-admin-card{display:block}
#page-dungeon-center .dc-pool-member img{width:18px;height:18px;flex:0 0 18px}
#page-dungeon-center .dc-pool-member{min-height:38px;padding:5px 7px}
#page-dungeon-center .dc-pool-member strong{font-size:14px;font-weight:600}
@media(max-width:600px){#page-dungeon-center .dc-round-board .dc-party-grid{grid-template-columns:repeat(2,minmax(0,1fr))}#page-dungeon-center .dc-round-board-head .dc-actions{width:100%}#page-dungeon-center .dc-round-board-head .dc-actions .dc-btn{flex:1}}
`;x.textContent += `


/* Dungeon party event selector: match the full-size Guild War event cards.
   Scoped to Dungeon Center; War styles and markup remain untouched. */
#page-dungeon-center .dc-party-event-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:18px 0 24px}
#page-dungeon-center .dc-war-event-card{display:flex;align-items:center;justify-content:space-between;gap:18px;width:100%;min-height:104px;margin:10px 0;padding:18px 20px;box-sizing:border-box;border:1px solid rgba(190,45,60,.35);border-radius:10px;background:linear-gradient(145deg,rgba(27,13,17,.94),rgba(8,7,8,.96));color:#fff}
#page-dungeon-center .dc-war-event-main{display:grid;gap:7px;min-width:0}
#page-dungeon-center .dc-war-event-main h3{margin:0;color:#fff;font-size:19px;font-weight:800;overflow-wrap:anywhere}
#page-dungeon-center .dc-war-event-main p{margin:0;color:#b9a6aa;font-size:15px}
#page-dungeon-center .dc-war-event-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;flex:0 0 auto}
#page-dungeon-center .dc-war-stage{padding:6px 10px;border:1px solid #ffffff24;border-radius:6px;color:#e6d7da;font-size:14px;font-weight:700;white-space:nowrap}
#page-dungeon-center .dc-war-stage-open{border-color:#388b58;color:#a5e6b6}
#page-dungeon-center .dc-war-stage-cancelled{border-color:#9b3540;color:#ff9ca5}
#page-dungeon-center .dc-btn.danger{border-color:#a63c49;background:#4d1720;color:#ffdce0}
@media(max-width:700px){#page-dungeon-center .dc-war-event-card{align-items:flex-start;flex-direction:column;gap:12px;padding:16px}#page-dungeon-center .dc-war-event-actions{justify-content:flex-start;width:100%}}

#page-dungeon-center .dc-party-event-card{box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:18px;width:100%;min-height:76px;padding:18px 20px;border:1px solid rgba(190,45,60,.35);border-radius:10px;background:rgba(24,15,18,.88);color:#fff;text-align:left;cursor:pointer;transition:border-color .16s ease,background .16s ease}
#page-dungeon-center .dc-party-event-card.active{border-color:#e54858;background:linear-gradient(145deg,rgba(91,22,34,.62),rgba(12,8,10,.96));box-shadow:inset 0 0 0 1px rgba(229,72,88,.18)}
#page-dungeon-center .dc-party-event-title{min-width:0;font-size:19px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
#page-dungeon-center .dc-party-event-meta{flex:0 0 auto;color:#b9a6aa;font-size:15px;text-align:right}
@media(max-width:700px){#page-dungeon-center .dc-party-event-card{align-items:flex-start;flex-direction:column;gap:8px;padding:18px 20px}#page-dungeon-center .dc-party-event-meta{text-align:left}}

#page-dungeon-center .dc-create-event-dashed{box-sizing:border-box!important;display:flex!important;align-items:center!important;justify-content:flex-start!important;gap:18px!important;width:100%!important;min-height:116px!important;margin:18px 0 22px!important;padding:22px 26px!important;text-align:left!important;white-space:normal!important;cursor:pointer;border:1px dashed rgba(218,83,96,.62)!important;border-radius:15px!important;color:#fff!important;background:linear-gradient(115deg,rgba(89,17,28,.22),rgba(12,9,11,.88) 58%,rgba(34,12,17,.72))!important;box-shadow:inset 0 1px rgba(255,255,255,.025),0 12px 34px rgba(0,0,0,.18)!important;transition:border-color .2s ease,background .2s ease,transform .2s ease,box-shadow .2s ease}
#page-dungeon-center .dc-create-event-dashed:hover,#page-dungeon-center .dc-create-event-dashed:focus-visible{border-color:#e45a68!important;background:linear-gradient(115deg,rgba(123,27,42,.34),rgba(15,9,12,.94) 58%,rgba(48,13,21,.82))!important;box-shadow:0 0 0 3px rgba(190,45,63,.12),0 15px 38px rgba(0,0,0,.28)!important;transform:translateY(-2px);outline:none}
#page-dungeon-center .dc-create-event-icon{display:grid;place-items:center;flex:0 0 58px;width:58px;height:58px;border:1px solid rgba(232,91,105,.72);border-radius:13px;color:#ff8992;background:rgba(151,34,51,.18);font-size:37px;font-weight:300;line-height:1;box-shadow:inset 0 0 22px rgba(197,46,64,.12),0 0 22px rgba(190,45,63,.1)}
#page-dungeon-center .dc-create-event-copy{display:grid;gap:6px;min-width:0}
#page-dungeon-center .dc-create-event-copy strong{color:#fff;font-size:17px;font-weight:900;letter-spacing:1.5px;line-height:1.35}
#page-dungeon-center .dc-create-event-copy small{color:#c9b8b8;font-size:15px;font-weight:500;line-height:1.5}
#page-dungeon-center .dc-create-event-arrow{flex:0 0 auto;margin-left:auto;color:#e56a75;font-size:24px;transition:transform .2s ease}
#page-dungeon-center .dc-create-event-dashed:hover .dc-create-event-arrow{transform:translate(3px,-3px)}
@media(max-width:700px){#page-dungeon-center .dc-create-event-dashed{min-height:100px!important;margin:14px 0 18px!important;padding:17px!important;gap:13px!important}#page-dungeon-center .dc-create-event-icon{width:49px;height:49px;flex-basis:49px;font-size:31px}#page-dungeon-center .dc-create-event-copy strong{font-size:15px;letter-spacing:1px}#page-dungeon-center .dc-create-event-copy small{font-size:15px}}

#page-dungeon-center .dc-roster-columns{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#page-dungeon-center .dc-create-event-dashed{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:68px;padding:14px;border:1px dashed rgba(229,72,88,.72);border-radius:9px;background:linear-gradient(145deg,rgba(80,18,29,.24),rgba(10,8,10,.6));color:#ff8a98;font-size:15px;font-weight:800;letter-spacing:.04em;cursor:pointer}
#page-dungeon-center .dc-create-event-dashed>span{font-size:25px;line-height:1}
#page-dungeon-center .dc-create-event-dashed:hover{border-color:#ff6477;background:linear-gradient(145deg,rgba(120,24,40,.34),rgba(10,8,10,.72));box-shadow:0 0 16px rgba(220,50,70,.14)}
#page-dungeon-center .dc-party-event-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;margin-top:12px}
#page-dungeon-center .dc-party-event-card{display:grid;gap:6px;min-width:0;padding:13px 14px;border:1px solid rgba(190,45,60,.35);border-radius:9px;background:linear-gradient(145deg,rgba(27,13,17,.92),rgba(8,7,8,.94));color:#fff;text-align:left;cursor:pointer}
#page-dungeon-center .dc-party-event-card.active{border-color:#e54858;background:linear-gradient(145deg,rgba(91,22,34,.62),rgba(12,8,10,.96));box-shadow:inset 0 0 0 1px rgba(229,72,88,.18)}
#page-dungeon-center .dc-party-event-title{font-size:16px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
#page-dungeon-center .dc-party-event-meta{color:#b9a6aa;font-size:14px}
#page-dungeon-center .dc-past-events{margin-top:12px;padding-top:10px;border-top:1px solid rgba(190,25,48,.18)}
#page-dungeon-center .dc-past-toggle{min-height:38px;padding:7px 10px;border:1px solid rgba(190,45,60,.3);border-radius:7px;background:#100b0e;color:#e8cbd0;font-size:14px;font-weight:700;cursor:pointer}
#page-dungeon-center .dc-round-board .dc-drop-slot-identity{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;flex:1}
#page-dungeon-center .dc-round-board .dc-drop-slot strong{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-round-board .dc-drop-slot small{display:block!important;flex:0 0 auto;width:auto;margin-left:auto;text-align:right;white-space:nowrap;color:#c9b7bb;font-size:13px;line-height:1.2}
#page-dungeon-center .dc-pool-member.is-selected{outline:2px solid #ef596b;background:#541923}
@media(max-width:1000px){#page-dungeon-center .dc-roster-columns{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){#page-dungeon-center .dc-roster-columns{grid-template-columns:1fr}#page-dungeon-center .dc-party-event-grid{grid-template-columns:1fr}}
`;
x.textContent += `
@media(max-width:600px){#page-dungeon-center .dc-round-board .dc-party-grid{grid-template-columns:1fr}}
`;
x.textContent += `
#page-dungeon-center .dc-party-admin-stacked{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
#page-dungeon-center .dc-party-roster-panel{min-width:0;padding:15px;border:1px solid rgba(190,45,60,.32);border-radius:10px;background:linear-gradient(145deg,rgba(27,13,17,.92),rgba(8,7,8,.94))}
#page-dungeon-center .dc-party-roster-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
#page-dungeon-center .dc-party-roster-heading>div:first-child{display:grid;gap:4px}
#page-dungeon-center .dc-party-roster-heading strong{color:#fff;font-size:16px}
#page-dungeon-center .dc-party-roster-heading>div:first-child>span{color:#b9a6aa;font-size:14px}
#page-dungeon-center .dc-party-counts{display:flex;gap:8px;flex-wrap:wrap}
#page-dungeon-center .dc-party-count-chip{display:inline-flex;align-items:center;gap:8px;min-height:34px;padding:6px 11px;border:1px solid rgba(232,175,155,.22);border-radius:6px;background:rgba(255,255,255,.04);color:#f4e7e4;font-size:14px;font-weight:800}
#page-dungeon-center .dc-party-count-chip b{color:#fff;font-size:16px}
#page-dungeon-center .dc-party-count-chip.is-unassigned{border-color:rgba(229,72,88,.42);color:#ffc5ce}
#page-dungeon-center .dc-party-search-row,#page-dungeon-center .dc-party-class-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:9px 0}
#page-dungeon-center .dc-party-search{display:flex;align-items:center;gap:10px;flex:1 1 280px;min-height:40px;padding:0 12px;border:1px solid rgba(230,174,150,.24);border-radius:6px;background:rgba(0,0,0,.28)}
#page-dungeon-center .dc-party-search>span{color:#e7b98c;font-size:22px}
#page-dungeon-center .dc-party-search input{width:100%;min-width:0;border:0;outline:0;background:transparent;color:#fff;font-size:15px}
#page-dungeon-center .dc-party-class-row .dc-filter-caption{color:#d8b9ad;font-size:15px;font-weight:900;letter-spacing:1px}
#page-dungeon-center .dc-party-class-row .dc-class-filter{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:40px;min-height:38px;padding:4px 8px;border:1px solid rgba(225,175,155,.18);border-radius:6px;background:rgba(255,255,255,.035);color:#f8e9e4;font-size:15px;font-weight:800;cursor:pointer}
#page-dungeon-center .dc-party-class-row .dc-class-filter img{width:25px;height:25px;object-fit:contain}
#page-dungeon-center .dc-party-class-row .dc-class-filter.active{border-color:#ff8993;background:rgba(161,45,55,.32)}
#page-dungeon-center .dc-assignment-member-results{display:flex;gap:7px;flex-wrap:wrap;max-height:190px;overflow:auto;padding:9px 2px;border-top:1px solid rgba(255,255,255,.07);border-bottom:1px solid rgba(255,255,255,.07)}
#page-dungeon-center .dc-assignment-member-pill{display:inline-flex;align-items:center;gap:6px;max-width:260px;min-height:34px;padding:5px 9px;border:1px solid color-mix(in srgb,var(--cc) 62%,transparent);border-radius:5px;background:rgba(0,0,0,.25);color:#fff;font-size:15px;text-align:left}
#page-dungeon-center .dc-assignment-member-pill img{width:20px;height:20px;flex:0 0 20px;object-fit:contain}
#page-dungeon-center .dc-assignment-member-pill>span{overflow:hidden;color:var(--cc);font-size:15px;font-weight:900;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-assignment-member-pill small{color:#fff;font-size:14px;font-weight:500;white-space:normal}
#page-dungeon-center .dc-assignment-member-pill:not(:disabled){cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}#page-dungeon-center .dc-assignment-member-pill.is-pointer-dragging{opacity:.35}#page-dungeon-center .dc-drag-ghost{position:fixed;z-index:100000;pointer-events:none;max-width:260px;padding:9px 12px;border:1px solid #ef596b;border-radius:7px;background:#241116;color:#fff;box-shadow:0 8px 24px #0009;font-size:14px;opacity:.96}
#page-dungeon-center .dc-assignment-member-pill.is-selected{outline:2px solid #ef596b;background:rgba(120,24,40,.55)}
#page-dungeon-center .dc-assignment-member-pill.is-assigned{opacity:.72;cursor:default}
#page-dungeon-center .dc-assignment-member-results.is-drop-active{outline:2px dashed rgba(235,72,92,.9);outline-offset:4px;background:rgba(150,25,45,.12);border-radius:7px}
#page-dungeon-center .dc-party-roster-panel .dc-pool-drop-hint{margin-top:9px;padding:9px;border:1px dashed rgba(229,72,88,.35);border-radius:6px;color:#c9b9bb;font-size:14px;text-align:center}
@media(max-width:650px){#page-dungeon-center .dc-party-roster-panel{padding:12px}#page-dungeon-center .dc-party-roster-heading{align-items:flex-start}#page-dungeon-center .dc-party-counts{width:100%}#page-dungeon-center .dc-party-count-chip{flex:1;justify-content:center}#page-dungeon-center .dc-assignment-member-results{max-height:230px}#page-dungeon-center .dc-assignment-member-pill{max-width:100%;flex-wrap:wrap}}
`;x.textContent += String.raw`
/* Dungeon-only layout refinements: two round cards side by side and taller drag targets. */
#page-dungeon-center .dc-round-boards{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
#page-dungeon-center .dc-round-board .dc-drop-slot{box-sizing:border-box;min-height:60px;margin:6px 0;padding:10px 12px;gap:9px}
#page-dungeon-center .dc-round-board .dc-drop-slot img{width:22px;height:22px;flex:0 0 22px}
#page-dungeon-center .dc-round-board .dc-drop-slot strong{font-size:15px}
#page-dungeon-center .dc-assignment-member-pill{box-sizing:border-box;min-height:64px;padding:9px 11px;gap:8px;max-width:320px;flex-wrap:wrap;align-content:center}
#page-dungeon-center .dc-assignment-member-pill img{width:22px;height:22px;flex:0 0 22px}
#page-dungeon-center .dc-assignment-member-pill small{flex:1 0 calc(100% - 30px);margin-left:30px;line-height:1.35}
@media(max-width:850px){#page-dungeon-center .dc-round-boards{grid-template-columns:minmax(0,1fr)}}
@media(max-width:650px){#page-dungeon-center .dc-assignment-member-pill{max-width:100%;min-height:64px}}
`;
x.textContent += String.raw`
/* Compact Dungeon roster pills match Guild War roster sizing; party slots remain independently sized. */
#page-dungeon-center .dc-assignment-member-pill{box-sizing:border-box;min-height:34px;padding:5px 9px;gap:6px;max-width:260px;flex-wrap:nowrap;align-content:initial}
#page-dungeon-center .dc-assignment-member-pill img{width:20px;height:20px;flex:0 0 20px}
#page-dungeon-center .dc-assignment-member-pill>span{font-size:15px}
#page-dungeon-center .dc-assignment-member-pill small{flex:0 1 auto;margin:0;max-width:110px;overflow:hidden;font-size:12px;line-height:1.1;text-overflow:ellipsis;white-space:nowrap}
#page-dungeon-center .dc-time-picker{display:flex;align-items:center;gap:4px}
#page-dungeon-center .dc-time-picker .dc-field{width:76px;min-width:0;padding:6px 5px;text-align:center}
#page-dungeon-center .dc-round-board-head .dc-time-picker .dc-field{width:64px}
`;
x.textContent += String.raw`
#page-dungeon-center .dc-party-event-grid{grid-template-columns:minmax(0,1fr);width:100%;align-items:stretch}
#page-dungeon-center .dc-party-event-item{display:grid;grid-template-columns:minmax(0,1fr);width:100%;min-width:0;gap:0}
#page-dungeon-center .dc-party-event-item>.dc-war-event-card{width:100%;max-width:none;box-sizing:border-box}
#page-dungeon-center .dc-party-inline-panel{width:100%;min-width:0;box-sizing:border-box;margin:0 0 12px;border-top:0;border-radius:0 0 10px 10px}
#page-dungeon-center .dc-party-round-settings{display:grid;grid-template-columns:minmax(180px,250px) auto minmax(0,1fr);align-items:end;gap:10px;margin-bottom:14px}
#page-dungeon-center .dc-party-round-settings>.dc-label{display:grid;gap:6px;width:100%;min-width:0}
#page-dungeon-center .dc-party-round-settings>.dc-label .dc-field{width:100%;min-width:0}
#page-dungeon-center .dc-party-round-settings>#dc-set-round-count{height:42px;min-width:150px}
#page-dungeon-center .dc-round-config-row{grid-template-columns:100px minmax(160px,240px);align-items:end}
#page-dungeon-center .dc-time-input{box-sizing:border-box;width:100%;min-width:110px;min-height:42px;padding:9px 11px;font-size:16px;font-variant-numeric:tabular-nums;letter-spacing:.04em}
#page-dungeon-center .dc-round-board-head{display:grid;grid-template-columns:minmax(120px,1fr) minmax(150px,220px);align-items:end;gap:12px}
#page-dungeon-center .dc-round-board-controls{min-width:0}
#page-dungeon-center .dc-round-board-controls .dc-label{display:grid;gap:6px;width:100%;min-width:0;font-size:15px}
#page-dungeon-center .dc-round-board-actions{grid-column:1/-1;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;padding-top:12px;border-top:1px solid rgba(190,45,60,.2)}
#page-dungeon-center .dc-drop-slot.is-filled{cursor:grab;user-select:none;-webkit-user-drag:element}
#page-dungeon-center .dc-drop-slot.is-filled:active{cursor:grabbing}
@media(max-width:700px){
#page-dungeon-center .dc-war-event-card{align-items:flex-start;flex-direction:column;gap:12px;padding:16px}
#page-dungeon-center .dc-party-round-settings{grid-template-columns:minmax(0,1fr) auto}
#page-dungeon-center .dc-party-round-settings>.dc-muted{grid-column:1/-1}
#page-dungeon-center .dc-party-round-settings>#dc-set-round-count{min-width:0}
#page-dungeon-center .dc-round-config-row{grid-template-columns:80px minmax(0,1fr)}
#page-dungeon-center .dc-round-board-head{grid-template-columns:minmax(0,1fr)}
#page-dungeon-center .dc-round-board-actions{grid-column:1}
}
`;
x.textContent += String.raw`
/* Compact round controls: keep the start-time label/input inline and actions at the top-right. */
#page-dungeon-center .dc-round-board-head{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:12px}
#page-dungeon-center .dc-round-board-summary{min-width:0}
#page-dungeon-center .dc-round-board-controls{display:flex;align-items:center;min-width:0}
#page-dungeon-center .dc-round-board-controls .dc-label{display:flex;align-items:center;gap:9px;width:auto;min-width:0;white-space:nowrap}
#page-dungeon-center .dc-round-board-controls .dc-time-input{width:104px;min-width:104px;min-height:40px;padding:7px 9px}
#page-dungeon-center .dc-round-board-actions{grid-column:auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:nowrap;margin:0;padding:0;border:0}
#page-dungeon-center .dc-round-board-actions .dc-btn{min-width:0;white-space:nowrap}
@media(max-width:700px){
 #page-dungeon-center .dc-round-board-head{grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:10px}
 #page-dungeon-center .dc-round-board-controls{grid-column:1/-1;grid-row:2}
 #page-dungeon-center .dc-round-board-actions{grid-column:2;grid-row:1;justify-self:end;gap:6px}
 #page-dungeon-center .dc-round-board-actions .dc-btn{padding:7px 9px;font-size:14px}
}
@media(max-width:420px){
 #page-dungeon-center .dc-round-board-head{grid-template-columns:minmax(0,1fr) auto}
 #page-dungeon-center .dc-round-board-controls .dc-label{gap:7px}
 #page-dungeon-center .dc-round-board-controls .dc-time-input{width:94px;min-width:94px}
 #page-dungeon-center .dc-round-board-actions .dc-btn{padding:6px 7px;font-size:13px}
}
`;

x.textContent += String.raw`
/* Final explicit fix: each Dungeon round start-time field spans the full card width. */
#page-dungeon-center .dc-round-board-head .dc-round-board-controls{
  grid-column:1/-1!important;grid-row:2!important;
  display:block!important;width:100%!important;min-width:0!important;
}
#page-dungeon-center .dc-round-board-head .dc-round-board-controls .dc-label{
  display:grid!important;grid-template-columns:minmax(0,1fr)!important;
  align-items:stretch!important;gap:7px!important;
  width:100%!important;min-width:0!important;max-width:none!important;
  white-space:normal!important;
}
#page-dungeon-center .dc-round-board-head .dc-round-board-controls .dc-time-input{
  display:block!important;box-sizing:border-box!important;
  width:100%!important;min-width:0!important;max-width:none!important;
  height:46px!important;min-height:46px!important;padding:10px 13px!important;
  font-size:16px!important;font-variant-numeric:tabular-nums!important;
}
#page-dungeon-center .dc-round-board-head{
  grid-template-columns:minmax(0,1fr) auto!important;
  grid-template-rows:auto auto!important;
}
#page-dungeon-center .dc-round-board-summary{grid-column:1!important;grid-row:1!important}
#page-dungeon-center .dc-round-board-actions{grid-column:2!important;grid-row:1!important}
@media(max-width:600px){
  #page-dungeon-center .dc-round-board-head{column-gap:8px!important;row-gap:10px!important}
  #page-dungeon-center .dc-round-board-controls .dc-time-input{height:46px!important}
}
`;
document.head.appendChild(x);}
function ensure(){if(!$("page-dungeon-center")){$("page-war-center")?.insertAdjacentHTML("afterend",'<section id="page-dungeon-center" class="page page-padded hidden"><header class="dc-head"><div><span class="section-kicker" style="color:#f05a68">4AM GUILD · DUNGEON OPERATIONS</span><h2>Dungeon Center</h2><p class="dc-muted">จัดการกิจกรรม รอบลงดัน และจัดปาร์ตี้</p></div><button id="dc-refresh" class="dc-btn">↻ รีเฟรช</button></header><nav class="dc-tabs"><button data-dct="signup" class="active">ลงชื่อดันเจี้ยน</button><button data-dct="check">เช็ครอบลงดัน</button><button data-dct="party">จัดตี้ลงดัน</button></nav><div id="dc-view"></div><p id="dungeon-status" class="dc-status"></p></section>');}
if(!$('[data-page="dungeon-center"]')){$('.sidebar-nav [data-page="war-center"]')?.insertAdjacentHTML("afterend",'<button class="nav-item" data-page="dungeon-center"><svg class="icon"><use href="#i-skull"/></svg><span>Dungeon Center</span></button>');}
if(typeof PAGE_TITLES!=="undefined")PAGE_TITLES["dungeon-center"]="Dungeon Center";styles();
if(!S.bound){
document.querySelectorAll('[data-page="dungeon-center"]').forEach(b=>b.addEventListener("click",()=>load()));
$("dc-refresh")?.addEventListener("click",load);
document.querySelectorAll("[data-dct]").forEach(b=>b.addEventListener("click",()=>{S.tab=b.dataset.dct;render();}));
S.bound=true;
}
}
async function load(){
ensure();
if(!db()){msg("เชื่อมต่อฐานข้อมูลไม่ได้",true);return;}
msg("กำลังโหลด...");
try{
const q=await db().from("dungeon_events").select("*").order("event_date",{ascending:false}).limit(80);
if(q.error)throw q.error;
S.events=q.data||[];
S.publishedRounds=[];S.publishedRoster=[];
if(S.events.length){
const eventIds=S.events.map(x=>x.id);
const roundsResult=await db().from("dungeon_rounds").select("*").in("event_id",eventIds).not("published_at","is",null).order("round_number");
if(roundsResult.error)throw roundsResult.error;
S.publishedRounds=roundsResult.data||[];
const publishedEventIds=[...new Set(S.publishedRounds.map(x=>x.event_id))];
const rosterResults=await Promise.all(publishedEventIds.map(id=>db().rpc("get_dungeon_published_roster",{p_event_id:id})));
for(const result of rosterResults)if(result.error)throw result.error;
S.publishedRoster=rosterResults.flatMap(result=>result.data||[]);
}
S.event=S.event?(S.events.find(x=>x.id===S.event.id)||S.events[0]||null):(S.events[0]||null);
const [signupResult,linkResult]=await Promise.all([
S.events.length?db().from("dungeon_signups").select("*").in("event_id",S.events.map(x=>x.id)).order("queue_position"):Promise.resolve({data:[],error:null}),
db().from("discord_accounts").select("verified,guild_member_verified").eq("user_id",memberId()).maybeSingle()
]);
if(signupResult.error)throw signupResult.error;
S.signups=signupResult.data||[];
S.discordLinked=!!(linkResult.data?.verified&&linkResult.data?.guild_member_verified);
S.publicSignups=[];
if(S.events.length){
const publicResults=await Promise.all(S.events.map(e=>db().rpc("get_dungeon_signup_roster",{p_event_id:e.id})));
for(let i=0;i<publicResults.length;i++){
if(publicResults[i].error){if(S.events[i].status!=="draft")throw publicResults[i].error;continue;}
S.publicSignups.push(...(publicResults[i].data||[]).map(x=>({...x,event_id:S.events[i].id})));
}
}
if(S.event){
const [r,p,m]=await Promise.all([
db().from("dungeon_rounds").select("*").eq("event_id",S.event.id).order("round_number"),
manager()?Promise.resolve({data:[],error:null}):db().rpc("get_dungeon_published_roster",{p_event_id:S.event.id}),
db().rpc("get_my_dungeon_assignments",{p_event_id:S.event.id})
]);
for(const result of [r,p,m])if(result.error)throw result.error;
S.rounds=r.data||[];S.publicRoster=p.data||[];S.myAssignments=m.data||[];
}else{S.rounds=[];S.publicRoster=[];S.myAssignments=[];}
render();msg("");
}catch(e){msg("โหลดข้อมูลไม่สำเร็จ: "+e.message,true);}
const dungeonLayoutStyle=$("dc-layout-style")||document.createElement("style");
dungeonLayoutStyle.id="dc-layout-style";
dungeonLayoutStyle.textContent = `
#page-dungeon-center .dc-party-event-grid{grid-template-columns:minmax(0,1fr)!important;width:100%;align-items:stretch}
#page-dungeon-center .dc-war-event-card{width:100%;max-width:none;box-sizing:border-box}
#page-dungeon-center .dc-round-board-head{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
#page-dungeon-center .dc-round-board-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
#page-dungeon-center .dc-round-board-controls{display:flex;align-items:end;gap:14px;flex-wrap:wrap}
#page-dungeon-center .dc-round-board-controls .dc-label{min-width:150px;max-width:220px}
#page-dungeon-center .dc-round-board-controls .dc-field{width:100%;min-width:0}
#page-dungeon-center .dc-time-input{min-height:42px;letter-spacing:.04em}
#page-dungeon-center .dc-round-board-actions{display:flex;align-items:center;gap:12px;margin-top:12px;padding-top:14px;border-top:1px solid rgba(190,45,60,.2)}
#page-dungeon-center .dc-round-board-actions .dc-btn{min-width:132px}
#page-dungeon-center .dc-drop-slot[draggable="true"]{cursor:grab;user-select:none;-webkit-user-select:none}
#page-dungeon-center .dc-drop-slot[draggable="true"]:active{cursor:grabbing}
#page-dungeon-center .dc-drop-slot.is-dragging{opacity:.45}
#page-dungeon-center .dc-drop-slot[draggable="true"]>*{pointer-events:none}
@media(max-width:600px){#page-dungeon-center .dc-round-board-controls{display:grid;grid-template-columns:1fr 1fr;width:100%}#page-dungeon-center .dc-round-board-controls .dc-label{min-width:0;max-width:none}#page-dungeon-center .dc-round-board-actions{gap:10px}#page-dungeon-center .dc-round-board-actions .dc-btn{flex:1;min-width:0}}
/* Restore the Dungeon round header layout used on 21/12/2026. */
#page-dungeon-center .dc-round-board-head{
 display:grid!important;
 grid-template-columns:minmax(120px,1fr) minmax(150px,220px)!important;
 grid-template-rows:auto auto!important;
 align-items:end!important;
 gap:12px!important;
}
#page-dungeon-center .dc-round-board-summary{
 grid-column:1!important;grid-row:1!important;
 display:flex!important;flex-direction:column!important;
 align-items:flex-start!important;gap:7px!important;min-width:0!important;
}
#page-dungeon-center .dc-round-board-controls{
 grid-column:2!important;grid-row:1!important;
 display:flex!important;align-items:end!important;gap:14px!important;
 min-width:0!important;width:100%!important;
}
#page-dungeon-center .dc-round-board-controls .dc-label{
 display:grid!important;gap:6px!important;width:100%!important;min-width:0!important;
 max-width:none!important;font-size:15px!important;
}
#page-dungeon-center .dc-round-board-controls .dc-time-input{
 box-sizing:border-box!important;width:100%!important;min-width:0!important;
 min-height:42px!important;padding:9px 11px!important;font-size:16px!important;
 font-variant-numeric:tabular-nums!important;letter-spacing:.04em!important;
}
#page-dungeon-center .dc-round-board-actions{
 grid-column:1/-1!important;grid-row:2!important;
 display:flex!important;align-items:center!important;gap:10px!important;
 flex-wrap:wrap!important;margin-top:4px!important;padding-top:12px!important;
 border-top:1px solid rgba(190,45,60,.2)!important;
}
@media(max-width:700px){
 #page-dungeon-center .dc-round-board-head{grid-template-columns:minmax(0,1fr)!important}
 #page-dungeon-center .dc-round-board-controls{grid-column:1!important;grid-row:2!important}
 #page-dungeon-center .dc-round-board-actions{grid-column:1!important;grid-row:3!important}
}`;
document.head.appendChild(dungeonLayoutStyle);

}
function render(){ensure();document.querySelectorAll("[data-dct]").forEach(b=>b.classList.toggle("active",b.dataset.dct===S.tab));const h=$("dc-view");if(!h)return;if(S.tab==="check")checkRounds(h);else if(S.tab==="signup")eventManagement(h);else partyManagement(h);}
function checkRounds(h){
const publishedEvents=S.events.map(e=>({event:e,rounds:S.publishedRounds.filter(r=>r.event_id===e.id&&S.publishedRoster.some(x=>x.round_id===r.id))})).filter(x=>x.rounds.length);
if(!publishedEvents.length){h.innerHTML='<section class="dc-panel dc-empty">ยังไม่มีรอบดันเจี้ยนที่ฝ่ายบริหารจัดตี้และประกาศเรียบร้อยแล้ว</section>';return;}
h.innerHTML=publishedEvents.map(({event,rounds})=>'<section class="dc-panel"><header class="dc-head"><div><h3>'+esc(event.dungeon_name)+(event.boss_name?' · '+esc(event.boss_name):'')+'</h3><p class="dc-muted">'+date(event.event_date)+'</p></div></header>'+rounds.map(r=>{
const rows=S.publishedRoster.filter(x=>x.round_id===r.id);
const partyHtml=p=>'<section class="dc-party"><h3>PARTY '+p+'</h3>'+rows.filter(x=>Number(x.party_number)===p).sort((a,b)=>Number(a.slot_position)-Number(b.slot_position)).map(x=>'<div class="dc-slot" style="--cc:'+(C[x.game_class]?.[0]||"#888")+'"><img src="'+icon(x.game_class)+'" alt=""><span><strong>'+esc(x.character_name)+'</strong><small class="dc-muted">'+esc(x.dps_text)+'</small></span></div>').join("")+'</section>';
return '<section class="dc-panel"><header class="dc-head"><div><h3>รอบ '+String(r.round_number)+'</h3><p class="dc-muted">เริ่มเวลา '+String(r.start_time).slice(0,5)+' น. · '+(r.team_preset==="two_tank"?"Tank 2 คน":"Tank 1 คน")+'</p></div><span class="dc-status">จัดตี้แล้ว</span></header><div class="dc-parties">'+partyHtml(1)+partyHtml(2)+'</div></section>';
}).join("")+'</section>').join("");
}
function overview(h){
const opens=S.events.filter(x=>x.status==="open").length;
const scheduled=S.events.filter(x=>x.status==="draft"&&x.is_published===true).length;
h.innerHTML='<div class="dc-grid"><article class="dc-stat"><span>กิจกรรมทั้งหมด</span><strong>'+S.events.length+'</strong></article><article class="dc-stat"><span>เปิดรับสมัคร</span><strong>'+opens+'</strong></article><article class="dc-stat"><span>ตั้งเวลาเปิดรับสมัคร</span><strong>'+scheduled+'</strong></article></div><section class="dc-panel"><div class="dc-head"><div><h3>กิจกรรมดันเจี้ยน</h3><p class="dc-muted">ระบบสร้าง Draft ประจำสัปดาห์ทุกวันอาทิตย์ ฝ่ายบริหารแก้ไขรายละเอียดและเผยแพร่กำหนดการได้ก่อนเวลาบอทเปิดรับสมัคร</p></div><button class="dc-btn primary" data-open-events>จัดการอีเวนต์</button></div>'+(S.events.map(e=>'<article class="dc-event"><div><strong>'+esc(e.dungeon_name)+(e.boss_name?' · '+esc(e.boss_name):'')+'</strong><small>'+date(e.event_date)+' · '+esc(e.weekly_start_date?'อีเวนต์ประจำสัปดาห์':'อีเวนต์พิเศษ')+' · '+esc(e.status==="draft"&&e.is_published?"ตั้งเวลาแล้ว":statusLabel(e.status))+'</small></div><div class="dc-actions"><button class="dc-btn" data-event="'+e.id+'">เปิดดู</button>'+(manager()?'<button class="dc-btn" data-edit-event="'+e.id+'">แก้ไข</button>':'')+'</div></article>').join("")||'<p class="dc-empty">ยังไม่มีกิจกรรม</p>')+'</section>';
h.querySelector("[data-open-events]")?.addEventListener("click",()=>{S.tab="overview";render();});
h.querySelectorAll("[data-event]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.event);S.round=null;S.loadedRound=null;S.tab="signup";load();}));
h.querySelectorAll("[data-edit-event]").forEach(b=>b.addEventListener("click",()=>{S.editor=S.events.find(x=>x.id===b.dataset.editEvent);S.editorIsNew=false;S.tab="overview";render();}));
}
function eventManagement(h){
const editor=S.editor;
const rows=S.events.map(e=>{
const own=S.signups.filter(x=>x.event_id===e.id&&x.member_id===memberId()).sort((a,b)=>new Date(b.signed_up_at)-new Date(a.signed_up_at))[0];
const publicRows=S.publicSignups.filter(x=>x.event_id===e.id);
const now=Date.now(),opens=e.signup_opens_at?new Date(e.signup_opens_at).getTime():NaN,closes=e.signup_closes_at?new Date(e.signup_closes_at).getTime():NaN;
const state=e.status==="cancelled"?"cancelled":e.status==="closed"||e.status==="published"||Number.isFinite(closes)&&now>=closes?"closed":Number.isFinite(opens)&&now<opens?"scheduled":e.status==="open"?"open":"draft";
const stateText=state==="open"?"เปิดรับสมัคร":state==="scheduled"?"ยังไม่ถึงเวลาเปิดรับสมัคร":state==="closed"?"ปิดรับสมัครแล้ว":state==="cancelled"?"ยกเลิกแล้ว":"ฉบับร่าง";
const mine=own?.status==="registered";
const ownStatus=mine?'<div class="dc-status">คุณลงทะเบียนแล้ว · '+esc(own.character_name_snapshot)+' · '+esc(own.dps_text)+'</div>':own?.status==="withdrawn"?'<div class="dc-muted">คุณถอนชื่อแล้ว · สามารถลงชื่อใหม่ได้ขณะเปิดรับสมัคร</div>':'<div class="dc-muted">คุณยังไม่ได้ลงทะเบียน</div>';
const action=state==="open"?(mine?'<button class="dc-btn" data-withdraw="'+e.id+'">ถอนชื่อออก</button>':'<button class="dc-btn primary" data-join-open="'+e.id+'">ลงชื่อเข้าร่วม</button>'):'<span class="dc-muted">'+stateText+'</span>';
const joinForm=S.joiningEventId===e.id?'<form class="dc-form" data-join-form="'+e.id+'"><p class="dc-muted" style="grid-column:1/-1">ตัวละคร: <strong>'+esc(window.currentMember?.character_name||"ไม่พบชื่อตัวละคร")+'</strong> · '+esc(window.currentMember?.game_class||"ไม่พบคลาส")+'</p><label class="dc-label">ค่า DPS ตีหุ่น<input class="dc-field" name="dps_text" required maxlength="24" inputmode="decimal" placeholder="เช่น 280K"></label><label class="dc-label">ภาพ DPS (ไม่บังคับ)<input class="dc-field" name="screenshot" type="file" accept="image/png,image/jpeg,image/webp"></label><div class="dc-actions" style="grid-column:1/-1"><button class="dc-btn primary" type="submit">ยืนยันลงชื่อ</button><button class="dc-btn" type="button" data-join-cancel>ยกเลิก</button></div></form>':'';
const orderedPublicRows=publicRows.slice().sort((a,b)=>Number(a.queue_position)-Number(b.queue_position)).slice(0,80);
const rosterColumn=(items)=>items.map(x=>{
const ownRow=S.signups.find(s=>s.event_id===e.id&&Number(s.queue_position)===Number(x.queue_position));
const shot=manager()&&ownRow?.screenshot_path?'<button class="dc-btn" type="button" data-shot="'+esc(ownRow.screenshot_path)+'">เปิดภาพ DPS</button>':"";
return '<div class="dc-roster-row"><div class="dc-roster-person">'+(manager()?'<small>'+String(x.queue_position)+'.</small>':"")+'<img src="'+icon(x.game_class)+'" alt=""><strong>'+esc(x.character_name)+'</strong></div><div class="dc-roster-meta"><span>'+esc(x.dps_text)+'</span>'+shot+'</div></div>';
}).join("");
const rosterColumns=Array.from({length:2},(_,i)=>rosterColumn(orderedPublicRows.slice(i*40,(i+1)*40)));
 const roster=orderedPublicRows.length?'<div class="dc-roster-columns">'+rosterColumns.map(items=>'<div class="dc-roster-column">'+items+'</div>').join("")+'</div>':'<p class="dc-muted">ยังไม่มีผู้ลงทะเบียน</p>';
 const expanded=!!S.expandedEvents[e.id];
return '<article class="dc-event-card war-signup-card'+(expanded?'':' is-collapsed')+'"><header class="dc-event-card-head"><div class="dc-event-card-title"><h3>'+esc(partyEventTitle(e))+'</h3><p class="dc-muted">'+date(e.event_date)+' · '+(e.weekly_start_date?'อีเวนต์ประจำสัปดาห์':'อีเวนต์พิเศษ')+' · '+stateText+'</p></div><button class="dc-detail-toggle" type="button" data-toggle-details="'+e.id+'" aria-expanded="'+expanded+'" aria-controls="dc-signup-details-'+e.id+'"><span aria-hidden="true">'+(expanded?'⌃':'⌄')+'</span> '+(expanded?'ซ่อนรายละเอียด':'แสดงรายละเอียด')+'</button></header><div class="dc-event-details" id="dc-signup-details-'+e.id+'"'+(expanded?'':' hidden')+'><div class="dc-event-details-actions">'+(manager()?'<button class="dc-btn" data-event-edit="'+e.id+'">แก้ไข</button><button class="dc-btn" data-party-event="'+e.id+'">จัดตี้</button>':'')+action+'</div><p class="dc-muted">เปิดรับสมัคร '+bangkokDateTime(e.signup_opens_at)+' · ปิดรับสมัคร '+bangkokDateTime(e.signup_closes_at)+'</p>'+ownStatus+(state==="open"&&!S.discordLinked?'<p class="dc-status bad">กรุณาเชื่อมบัญชี Discord และยืนยันสมาชิกก่อนลงชื่อ</p>':'')+joinForm+'<section><h4>รายชื่อผู้ลงทะเบียน · '+publicRows.length+' คน</h4><div class="dc-roster-list">'+roster+'</div></section></div></article>';
}).join("");
let form="";
if(editor){
const opening=editor.signup_opens_at?bangkokDateTime(editor.signup_opens_at):"",closing=editor.signup_closes_at?bangkokDateTime(editor.signup_closes_at):"",isLocked=editor.status!=="draft";
form='<section class="dc-panel"><div class="dc-head"><div><h3>'+(S.editorIsNew?"สร้างอีเวนต์พิเศษ":"แก้ไขรายละเอียดอีเวนต์")+'</h3><p class="dc-muted">'+(editor.weekly_start_date?"อีเวนต์ประจำสัปดาห์ · บอทโพสต์ Discord ทุกวันจันทร์ 00:00 น. (รอบ 28/12/2026 เวลา 05:00 น.)":"อีเวนต์พิเศษ")+' · วันที่และเวลาใช้รูปแบบ Guild War (dd/mm/yyyy และ HH:mm · Asia/Bangkok)</p></div><button class="dc-btn" type="button" id="dc-editor-cancel">ปิด</button></div><form id="dc-event-form" class="dc-form"><label class="dc-label">ชื่อดันเจี้ยน / หัวข้อ<input class="dc-field" name="dungeon_name" type="text" maxlength="120" required value="'+esc(editor.dungeon_name||"")+'"></label><label class="dc-label">ชื่อบอส<input class="dc-field" name="boss_name" type="text" maxlength="100" value="'+esc(editor.boss_name||"")+'"></label><label class="dc-label">วันที่จัดกิจกรรม<input class="dc-field" name="event_date" type="text" inputmode="numeric" maxlength="10" placeholder="DD/MM/YYYY" autocomplete="off" data-activity-date-input required value="'+esc(date(editor.event_date))+'"></label><label class="dc-label">'+(editor.weekly_start_date?"เวลาเปิดรับสมัคร · อัตโนมัติ ("+(String(editor.weekly_start_date).slice(0,10)==="2026-12-28"?"จันทร์ 05:00":"จันทร์ 00:00")+")":"วันและเวลาเปิดรับสมัคร")+'<input class="dc-field" name="signup_opens_at" type="text" inputmode="numeric" maxlength="16" placeholder="DD/MM/YYYY HH:mm" autocomplete="off" data-activity-datetime-input '+(editor.weekly_start_date?"readonly":"")+' value="'+opening+'"></label><label class="dc-label">วันและเวลาปิดรับสมัคร<input class="dc-field" name="signup_closes_at" type="text" inputmode="numeric" maxlength="16" placeholder="DD/MM/YYYY HH:mm" autocomplete="off" data-activity-datetime-input value="'+closing+'"></label><label class="dc-label" style="grid-column:1/-1">รายละเอียดเพิ่มเติม<textarea class="dc-field" name="description" rows="3" maxlength="2000">'+esc(editor.description||"")+'</textarea></label><div class="dc-actions" style="grid-column:1/-1"><button class="dc-btn primary" type="submit">'+(editor.status==="draft"?"บันทึกข้อมูลอีเวนต์":"บันทึกและอัปเดตโพสต์ Discord")+'</button>'+(isLocked?'':'<button class="dc-btn primary" type="button" id="dc-publish-schedule">ยืนยันกำหนดการและตั้งเวลาเปิดรับสมัคร</button>')+(editor.is_published&&!isLocked?'<button class="dc-btn" type="button" id="dc-unpublish-schedule">ยกเลิกการตั้งเวลา</button>':'')+'</div></form></section>';
}
h.innerHTML='<section class="dc-panel"><div class="dc-head"><div><h3>ลงชื่อดันเจี้ยน</h3><p class="dc-muted">ลงชื่อผ่านเว็บไซต์หรือ Discord ได้ รายชื่อจะอัปเดตในประกาศ Discord อัตโนมัติ</p></div>'+(manager()?'<button id="dc-new-event" class="dc-create-event-dashed" type="button"><span class="dc-create-event-icon" aria-hidden="true">+</span><span class="dc-create-event-copy"><strong>CREATE DUNGEON EVENT</strong><small>ระบบจะสร้างอีเวนต์ลงดันเจี้ยนประจำสัปดาห์ให้อัตโนมัติ หากต้องการสร้างอีเวนต์ลงดันเจี้ยนเพิ่มเติมนอกเหนือจากนี้ สามารถกดปุ่มนี้ได้เลย</small></span><span class="dc-create-event-arrow" aria-hidden="true">↗</span></button>':'')+'</div>'+(rows||'<p class="dc-empty">ยังไม่มีกิจกรรมดันเจี้ยน</p>')+'</section>'+form;
$("dc-new-event")?.addEventListener("click",()=>{const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Bangkok"});S.editor={dungeon_name:"",boss_name:"",event_date:today,signup_opens_at:null,signup_closes_at:null,description:"",status:"draft",is_published:false,weekly_start_date:null};S.editorIsNew=true;render();});
h.querySelectorAll("[data-event-view]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.eventView);S.round=null;S.loadedRound=null;S.tab="party";load();}));
h.querySelectorAll("[data-party-event]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.partyEvent);S.round=null;S.loadedRound=null;S.tab="party";load();}));
h.querySelectorAll("[data-toggle-details]").forEach(b=>b.addEventListener("click",()=>{S.expandedEvents[b.dataset.toggleDetails]=!S.expandedEvents[b.dataset.toggleDetails];render();}));
h.querySelectorAll("[data-join-open]").forEach(b=>b.addEventListener("click",()=>{if(!S.discordLinked){msg("กรุณาเชื่อมบัญชี Discord และยืนยันสมาชิกก่อนลงชื่อ",true);return;}S.joiningEventId=b.dataset.joinOpen;render();}));
h.querySelectorAll("[data-join-cancel]").forEach(b=>b.addEventListener("click",()=>{S.joiningEventId=null;render();}));
h.querySelectorAll("[data-join-form]").forEach(form=>form.addEventListener("submit",async ev=>{
ev.preventDefault();const eventId=form.dataset.joinForm,f=new FormData(form),dps=String(f.get("dps_text")||"").trim(),file=f.get("screenshot");
if(!dps||!/^[0-9]+(?:[.,][0-9]+)?\s*[kKmM]?$/.test(dps)){msg("กรุณากรอกค่า DPS เป็นตัวเลข เช่น 280K",true);return;}
let path=null;
try{
if(file&&file.size){if(file.size>5*1024*1024)throw new Error("ภาพ DPS ต้องมีขนาดไม่เกิน 5 MB");if(!["image/png","image/jpeg","image/webp"].includes(file.type))throw new Error("รองรับไฟล์ PNG, JPG และ WebP เท่านั้น");
const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,80);path=eventId+"/"+memberId()+"/"+Date.now()+"-"+safe;
const upload=await db().storage.from("dungeon-screenshots").upload(path,file,{contentType:file.type,upsert:false});if(upload.error)throw upload.error;
}
const result=await db().rpc("dungeon_join_from_web",{p_event_id:eventId,p_dps_text:dps,p_screenshot_path:path});
if(result.error)throw result.error;if(!result.data?.success)throw new Error(result.data?.message||"ลงชื่อไม่สำเร็จ");
S.joiningEventId=null;
const sync=await db().functions.invoke("dungeon-discord-publish",{body:{action:"open_signup",event_id:eventId}});
await load();
msg(sync.error||!sync.data?.success?"ลงชื่อสำเร็จ แต่การอัปเดตประกาศ Discord ไม่สำเร็จ: "+(sync.data?.message||sync.error?.message||"Unknown error"):"ลงชื่อดันเจี้ยนสำเร็จ และอัปเดตประกาศ Discord แล้ว",!!(sync.error||!sync.data?.success));
}catch(err){if(path)await db().storage.from("dungeon-screenshots").remove([path]);msg("ลงชื่อไม่สำเร็จ: "+err.message,true);}
}));
h.querySelectorAll("[data-shot]").forEach(b=>b.addEventListener("click",async()=>{
if(b.disabled)return;
b.disabled=true;
try{
const q=await db().storage.from("dungeon-screenshots").createSignedUrl(b.dataset.shot,300);
if(q.error)throw q.error;
if(!q.data?.signedUrl)throw new Error("ระบบไม่ได้รับลิงก์สำหรับเปิดภาพ");
const overlay=document.createElement("div");
overlay.setAttribute("role","dialog");
overlay.setAttribute("aria-modal","true");
overlay.setAttribute("aria-label","ภาพ DPS");
overlay.style.cssText="position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.88);";
const panel=document.createElement("div");
panel.style.cssText="position:relative;display:flex;flex-direction:column;align-items:center;gap:12px;max-width:min(1100px,96vw);max-height:92vh;padding:14px;border:1px solid rgba(229,72,88,.55);border-radius:10px;background:#100b0e;box-shadow:0 18px 70px rgba(0,0,0,.65);";
const close=document.createElement("button");
close.type="button";close.textContent="ปิดภาพ";
close.style.cssText="align-self:flex-end;min-height:38px;padding:7px 14px;border:1px solid #ffffff30;border-radius:6px;background:#8f1e2b;color:#fff;font-size:15px;font-weight:700;cursor:pointer;";
const img=document.createElement("img");
img.src=q.data.signedUrl;img.alt="ภาพผล DPS";img.style.cssText="display:block;max-width:100%;max-height:calc(92vh - 90px);object-fit:contain;border-radius:6px;";
const closeOverlay=()=>{overlay.remove();document.removeEventListener("keydown",onKey);};
const onKey=ev=>{if(ev.key==="Escape")closeOverlay();};
close.addEventListener("click",closeOverlay);
overlay.addEventListener("click",ev=>{if(ev.target===overlay)closeOverlay();});
document.addEventListener("keydown",onKey);
panel.append(close,img);overlay.append(panel);document.body.append(overlay);
}catch(err){msg("เปิดภาพ DPS ไม่สำเร็จ: "+(err?.message||String(err)),true);}
finally{b.disabled=false;}
}));
h.querySelectorAll("[data-withdraw]").forEach(b=>b.addEventListener("click",async()=>{if(!confirm("ยืนยันถอนชื่อออกจากกิจกรรมนี้หรือไม่?"))return;try{const result=await db().rpc("dungeon_withdraw_from_web",{p_event_id:b.dataset.withdraw});if(result.error)throw result.error;if(!result.data?.success)throw new Error(result.data?.message||"ถอนชื่อไม่สำเร็จ");const sync=await db().functions.invoke("dungeon-discord-publish",{body:{action:"open_signup",event_id:b.dataset.withdraw}});await load();msg(sync.error||!sync.data?.success?"ถอนชื่อแล้ว แต่การอัปเดต Discord ไม่สำเร็จ: "+(sync.data?.message||sync.error?.message||"Unknown error"):"ถอนชื่อเรียบร้อยแล้ว และอัปเดตประกาศ Discord แล้ว",!!(sync.error||!sync.data?.success));}catch(err){msg("ถอนชื่อไม่สำเร็จ: "+err.message,true);}}));
h.querySelectorAll("[data-event-edit]").forEach(b=>b.addEventListener("click",()=>{S.editor=S.events.find(x=>x.id===b.dataset.eventEdit);S.editorIsNew=false;render();}));
$("dc-editor-cancel")?.addEventListener("click",()=>{S.editor=null;render();});
const formEl=$("dc-event-form");
const save=async(publish=false,unpublish=false)=>{
if(!formEl)return;
const f=new FormData(formEl),dateInput=String(f.get("event_date")||"").trim(),eventDate=parseBangkokDate(dateInput),openInput=String(f.get("signup_opens_at")||"").trim(),closeInput=String(f.get("signup_closes_at")||"").trim(),opens=openInput?parseBangkokDateTime(openInput):null,closes=closeInput?parseBangkokDateTime(closeInput):null;
const dungeonName=String(f.get("dungeon_name")||"").trim(),bossName=String(f.get("boss_name")||"").trim();
if(!dungeonName){msg("กรุณาระบุชื่อดันเจี้ยน / หัวข้อ",true);return;}
if(!eventDate){msg("วันที่จัดกิจกรรมต้องเป็นวันที่ถูกต้องในรูปแบบ DD/MM/YYYY",true);return;}
if((openInput&&!opens)||(closeInput&&!closes)){msg("รูปแบบวันและเวลาไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง",true);return;}
if((opens&&!closes)||(!opens&&closes)){msg("กรุณาระบุทั้งเวลาเปิดและเวลาปิดรับสมัคร หรือเว้นว่างทั้งคู่",true);return;}
if(opens&&closes&&new Date(closes).getTime()<=new Date(opens).getTime()){msg("เวลาปิดรับสมัครต้องอยู่หลังเวลาเปิดรับสมัคร",true);return;}
if(publish&&(!opens||!closes)){msg("ก่อนเผยแพร่กำหนดการ กรุณาระบุเวลาเปิดและเวลาปิดรับสมัคร",true);return;}
if(publish&&new Date(opens).getTime()<=Date.now()){msg("เวลาเปิดรับสมัครต้องอยู่ในอนาคต เพื่อป้องกันการเปิดโพสต์ทันทีโดยไม่ตั้งใจ",true);return;}
if(publish){
if(S.editor.status!=="draft"){msg("กิจกรรมที่เปิดหรือปิดรับสมัครแล้วไม่สามารถตั้งเวลาใหม่ได้",true);return;}

}
const payload={dungeon_name:dungeonName,boss_name:bossName||null,event_date:eventDate,signup_opens_at:opens,signup_closes_at:closes,description:String(f.get("description")||"").trim()||null,is_published:unpublish?false:(publish?true:!!S.editor.is_published),updated_at:new Date().toISOString()};
try{
let saved;
if(S.editorIsNew){saved=await db().from("dungeon_events").insert({...payload,status:"draft",weekly_start_date:null}).select("*").single();}
else{saved=await db().from("dungeon_events").update(payload).eq("id",S.editor.id).select("*").single();}
if(saved.error)throw saved.error;
if(saved.data.status==="open"&&saved.data.discord_channel_id){const sync=await db().functions.invoke("dungeon-discord-publish",{body:{action:"open_signup",event_id:saved.data.id}});if(sync.error||!sync.data?.success){msg("บันทึกข้อมูลแล้ว แต่ซิงก์โพสต์ Discord ไม่สำเร็จ: "+(sync.data?.message||sync.error?.message||"Unknown error"),true);S.event=saved.data;S.tab="signup";await load();return;}}
if(saved.data.status==="closed"&&saved.data.discord_channel_id){const sync=await db().functions.invoke("dungeon-discord-publish",{body:{action:"close_signup",event_id:saved.data.id}});if(sync.error||!sync.data?.success){msg("บันทึกข้อมูลแล้ว แต่ซิงก์โพสต์ Discord ไม่สำเร็จ: "+(sync.data?.message||sync.error?.message||"Unknown error"),true);S.event=saved.data;S.tab="signup";await load();return;}}
const wasNew=S.editorIsNew;S.editor=null;S.event=saved.data;S.tab="signup";await load();
msg(unpublish?"ยกเลิกการตั้งเวลาแล้ว":publish?"เผยแพร่กำหนดการแล้ว บอทจะสร้างโพสต์เมื่อถึงเวลาเปิดรับสมัคร":"บันทึกรายละเอียดอีเวนต์แล้ว");
}catch(e){msg("บันทึกอีเวนต์ไม่สำเร็จ: "+e.message,true);}
};
formEl?.addEventListener("submit",ev=>{ev.preventDefault();save(false,false);});
$("dc-publish-schedule")?.addEventListener("click",()=>save(true,false));
$("dc-unpublish-schedule")?.addEventListener("click",()=>save(false,true));
}
function watchPartyRealtime(eventId,h){
 if(partyRealtimeChannel&&partyRealtimeEventId===eventId)return;
 if(partyRealtimeChannel){db().removeChannel(partyRealtimeChannel).catch(()=>{});partyRealtimeChannel=null;}
 partyRealtimeEventId=eventId;
 const refresh=async()=>{if(S.event?.id!==eventId||S.managingEventId!==eventId)return;try{await loadAllRoundSlots();const workspace=$("dc-party-workspace");if(workspace){if(manager())renderAllPartyRounds(workspace);else renderPartyRoundsReadOnly(workspace);}}catch(err){msg("อัปเดตข้อมูลจัดตี้ไม่สำเร็จ: "+err.message,true);}};
 partyRealtimeChannel=db().channel("dungeon-party-live-"+eventId)
 .on("postgres_changes",{event:"*",schema:"public",table:"dungeon_party_members"},payload=>{const rid=payload.new?.round_id||payload.old?.round_id;if(S.rounds.some(r=>r.id===rid))void refresh();})
 .on("postgres_changes",{event:"*",schema:"public",table:"dungeon_rounds",filter:"event_id=eq."+eventId},()=>void refresh())
 .subscribe();
}
function partyManagement(h){
 if(!canViewParty()){h.innerHTML='<section class="dc-panel dc-empty">หน้านี้สำหรับ Developer, Leader และ Management เท่านั้น</section>';return;}
 if(!S.events.length){h.innerHTML='<section class="dc-panel dc-empty">ยังไม่มีกิจกรรมดันเจี้ยน</section>';return;}
 const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Bangkok"});
 const isPast=e=>String(e.event_date||"").slice(0,10)<today||e.status==="cancelled";
 if(!S.events.some(x=>x.id===S.event?.id))S.event=S.events.find(x=>!isPast(x))||S.events[0];
 const e=S.event;
 const activeEvents=S.events.filter(x=>!isPast(x));
 const pastEvents=S.events.filter(isPast);
 const pending=S.pendingRounds||[];
 const desired=Math.max(S.rounds.length+pending.length,1);
 const roundConfigs=pending.map((x,i)=>{const n=Math.max(0,...S.rounds.map(r=>Number(r.round_number)))+i+1;const slots=x.slots||(x.slots={});const emptySlots=p=>Array.from({length:6},(_,j)=>{const key=p+":"+(j+1),id=slots[key]||"",member=S.signups.find(v=>v.id===id);return '<button type="button" class="dc-drop-slot '+(member?"is-filled":"")+'" data-dc-pending-slot="'+i+"|"+key+'">'+(member?'<img src="'+icon(member.game_class_snapshot)+'" alt=""><span class="dc-drop-slot-identity"><strong>'+esc(member.character_name_snapshot)+'</strong><small>'+esc(member.dps_text||"—")+'</small></span>':'<span class="dc-slot-empty">＋ เลือกสมาชิก</span>')+'</button>';}).join("");const count=Object.values(slots).filter(Boolean).length;return '<section class="dc-round-pending-card"><header class="dc-round-pending-head"><h3>รอบ '+n+'</h3><span class="dc-muted">'+count+'/12 คน</span></header><label class="dc-label">เวลาเริ่มรอบ'+timePicker("pending",i,x.start_time)+'</label><div class="dc-party-grid"><section class="dc-party-admin-card"><h3>PARTY 1 · '+Object.keys(slots).filter(k=>k.startsWith("1:")&&slots[k]).length+'/6</h3>'+emptySlots(1)+'</section><section class="dc-party-admin-card"><h3>PARTY 2 · '+Object.keys(slots).filter(k=>k.startsWith("2:")&&slots[k]).length+'/6</h3>'+emptySlots(2)+'</section></div></section>';}).join("");
 const eventCard=ev=>{const expanded=S.managingEventId===ev.id;return '<div class="dc-party-event-item"><article class="dc-war-event-card'+(expanded?' is-expanded':' is-collapsed')+'"><div class="dc-war-event-main"><h3>'+esc(partyEventTitle(ev))+'</h3><p>'+date(ev.event_date)+' · '+esc(ev.boss_name||"ไม่ระบุชื่อบอส")+'</p></div><button class="dc-detail-toggle" type="button" data-toggle-party-details="'+esc(ev.id)+'" aria-expanded="'+expanded+'" aria-controls="dc-party-details-'+esc(ev.id)+'"><span aria-hidden="true">'+(expanded?'⌃':'⌄')+'</span> '+(expanded?"ซ่อนรายละเอียด":"แสดงรายละเอียด")+'</button></article><div class="dc-event-details dc-party-event-details" id="dc-party-details-'+esc(ev.id)+'"'+(expanded?'':' hidden')+'>'+(expanded?managerPanel:"")+'</div></div>';};
 const pastExpanded=!!S.showPastPartyEvents;
 const managing=S.managingEventId===e.id;
 const managerPanel=managing?'<section class="dc-panel dc-party-inline-panel"><header class="dc-head"><div><h3>'+esc(partyEventTitle(e))+'</h3><p class="dc-muted">'+date(e.event_date)+' · '+esc(statusLabel(e.status))+'</p></div>'+(manager()?'<div class="dc-actions"><span class="dc-war-stage dc-war-stage-'+esc(e.status||"draft")+'">'+esc(statusLabel(e.status))+'</span><button id="dc-edit-current-event" class="dc-btn" type="button">แก้ไขรายละเอียดอีเวนต์</button><button class="dc-btn danger" type="button" data-delete-party-event="'+esc(e.id)+'">ลบตี้</button></div>':'<span class="dc-muted">โหมดดูอย่างเดียว</span>')+'</header>'+(manager()?'<div class="dc-party-round-settings"><label class="dc-label">จำนวนรอบทั้งหมด<input id="dc-round-count" class="dc-field" type="number" min="1" max="12" value="'+desired+'"></label><button id="dc-set-round-count" class="dc-btn" type="button">กำหนดจำนวนรอบ</button><span class="dc-muted">มีรอบแล้ว '+S.rounds.length+' รอบ</span></div><div id="dc-party-workspace"></div>'+(roundConfigs?'<div class="dc-round-config-list">'+roundConfigs+'</div><button id="dc-save-new-rounds" class="dc-btn primary" type="button">บันทึกรอบที่เพิ่ม</button>':""):'')+'</section>':"";
 h.innerHTML='<section class="dc-panel"><header class="dc-head"><div><h3>จัดตี้ลงดัน</h3><p class="dc-muted">'+(manager()?'เลือกอีเวนต์ที่ต้องการ แล้วกดจัดการตี้เพื่อเปิดพื้นที่จัดสมาชิก':'เลือกอีเวนต์เพื่อดูตารางจัดตี้ (ดูได้อย่างเดียว)')+'</p></div></header><div class="dc-party-event-grid">'+(activeEvents.map(eventCard).join("")||'<p class="dc-empty">ไม่มีอีเวนต์ที่กำลังดำเนินการ</p>')+'</div>'+(pastEvents.length?'<div class="dc-past-events"><button type="button" class="dc-past-toggle" id="dc-toggle-past-events" aria-expanded="'+pastExpanded+'">'+(pastExpanded?'⌃ ซ่อนดันเจี้ยนที่จบไปแล้ว':'⌄ แสดงดันเจี้ยนที่จบไปแล้ว')+' · '+pastEvents.length+' อีเวนต์</button>'+(pastExpanded?'<div class="dc-party-event-grid dc-past-event-grid">'+pastEvents.map(eventCard).join("")+'</div>':"")+'</div>':"")+'</section><div class="dc-slot-picker" id="dc-pending-slot-picker" hidden><div class="dc-slot-picker-backdrop" data-pending-picker-close></div><section class="dc-slot-picker-dialog" role="dialog" aria-modal="true"><header><h3>เลือกสมาชิกลงตี้</h3><button type="button" class="dc-btn" data-pending-picker-close>ปิด</button></header><input id="dc-pending-slot-search" class="dc-field" type="search" placeholder="ค้นหาชื่อตัวละคร..."><div id="dc-pending-slot-list" class="dc-slot-picker-list"></div></section></div>';
  const pendingPicker=h.querySelector("#dc-pending-slot-picker"),pendingSearch=h.querySelector("#dc-pending-slot-search"),pendingList=h.querySelector("#dc-pending-slot-list");let pendingTarget=null;const closePendingPicker=()=>{if(pendingPicker)pendingPicker.hidden=true;pendingTarget=null;};const showPendingList=()=>{if(!pendingList)return;const q=String(pendingSearch?.value||"").toLowerCase().trim(),used=new Set(Object.values(S.roundSlots).flatMap(v=>Object.values(v||{}).filter(Boolean)));(S.pendingRounds||[]).forEach((r,i)=>Object.entries(r.slots||{}).forEach(([k,id])=>{if(id&&(!pendingTarget||pendingTarget.i!==i||pendingTarget.key!==k))used.add(id);}));const list=S.signups.filter(x=>x.event_id===S.event?.id&&x.status==="registered"&&(!q||String(x.character_name_snapshot||"").toLowerCase().includes(q)));pendingList.innerHTML=list.map(x=>'<button type="button" class="dc-slot-picker-member" data-pending-pick="'+x.id+'" '+(used.has(x.id)?'disabled':'')+'><img src="'+icon(x.game_class_snapshot)+'" alt=""><span>'+esc(x.character_name_snapshot)+'<small>'+esc(x.dps_text||"—")+'</small></span><em>'+(used.has(x.id)?"จัดลงตี้แล้ว":"ยังไม่จัด")+'</em></button>').join("")||'<p class="dc-empty">ไม่พบรายชื่อผู้ลงทะเบียน</p>';pendingList.querySelectorAll("[data-pending-pick]").forEach(b=>b.addEventListener("click",()=>{if(!pendingTarget)return;const target=S.pendingRounds[pendingTarget.i];if(!target)return;target.slots=target.slots||{};target.slots[pendingTarget.key]=b.dataset.pendingPick;closePendingPicker();render();}));};h.querySelectorAll("[data-dc-pending-slot]").forEach(b=>b.addEventListener("click",()=>{const [i,key]=b.dataset.dcPendingSlot.split("|");pendingTarget={i:Number(i),key};pendingSearch.value="";showPendingList();pendingPicker.hidden=false;pendingSearch.focus();}));pendingSearch?.addEventListener("input",showPendingList);pendingPicker?.querySelectorAll("[data-pending-picker-close]").forEach(b=>b.addEventListener("click",closePendingPicker));
  h.querySelectorAll("[data-toggle-party-details]").forEach(b=>b.addEventListener("click",async()=>{const id=b.dataset.togglePartyDetails;if(S.managingEventId===id){S.managingEventId=null;render();return;}S.event=S.events.find(x=>x.id===id)||null;S.managingEventId=id;S.round=null;S.loadedRound=null;S.roundSlots={};S.pendingRounds=[];await load();}));
 h.querySelectorAll("[data-delete-party-event]").forEach(b=>b.addEventListener("click",async()=>{const id=b.dataset.deletePartyEvent,ev=S.events.find(x=>x.id===id);if(!ev)return;const ok=confirm("ยืนยันลบตี้ดันเจี้ยน "+partyEventTitle(ev)+" หรือไม่?\\n\\nระบบจะลบกิจกรรมนี้ รวมถึงรายชื่อลงทะเบียน รอบ และข้อมูลจัดตี้ทั้งหมดออกจากเว็บไซต์ การลบนี้ไม่สามารถย้อนกลับได้");if(!ok)return;b.disabled=true;try{const q=await db().from("dungeon_events").delete().eq("id",id);if(q.error)throw q.error;if(S.managingEventId===id)S.managingEventId=null;if(S.event?.id===id)S.event=null;S.rounds=[];S.roundSlots={};S.loadedRound=null;await load();msg("ลบตี้ดันเจี้ยนและข้อมูลที่เกี่ยวข้องเรียบร้อยแล้ว");}catch(err){b.disabled=false;msg("ลบตี้ไม่สำเร็จ: "+err.message,true);}}));
 $("dc-toggle-past-events")?.addEventListener("click",()=>{S.showPastPartyEvents=!S.showPastPartyEvents;render();});
 $("dc-edit-current-event")?.addEventListener("click",()=>{S.editor=S.event;S.editorIsNew=false;S.tab="signup";render();});
 $("dc-set-round-count")?.addEventListener("click",async()=>{
 const count=Number($("dc-round-count")?.value);
 if(!Number.isInteger(count)||count<1||count>12){msg("จำนวนรอบต้องอยู่ระหว่าง 1–12 รอบ",true);return;}
 if(count<S.rounds.length){
 const removing=S.rounds.filter(x=>Number(x.round_number)>count);
 if(removing.some(x=>x.published_at)){msg("ไม่สามารถลดจำนวนรอบได้ เพราะมีรอบที่ประกาศ Discord ไปแล้ว",true);return;}
 if(!confirm("ยืนยันลดเหลือ "+count+" รอบหรือไม่? รอบที่ "+removing.map(x=>x.round_number).join(", ")+" และข้อมูลจัดตี้ในรอบเหล่านั้นจะถูกลบ"))return;
 try{const del=await db().from("dungeon_rounds").delete().in("id",removing.map(x=>x.id));if(del.error)throw del.error;S.rounds=S.rounds.filter(x=>Number(x.round_number)<=count);S.roundSlots={};S.loadedRound=null;}catch(err){msg("ลดจำนวนรอบไม่สำเร็จ: "+err.message,true);return;}
 }
 S.pendingRounds=Array.from({length:Math.max(0,count-S.rounds.length)},()=>({start_time:"",team_preset:"one_tank",slots:{}}));
 render();
 });
  h.querySelectorAll("[data-pending-time]").forEach(x=>x.addEventListener("change",()=>{const i=Number(x.dataset.pendingTime);S.pendingRounds[i].start_time=x.value;}));
  
 $("dc-save-new-rounds")?.addEventListener("click",async()=>{
 if(!S.pendingRounds.length)return;
 const pendingSnapshot=S.pendingRounds.map(x=>({...x,slots:{...(x.slots||{})}}));const rows=pendingSnapshot.map((x,i)=>({event_id:e.id,round_number:Math.max(0,...S.rounds.map(r=>Number(r.round_number)))+i+1,start_time:parseDungeonTime(readTimePicker(h,"pending",i)||x.start_time),team_preset:x.team_preset}));
 if(rows.some(x=>!x.start_time)){msg("กรุณากรอกเวลาเริ่มรอบให้ถูกต้องและครบทุกช่อง",true);return;}
 try{const q=await db().from("dungeon_rounds").insert(rows).select("*");if(q.error)throw q.error;if(!q.data||q.data.length!==pendingSnapshot.length)throw new Error("บันทึกรอบไม่ครบ กรุณาตรวจสอบแล้วลองอีกครั้ง");q.data.forEach(round=>{const i=rows.findIndex(row=>Number(row.round_number)===Number(round.round_number));S.roundSlots[round.id]={...(pendingSnapshot[i]?.slots||{})};});S.rounds=[...S.rounds,...q.data].sort((a,b)=>Number(a.round_number)-Number(b.round_number));S.pendingRounds=[];S.loadedRound="all:"+e.id;render();msg("เพิ่มรอบใหม่ "+rows.length+" รอบเรียบร้อยแล้ว สามารถจัดสมาชิกต่อและกดบันทึกตี้ได้");}catch(err){msg("เพิ่มรอบไม่สำเร็จ: "+err.message,true);}
 });
 if(managing){
 const workspace=h.querySelector("#dc-party-workspace");
 watchPartyRealtime(e.id,workspace);
 if(S.loadedRound!=="all:"+e.id){workspace.innerHTML='<section class="dc-panel dc-empty">กำลังโหลดข้อมูลทุกรอบ...</section>';loadAllRoundSlots().then(()=>render()).catch(err=>msg("โหลดข้อมูลจัดตี้ไม่สำเร็จ: "+err.message,true));}
 else if(manager())renderAllPartyRounds(workspace);
 else renderPartyRoundsReadOnly(workspace);
 }
}
function renderPartyRoundsReadOnly(h){
 const active=S.signups.filter(x=>x.event_id===S.event.id&&x.status==="registered").sort((a,b)=>Number(a.queue_position)-Number(b.queue_position));
 const assignments=new Map();
 Object.entries(S.roundSlots).forEach(([roundId,slots])=>Object.entries(slots||{}).forEach(([key,id])=>{if(id){const [partyNumber]=key.split(":");assignments.set(id,{roundId,partyNumber:Number(partyNumber)});}}));
 const filtered=active.filter(x=>(S.poolClass==="all"||x.game_class_snapshot===S.poolClass)&&(!S.poolSearch||String(x.character_name_snapshot||"").toLowerCase().includes(S.poolSearch.toLowerCase())));
 const counts={all:active.length};active.forEach(x=>{counts[x.game_class_snapshot]=(counts[x.game_class_snapshot]||0)+1;});
 const filters='<button class="dc-class-filter '+(S.poolClass==="all"?"active":"")+'" data-pool-class="all" type="button">ALL <span>'+active.length+'</span></button>'+Object.keys(C).map(k=>'<button class="dc-class-filter '+(S.poolClass===k?"active":"")+'" data-pool-class="'+esc(k)+'" type="button"><img src="'+icon(k)+'" alt=""><span>'+Number(counts[k]||0)+'</span></button>').join("");
 const roster=filtered.map(x=>{const a=assignments.get(x.id),r=a&&S.rounds.find(v=>v.id===a.roundId);return '<div class="dc-assignment-member-pill '+(a?'is-assigned':'')+'" style="--cc:'+((C[x.game_class_snapshot]||["#888"])[0])+'"><img src="'+icon(x.game_class_snapshot)+'" alt=""><span>'+esc(x.character_name_snapshot)+'</span><small>'+(a?'รอบ '+String(r?.round_number||"—")+' (P'+a.partyNumber+')':"ยังไม่จัด")+'</small></div>';}).join("")||'<p class="dc-empty">ไม่พบสมาชิกที่ตรงกับตัวกรอง</p>';
 const roundsHtml=S.rounds.map(r=>{const slots=S.roundSlots[r.id]||{},assigned=Object.values(slots).filter(Boolean);const party=p=>'<section class="dc-party-admin-card"><h3>PARTY '+p+' · '+Object.entries(slots).filter(([k,v])=>k.startsWith(p+":")&&v).length+'/6</h3>'+Array.from({length:6},(_,i)=>{const id=slots[p+":"+(i+1)]||"",x=active.find(v=>v.id===id);return '<div class="dc-drop-slot '+(x?'is-filled':'')+'" style="--cc:'+((C[x?.game_class_snapshot]||["#888"])[0])+'">'+(x?'<img src="'+icon(x.game_class_snapshot)+'" alt=""><span class="dc-drop-slot-identity"><strong>'+esc(x.character_name_snapshot)+'</strong><small>'+esc(x.dps_text||"—")+'</small></span>':'<span class="dc-slot-empty">ว่าง</span>')+'</div>';}).join("")+'</section>';
 return '<section class="dc-round-board"><header class="dc-round-board-head"><div class="dc-round-board-summary"><h3>รอบ '+r.round_number+'</h3><span class="dc-muted">'+String(r.start_time||"").slice(0,5)+' น. · '+assigned.length+'/12 คน</span></div></header><div class="dc-party-grid">'+party(1)+party(2)+'</div></section>';}).join("");
 h.innerHTML='<div class="dc-party-admin dc-party-admin-stacked" style="display:flex!important;flex-direction:column!important;align-items:stretch!important;gap:14px!important"><section class="dc-party-roster-panel" style="order:0!important;width:100%!important;flex:0 0 auto!important"><div class="dc-party-roster-heading"><div><strong>รายชื่อผู้ลงทะเบียนทั้งหมด · '+active.length+' คน</strong><span>โหมดดูอย่างเดียว · ข้อมูลจัดตี้จะแสดงเหมือนหน้าฝ่ายจัดการ</span></div><div class="dc-party-counts"><span class="dc-party-count-chip">TOTAL <b>'+active.length+'</b></span><span class="dc-party-count-chip is-unassigned">ยังไม่จัด <b>'+(active.length-assignments.size)+'</b></span></div></div><div class="dc-party-search-row"><label class="dc-party-search"><span>⌕</span><input id="dc-pool-search" type="search" placeholder="ค้นหาชื่อตัวละคร..." value="'+esc(S.poolSearch)+'"></label></div><div class="dc-party-class-row"><span class="dc-filter-caption">FILTER BY CLASS</span>'+filters+'</div><div class="dc-assignment-member-results">'+roster+'</div></section><div class="dc-round-boards" style="order:1!important;width:100%!important;flex:0 0 auto!important">'+(roundsHtml||'<section class="dc-panel dc-empty">ยังไม่มีรอบที่บันทึกไว้</section>')+'</div></div>';
 $("dc-pool-search")?.addEventListener("input",ev=>{const pos=ev.target.selectionStart;S.poolSearch=ev.target.value;renderPartyRoundsReadOnly(h);const next=$("dc-pool-search");next?.focus();next?.setSelectionRange(pos,pos);});
 h.querySelectorAll("[data-pool-class]").forEach(b=>b.addEventListener("click",()=>{S.poolClass=b.dataset.poolClass;renderPartyRoundsReadOnly(h);}));
}
async function loadAllRoundSlots(){
const ids=S.rounds.map(r=>r.id);
S.roundSlots={};
if(ids.length){
const q=await db().from("dungeon_party_members").select("*").in("round_id",ids).order("round_id").order("party_number").order("position");
if(q.error)throw q.error;
(q.data||[]).forEach(x=>{if(!S.roundSlots[x.round_id])S.roundSlots[x.round_id]={};S.roundSlots[x.round_id][x.party_number+":"+x.position]=x.signup_id;});
}
S.loadedRound="all:"+S.event.id;
}
async function saveRoundSettings(roundId,timeValue){
const time=parseDungeonTime(timeValue);
if(!time){msg("กรุณากรอกเวลาเริ่มรอบให้ถูกต้อง",true);return false;}
const q=await db().from("dungeon_rounds").update({start_time:time,published_at:null,discord_mention_message_id:null}).eq("id",roundId);
if(q.error)throw q.error;
return true;
}
if(!document.getElementById("dc-slot-picker-style")){const st=document.createElement("style");st.id="dc-slot-picker-style";st.textContent='.dc-drop-slot{cursor:pointer;width:100%;text-align:left}.dc-drop-slot:not(.is-filled){border:1px dashed rgba(220,65,80,.65)}.dc-slot-picker[hidden]{display:none!important}.dc-slot-picker{position:fixed;inset:0;z-index:99999;display:grid;place-items:center;padding:16px;background:rgba(0,0,0,.72)}.dc-slot-picker-dialog{width:min(540px,100%);max-height:80vh;display:flex;flex-direction:column;gap:12px;padding:18px;background:#151515;border:1px solid #87313d;border-radius:12px}.dc-slot-picker-dialog header{display:flex;justify-content:space-between;align-items:center}.dc-slot-picker-list{overflow:auto;display:flex;flex-direction:column;gap:6px}.dc-slot-picker-member{display:flex;align-items:center;gap:10px;padding:10px;background:#222;color:#fff;border:1px solid #444;border-radius:8px;text-align:left}.dc-slot-picker-member img{width:28px;height:28px}.dc-slot-picker-member span{display:flex;flex:1;flex-direction:column}.dc-slot-picker-member small,.dc-slot-picker-member em{color:#aaa;font-size:12px}.dc-slot-picker-member em{font-style:normal}.dc-slot-picker-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.dc-slot-picker-footer .dc-muted{font-size:12px}.dc-slot-picker-footer .danger{border-color:#a33b49;color:#ff9ba6}.dc-slot-picker-footer [data-slot-picker-remove][hidden]{display:none!important}.dc-slot-picker-footer [data-slot-picker-remove]:not([hidden]){display:inline-flex!important;visibility:visible!important;opacity:1!important}';document.head.appendChild(st);}function renderAllPartyRounds(h){
const active=S.signups.filter(x=>x.event_id===S.event.id&&x.status==="registered").sort((a,b)=>Number(a.queue_position)-Number(b.queue_position));
const slotsFor=id=>S.roundSlots[id]||(S.roundSlots[id]={});
const assignments=new Map();
Object.entries(S.roundSlots).forEach(([roundId,slots])=>Object.entries(slots||{}).forEach(([key,signupId])=>{if(signupId){const [partyNumber]=key.split(":");assignments.set(signupId,{roundId,partyNumber:Number(partyNumber)});}}));
const allAssigned=new Set(assignments.keys());
const filtered=active.filter(x=>(S.poolClass==="all"||x.game_class_snapshot===S.poolClass)&&(!S.poolSearch||String(x.character_name_snapshot||"").toLowerCase().includes(S.poolSearch.toLowerCase())));
const classCounts={all:active.length};
active.forEach(x=>{const k=x.game_class_snapshot;classCounts[k]=(classCounts[k]||0)+1;});
const classFilters='<button class="dc-class-filter '+(S.poolClass==="all"?"active":"")+'" data-pool-class="all" type="button">ALL <span>'+active.length+'</span></button>'+Object.keys(C).map(k=>'<button class="dc-class-filter '+(S.poolClass===k?"active":"")+'" data-pool-class="'+esc(k)+'" title="'+esc(k)+'" type="button"><img src="'+icon(k)+'" alt=""><span>'+Number(classCounts[k]||0)+'</span></button>').join("");
const pool=filtered.map(x=>{
const assigned=assignments.get(x.id);
const round=assigned?S.rounds.find(r=>r.id===assigned.roundId):null;
const status=assigned?'รอบ '+String(round?.round_number||"—")+' (P'+assigned.partyNumber+')':"ยังไม่จัด";
return '<button class="dc-assignment-member-pill '+(assigned?'is-assigned':'')+' '+(S.selectedSignupId===x.id?"is-selected":"")+'" type="button" draggable="'+(!assigned)+'" '+(assigned?'disabled':'')+' style="--cc:'+((C[x.game_class_snapshot]||["#888"])[0])+'" '+(assigned?'':'data-dc-pool-member="'+x.id+'"')+'><img src="'+icon(x.game_class_snapshot)+'" alt=""><span>'+esc(x.character_name_snapshot)+'</span><small>'+status+'</small></button>';
}).join("")||'<p class="dc-empty">ไม่พบสมาชิกที่ตรงกับตัวกรอง</p>';
function slot(r,p,n){
const slots=slotsFor(r.id),key=p+":"+n,id=slots[key]||"",s=active.find(x=>x.id===id);
return '<div class="dc-slot-wrap"><button type="button" draggable="'+!!s+'" class="dc-drop-slot '+(s?'is-filled':'')+'" style="--cc:'+((C[s?.game_class_snapshot]||["#888"])[0])+'" data-dc-drop-slot="'+r.id+'|'+key+'"'+(s?' data-dc-assigned-member="'+s.id+'" data-source-round="'+r.id+'" data-source-slot="'+key+'"':'')+'>'+(s?'<img src="'+icon(s.game_class_snapshot)+'" alt=""><span class="dc-drop-slot-identity"><strong>'+esc(s.character_name_snapshot)+'</strong><small>'+esc(s.dps_text||"—")+'</small></span>':'<span class="dc-slot-empty">＋ เลือกสมาชิก</span>')+'</button>'+(s?'<button type="button" class="dc-slot-remove" data-clear-slot="'+r.id+'|'+key+'" aria-label="นำ '+esc(s.character_name_snapshot)+' ออกจากตี้" title="นำสมาชิกออกจากตี้">×</button>':'')+'</div>';
}
function partyCard(r,p){
const slots=slotsFor(r.id);
return '<section class="dc-party-admin-card"><h3>PARTY '+p+' · '+Object.entries(slots).filter(([k,v])=>k.startsWith(p+":")&&v).length+'/6</h3>'+Array.from({length:6},(_,i)=>slot(r,p,i+1)).join("")+'</section>';
}
const roundsHtml=S.rounds.map(r=>{
const slots=slotsFor(r.id),assigned=Object.values(slots).filter(Boolean),published=!!r.published_at;
return '<section class="dc-round-board" data-round-board="'+r.id+'"><header class="dc-round-board-head"><div class="dc-round-board-summary"><h3>รอบ '+String(r.round_number)+'</h3><span class="dc-muted">'+String(r.start_time).slice(0,5)+' น. · '+assigned.length+'/12 คน</span></div><div class="dc-round-board-controls"><label class="dc-label"><span>เวลาเริ่มรอบ</span>'+timePicker("round",r.id,r.start_time)+'</label></div><div class="dc-round-board-actions"><button class="dc-btn primary" type="button" data-save-round="'+r.id+'">บันทึกตี้</button><button class="dc-btn" type="button" data-publish-round="'+r.id+'" '+(published?'disabled':'')+'>ประกาศ Discord</button></div></header><div class="dc-party-grid">'+partyCard(r,1)+partyCard(r,2)+'</div></section>';}).join("");
h.innerHTML='<div class="dc-party-admin dc-party-admin-stacked"><section class="dc-party-roster-panel"><div class="dc-party-roster-heading"><div><strong>รายชื่อผู้ลงทะเบียนทั้งหมด · '+active.length+' คน</strong><span>สมาชิกที่จัดตี้แล้วจะแสดงสถานะไว้ในรายชื่อด้านบน</span></div><div class="dc-party-counts"><span class="dc-party-count-chip">TOTAL <b>'+active.length+'</b></span><span class="dc-party-count-chip is-unassigned">ยังไม่จัด <b>'+(active.length-allAssigned.size)+'</b></span></div></div><div class="dc-party-search-row"><label class="dc-party-search"><span>⌕</span><input id="dc-pool-search" type="search" placeholder="ค้นหาชื่อตัวละคร..." value="'+esc(S.poolSearch)+'"></label></div><div class="dc-party-class-row"><span class="dc-filter-caption">FILTER BY CLASS</span>'+classFilters+'</div><div class="dc-assignment-member-results" id="dc-pool-list">'+pool+'</div><div class="dc-pool-drop-hint" id="dc-pool-drop">ลากสมาชิกจากตี้มาวางที่นี่เพื่อนำออกจากตี้</div></section><div class="dc-round-boards">'+(roundsHtml||((S.pendingRounds||[]).length?"":'<section class="dc-panel dc-empty">ยังไม่มีรอบ กรุณากำหนดจำนวนรอบด้านบน</section>'))+'</div></div>'+'<div class="dc-slot-picker" id="dc-slot-picker" hidden><div class="dc-slot-picker-backdrop" data-slot-picker-close></div><section class="dc-slot-picker-dialog" role="dialog" aria-modal="true"><header><h3>เลือกสมาชิกลงตี้</h3><button type="button" class="dc-btn" data-slot-picker-close>ปิด</button></header><input id="dc-slot-picker-search" class="dc-field" type="search" placeholder="ค้นหาชื่อตัวละคร..."><div id="dc-slot-picker-list" class="dc-slot-picker-list"></div><footer class="dc-slot-picker-footer"><button type="button" class="dc-btn danger" data-slot-picker-remove hidden>นำสมาชิกออกจากตี้</button><span class="dc-muted">การเปลี่ยนแปลงจะมีผลเมื่อกดบันทึกตี้</span></footer></section></div>';
$("dc-pool-search")?.addEventListener("input",ev=>{const pos=ev.target.selectionStart;S.poolSearch=ev.target.value;renderAllPartyRounds(h);const next=$("dc-pool-search");next?.focus();next?.setSelectionRange(pos,pos);});
h.querySelectorAll("[data-pool-class]").forEach(b=>b.addEventListener("click",()=>{S.poolClass=b.dataset.poolClass;renderAllPartyRounds(h);}));

h.querySelectorAll("[data-dc-pool-member]").forEach(b=>{
b.addEventListener("click",()=>{if(S.suppressNextPoolClick){S.suppressNextPoolClick=false;return;}S.selectedSignupId=S.selectedSignupId===b.dataset.dcPoolMember?null:b.dataset.dcPoolMember;renderAllPartyRounds(h);});

});

const picker=h.querySelector("#dc-slot-picker"),pickerList=h.querySelector("#dc-slot-picker-list"),pickerSearch=h.querySelector("#dc-slot-picker-search"),pickerRemove=h.querySelector("[data-slot-picker-remove]");let pickerTarget=null;
function closePicker(){if(picker)picker.hidden=true;pickerTarget=null;}
function showPickerList(){const q=String(pickerSearch?.value||"").toLowerCase().trim(),used=new Map();Object.entries(S.roundSlots).forEach(([rid,slots])=>Object.entries(slots||{}).forEach(([key,id])=>{if(id)used.set(id,{rid,key});}));const list=active.filter(x=>!q||String(x.character_name_snapshot||"").toLowerCase().includes(q));pickerList.innerHTML=list.map(x=>{const w=used.get(x.id),rr=w&&S.rounds.find(z=>z.id===w.rid);return '<button type="button" class="dc-slot-picker-member" data-pick-id="'+x.id+'"><img src="'+icon(x.game_class_snapshot)+'" alt=""><span>'+esc(x.character_name_snapshot)+'<small>'+esc(x.dps_text||"—")+'</small></span><em>'+(w?'อยู่รอบ '+String(rr?.round_number||"—")+' · P'+w.key.split(":")[0]:'ยังไม่จัด')+'</em></button>';}).join("")||'<p class="dc-empty">ไม่พบรายชื่อ</p>';if(pickerRemove){const current=pickerTarget?slotsFor(pickerTarget.rid)[pickerTarget.key]:"";pickerRemove.hidden=!current;pickerRemove.style.display=current?"inline-flex":"none";pickerRemove.disabled=!current;}pickerList.querySelectorAll("[data-pick-id]").forEach(btn=>btn.addEventListener("click",()=>{const id=btn.dataset.pickId;if(!pickerTarget)return;Object.values(S.roundSlots).forEach(slots=>Object.keys(slots||{}).forEach(k=>{if(slots[k]===id)delete slots[k];}));slotsFor(pickerTarget.rid)[pickerTarget.key]=id;closePicker();renderAllPartyRounds(h);}));}

if(h.__dcSlotClickHandler)h.removeEventListener("click",h.__dcSlotClickHandler,true);
h.__dcSlotClickHandler=ev=>{const b=ev.target.closest("[data-dc-drop-slot]");if(!b||!h.contains(b))return;ev.preventDefault();ev.stopPropagation();const [rid,key]=b.dataset.dcDropSlot.split("|");if(S.selectedSignupId&&!slotsFor(rid)[key]){slotsFor(rid)[key]=S.selectedSignupId;S.selectedSignupId=null;renderAllPartyRounds(h);return;}pickerTarget={rid,key};if(!picker||!pickerSearch||!pickerList){msg("เปิดหน้าต่างเลือกสมาชิกไม่สำเร็จ กรุณารีเฟรชหน้าเว็บ",true);return;}pickerSearch.value="";showPickerList();picker.hidden=false;pickerSearch.focus();};
h.addEventListener("click",h.__dcSlotClickHandler,true);
h.addEventListener("click",ev=>{const clear=ev.target.closest("[data-clear-slot]");if(!clear||!h.contains(clear))return;ev.preventDefault();ev.stopPropagation();const [rid,key]=clear.dataset.clearSlot.split("|");if(!slotsFor(rid)[key])return;delete slotsFor(rid)[key];S.selectedSignupId=null;renderAllPartyRounds(h);},true);
pickerSearch.addEventListener("input",showPickerList);picker.querySelectorAll("[data-slot-picker-close]").forEach(b=>b.addEventListener("click",closePicker));pickerRemove?.addEventListener("click",ev=>{ev.preventDefault();ev.stopPropagation();if(!pickerTarget)return;const current=slotsFor(pickerTarget.rid)[pickerTarget.key];if(!current)return;if(!confirm("ยืนยันนำสมาชิกออกจากตี้? สมาชิกจะกลับไปอยู่ในรายชื่อที่ยังไม่จัด"))return;delete slotsFor(pickerTarget.rid)[pickerTarget.key];closePicker();renderAllPartyRounds(h);});

  if(h.__dcNativeDragCleanup)h.__dcNativeDragCleanup();
  let nativeDrag=null,dragOverTarget=null;
  const clearNativeDrag=()=>{
    if(dragOverTarget){dragOverTarget.classList.remove("is-over","is-drop-active");dragOverTarget=null;}
    h.querySelectorAll(".is-pointer-dragging").forEach(x=>x.classList.remove("is-pointer-dragging"));
    nativeDrag=null;S.dragPayload=null;
  };
  const onNativeDragStart=ev=>{
    const target=ev.target instanceof Element?ev.target:ev.target?.parentElement;
    const source=target?.closest("[data-dc-pool-member],[data-dc-assigned-member]");
    if(!source||!h.contains(source)||source.disabled){ev.preventDefault();return;}
    const signupId=source.dataset.dcPoolMember||source.dataset.dcAssignedMember;
    if(!signupId){ev.preventDefault();return;}
    nativeDrag={signupId,sourceRound:source.dataset.sourceRound||null,sourceSlot:source.dataset.sourceSlot||null};
    S.dragPayload=nativeDrag;
    source.classList.add("is-pointer-dragging");
    if(ev.dataTransfer){ev.dataTransfer.effectAllowed="move";ev.dataTransfer.setData("text/plain",signupId);}
  };
  const onNativeDragOver=ev=>{
    if(!nativeDrag)return;
    const target=ev.target instanceof Element?ev.target:ev.target?.parentElement;
    const slot=target?.closest("[data-dc-drop-slot]");
    const pool=target?.closest("#dc-pool-list,#dc-pool-drop");
    if(slot||(nativeDrag.sourceRound&&pool)){
      ev.preventDefault();
      if(ev.dataTransfer)ev.dataTransfer.dropEffect="move";
      const next=slot||pool;
      if(dragOverTarget!==next){if(dragOverTarget)dragOverTarget.classList.remove("is-over","is-drop-active");dragOverTarget=next;dragOverTarget.classList.add(slot?"is-over":"is-drop-active");}
    }
  };
  const onNativeDrop=ev=>{
    if(!nativeDrag)return;
    const target=ev.target instanceof Element?ev.target:ev.target?.parentElement;
    const slot=target?.closest("[data-dc-drop-slot]");
    const pool=target?.closest("#dc-pool-list,#dc-pool-drop");
    if(slot&&h.contains(slot)){
      ev.preventDefault();
      const [rid,key]=slot.dataset.dcDropSlot.split("|");
      const dest=slotsFor(rid),previous=dest[key]||"";
      if(nativeDrag.sourceRound){
        if(!(nativeDrag.sourceRound===rid&&nativeDrag.sourceSlot===key)){
          dest[key]=nativeDrag.signupId;
          const source=slotsFor(nativeDrag.sourceRound);
          if(previous)source[nativeDrag.sourceSlot]=previous;
          else delete source[nativeDrag.sourceSlot];
        }
      }else if(!previous){dest[key]=nativeDrag.signupId;}
      clearNativeDrag();renderAllPartyRounds(h);return;
    }
    if(pool&&h.contains(pool)&&nativeDrag.sourceRound){
      ev.preventDefault();
      delete slotsFor(nativeDrag.sourceRound)[nativeDrag.sourceSlot];
      clearNativeDrag();renderAllPartyRounds(h);return;
    }
  };
  const onNativeDragEnd=()=>clearNativeDrag();
  h.addEventListener("dragstart",onNativeDragStart);
  h.addEventListener("dragover",onNativeDragOver);
  h.addEventListener("drop",onNativeDrop);
  h.addEventListener("dragend",onNativeDragEnd);
  h.__dcNativeDragCleanup=()=>{
    h.removeEventListener("dragstart",onNativeDragStart);
    h.removeEventListener("dragover",onNativeDragOver);
    h.removeEventListener("drop",onNativeDrop);
    h.removeEventListener("dragend",onNativeDragEnd);
    clearNativeDrag();
  };

h.querySelectorAll("[data-save-round]").forEach(b=>b.addEventListener("click",async()=>{
const id=b.dataset.saveRound,slots=slotsFor(id),picks=Object.entries(slots).filter(([,v])=>v),r=S.rounds.find(x=>x.id===id),timeValue=readTimePicker(h,"round",id);
if(picks.length>12||new Set(picks.map(([,v])=>v)).size!==picks.length){msg("จำนวนสมาชิกเกินกำหนดหรือมีรายชื่อซ้ำ",true);return;}
const rows=picks.map(([key,signup_id])=>{const [party_number,position]=key.split(":").map(Number);return{party_number,position,signup_id};});
for(const p of [1,2]){
const members=rows.filter(x=>x.party_number===p).map(x=>active.find(a=>a.id===x.signup_id)).filter(Boolean);
const tanks=members.filter(x=>x.game_class_snapshot==="Ironclad").length;
const sylphs=members.filter(x=>x.game_class_snapshot==="Sylph").length;
const dps=members.filter(x=>!["Ironclad","Sylph"].includes(x.game_class_snapshot)).length;
const expectedTanks=r.team_preset==="two_tank"?1:(p===1?1:0);
if(members.length>6||tanks>expectedTanks||sylphs>1||dps>5-expectedTanks||(members.length===6&&(tanks!==expectedTanks||sylphs!==1||dps!==5-expectedTanks))){msg("องค์ประกอบ PARTY "+p+" ไม่ถูกต้อง · ตี้ที่ยังไม่ครบสามารถบันทึกไว้ก่อนได้ แต่ตี้ที่ครบ 6 คนต้องมี Tank/Sylph/DPS ตามรูปแบบ",true);return;}
}
try{const parsed=parseDungeonTime(timeValue);if(!parsed){msg("กรุณากรอกเวลาเริ่มรอบให้ถูกต้อง",true);return;}await saveRoundSettings(id,timeValue);r.start_time=parsed;r.published_at=null;const q=await db().rpc("save_dungeon_party_assignments",{p_round_id:id,p_assignments:rows});if(q.error)throw q.error;if(!q.data?.success)throw new Error(q.data?.message||"บันทึกไม่สำเร็จ");msg("บันทึกการจัดตี้และเวลาเรียบร้อยแล้ว");await loadAllRoundSlots();renderAllPartyRounds(h);}catch(err){msg("บันทึกการจัดตี้ไม่สำเร็จ: "+err.message,true);}
}));
h.querySelectorAll("[data-publish-round]").forEach(b=>b.addEventListener("click",async()=>{const id=b.dataset.publishRound;try{const q=await db().functions.invoke("dungeon-discord-publish",{body:{action:"publish_round",round_id:id}});if(q.error)throw q.error;if(!q.data?.success)throw new Error(q.data?.message||"ประกาศไม่สำเร็จ");msg("ประกาศรอบลงดันใน Discord เรียบร้อยแล้ว");await load();}catch(err){msg("ประกาศ Discord ไม่สำเร็จ: "+err.message,true);}}));
}
function history(h){
const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Bangkok"});
const past=S.events.filter(x=>["closed","published","cancelled"].includes(x.status)||String(x.event_date||"").slice(0,10)<today);
h.innerHTML='<section class="dc-panel"><h3>ประวัติการลงดันเจี้ยน</h3>'+(past.map(x=>'<article class="dc-event"><div><strong>'+esc(x.dungeon_name)+'</strong><small>'+date(x.event_date)+' · '+esc(x.status==="open"?"กิจกรรมที่ผ่านมา":statusLabel(x.status))+'</small></div><button class="dc-btn" data-hist="'+x.id+'">ดูรายละเอียด</button></article>').join("")||'<p class="dc-empty">ยังไม่มีประวัติ</p>')+'</section>';
h.querySelectorAll("[data-hist]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.hist);S.round=null;S.loadedRound=null;S.tab="signup";load();}));
}
function start(){ensure();if(!$("page-dungeon-center")?.classList.contains("hidden"))void load();}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
window.dungeonCenterLoad=load;
})();