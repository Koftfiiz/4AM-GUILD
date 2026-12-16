(() => {
"use strict";
const $=id=>document.getElementById(id), esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const C={Ironclad:["#e9c84a","Tank"],Bloodstrom:["#e34b55","DPS"],Celestune:["#5b9bff","DPS"],Numina:["#c17bff","DPS"],Sylph:["#f3a7d9","Sylph"],Nightwaker:["#83cfff","DPS"],Dragonsvelte:["#72cf87","DPS"],Mystech:["#e8dc82","DPS"]};
const icon=c=>"/assets/class-icon/"+encodeURIComponent(c)+".png";
const S={events:[],event:null,rounds:[],signups:[],publicRoster:[],round:null,slots:{},loadedRound:null,tab:"overview",myAssignments:[],bound:false};
const db=()=>window.supabaseClient;
const manager=()=>{const m=window.currentMember||{};return !!window.currentUser&&m.active===true&&m.membership_status==="active"&&["developer","leader","management"].includes(String(m.role||"").toLowerCase())&&!(window.isRolePreviewActive&&window.isRolePreviewActive());};
const msg=(s,bad)=>{const n=$("dungeon-status");if(n){n.textContent=s;n.className="dc-status"+(bad?" bad":"");}};
const date=s=>s?String(s).slice(8,10)+"/"+String(s).slice(5,7)+"/"+String(s).slice(0,4):"—";
const statusLabel=v=>({open:"เปิดรับสมัคร",closed:"ปิดรับสมัคร",published:"ประกาศผลแล้ว",draft:"รอเปิดรับสมัคร",cancelled:"ยกเลิก"}[v]||v||"-");
function styles(){if($("dc-style"))return;const x=document.createElement("style");x.id="dc-style";x.textContent="#page-dungeon-center{color:var(--text)}.dc-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}.dc-head h2{margin:5px 0;color:#fff}.dc-muted{color:#b9a6aa;font-size:15px}.dc-panel{padding:18px;margin:14px 0;border:1px solid #d9364844;border-radius:10px;background:linear-gradient(145deg,#170d11,#090809)}.dc-tabs,.dc-actions{display:flex;gap:8px;flex-wrap:wrap}.dc-tabs{padding:8px;margin:18px 0;border:1px solid #d9364844;border-radius:9px;background:#0c080a}.dc-tabs button,.dc-btn{min-height:39px;padding:8px 13px;border:1px solid #ffffff24;border-radius:6px;background:#ffffff08;color:#fff;font:600 15px inherit;cursor:pointer}.dc-tabs button.active,.dc-btn.primary{border-color:#e54858;background:#8f1e2b;color:#fff}.dc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.dc-stat{padding:14px;border:1px solid #ffffff18;border-radius:8px}.dc-stat span{display:block;color:#b9a6aa;font-size:15px}.dc-stat strong{display:block;color:#fff;font-size:24px}.dc-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.dc-field{width:100%;min-width:0;min-height:42px;padding:9px;border:1px solid #ffffff25;border-radius:6px;background:#100d0f;color:#fff;font:15px inherit}.dc-label{display:grid;gap:6px;color:#ddd;font-size:15px}.dc-event{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px;margin:8px 0;border:1px solid #ffffff18;border-radius:8px}.dc-event strong{color:#fff}.dc-event small{display:block;color:#b9a6aa;margin-top:4px;font-size:14px}.dc-round small{font-size:14px}.dc-rounds{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px}.dc-round{padding:12px;border:1px solid #ffffff20;border-radius:8px;background:#ffffff08;color:#fff;text-align:left;cursor:pointer}.dc-round.active{border-color:#e54858;background:#d936481c}.dc-round small{display:block;color:#b9a6aa;margin-top:4px}.dc-table{width:100%;border-collapse:collapse;min-width:600px}.dc-table th,.dc-table td{padding:9px;border-bottom:1px solid #ffffff16;text-align:left;font-size:15px}.dc-table th{color:#ff8793}.dc-scroll{overflow:auto}.dc-class{display:inline-flex;align-items:center;gap:6px;color:var(--cc);font-weight:800}.dc-class img{width:24px;height:24px;object-fit:contain}.dc-parties{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.dc-party{padding:12px;border:1px solid #ffffff1c;border-radius:8px}.dc-party h3{color:#fff}.dc-slot{display:flex;align-items:center;gap:8px;margin:7px 0;padding:7px;border:1px solid color-mix(in srgb,var(--cc) 40%,transparent);border-radius:7px;background:color-mix(in srgb,var(--cc) 8%,transparent)}.dc-slot img{width:25px;height:25px}.dc-slot select{width:100%;min-width:0;padding:7px;background:#100d0f;color:#fff;border:1px solid #ffffff25;border-radius:5px}.dc-member-slot{display:grid;grid-template-columns:58px minmax(0,1fr);gap:5px 13px;align-items:center;min-width:0;min-height:112px;padding:12px 10px;border:1px solid color-mix(in srgb,var(--cc) 92%,transparent);border-radius:11px;background:color-mix(in srgb,var(--cc) 17%,rgba(18,17,30,.92));box-shadow:inset 0 1px rgba(255,255,255,.035);transition:border-color .16s,background .16s,box-shadow .16s}.dc-member-slot:hover{border-color:var(--cc);background:color-mix(in srgb,var(--cc) 22%,rgba(18,17,30,.92));box-shadow:0 0 14px color-mix(in srgb,var(--cc) 20%,transparent)}.dc-member-slot>img{grid-column:1;grid-row:1;width:58px;height:58px;object-fit:contain}.dc-member-identity{display:grid;gap:4px;min-width:0}.dc-member-identity strong{overflow:hidden;color:#fff;font-size:15px;line-height:1.25;font-weight:850;text-overflow:ellipsis;white-space:nowrap}.dc-member-identity small:first-of-type{color:var(--cc);font-size:15px;line-height:1.15;font-weight:950;letter-spacing:1px;text-transform:uppercase}.dc-member-meta{color:#d7cbd0!important;font-size:14px!important;font-weight:500!important}.dc-member-slot select{grid-column:1/-1;width:100%;min-width:0;min-height:38px;padding:7px;background:#100d0f;color:#fff;border:1px solid color-mix(in srgb,var(--cc) 55%,transparent);border-radius:5px;font-size:14px}.dc-status{min-height:22px;color:#9be0ad;font-size:15px}.dc-status.bad{color:#ff929b}.dc-empty{padding:24px;text-align:center;color:#aaa}@media(max-width:650px){.dc-grid,.dc-form,.dc-parties{grid-template-columns:1fr}.dc-panel{padding:13px}}";document.head.appendChild(x);}
function ensure(){if(!$("page-dungeon-center")){$("page-war-center")?.insertAdjacentHTML("afterend",'<section id="page-dungeon-center" class="page page-padded hidden"><header class="dc-head"><div><span class="section-kicker" style="color:#f05a68">4AM GUILD · DUNGEON OPERATIONS</span><h2>Dungeon Center</h2><p class="dc-muted">จัดการกิจกรรม รอบลงดัน และจัดปาร์ตี้</p></div><button id="dc-refresh" class="dc-btn">↻ รีเฟรช</button></header><nav class="dc-tabs"><button data-dct="overview" class="active">ภาพรวม</button><button data-dct="signup">ลงชื่อดันเจี้ยน</button><button data-dct="parties">จัดตี้ดันเจี้ยน</button><button data-dct="history">ประวัติการลงดันเจี้ยน</button></nav><div id="dc-view"></div><p id="dungeon-status" class="dc-status"></p></section>');}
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
S.event=S.event?(S.events.find(x=>x.id===S.event.id)||S.events[0]||null):(S.events[0]||null);
if(S.event){
const [r,u,p,m]=await Promise.all([
db().from("dungeon_rounds").select("*").eq("event_id",S.event.id).order("round_number"),
manager()
?db().from("dungeon_signups").select("*").eq("event_id",S.event.id).order("queue_position")
:db().from("dungeon_signups").select("id,event_id,member_id,character_name_snapshot,game_class_snapshot,dps_text,status,signed_up_at").eq("event_id",S.event.id).eq("member_id",window.currentMember?.user_id||"").order("signed_up_at",{ascending:false}).limit(1),
manager()?Promise.resolve({data:[],error:null}):db().rpc("get_dungeon_published_roster",{p_event_id:S.event.id}),
db().rpc("get_my_dungeon_assignments",{p_event_id:S.event.id})
]);
for(const result of [r,u,p,m])if(result.error)throw result.error;
S.rounds=r.data||[];S.signups=u.data||[];S.publicRoster=p.data||[];S.myAssignments=m.data||[];
}else{S.rounds=[];S.signups=[];S.publicRoster=[];S.myAssignments=[];}
render();msg("");
}catch(e){msg("โหลดข้อมูลไม่สำเร็จ: "+e.message,true);}
}
function render(){ensure();document.querySelectorAll("[data-dct]").forEach(b=>b.classList.toggle("active",b.dataset.dct===S.tab));const h=$("dc-view");if(!h)return;if(S.tab==="overview")overview(h);else if(S.tab==="signup")signup(h);else if(S.tab==="parties")parties(h);else history(h);}
function overview(h){
const opens=S.events.filter(x=>x.status==="open").length;
h.innerHTML='<div class="dc-grid"><article class="dc-stat"><span>กิจกรรมทั้งหมด</span><strong>'+S.events.length+'</strong></article><article class="dc-stat"><span>เปิดรับสมัคร</span><strong>'+opens+'</strong></article><article class="dc-stat"><span>จำนวนรอบในกิจกรรมล่าสุด</span><strong>'+S.rounds.length+'</strong></article></div><section class="dc-panel"><div class="dc-head"><div><h3>กิจกรรมดันเจี้ยน</h3><p class="dc-muted">กิจกรรมประจำสัปดาห์จะถูกสร้างและประกาศใน Discord Forum อัตโนมัติทุกวันจันทร์ เวลา 00:01 น.</p></div></div>'+(S.events.map(e=>'<article class="dc-event"><div><strong>'+esc(e.dungeon_name)+(e.boss_name?' · '+esc(e.boss_name):'')+'</strong><small>'+date(e.event_date)+' · '+esc(statusLabel(e.status))+'</small></div><div class="dc-actions"><button class="dc-btn" data-event="'+e.id+'">เปิดดู</button>'+(manager()?(e.status==="open"?'<button class="dc-btn" data-status="'+e.id+'" data-next="closed">ปิดรับสมัคร</button>':!["cancelled","published"].includes(e.status)&&e.discord_channel_id?'<button class="dc-btn" data-status="'+e.id+'" data-next="open">เปิดรับสมัคร</button>':''):'')+'</div></article>').join("")||'<p class="dc-empty">ยังไม่มีกิจกรรม</p>')+'</section>';
h.querySelectorAll("[data-event]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.event);S.tab="signup";load();}));
h.querySelectorAll("[data-status]").forEach(b=>b.addEventListener("click",async()=>{
try{
if(b.dataset.next==="open"){
const q=await db().functions.invoke("dungeon-discord-publish",{body:{action:"open_signup",event_id:b.dataset.status}});
if(q.error)throw q.error;
if(!q.data?.success)throw new Error(q.data?.message||"เปิดรับสมัครไม่สำเร็จ");
msg("เปิดรับสมัครและอัปเดต Embed ใน Discord Forum แล้ว");
}else{
const q=await db().functions.invoke("dungeon-discord-publish",{body:{action:"close_signup",event_id:b.dataset.status}});
if(q.error)throw q.error;
if(!q.data?.success)throw new Error(q.data?.message||"ปิดรับสมัครไม่สำเร็จ");
msg("ปิดรับสมัครและอัปเดต Embed ใน Discord Forum แล้ว");
}
await load();
}catch(e){msg(e.message,true);}
}));
}
function signup(h){
if(!S.event){h.innerHTML='<section class="dc-panel dc-empty">ยังไม่มีกิจกรรมดันเจี้ยน</section>';return;}
const e=S.event;
const rounds=S.rounds.map(r=>'<button class="dc-round" data-round="'+r.id+'"><strong>รอบ '+String(r.round_number).padStart(2,"0")+'</strong><small>'+String(r.start_time).slice(0,5)+' น. · '+(r.team_preset==="two_tank"?"Tank 2 คน":"Tank 1 คน")+'</small></button>').join("")||'<p class="dc-empty">ยังไม่มีรอบ</p>';
const ownSignup=S.signups[0];
const memberStatus=ownSignup?.status==="registered"
?"<span class=\"dc-status\">ลงทะเบียนแล้ว</span> · "+esc(ownSignup.character_name_snapshot)+" · DPS "+esc(ownSignup.dps_text)
:ownSignup?.status==="withdrawn"
?"<span class=\"dc-status bad\">ถอนชื่อแล้ว</span> · สามารถกลับไปลงชื่อใหม่ผ่านปุ่มใน Discord ได้"
:"คุณยังไม่ได้ลงทะเบียน · กรุณาลงชื่อผ่านปุ่มใน Discord";
const roster=manager()
?'<div class="dc-scroll"><table class="dc-table"><thead><tr><th>คิว</th><th>ตัวละคร</th><th>คลาส</th><th>DPS</th><th>ภาพ DPS</th></tr></thead><tbody>'+(S.signups.filter(x=>x.status==="registered").map(x=>'<tr><td>'+x.queue_position+'</td><td>'+esc(x.character_name_snapshot)+'</td><td>'+classHtml(x.game_class_snapshot)+'</td><td>'+esc(x.dps_text)+'</td><td>'+(x.screenshot_path?'<button class="dc-btn" type="button" data-shot="'+esc(x.screenshot_path)+'">เปิดภาพ</button>':'—')+'</td></tr>').join("")||'<tr><td colspan="5">ยังไม่มีผู้ลงทะเบียน</td></tr>')+'</tbody></table></div>'
:'<p class="dc-muted">'+memberStatus+'</p>';
const assignments='<section class="dc-panel"><h3>รอบและปาร์ตี้ที่ได้รับมอบหมาย</h3>'+(S.myAssignments.length?S.myAssignments.map(x=>'<article class="dc-event"><div><strong>ROUND '+String(x.round_number).padStart(2,"0")+' · PARTY '+x.party_number+'</strong><small>ตำแหน่ง '+x.slot_position+' · '+String(x.start_time).slice(0,5)+' น. · DPS '+esc(x.dps_text)+'</small></div></article>').join(""):'<p class="dc-muted">ยังไม่มีการจัดปาร์ตี้ให้คุณ หรือฝ่ายบริหารยังไม่ได้ประกาศผล</p>')+'</section>';
h.innerHTML='<section class="dc-panel"><header class="dc-head"><div><h3>'+esc(e.dungeon_name)+(e.boss_name?' · '+esc(e.boss_name):'')+'</h3><p class="dc-muted">'+date(e.event_date)+' · '+esc(statusLabel(e.status))+'</p></div>'+(manager()&&!["cancelled","published"].includes(e.status)?'<button id="dc-add-round" class="dc-btn primary">+ เพิ่มรอบ</button>':'')+'</header>'+(manager()?'<form id="dc-round-form" class="dc-form" hidden><label class="dc-label">เวลาเริ่มรอบ<input class="dc-field" type="time" name="start_time" required></label><label class="dc-label">รูปแบบทีม<select class="dc-field" name="team_preset"><option value="one_tank">Tank รวม 1 คน</option><option value="two_tank">Tank รวม 2 คน</option></select></label><div><button class="dc-btn primary">บันทึกรอบ</button></div></form>':'')+'<div class="dc-rounds">'+rounds+'</div></section><section class="dc-panel"><h3>รายชื่อผู้ลงทะเบียน</h3><p class="dc-muted">'+(manager()?"หมายเลขคิวแสดงเฉพาะฝ่ายบริหาร":"สถานะการลงทะเบียนของคุณ")+'</p>'+roster+'</section>'+assignments;
h.querySelectorAll("[data-shot]").forEach(b=>b.addEventListener("click",async()=>{b.disabled=true;const q=await db().storage.from("dungeon-screenshots").createSignedUrl(b.dataset.shot,300);if(q.error){msg("เปิดภาพ DPS ไม่สำเร็จ: "+q.error.message,true);b.disabled=false;return;}const a=document.createElement("a");a.href=q.data.signedUrl;a.target="_blank";a.rel="noopener noreferrer";a.textContent="เปิดภาพ";b.replaceWith(a);}));
$("dc-add-round")?.addEventListener("click",()=>$("dc-round-form").hidden=false);
$("dc-round-form")?.addEventListener("submit",async ev=>{
ev.preventDefault();
const f=new FormData(ev.currentTarget),num=Math.max(0,...S.rounds.map(x=>Number(x.round_number)))+1;
try{
const q=await db().from("dungeon_rounds").insert({event_id:S.event.id,round_number:num,start_time:f.get("start_time"),team_preset:f.get("team_preset")});
if(q.error)throw q.error;
const sync=await db().functions.invoke("dungeon-discord-publish",{body:{action:S.event.status==="closed"?"close_signup":"open_signup",event_id:S.event.id}});
await load();
if(sync.error||!sync.data?.success){msg("เพิ่มรอบที่ "+num+" แล้ว แต่การอัปเดต Embed เปิดลงชื่อใน Discord Forum ไม่สำเร็จ: "+(sync.data?.message||sync.error?.message||"Unknown error"),true);return;}
msg("เพิ่มรอบที่ "+num+" และอัปเดตโพสต์ประจำสัปดาห์ใน Discord แล้ว");
}catch(e){msg("เพิ่มรอบไม่สำเร็จ: "+e.message,true);}
});
h.querySelectorAll("[data-round]").forEach(b=>b.addEventListener("click",async()=>{S.round=b.dataset.round;S.tab="parties";try{await loadSlots();render();}catch(e){msg("โหลดรายชื่อตี้ไม่สำเร็จ: "+e.message,true);}}));
}
function classHtml(c){const m=C[c]||["#aaa","DPS"];return '<span class="dc-class" style="--cc:'+m[0]+'"><img src="'+icon(c)+'" alt="">'+esc(c)+'</span>';}
async function loadSlots(){const q=await db().from("dungeon_party_members").select("*").eq("round_id",S.round).order("party_number").order("position");if(q.error)throw q.error;S.slots={};(q.data||[]).forEach(x=>S.slots[x.party_number+":"+x.position]=x.signup_id);S.loadedRound=S.round;}
function parties(h){const r=S.rounds.find(x=>x.id===S.round)||S.rounds[0];if(!r){h.innerHTML='<section class="dc-panel dc-empty">ยังไม่มีรอบดันเจี้ยนที่ประกาศแล้ว</section>';return;}S.round=r.id;if(!manager()){const rows=S.publicRoster.filter(x=>x.round_id===r.id);const partyHtml=p=>'<section class="dc-party"><h3>PARTY '+p+'</h3>'+rows.filter(x=>Number(x.party_number)===p).sort((a,b)=>Number(a.slot_position)-Number(b.slot_position)).map(x=>'<div class="dc-slot" style="--cc:'+(C[x.game_class]?.[0]||"#888")+'"><img src="'+icon(x.game_class)+'" alt=""><span><strong>'+esc(x.character_name)+'</strong><small class="dc-muted">DPS '+esc(x.dps_text)+'</small></span></div>').join("")+'</section>';h.innerHTML='<section class="dc-panel"><header class="dc-head"><div><h3>ตี้ดันเจี้ยนที่ประกาศแล้ว</h3><p class="dc-muted">รอบ '+String(r.round_number).padStart(2,"0")+' · '+String(r.start_time).slice(0,5)+' น.</p></div><select id="dc-round-select" class="dc-field" style="width:auto">'+S.rounds.map(x=>'<option value="'+x.id+'" '+(x.id===r.id?"selected":"")+'>รอบ '+x.round_number+'</option>').join("")+'</select></header><div class="dc-parties">'+partyHtml(1)+partyHtml(2)+'</div></section>';$("dc-round-select")?.addEventListener("change",ev=>{S.round=ev.target.value;render();});return;}if(S.loadedRound!==r.id){h.innerHTML='<section class="dc-panel dc-empty">กำลังโหลดรายชื่อตี้...</section>';loadSlots().then(()=>render()).catch(e=>msg("โหลดรายชื่อตี้ไม่สำเร็จ: "+e.message,true));return;}const active=S.signups.filter(x=>x.status==="registered");function slot(p,n){const k=p+":"+n,id=S.slots[k]||"",s=active.find(x=>x.id===id),c=s?.game_class_snapshot||"",meta=C[c]||["#888",""],used=new Set(Object.entries(S.slots).filter(([key,value])=>key!==k&&value).map(([,value])=>value));return '<div class="dc-member-slot" style="--cc:'+meta[0]+'">'+(c?'<img src="'+icon(c)+'" alt="">':'<span></span>')+'<div class="dc-member-identity"><strong>'+esc(s?.character_name_snapshot||"ว่าง")+'</strong><small>'+(c?esc(c):"ยังไม่ได้เลือกสมาชิก")+'</small><small class="dc-member-meta">'+(s?"DPS "+esc(s.dps_text)+" · คิว "+esc(s.queue_position):"เลือกสมาชิกเพื่อจัดลงตำแหน่งนี้")+'</small></div><select data-slot="'+k+'"><option value="">ว่าง</option>'+active.map(x=>'<option value="'+x.id+'" '+(x.id===id?"selected":"")+' '+(used.has(x.id)?"disabled":"")+'>'+esc(x.character_name_snapshot)+' · '+esc(x.game_class_snapshot)+' · '+esc(x.dps_text)+' · คิว '+esc(x.queue_position)+'</option>').join("")+'</select></div>';}
h.innerHTML='<section class="dc-panel"><header class="dc-head"><div><h3>จัดตี้ดันเจี้ยน</h3><p class="dc-muted">รอบ '+String(r.round_number).padStart(2,"0")+' · '+String(r.start_time).slice(0,5)+' น. · '+(r.team_preset==="two_tank"?"Tank 2 คน":"Tank 1 คน")+'</p></div><div class="dc-actions"><select id="dc-round-select" class="dc-field" style="width:auto">'+S.rounds.map(x=>'<option value="'+x.id+'" '+(x.id===r.id?"selected":"")+'>รอบ '+x.round_number+'</option>').join("")+'</select><button id="dc-save" class="dc-btn primary">บันทึกการจัดตี้</button><button id="dc-publish" class="dc-btn">ประกาศรอบนี้ลง Discord</button></div></header><p class="dc-muted">ต้องครบ 12 คน · Party 1 และ Party 2 มี 6 คน · แต่ละ Party ต้องมี Sylph 1 คน และ Tank/DPS ตามรูปแบบที่กำหนด</p><div class="dc-parties"><section class="dc-party"><h3>PARTY 1</h3>'+Array.from({length:6},(_,i)=>slot(1,i+1)).join("")+'</section><section class="dc-party"><h3>PARTY 2</h3>'+Array.from({length:6},(_,i)=>slot(2,i+1)).join("")+'</section></div></section>';
$("dc-round-select").addEventListener("change",async ev=>{S.round=ev.target.value;await loadSlots();render();});
h.querySelectorAll("[data-slot]").forEach(x=>x.addEventListener("change",()=>{S.slots[x.dataset.slot]=x.value;render();}));
$("dc-save").addEventListener("click",async()=>{
const picks=Object.entries(S.slots).filter(x=>x[1]);
if(picks.length!==12||new Set(picks.map(x=>x[1])).size!==12){msg("ต้องเลือกสมาชิกไม่ซ้ำกันให้ครบ 12 คน",true);return;}
const assignments=picks.map(([k,id])=>{const [party_number,position]=k.split(":").map(Number);return{party_number,position,signup_id:id};});
try{
const q=await db().rpc("save_dungeon_party_assignments",{p_round_id:r.id,p_assignments:assignments});
if(q.error)throw q.error;
if(!q.data?.success)throw new Error(q.data?.message||"บันทึกการจัดตี้ไม่สำเร็จ");
S.loadedRound=null;
await loadSlots();
msg("บันทึกการจัดตี้ครบ 12 คนเรียบร้อยแล้ว");
}catch(e){msg("บันทึกไม่สำเร็จ: "+e.message,true);}
});
$("dc-publish").addEventListener("click",async()=>{try{const q=await db().functions.invoke("dungeon-discord-publish",{body:{action:"publish_round",round_id:r.id}});if(q.error)throw q.error;if(!q.data?.success)throw new Error(q.data?.message||"ประกาศไม่สำเร็จ");msg("ประกาศ Discord เรียบร้อย");await load();}catch(e){msg("ประกาศ Discord ไม่สำเร็จ: "+e.message,true);}});
}
function history(h){
const today=new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Bangkok"});
const past=S.events.filter(x=>["closed","published","cancelled"].includes(x.status)||String(x.event_date||"").slice(0,10)<today);
h.innerHTML='<section class="dc-panel"><h3>ประวัติการลงดันเจี้ยน</h3>'+(past.map(x=>'<article class="dc-event"><div><strong>'+esc(x.dungeon_name)+'</strong><small>'+date(x.event_date)+' · '+esc(x.status==="open"?"กิจกรรมที่ผ่านมา":statusLabel(x.status))+'</small></div><button class="dc-btn" data-hist="'+x.id+'">ดูรายละเอียด</button></article>').join("")||'<p class="dc-empty">ยังไม่มีประวัติ</p>')+'</section>';
h.querySelectorAll("[data-hist]").forEach(b=>b.addEventListener("click",()=>{S.event=S.events.find(x=>x.id===b.dataset.hist);S.tab="signup";load();}));
}
function start(){ensure();}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
window.dungeonCenterLoad=load;
})();