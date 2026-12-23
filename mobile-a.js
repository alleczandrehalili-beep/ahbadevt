    const SUPA_URL = 'https://avjzkfxgzeyxtihkofed.supabase.co';
    const SUPA_KEY = 'sb_publishable_2JM51zp2r5GUICznc6Nz4Q_B4UFS1da';
    const EMAIL_DOMAIN = 'ahbafield.app';
    const sb = window.supabase.createClient(SUPA_URL, SUPA_KEY);

    // ---- App version stamp + auto "new version" nudge (kills stale-cache confusion after deploy) ----
    const APP_VERSION = '2026-12-23.1';
    function _stampVersion(){ try{ const m=document.getElementById('menuPop'); if(m && !document.getElementById('appVerStamp')){ const d=document.createElement('div'); d.id='appVerStamp'; d.textContent='v'+APP_VERSION; d.style.cssText='font:600 9px system-ui;color:#8a9894;padding:8px 12px;text-align:center;border-top:1px solid #eee'; m.appendChild(d); } }catch(e){} }
    // ---------- 🖼 In-page photo lightbox (owner 2026-12-22, kapareho ng console) ----------
    // Lahat ng picture ay bumubukas sa app mismo, hindi sa bagong browser tab:
    // ✕ / tap sa dilim / Esc = balik · ←/→ o SWIPE = lipat · tap sa photo = zoom ·
    // ⬇ Download = isang photo, filename kapareho ng bulk export ("SUBSCRIBER - LABEL.ext").
    const LB_MIME_EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif','image/heic':'heic','image/heif':'heif','image/tiff':'tif','image/bmp':'bmp','image/svg+xml':'svg'};
    const lbSafe=s=>(s||'subscriber').replace(/[\\/:*?"<>|]+/g,'').replace(/\s+/g,' ').trim()||'subscriber';
    const lbFileName=(name,label,ext)=>lbSafe(name)+' - '+lbSafe(label||'Photo')+'.'+(ext||'jpg');
    (function(){
      let dlg,img,capEl,cntEl,prevB,nextB,list=[],idx=0,swX=null;
      function build(){
        const st=document.createElement('style');
        st.textContent='#ahbaLB{border:0;padding:0;background:transparent;max-width:100vw;max-height:100vh;width:100vw;height:100vh;outline:none}'
          +'#ahbaLB::backdrop{background:rgba(5,20,17,.94)}'
          +'#ahbaLB .lbWrap{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}'
          +'#ahbaLB .lbStage{flex:1;display:flex;align-items:center;justify-content:center;width:100%;min-height:0;overflow:auto;padding:12px;touch-action:pan-y}'
          +'#ahbaLB img{max-width:96vw;max-height:76vh;border-radius:10px;box-shadow:0 18px 60px rgba(0,0,0,.5);cursor:zoom-in}'
          +'#ahbaLB.zoom img{max-width:none;max-height:none;cursor:zoom-out}'
          +'#ahbaLB .lbBar{flex:none;display:flex;align-items:center;gap:12px;padding:8px 14px 20px;color:#d7e8e0;font-size:12px}'
          +'#ahbaLB .lbCap{font-weight:700;max-width:70vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
          +'#ahbaLB .lbCnt{color:#8fb7a8;font-size:11px}'
          +'#ahbaLB button{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:999px;width:40px;height:40px;font-size:16px;cursor:pointer;line-height:1}'
          +'#ahbaLB .lbX{position:fixed;top:12px;right:12px}'
          +'#ahbaLB .lbDl{position:fixed;top:12px;right:62px;width:auto;padding:0 13px;font-size:12px;font-weight:700;display:flex;align-items:center;gap:6px}'
          +'#ahbaLB .lbPrev{position:fixed;left:8px;top:50%;transform:translateY(-50%)}'
          +'#ahbaLB .lbNext{position:fixed;right:8px;top:50%;transform:translateY(-50%)}'
          +'.thumbs img{cursor:zoom-in}';
        document.head.appendChild(st);
        dlg=document.createElement('dialog'); dlg.id='ahbaLB';
        dlg.innerHTML='<div class="lbWrap">'
          +'<button type="button" class="lbDl" title="Download this photo">⬇ Download</button>'
          +'<button type="button" class="lbX" title="Close">✕</button>'
          +'<button type="button" class="lbPrev" title="Previous">‹</button><button type="button" class="lbNext" title="Next">›</button>'
          +'<div class="lbStage"><img alt=""></div>'
          +'<div class="lbBar"><span class="lbCap"></span><span class="lbCnt"></span></div></div>';
        document.body.appendChild(dlg);
        img=dlg.querySelector('img'); capEl=dlg.querySelector('.lbCap'); cntEl=dlg.querySelector('.lbCnt');
        prevB=dlg.querySelector('.lbPrev'); nextB=dlg.querySelector('.lbNext');
        dlg.querySelector('.lbX').onclick=closeLb;
        dlg.querySelector('.lbDl').onclick=e=>{e.stopPropagation();lbDownload();};
        prevB.onclick=e=>{e.stopPropagation();go(-1);};
        nextB.onclick=e=>{e.stopPropagation();go(1);};
        img.onclick=e=>{e.stopPropagation();dlg.classList.toggle('zoom');};
        dlg.onclick=e=>{ if(e.target===dlg||e.target.classList.contains('lbWrap')||e.target.classList.contains('lbStage')) closeLb(); };
        dlg.addEventListener('cancel',e=>{e.preventDefault();closeLb();});
        dlg.addEventListener('keydown',e=>{ if(e.key==='ArrowLeft')go(-1); else if(e.key==='ArrowRight')go(1); });
        // Swipe pakaliwa/pakanan = lipat ng photo (hindi kapag naka-zoom, para makapag-scroll)
        dlg.addEventListener('pointerdown',e=>{ swX=e.clientX; },{passive:true});
        dlg.addEventListener('pointerup',e=>{ if(swX==null||dlg.classList.contains('zoom')) { swX=null; return; } const d=e.clientX-swX; swX=null; if(Math.abs(d)>44) go(d<0?1:-1); },{passive:true});
      }
      function paint(){
        const p=list[idx]||{};
        img.src=p.url; img.alt=p.label||'';
        capEl.textContent=p.label||'';
        cntEl.textContent=list.length>1?(idx+1)+' / '+list.length:'';
        prevB.style.display=nextB.style.display=list.length>1?'':'none';
        dlg.classList.remove('zoom');
      }
      function go(d){ if(list.length<2)return; idx=(idx+d+list.length)%list.length; paint(); }
      function closeLb(){ try{dlg.close();}catch(_e){} img.src=''; }
      async function lbDownload(){
        const p=list[idx]||{};
        try{
          const blob=await (await fetch(p.url)).blob();
          const mime=String(blob.type||'').split(';')[0].toLowerCase();
          const pathExt=(String(p.url).split('?')[0].match(/\.([a-z0-9]{2,5})$/i)||[])[1];
          const ext=LB_MIME_EXT[mime]||(pathExt?pathExt.toLowerCase():'')||'jpg';
          const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
          a.download=lbFileName(p.name,p.label,ext);
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),9000);
        }catch(e){ try{ toast('Photo download failed: '+((e&&e.message)||e)); }catch(_e){} }
      }
      window.openLightbox=function(items,i){
        if(!dlg) build();
        list=(items||[]).map(x=>typeof x==='string'?{url:x}:x).filter(x=>x&&x.url);
        if(!list.length) return;
        idx=Math.min(Math.max((+i)||0,0),list.length-1);
        paint();
        if(!dlg.open){ try{dlg.showModal();}catch(_e){ dlg.show(); } }
      };
    })();
    function _showVerNudge(){
      if(document.getElementById('verNudge')) return;
      const b=document.createElement('div');
      b.id='verNudge';
      b.textContent='🔄 Bagong bersyon — i-tap para i-refresh';
      b.style.cssText='position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;background:#0d3b34;color:#fff;font:600 13px system-ui;padding:12px 16px;border-radius:12px;text-align:center;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.3)';
      b.onclick=()=>location.reload();
      document.body.appendChild(b);
    }
    // True only if `dep` is a STRICTLY NEWER version than `cur` (YYYY-MM-DD.N).
    // Guards against a stale/CDN-cached version.json (older value) causing a false "new version" nudge.
    function _verNewer(dep,cur){
      if(!dep||!cur) return false;
      const a=String(dep).split('.'), b=String(cur).split('.');
      if(a[0]!==b[0]) return a[0]>b[0];
      return (parseInt(a[1]||'0',10) > parseInt(b[1]||'0',10));
    }
    async function checkAppVersion(){
      try{
        const r=await fetch('version.json?t='+Date.now(),{cache:'no-store'});
        if(!r.ok) return;
        const j=await r.json();
        const dep=j&&j.version;
        if(dep && _verNewer(dep,APP_VERSION)) _showVerNudge();   // only when deployed is genuinely newer
      }catch(e){}
    }

    const $ = s => document.querySelector(s);
    const $$ = s => Array.from(document.querySelectorAll(s));
    let myTeam = '';        // AHBA_SLI004
    let jobs = [];
    let signature = '';
    let realtimeChan = null;
    let attendanceId = null;   // current open time-in record
    let pwForced = false;      // was the password screen a forced first-login?
    let viewMode = 'todo';   // 'todo' | 'inprogress' | 'negative' | 'done'
    let photoData = {};        // jobId -> [paths]
    let myRole = 'technician'; // 'technician' | 'sales_agent'
    let myName = '';           // display name
    let saDocs = {id:[], billing:[], premise:[]};
    const saStatus = {};   // jobId -> last known status (for sales realtime change detection)
    const headerName = () => myRole==='sales_agent' ? (myTeam+' · '+(myName||'Sales')) : (myName?(myTeam+' · '+myName):myTeam);
    // Owner 2026-11-20: bagong 25-photo completion checklist (QAP01–QAP25, pinalitan
    // ang dating 15). Ang ORDER dito ang order ng slots sa app (1→25) — opisyal na lista.
    // GRANDFATHER RULE: ang mga JO na na-load BAGO ang PHOTO_V2_CUTOFF ay nananatili
    // sa lumang 15 (para walang team na maipit sa kalagitnaan, at ang mga QA-returned
    // na lumang JO ay hindi obligadong magdagdag ng 10 bagong photos).
    const PHOTO_LABELS = [
      'SAR / SUBS ACCEPTANCE REPORT (ALL REQUIRED FIELDS FILLED)',          // QAP01
      'MODEM SERIAL NUMBER (AT THE BOTTOM)',                                // QAP02
      'SPEED TEST WITH CLIENT / SUBSCRIBER',                                // QAP03
      'NAP STENCIL',                                                        // QAP04
      'NAP OPTICAL POWER READING (SC/APC/UPC PATCH CORD)',                  // QAP05
      'NAP CONDITION - BEFORE PATCHING',                                    // QAP06
      'NAP CONDITION - AFTER PATCHING (THERMAL TAGGING VISIBLE)',           // QAP07
      'ACCOUNT LOOKUP - BEFORE',                                            // QAP08
      'ACCOUNT LOOKUP - AFTER',                                             // QAP09
      'NIU OPTICAL POWER READING (CLEAR OPM + THERMAL TAGGING VISIBLE)',    // QAP10
      'NIU LOOPING (INSIDE)',                                               // QAP11
      'OPTICAL POWER READING - ONU SCREENSHOT',                             // QAP12 (dating GUI SCREENSHOT — may legacy alias)
      'MODEM & NIU LOCATION - CLOSE-UP VIEW',                               // QAP13
      'MODEM & NIU LOCATION - WIDE VIEW',                                   // QAP14
      'SUBSCRIBER HOUSE / DOOR LATITUDE & LONGITUDE',                       // QAP15
      'HOUSE BRACKET / CABLE ATTACHMENT POINT',                             // QAP16
      'LAST POLE / MID-SPAN INSTALLATION POINT',                            // QAP17
      'REEL NO. (BEFORE AND END OF FIBER WIRE)',                            // QAP18
      'NAP LOCATION',                                                       // QAP19
      'J-HOOK WITH S-CLAMP',                                                // QAP20
      'MAINTENANCE LOOP (LOOPING ABOVE THE NAP)',                           // QAP21
      'ACTIVATION SCREENSHOT W/ PORT ASSIGNED',                             // QAP22
      'ACCOUNT LOOKUP SCREENSHOT - REGISTERED PORT',                        // QAP23
      'ACCOUNT LOOKUP SCREENSHOT - UPLOADED PHOTO',                         // QAP24
      'SUBS LOCATION W/ MAPS.ME',                                           // QAP25
      'PHOTO OF TECHNICIAN W/ OR W/O SUBS'                                  // QAP26 (owner 2026-12-08)
    ];
    // Lumang 15-photo list (v1) — gamit pa rin ng mga JO na na-load bago ang cutoff
    const PHOTO_LABELS_V1 = [
      'SAR / SUBS ACCEPTANCE REPORT (ALL REQUIRED FIELDS FILLED)',
      'MODEM SERIAL NUMBER (AT THE BOTTOM)',
      'SPEED TEST WITH CLIENT / SUBSCRIBER',
      'NAP STENCIL',
      'NAP OPTICAL POWER READING (SC/APC/UPC PATCH CORD)',
      'NAP CONDITION - BEFORE PATCHING',
      'NAP CONDITION - AFTER PATCHING (THERMAL TAGGING VISIBLE)',
      'NIU OPTICAL POWER READING (CLEAR OPM + THERMAL TAGGING VISIBLE)',
      'NIU LOOPING (INSIDE)',
      'OPTICAL POWER READING - GUI SCREENSHOT',
      'MODEM & NIU LOCATION - CLOSE-UP VIEW',
      'MODEM & NIU LOCATION - WIDE VIEW',
      'SUBSCRIBER HOUSE / DOOR LATITUDE & LONGITUDE',
      'HOUSE BRACKET / CABLE ATTACHMENT POINT',
      'LAST POLE / MID-SPAN INSTALLATION POINT'
    ];
    const PHOTO_V2_CUTOFF = '2026-11-21';   // load_date ≥ dito = 25-photo (v2) checklist
    const PHOTO_LABELS_V2 = PHOTO_LABELS.slice(0,25);   // 25-list ng mga load mula Nov 21 hanggang Dec 8
    const PHOTO_V3_CUTOFF = '2026-12-09';   // load_date ≥ dito = 26-photo checklist (+ Technician photo)
    // Legacy label alias: ang dating "GUI SCREENSHOT" uploads ay bilang pa rin sa
    // bagong "ONU SCREENSHOT" slot (parehong photo ito, pangalan lang ang nagbago).
    const PHOTO_LABEL_ALIAS = { 'OPTICAL POWER READING - GUI SCREENSHOT': 'OPTICAL POWER READING - ONU SCREENSHOT' };
    const PHOTOS_REQUIRED = PHOTO_LABELS.length;
    // Bawas-restriction para sa bagong console-encoded load types — hindi angkop sa kanila
    // ang 15 SLI-install photo slots. 3 photos lang bawat isa; optional din ang payment.
    const PHOTO_LABELS_BY_TYPE = {
      'Transfer':   ['NEW ADDRESS / PREMISE','CPE INSTALLED AT NEW LOCATION','SAR'],
      'IPTV':       ['IPTV SETUP / LOCATION','IPTV WORKING (SCREEN ON)','SAR'],
      // Tech-created SLR repair tickets: 1 mandatory photo lang; payment optional.
      'SLR-TICKET': ['REPAIR PROOF']
    };
    const pubUrl = path => `${SUPA_URL}/storage/v1/object/public/job-photos/${path}`;

    const emailFor = u => u.trim().toLowerCase() + '@' + EMAIL_DOMAIN;
    const teamFromEmail = e => (e||'').split('@')[0].toUpperCase();
    const TZ = 'Asia/Manila';
    const manilaDate = () => new Date().toLocaleDateString('en-CA', {timeZone: TZ}); // YYYY-MM-DD
    const manilaTime = d => new Date(d).toLocaleTimeString('en-PH', {timeZone: TZ, hour:'numeric', minute:'2-digit'});

    // One confirm for ALL date pickers — changing any date asks to confirm; on confirm it switches, on cancel it reverts.
    document.addEventListener('focus', function(e){ const el=e.target; if(el&&el.tagName==='INPUT'&&el.type==='date'&&!el.dataset.noconfirm) el.dataset.cur=el.value||''; }, true);
    document.addEventListener('change', function(e){
      const el=e.target;
      if(!el || el.tagName!=='INPUT' || el.type!=='date' || el.dataset.noconfirm) return;
      if(el.dataset.skipconfirm==='1'){ el.dataset.skipconfirm=''; return; }
      const cur=el.dataset.cur||'', picked=el.value||'';
      if(picked===cur) return;
      e.stopImmediatePropagation();
      if(confirm('Palitan ang petsa sa '+(picked||'—')+'?')){ el.dataset.cur=picked; el.dataset.skipconfirm='1'; el.dispatchEvent(new Event('change',{bubbles:true})); }
      else { el.value=cur; }
    }, true);
    const appendHist = (h,line) => {const t=new Date().toLocaleString('en-PH',{timeZone:TZ,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); return ((h||'')+`\n[${t}] ${line}`).trim();};

    const ic = {
      pin:'<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2"/>',
      clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      truck:'<path d="M10 17h4V5H2v12h3M14 9h4l4 4v4h-3M8 17a3 3 0 1 1-6 0M22 17a3 3 0 1 1-6 0"/>',
      check:'<path d="m20 6-11 11-5-5"/>', play:'<polygon points="6 4 20 12 6 20 6 4"/>',
      camera:'<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
      phone:'<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z"/>',
      note:'<path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h6"/>',
      inbox:'<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.5Z"/>'
    };
    const svg = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ic[n]||''}</svg>`;
    function toast(msg){const t=$('#toast');if(!t)return;t.textContent=msg;t.classList.add('show');clearTimeout(toast._t);toast._t=setTimeout(()=>t.classList.remove('show'),2600)}
    function setSync(state,text){const b=$('#syncbar');if(!b)return;b.className='syncbar '+state;const st=$('#syncText');if(st)st.textContent=text;if(state==='live'){const ss=$('#syncStamp');if(ss)ss.textContent='Updated '+manilaTime(new Date());}}

    // ---- Durable write queue: a job status/payment write is NEVER silently lost. ----
    // If a write fails (offline / server down) it persists in localStorage and retries
    // on reconnect and on every 30s poll, so the optimistic UI is always eventually true.
    // 4B-3 (owner 2026-10-06):
    //  P1 — ang UPDATE ay success LANG kapag may kumpirmadong naapektuhang row mula sa
    //       server (.select('id')); ang 0-row ay HINDI success (dati, tahimik na "nai-save").
    //  P2 — transient failures LANG ang pumapasok sa pila; ang deterministic na 4xx/RLS/
    //       validation ay tahasang ibinabalita at HINDI nire-retry nang walang pag-asa.
    //  P3 — sa replay, ang permanent/0-row na item ay agad dinodrop nang may malinaw na
    //       mensahe at hindi na humaharang sa mga item sa likod nito.
    //  P4 — bawat bagong item ay may owner (Supabase auth user id); ang items ng ibang
    //       user sa shared na device ay HAWAK lang — hindi kailanman ire-replay o
    //       ipapakita sa overlay ng ibang naka-login.
    // DOKUMENTADONG LIMITASYON: ang payment fields (mode/amount/AR) ng naka-queue na
    // completion ay plaintext sa localStorage habang nakapila — hindi sakop ng 4B-3.
    const SYNC_Q_KEY='ahba_syncq_v1';
    function syncQLoad(){ try{ return JSON.parse(localStorage.getItem(SYNC_Q_KEY)||'[]'); }catch(e){ return []; } }
    function syncQSave(q){ try{ localStorage.setItem(SYNC_Q_KEY, JSON.stringify(q)); }catch(e){} }
    // Bilangin LANG ang pila ng kasalukuyang user — ang sa iba ay nakahawak, hindi "pending".
    function syncQCount(){ return syncQLoad().filter(_qMine).length; }
    // (P4) Stable owner id = Supabase auth user id (hindi display name); fallback ang
    // login username bago pa dumating ang session callback.
    let _qUid='';
    try{
      sb.auth.onAuthStateChange((_e,s)=>{ _qUid=(s&&s.user&&s.user.id)||''; });
      sb.auth.getSession().then(r=>{ const s=r&&r.data&&r.data.session; if(s&&s.user) _qUid=s.user.id; }).catch(()=>{});
    }catch(e){}
    function _qOwner(){ return _qUid || (myTeam?('u:'+myTeam):''); }
    // (P4) Kabilang ba sa KASALUKUYANG naka-login na account ang item? Tinatanggap ang
    // alinmang anyo ng PAREHONG account (auth UUID o login username) para hindi ma-strand
    // ang item na na-enqueue bago pa dumating ang session callback (owner='u:<username>'
    // noon, UUID na ngayon). HINDI nito nililipat ang item sa ibang user — pagkilala lang;
    // ang ibang username/UUID ay hinding-hindi magma-match.
    function _qMine(item){
      if(!item || (!item.owner && !item.ouser)) return false;   // legacy/unowned — kahit kanino, hindi
      if(_qUid && item.owner===_qUid) return true;              // canonical: auth UUID
      if(myTeam && item.owner===('u:'+myTeam)) return true;     // fallback-owner, parehong login username
      if(myTeam && item.ouser===myTeam) return true;            // na-enqueue bago ang UUID — parehong account
      return false;
    }
    // Queue ANY write: {table, op:'update'|'insert', match, payload}. Old job items {id,patch} still work.
    // ouser = login username sa oras ng enqueue — pang-ugnay kapag nagpalit-anyo ang owner id.
    // P5 (owner 2026-10-08): `pre` = LAST SERVER-CONFIRMED state (status/team) na nakunan
    // BAGO ang optimistic mutation ng aksyon — nagiging replay precondition para hindi
    // mapatungan ng lumang queued write ang mas bagong dispatch state ng office.
    function enqueueWrite(table, op, match, payload, pre){ const q=syncQLoad(); q.push({qid:Date.now()+'_'+Math.random().toString(36).slice(2,6), table, op, match, payload, attempts:0, at:Date.now(), owner:_qOwner(), ouser:myTeam||'', pre:pre||null}); syncQSave(q); }
    function enqueueJob(id, patch){ enqueueWrite('jobs','update',{id}, patch); }
    // (P2) Structured status/code muna bago ang anumang hula: alin ang sulit i-retry?
    function _classifyErr(error, status){
      const code=error&&error.code?String(error.code):'';
      if(code==='23505') return 'duplicate';       // unique violation (dumarating bilang HTTP 409) = PATUNAY na naisulat na — huwag doblehin
      const st=Number(status||(error&&error.status)||0);
      if(st===408||st===429||st>=500) return 'transient';
      if(st===401) return 'transient';            // session-refresh window; sakop ng 25-attempt backstop
      if(st>=400&&st<500) return 'permanent';      // 400/403/404/409/422 — deterministic, walang pag-asa ang retry
      if(/^(22|23|42)/.test(code)||/^PGRST/.test(code)) return 'permanent';   // data/constraint/permission/PostgREST
      return 'transient';                          // walang structured code/status → network/offline/timeout
    }
    function _opLabel(table,op,match){
      if(table==='jobs'&&match&&match.id) return 'Change to '+match.id;
      if(table==='attendance') return 'Attendance update';
      if(table==='gate_logs') return 'Gate log';
      return (table||'record')+' '+(op||'update');
    }
    // Apply one queued item. (P1) update = kailangang may kumpirmadong row mula sa server.
    async function _applyItem(item){
      const table=item.table||'jobs', op=item.op||'update', match=item.match||{id:item.id}, payload=item.payload||item.patch;
      if(op==='insert'){
        const r=await sb.from(table).insert(payload);
        return r.error?{ok:false,kind:_classifyErr(r.error,r.status)}:{ok:true};
      }
      let q=sb.from(table).update(payload); for(const k in match) q=q.eq(k, match[k]);
      // P5: ang QUEUED item na may `pre` ay nagre-replay LANG kapag ang server ay nasa
      // eksaktong pre-action state pa rin (status/team); ang jobs ay dagdag pang hindi
      // dapat soft-deleted. 0 rows → existing 'zero' path: drop + "changed or removed by
      // the office" — hindi na tahimik na mapapatungan ang mas bagong office state.
      if(item.pre){
        for(const k in item.pre){ const v=item.pre[k]; if(v!=null&&v!=='') q=q.eq(k, v); }
        if((item.table||'jobs')==='jobs') q=q.is('deleted_at', null);
      }
      const r=await q.select('id');
      if(r.error) return {ok:false,kind:_classifyErr(r.error,r.status)};
      const n=Array.isArray(r.data)?r.data.length:0;
      return n>=1?{ok:true}:{ok:false,kind:'zero'};   // 0 rows = wala na / binago na ng office / hindi na writable
    }
    // Try a write now. Transient failure → queue (never lost). Permanent/0-row → TAHASANG
    // bigo, HINDI ipi-pila ang walang pag-asa. Never throws; parehong true/false pa rin
    // ang nakikita ng lahat ng caller.
    async function saveWrite(table, op, match, payload, pre){
      saveWrite.queued=false;   // itinatakda bawat tawag: na-pila ba ang failure na ito?
      // P5: ang IMMEDIATE first attempt ay WALANG pre filters (online at sariwa ang state);
      // ang `pre` ay itinatatak LANG sa queued item para sa replay preconditions.
      let v; try{ v=await _applyItem({table,op,match,payload}); }catch(e){ v={ok:false,kind:'transient'}; }
      if(v.ok||v.kind==='duplicate') return true;   // duplicate = pinatunayan ng server na naisulat na — success iyon
      if(v.kind==='transient'){ enqueueWrite(table,op,match,payload,pre); saveWrite.queued=true; return false; }
      // Permanent/0-row sa UNANG attempt: sabihin agad ang totoo (2B). Ang mga caller ay
      // naka-guard na sa saveWrite.queued kaya WALANG "will sync" na lalabas dito kahit saglit.
      const msg='❌ '+_opLabel(table,op,match)+' was NOT saved — '+(v.kind==='zero'?'the record was not found or is no longer editable':'the server rejected it')+'. Please review and redo it.';
      try{ toast(msg); setSync('error','Save failed'); }catch(_){}
      console.error('[AHBA saveWrite] permanent failure, NOT queued:', table, op, JSON.stringify(match), v.kind);
      return false;
    }
    async function saveJobPatch(id, patch, pre){ return saveWrite('jobs','update',{id}, patch, pre); }
    let _flushing=false;
    async function flushQueue(){
      if(_flushing) return; _flushing=true;
      try{
        if(!_qOwner()) return;                     // walang naka-login — walang ire-replay
        const pass=syncQLoad().map(x=>x.qid);      // snapshot: bawat item, isang tingin per pass
        // P5-CHAIN (owner 2026-10-08): per-JOB dependency gating. Ang sunud-sunod na offline
        // writes sa IISANG JO ay isang chain: kapag ang nauna ay (a) TRANSIENT — ang mga
        // kasunod sa PAREHONG JO ay hindi susubukan sa pass na ito (hawak, hindi binibilang);
        // (b) CONFLICT/PERMANENT/DROPPED — ang mga kasunod ay HINDI NA susubukan sa server
        // kahit kailan (baka magkataong tumugma ang kanilang pre sa office-made na state —
        // hindi iyon katuparan ng chain). Ang IBANG JO at ang attendance/gate_logs ay
        // tuloy-tuloy — walang global head-of-line block (4B-3 P3 intact).
        const _jid=it=>((it.table||'jobs')==='jobs'&&(it.op||'update')==='update')?String((it.match&&it.match.id)||it.id||''):'';
        const heldJobs={};
        const _dropDescendants=jid=>{
          let n=0; const keep=syncQLoad().filter(x=>{ if(_jid(x)===jid && _qMine(x)){ n++; return false; } return true; });
          if(n){ syncQSave(keep);
            try{ toast('⚠ A previous offline change to '+jid+' could not be saved. '+n+' later offline change(s) for this job were not applied. Please review the job and redo them if still needed.'); }catch(_){}
            console.error('AHBA sync: dropped '+n+' dependent item(s) for '+jid);
          }
          return n;
        };
        for(const qid of pass){
          const q0=syncQLoad(); const item=q0.find(x=>x.qid===qid); if(!item) continue;
          if(!item.owner && !item.ouser){
            // Legacy item (bago ang 4B-3): walang may-ari — HUWAG i-replay sa kahit sino,
            // baka hindi kanya. Hawak + isang beses na paalala per session.
            if(!flushQueue._legacyWarned){ flushQueue._legacyWarned=1; try{ toast('⚠ An older unsynced change (from a previous app version) needs review — it will not auto-sync. Please re-check your recent jobs/attendance.'); }catch(_){} console.warn('AHBA sync: unowned legacy item held:', item); }
            continue;
          }
          if(!_qMine(item)) continue;              // (P4) sa ibang user — hawak lang
          const jid=_jid(item);
          if(jid && heldJobs[jid]) continue;       // P5-CHAIN: may transient na nauna sa JO na ito — hawak muna, walang attempt/bilang
          let v; try{ v=await _applyItem(item); }catch(e){ v={ok:false,kind:'transient'}; }
          if(v.ok||v.kind==='duplicate'){ syncQSave(syncQLoad().filter(x=>x.qid!==item.qid)); continue; }   // duplicate sa replay = naisulat na — tapos
          if(v.kind==='permanent'||v.kind==='zero'){
            // (P3) walang-pag-asang item: agad alisin para hindi makaharang; malinaw na mensahe.
            syncQSave(syncQLoad().filter(x=>x.qid!==item.qid));
            try{ toast('⚠ '+_opLabel(item.table,item.op,item.match)+' could not be saved — '+(v.kind==='zero'?'it was changed or removed by the office':'the server rejected it')+'. Please review and redo it if still needed.'); }catch(_){}
            console.error('AHBA sync dropped (permanent):', item);
            if(jid) _dropDescendants(jid);         // P5-CHAIN: bawal nang lumaktaw ang mga descendant
            continue;
          }
          // transient → bump attempts; 25 = backstop na may TIYAK na mensahe
          const cur=syncQLoad(); const it=cur.find(x=>x.qid===item.qid);
          if(it){ it.attempts=(it.attempts||0)+1;
            if(it.attempts>=25){ syncQSave(cur.filter(x=>x.qid!==item.qid)); try{ toast('⚠ '+_opLabel(it.table,it.op,it.match)+' could not sync after many retries — please redo it in the app.'); }catch(_){} console.error('AHBA sync dropped after retries:', it); if(jid) _dropDescendants(jid); }
            else { syncQSave(cur); if(jid) heldJobs[jid]=1; } }   // P5-CHAIN: hawakan ang kasunod ng JO na ito sa pass na ito
          if(!navigator.onLine) break;             // offline — walang silbing ituloy ang pila
        }
      } finally { _flushing=false; }
    }

    // ---------- attendance (time in / time out) ----------
    async function clockIn(){
      try{
        // Reuse today's open attendance row if it already exists (avoid duplicate rows on re-login/refresh).
        await findOpenAttendance();
        if(attendanceId) return;
        const {data,error}=await sb.from('attendance').insert({username:myTeam, work_date:manilaDate()}).select('id,time_in').single();
        if(error) throw error;
        attendanceId = data?.id || null;
        if(data?.time_in) toast('Timed in at '+manilaTime(data.time_in));
      }catch(e){ console.warn('clockIn',e.message); toast('⚠ Time-in NOT saved — weak signal? Close and reopen the app to retry.'); }   // Phase 2B: huwag magpanggap na pumasok ang time-in
    }
    async function findOpenAttendance(){
      try{
        const {data}=await sb.from('attendance').select('id').eq('username',myTeam).is('time_out',null)
          .eq('work_date',manilaDate()).order('time_in',{ascending:false}).limit(1);
        attendanceId = (data && data[0]) ? data[0].id : null;
      }catch(e){ attendanceId=null; }
    }
    async function clockOut(){
      if(!attendanceId) return;
      await saveWrite('attendance','update',{id:attendanceId},{time_out:new Date().toISOString()});   // queued if offline
      attendanceId=null;
    }

    // ---------- GPS location ----------
    function captureLocation(announce, trackReason, area){
      if(!navigator.geolocation){ if(announce)toast('GPS not available on this device'); return; }
      navigator.geolocation.getCurrentPosition(async pos=>{
        const {latitude, longitude} = pos.coords;
        try{
          await sb.from('technicians').update({lat:latitude, lng:longitude, location_at:new Date().toISOString(), updated_at:new Date().toISOString()}).eq('username',myTeam);
          // travel history trail (auto every 20 min + on every status update)
          try{ await sb.from('location_history').insert({username:myTeam, lat:latitude, lng:longitude, area:area||null, reason:trackReason||'auto'}); }catch(e2){}
          if(announce) toast('Location updated');
        }catch(e){ console.warn('loc',e.message); }
      }, err=>{
        console.warn('geo', err.message);
        if(announce || err.code===1) toast('Turn on Location so dispatch can find you');
      }, {enableHighAccuracy:true, timeout:15000, maximumAge:60000});
    }
    function logTrack(reason, area){ captureLocation(false, reason||'status', area); }

    // ---------- notifications ----------
    function askNotify(){ try{ if('Notification' in window && Notification.permission==='default') Notification.requestPermission(); }catch(e){} }
    function notify(title, body){
      try{ if('Notification' in window && Notification.permission==='granted'){ new Notification(title,{body, icon:'icon-192.png'}); } }catch(e){}
      try{ if(navigator.vibrate) navigator.vibrate([120,60,120]); }catch(e){}
      toast(title+(body?(' · '+body):''));
    }
    function audioCtx(){ const C=window.AudioContext||window.webkitAudioContext; if(!C)return null; const ctx=playBeep._c||(playBeep._c=new C()); if(ctx.state==='suspended')ctx.resume(); return ctx; }
    // Unlock audio on any user tap so realtime events (new load/chat) can play sound
    function primeAudio(){ try{ const ctx=audioCtx(); if(ctx&&ctx.state==='suspended')ctx.resume(); }catch(e){} }
    document.addEventListener('pointerdown', primeAudio);
    document.addEventListener('click', primeAudio);
    // Chat sound — short rising two-tone beep
    function playBeep(){ try{ const ctx=audioCtx(); if(!ctx)return; const o=ctx.createOscillator(),g=ctx.createGain(); o.type='sine'; o.frequency.setValueAtTime(880,ctx.currentTime); o.frequency.setValueAtTime(1170,ctx.currentTime+0.12); o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.0001,ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.35,ctx.currentTime+0.02); g.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+0.35); o.start(); o.stop(ctx.currentTime+0.36);}catch(e){} }
    // New-load sound — distinct ascending 4-note chime
    function playLoadSound(){ try{ const ctx=audioCtx(); if(!ctx)return; [523,659,784,1047].forEach((f,i)=>{ const o=ctx.createOscillator(),g=ctx.createGain(); o.type='triangle'; o.frequency.value=f; o.connect(g); g.connect(ctx.destination); const t=ctx.currentTime+i*0.15; g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(0.4,t+0.02); g.gain.exponentialRampToValueAtTime(0.0001,t+0.17); o.start(t); o.stop(t+0.19); }); if(navigator.vibrate)navigator.vibrate([200,80,200]); }catch(e){} }
    // Helper: play a sequence of notes [freq, startOffset, dur]
    function playSeq(notes,type){ try{ const ctx=audioCtx(); if(!ctx)return; notes.forEach(([f,off,dur])=>{ const o=ctx.createOscillator(),g=ctx.createGain(); o.type=type||'sine'; o.frequency.value=f; o.connect(g); g.connect(ctx.destination); const t=ctx.currentTime+off; g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(0.4,t+0.02); g.gain.exponentialRampToValueAtTime(0.0001,t+dur); o.start(t); o.stop(t+dur+0.02); }); }catch(e){} }
    // Sales: JO VALIDATED — quick two-tone rising "ding-dong"
    function playValidatedSound(){ playSeq([[880,0,0.16],[1318,0.16,0.26]],'sine'); if(navigator.vibrate)navigator.vibrate([120,60,120]); }
    // Sales: JO COMPLETED/SUCCESS — bright ascending major arpeggio + sparkle
    function playCompletedSound(){ playSeq([[523,0,0.14],[659,0.13,0.14],[784,0.26,0.14],[1047,0.39,0.34]],'sine'); if(navigator.vibrate)navigator.vibrate([90,50,90,50,200]); }
    // Sales: JO NEGATIVE — somber descending low tones (clearly different)
    function playNegativeSound(){ playSeq([[392,0,0.22],[311,0.22,0.24],[233,0.46,0.40]],'sawtooth'); if(navigator.vibrate)navigator.vibrate([300,120,300]); }
    // Sales: JO CANCELLED — sad slow "wah-wah" downward glide
    function playCancelledSound(){ try{ const ctx=audioCtx(); if(!ctx)return; const o=ctx.createOscillator(),g=ctx.createGain(); o.type='sine'; const t=ctx.currentTime; o.frequency.setValueAtTime(440,t); o.frequency.exponentialRampToValueAtTime(196,t+0.95); o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(0.35,t+0.06); g.gain.exponentialRampToValueAtTime(0.0001,t+1.05); o.start(t); o.stop(t+1.1); if(navigator.vibrate)navigator.vibrate([400,160,250]); }catch(e){} }
    // ---------- Web Push (notifications even when app is closed) ----------
    // ROTATED 2026-08-07: ang private half ng lumang key ay hindi kailanman na-save sa
    // Supabase secrets, kaya bagong keypair — ang registerPush ay awtomatikong
    // nagre-resubscribe ng phone kapag iba ang key ng existing subscription.
    const VAPID_PUBLIC='BMyBroyhiJCI9VTOjNONpkNn1f95J4ay2QChGD6htdZE_hE6h_O_E-kopwp6vJF-EEEGIphvJ_qsZ7mtnpe3QOs';
    function urlB64ToU8(b){ const p='='.repeat((4-b.length%4)%4); const s=(b+p).replace(/-/g,'+').replace(/_/g,'/'); const raw=atob(s); const a=new Uint8Array(raw.length); for(let i=0;i<raw.length;i++)a[i]=raw.charCodeAt(i); return a; }
    async function registerPush(){
      try{
        if(!('serviceWorker' in navigator) || !('PushManager' in window)) return;
        const reg=await navigator.serviceWorker.register('sw.js');
        if(!('Notification' in window)) return;
        let perm=Notification.permission;
        if(perm==='default') perm=await Notification.requestPermission();
        if(perm!=='granted') return;
        let sub=await reg.pushManager.getSubscription();
        // Key rotation: kapag ang existing subscription ay naka-bind sa IBANG VAPID key,
        // i-unsubscribe at burahin ang lumang row para gumawa ng sariwang subscription.
        const curKey=urlB64ToU8(VAPID_PUBLIC);
        if(sub){
          const k=(sub.options&&sub.options.applicationServerKey)?new Uint8Array(sub.options.applicationServerKey):null;
          const same=!!k && k.length===curKey.length && k.every((v,i)=>v===curKey[i]);
          if(!same){ const oldEp=sub.endpoint; try{ await sub.unsubscribe(); }catch(e){} try{ await sb.from('push_subscriptions').delete().eq('endpoint',oldEp); }catch(e){} sub=null; }
        }
        if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:curKey});
        const j=sub.toJSON();
        await sb.from('push_subscriptions').upsert({team:myTeam, role:(myRole==='sales_agent'?'sales':'technician'), endpoint:sub.endpoint, p256dh:j.keys.p256dh, auth:j.keys.auth}, {onConflict:'endpoint'});
      }catch(e){ console.warn('push',e.message); }
    }
    // Fire a phone push (banner kahit sarado ang app) sa isang team/encoder via the
    // send-push Edge Function — best-effort, hindi kailanman haharang sa mismong aksyon.
    // LOCKED DOWN: ang function ay tumatanggap na lang ng TUNAY na user session token
    // (hindi na ang pampublikong key) — kaya ipinapadala natin ang naka-login na session.
    function pushNotify(payload){
      (async()=>{ try{
        let tok=SUPA_KEY;
        try{ const {data:s}=await sb.auth.getSession(); if(s&&s.session&&s.session.access_token) tok=s.session.access_token; }catch(e){}
        await fetch(SUPA_URL+'/functions/v1/send-push',{method:'POST',headers:{'Content-Type':'application/json',apikey:SUPA_KEY,Authorization:'Bearer '+tok},body:JSON.stringify(payload)});
      }catch(e){} })();
    }
    // ---- 🩺 One-click system check (lahat ng mobile user) ----
    // Measures the app + server + internet, gives a plain-English verdict, and refreshes
    // the job list. Read-only + refresh lang — nothing is ever deleted.
    async function mobileSystemCheck(){
      let ov=document.getElementById('mSysOverlay'); if(ov) ov.remove();
      ov=document.createElement('div'); ov.id='mSysOverlay';
      ov.style.cssText='position:fixed;inset:0;z-index:10000;background:rgba(8,44,40,.5);display:flex;align-items:center;justify-content:center;padding:18px';
      ov.innerHTML='<div id="mSysCard" style="background:#fff;border-radius:16px;max-width:420px;width:100%;padding:20px;font:500 13px \'DM Sans\',system-ui;color:#2a3a36;box-shadow:0 24px 60px rgba(0,0,0,.35)"></div>';
      ov.onclick=e=>{ if(e.target===ov) ov.remove(); };
      document.body.appendChild(ov);
      const card=ov.querySelector('#mSysCard');
      card.innerHTML='<b style="font:800 15px Manrope">🩺 Check system</b><div style="margin-top:10px;color:#6b7772">Measuring the app, server, and internet… (~10 seconds)</div>';
      const t=async fn=>{ const s=performance.now(); try{ await fn(); return {ms:Math.round(performance.now()-s),ok:true}; }catch(e){ return {ms:Math.round(performance.now()-s),ok:false}; } };
      let sessOk=false; try{ const {data:s}=await sb.auth.getSession(); sessOk=!!(s&&s.session); }catch(e){}
      const api=[]; for(let i=0;i<3;i++) api.push(await t(async()=>{ const {error}=await sb.from('jobs').select('id').limit(1); if(error) throw error; }));
      const st=[]; for(let i=0;i<2;i++) st.push(await t(()=>fetch('version.json?cb='+Date.now(),{cache:'no-store'}).then(r=>r.text())));
      const avg=a=>Math.round(a.reduce((x,y)=>x+y.ms,0)/a.length);
      const apiAvg=avg(api), stAvg=avg(st), apiFail=api.some(x=>!x.ok);
      let refreshed='—';
      try{
        if(typeof myRole!=='undefined' && myRole==='sales_agent'){ if(typeof saRenderMine==='function') await saRenderMine(); refreshed='orders refreshed ✅'; }
        else if(typeof refresh==='function'){ await refresh(); refreshed='jobs refreshed ✅'; }
      }catch(e){ refreshed='refresh failed'; }
      let verdict,tone;
      if(!sessOk||apiFail){ verdict='⚠ Your session has a problem — press RELOAD APP below to sign in fresh. Nothing is lost.'; tone='#c2503a'; }
      else if(apiAvg>600 && stAvg>450){ verdict=`🌐 The system is HEALTHY — your INTERNET / DATA CONNECTION is slow right now (${apiAvg}ms per call). Nothing to fix in the app; it will recover when the signal improves.`; tone='#b8860b'; }
      else if(apiAvg>600){ verdict=`⚠ The route to the server is slow right now (${apiAvg}ms) but other sites are fast — a temporary network issue. The system itself is healthy; try again later.`; tone='#b8860b'; }
      else { verdict='✅ ALL HEALTHY — the app, server, and connection are fast.'; tone='#0e7a55'; }
      const row=(l,v)=>`<div style="display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #f0f3f1"><span style="color:#6b7772">${l}</span><b style="text-align:right">${v}</b></div>`;
      card.innerHTML='<b style="font:800 15px Manrope">🩺 Check system</b>'
        +`<div style="margin:12px 0;padding:11px 13px;border-radius:10px;background:${tone==='#0e7a55'?'#e9f6f0':'#fff6e0'};color:${tone};font-weight:700">${verdict}</div>`
        +row('Session', sessOk?'✅ OK':'⚠ sign in again')
        +row('Server speed (3 calls)', apiAvg+'ms '+(apiAvg<=450?'✅':'🐌'))
        +row('Site / internet speed', stAvg+'ms '+(stAvg<=450?'✅':'🐌'))
        +row('My data', refreshed)
        +'<div style="font-size:10.5px;color:#9aa6a2;margin-top:8px">Reload app = a fresh start. No data is ever deleted — only unsaved typing in an open form is lost.</div>'
        +'<div style="display:flex;gap:8px;margin-top:12px"><button onclick="location.reload()" style="flex:1;border:0;background:#082c28;color:#fff;border-radius:10px;padding:12px;font:700 13px system-ui">🔄 Reload app</button><button onclick="document.getElementById(&quot;mSysOverlay&quot;).remove()" style="flex:1;border:1px solid #dfe5df;background:#fff;border-radius:10px;padding:12px;font:700 13px system-ui">Close</button></div>';
    }
    // iOS only allows the notification-permission prompt from a USER TAP (never from the
    // automatic registerPush at boot), kaya isang one-time button ang hinihingi nito:
    // lumalabas lang habang 'default' pa ang permission, nawawala pagka-grant/deny.
    function notifPromptCheck(){
      try{
        if(!('Notification' in window) || !('PushManager' in window)) return;   // unsupported (e.g. iOS Safari tab — needs Add to Home Screen)
        const old=document.getElementById('notifBanner');
        if(Notification.permission!=='default'){ if(old) old.remove(); return; }
        if(old) return;
        const b=document.createElement('button'); b.id='notifBanner';
        b.textContent='🔔 Tap to enable notifications';
        b.style.cssText='position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom) + 14px);z-index:60;border:0;background:#082c28;color:#c9f36a;border-radius:12px;padding:13px;font:700 13px "DM Sans",system-ui;box-shadow:0 10px 24px rgba(8,44,40,.35)';
        b.onclick=async ()=>{ b.disabled=true; try{ await registerPush(); }catch(e){} if(Notification.permission!=='default') b.remove(); else b.disabled=false; };
        document.body.appendChild(b);
      }catch(e){}
    }

    // ---------- team chat ----------
    let chatChan=null, chatMsgs=[], chatUnread=0;
    function fmtChatTime(ts){ return new Date(ts).toLocaleString('en-PH',{timeZone:TZ,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); }
    // ----- threaded chat: broadcast (dispatch/team) + private DMs -----
    const myCode=()=>'T:'+myTeam;                 // this mobile user's canonical chat code
    const dmPair=peer=>[myCode(),peer].sort();    // sorted pair for a DM thread
    let chatThread={kind:'bcast'};                // current open thread
    let chatContacts=[];                          // [{code,label,kind}] for the picker
    const chatUnreadBy={};                         // threadKey -> unread count
    function curThreadKey(){ return chatThread.kind==='dm' ? ('dm:'+chatThread.code) : 'bcast'; }
    function threadKeyOf(m){ if(m.dm_a){ const peer=(m.dm_a===myCode())?m.dm_b:m.dm_a; return 'dm:'+peer; } return 'bcast'; }
    function codeLabel(code){ const c=chatContacts.find(x=>x.code===code); if(c) return c.label; if(code&&code.startsWith('C:')) return code.slice(2); if(code&&code.startsWith('T:')) return 'Team '+code.slice(2); return code||''; }
    async function buildChatContacts(){
      const list=[];
      try{ const {data}=await sb.from('console_contacts').select('*'); (data||[]).forEach(u=>list.push({code:'C:'+u.username,label:(u.display_name||u.username)+(u.role_label?(' · '+u.role_label):''),kind:'console'})); }catch(e){}
      if(myRole==='sales_agent'){
        try{ const {data}=await sb.from('jobs').select('team').eq('created_by',myTeam).not('team','is',null); const seen={}; (data||[]).forEach(j=>{ if(j.team&&!seen[j.team]){ seen[j.team]=1; list.push({code:'T:'+j.team,label:'Team '+j.team,kind:'team'}); } }); }catch(e){}
      }
      try{ const me=myCode();
        const q1=await sb.from('team_messages').select('dm_a,dm_b').eq('dm_a',me).limit(500);
        const q2=await sb.from('team_messages').select('dm_a,dm_b').eq('dm_b',me).limit(500);
        const peers={}; [...(q1.data||[]),...(q2.data||[])].forEach(r=>{ const peer=(r.dm_a===me)?r.dm_b:r.dm_a; if(peer) peers[peer]=1; });
        Object.keys(peers).forEach(code=>{ if(!list.find(x=>x.code===code)) list.push({code,label:codeLabel(code),kind:code.startsWith('C:')?'console':'team'}); });
      }catch(e){}
      chatContacts=list; renderChatRecipients();
    }
    function renderChatRecipients(){
      const sel=$('#chatTo'); if(!sel)return;
      sel.innerHTML=['<option value="">📢 Dispatch (team broadcast)</option>'].concat(
        chatContacts.map(c=>`<option value="${c.code}">${(c.kind==='console'?'🔒 ':'🔒👷 ')+(c.label||'').replace(/</g,'&lt;')}</option>`)).join('');
      sel.value=(chatThread.kind==='dm')?chatThread.code:'';
    }
    function selectChatThread(val){
      chatThread = val ? {kind:'dm',code:val} : {kind:'bcast'};
      $('#chatTitle').textContent = chatThread.kind==='dm' ? ('💬 '+codeLabel(val)) : '💬 Messages with Dispatch';
      chatUnreadBy[curThreadKey()]=0; recomputeChatBadge(); loadChat();
    }
    function renderChat(){
      const el=$('#chatList'); if(!el)return;
      el.innerHTML=chatMsgs.length?chatMsgs.map(m=>{
        const mine=(m.role==='team' && m.team===myTeam);
        const who=mine?'You':((m.sender||(m.role==='dispatch'?'Dispatch':(m.team||''))));
        const roleTag=(!mine && m.role==='dispatch' && m.sender_role)?(' · '+String(m.sender_role).replace(/</g,'&lt;')):'';
        const img=m.image_path?`<a class="dc-ph" href="${pubUrl(m.image_path)}" data-lbn="${String(who||'Chat').replace(/"/g,'&quot;').replace(/</g,'&lt;')}" rel="noopener"><img src="${pubUrl(m.image_path)}" alt="photo" style="max-width:100%;max-height:220px;border-radius:9px;display:block"></a>`:'';
        const txt=(m.body||'').trim()?`<div>${(m.body||'').replace(/</g,'&lt;')}</div>`:'';
        const bubble=`<div style="background:${mine?'#18a57b':'#eef1ed'};color:${mine?'#fff':'#26352f'};padding:${img&&!txt?'4px':'8px 11px'};border-radius:12px;font-size:13px;display:flex;flex-direction:column;gap:5px">${img}${txt}</div>`;
        return `<div style="align-self:${mine?'flex-end':'flex-start'};max-width:80%">${bubble}<div style="font-size:9px;color:#9aa6a2;margin-top:2px;text-align:${mine?'right':'left'}">${String(who).replace(/</g,'&lt;')}${roleTag} · ${fmtChatTime(m.created_at)}</div></div>`;
      }).join(''):'<div style="text-align:center;color:#9aa6a2;font-size:12px;padding:20px">No messages yet. Say hello 👋</div>';
      el.querySelectorAll('a.dc-ph').forEach(a=>a.onclick=e=>{e.preventDefault();openLightbox([{url:a.href,label:'Chat photo',name:a.dataset.lbn||'Chat'}],0);});
      el.scrollTop=el.scrollHeight;
    }
    async function loadChat(){
      try{
        let q=sb.from('team_messages').select('*').order('created_at',{ascending:true}).limit(200);
        if(chatThread.kind==='dm'){ const [a,b]=dmPair(chatThread.code); q=q.eq('dm_a',a).eq('dm_b',b); }
        else { q=q.eq('team',myTeam).is('dm_a',null); }
        const {data}=await q; chatMsgs=data||[]; renderChat();
      }catch(e){}
    }
    function openChat(){ $('#chatBack').classList.remove('hidden'); $('#chatModal').classList.remove('hidden'); buildChatContacts(); chatUnreadBy[curThreadKey()]=0; recomputeChatBadge(); loadChat(); setTimeout(()=>$('#chatInput')?.focus(),100); }
    function closeChat(){ $('#chatBack').classList.add('hidden'); $('#chatModal').classList.add('hidden'); }
    let chatPhotoFile=null;   // pending chat image (mobile)
    function setChatPhoto(file){ chatPhotoFile=file||null; const t=$('#chatPhotoThumb'); if(t){ t.innerHTML=chatPhotoFile?`<span style="position:relative;display:inline-block"><img src="${URL.createObjectURL(chatPhotoFile)}" alt="" style="height:46px;border-radius:7px;display:block"><button type="button" id="chatPhotoDel" style="position:absolute;top:-6px;right:-6px;background:#c2503a;color:#fff;border:0;border-radius:50%;width:18px;height:18px;font-size:10px;line-height:1;padding:0">✕</button></span>`:''; const d=$('#chatPhotoDel'); if(d) d.onclick=()=>{ setChatPhoto(null); if($('#chat_photo_cam'))$('#chat_photo_cam').value=''; if($('#chat_photo_alb'))$('#chat_photo_alb').value=''; }; } }
    async function uploadChatPhoto(file){
      const blob=await compressImage(file,1200,140);
      const path=`chat/${Date.now()}_${Math.random().toString(36).slice(2,7)}.jpg`;
      const {error}=await sb.storage.from('job-photos').upload(path,blob,{contentType:'image/jpeg',upsert:false});
      if(error) throw error; return path;
    }
    async function sendChat(){
      const v=$('#chatInput').value.trim(); if(!v && !chatPhotoFile)return;
      const row={team:myTeam, sender:(myName||myTeam), role:'team', body:v};
      if(chatThread.kind==='dm'){ const [a,b]=dmPair(chatThread.code); row.dm_a=a; row.dm_b=b; }
      if(chatPhotoFile){ try{ row.image_path=await uploadChatPhoto(chatPhotoFile); }catch(e){ toast('Photo upload failed'); return; } }
      $('#chatInput').value=''; setChatPhoto(null); if($('#chat_photo_cam'))$('#chat_photo_cam').value=''; if($('#chat_photo_alb'))$('#chat_photo_alb').value='';
      try{ const {error}=await sb.from('team_messages').insert(row); if(error) throw error; }catch(e){ toast('❌ Message NOT sent — '+(e.message||'network error')); }   // Phase 2B: supabase-js doesn't throw on {error}
    }
    function recomputeChatBadge(){ chatUnread=Object.values(chatUnreadBy).reduce((a,b)=>a+(b||0),0); updateChatBadge(); }
    function updateChatBadge(){ [['#chatBadge'],['#chatFabBadge']].forEach(([id])=>{const b=$(id); if(b){ b.textContent=chatUnread; b.classList.toggle('hidden', chatUnread<=0); }}); }

    // ---------- announcements ----------
    let annChan=null, annList=[], annSeen=0, annUnread=0;
    function audienceOk(a){ const aud=(a.audience||'all');
      if(aud==='ahba') return /^AHBA_/i.test(myTeam||'');   // AHBA only — hindi makikita ng subcon
      return aud==='all' || (myRole==='sales_agent'?aud==='sales':aud==='technician'); }
    function renderAnn(){
      const el=$('#annList'); if(!el)return; const list=annList.filter(audienceOk);
      el.innerHTML=list.length?list.map(a=>`<div style="border:1px solid #e3e8e2;border-radius:11px;padding:11px">${a.photo_path?`<img src="${pubUrl(a.photo_path)}" data-annp="${pubUrl(a.photo_path)}" data-annt="${(a.title||'Announcement').replace(/</g,'&lt;').replace(/"/g,'&quot;')}" alt="" style="width:100%;max-height:200px;object-fit:cover;border-radius:9px;margin-bottom:8px;cursor:zoom-in">`:''}<div style="font-weight:800;font-size:13px;color:#0e2b27">${a.photo_path?'🏆 ':''}${(a.title||'Announcement').replace(/</g,'&lt;')}</div><div style="font-size:12px;color:#3a4a45;margin-top:3px;white-space:pre-wrap">${(a.body||'').replace(/</g,'&lt;')}</div><div style="font-size:9px;color:#9aa6a2;margin-top:5px">${a.audience||'all'} · ${fmtChatTime(a.created_at)}</div></div>`).join(''):'<div style="text-align:center;color:#9aa6a2;font-size:12px;padding:20px">No announcements.</div>';
      const annImgs=[...el.querySelectorAll('[data-annp]')];
      const annItems=annImgs.map(im=>({url:im.dataset.annp,label:im.dataset.annt||'Announcement',name:'AHBA announcement'}));
      annImgs.forEach((im,i)=>im.onclick=()=>openLightbox(annItems,i));
    }
    async function loadAnn(){
      try{ const {data}=await sb.from('announcements').select('*').order('created_at',{ascending:false}).limit(50); annList=data||[]; annSeen=annList.filter(audienceOk).length; renderAnn(); renderAnnBanner(); }catch(e){}
    }
    // Banner: app stays CLEAN when there's nothing. Recognition (with photo) stays the
    // whole month it was posted; a regular announcement shows until dismissed.
    function pickBanner(){
      // Fixed announcement bar: show the latest active announcement for this audience.
      // It STAYS until the console removes it (no user dismiss).
      const list=annList.filter(audienceOk);
      if(!list.length) return null;
      const a=list[0];
      return {a, recognition:!!a.photo_path};
    }
    function renderAnnBanner(){
      const wrap=$('#annBanner'); if(!wrap) return;
      const inApp = !$('#appView').classList.contains('hidden') || !$('#saView').classList.contains('hidden');
      const list = inApp ? annList.filter(audienceOk) : [];
      const reg = list[0];                        // latest announcement (any) → text bar
      const rec = list.find(a=>a.photo_path);     // latest recognition (photo) → picture banner
      if(!reg && !rec){ wrap.classList.add('hidden'); wrap.innerHTML=''; return; }
      const esc=s=>(s||'').replace(/</g,'&lt;');
      let html='';
      // Regular announcement bar stays even when a picture banner is shown.
      if(reg){
        html+=`<div class="ann-open" style="display:flex;gap:11px;align-items:center;padding:11px 13px;background:#0e3531;color:#eaf5f1;cursor:pointer;border-radius:12px;margin-bottom:6px"><div style="min-width:0;flex:1"><div style="font-size:10px;font-weight:800;letter-spacing:.04em;opacity:.85">📢 Announcement</div><div style="font-weight:800;font-size:14px;margin:1px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(reg.title||'Announcement')}</div><div style="font-size:11px;opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((reg.body||'').slice(0,90))}</div></div></div>`;
      }
      // Recognition picture banner — full large image, title overlaid on top.
      if(rec){
        html+=`<div class="ann-open" style="position:relative;cursor:pointer;border-radius:12px;overflow:hidden;background:#081c18">
          <img src="${pubUrl(rec.photo_path)}" alt="" style="width:100%;height:auto;max-height:64vh;object-fit:contain;display:block;background:#081c18">
          <div style="position:absolute;left:0;right:0;top:0;padding:12px 14px 30px;background:linear-gradient(to bottom,rgba(6,24,20,.82),rgba(6,24,20,0));color:#fff">
            <div style="font-weight:800;font-size:17px;line-height:1.25;text-shadow:0 1px 4px rgba(0,0,0,.55)">${esc(rec.photo_caption||rec.title||'')}</div>
          </div></div>`;
      }
      wrap.innerHTML=html;
      wrap.classList.remove('hidden');
      wrap.querySelectorAll('.ann-open').forEach(el=>el.onclick=openAnn);
    }
    function openAnn(){ annUnread=0; updateAnnBadge(); $('#annBack').classList.remove('hidden'); $('#annModal').classList.remove('hidden'); loadAnn(); }
    function closeAnn(){ $('#annBack').classList.add('hidden'); $('#annModal').classList.add('hidden'); }
    function updateAnnBadge(){ const b=$('#annBadge'); if(!b)return; b.textContent=annUnread; b.classList.toggle('hidden', annUnread<=0); }

    function startComms(){
      askNotify(); registerPush(); notifPromptCheck(); loadChat(); loadAnn();
      if(chatChan) sb.removeChannel(chatChan);
      // No team filter: RLS delivers only messages this user may read (their team
      // broadcast + their private DMs). We route each one to the right thread.
      chatChan=sb.channel('chat-all-'+myTeam).on('postgres_changes',{event:'INSERT',schema:'public',table:'team_messages'},p=>{
        const m=p.new; if(!m) return;
        const tk=threadKeyOf(m);
        const mine=(m.role==='team' && m.team===myTeam);   // a message I sent
        const open=!$('#chatModal').classList.contains('hidden');
        const onThisThread = open && tk===curThreadKey();
        if(onThisThread){ chatMsgs.push(m); renderChat(); }
        if(!mine){
          playBeep();
          if(!onThisThread){ chatUnreadBy[tk]=(chatUnreadBy[tk]||0)+1; recomputeChatBadge(); notify('💬 '+(m.sender||'Message'), m.body||(m.image_path?'📷 Photo':'')); }
        }
      }).subscribe();
      if(annChan) sb.removeChannel(annChan);
      annChan=sb.channel('ann-all').on('postgres_changes',{event:'*',schema:'public',table:'announcements'},p=>{
        if(p.eventType==='DELETE'){ const id=p.old&&p.old.id; annList=annList.filter(x=>x.id!==id); renderAnn(); renderAnnBanner(); return; }
        const a=p.new; if(!a) return; annList=annList.filter(x=>x.id!==a.id); annList.unshift(a);
        if(audienceOk(a)){ if($('#annModal').classList.contains('hidden')){ annUnread++; updateAnnBadge(); notify('📢 '+(a.title||'Announcement'), a.body); } }
        renderAnn(); renderAnnBanner();
      }).subscribe();
    }
    function showErr(id,msg){const e=$(id);e.textContent=msg;e.classList.add('show')}
    function clearErr(id){$(id).classList.remove('show')}

    const FLOW = {
      assigned:{label:'Assigned',next:'en-route',action:'Start travel',icon:'truck',cls:'go'},
      'en-route':{label:'On the way',next:'on-site',action:'Arrived',icon:'pin',cls:'go'},
      'on-site':{label:'On site',next:'in-progress',action:'Start work',icon:'play',cls:'go'},
      'in-progress':{label:'Working',next:'completed',action:'Mark complete',icon:'check',cls:'done'},
      completed:{label:'Completed',next:null,action:null},
      pending:{label:'Awaiting dispatch',next:null,action:null}
    };
    const statusLabel = s => (FLOW[s]?.label) || ({negative:'Incomplete',cancelled:'Cancelled',rejected:'Rejected',for_validation:'For validation'}[s]) || s;

    // ---------- views ----------
    function show(view){['loginView','pwView','shiftView','appView','saView','secView','qaView','fmsView'].forEach(v=>{const el=$('#'+v); if(el) el.classList.toggle('hidden', v!==view);});const inApp=(view==='appView'||view==='saView'||view==='secView'||view==='qaView'||view==='fmsView');$('#menuBtn').classList.toggle('hidden', !inApp);const hrb=$('#btnHardRefresh');if(hrb)hrb.classList.toggle('hidden', !inApp);const jtk=$('#jtTickets');if(jtk)jtk.classList.toggle('hidden', !(view==='appView'&&/^AHBA/i.test(myTeam||'')));$('#chatFab')&&$('#chatFab').classList.toggle('hidden', !(view==='appView'||view==='saView'||view==='qaView'));$('#menuPop').classList.add('hidden');try{renderAnnBanner();}catch(e){}}

    // ---------- shift setup (account + crew) ----------
    // Work accounts now come from the org-scoped `work_accounts` table (see openShift) — no hardcoded list,
    // so no org's account names ship in the shared client and each org sees only its own pool.
    let shiftAccount='', shiftDriver='', shiftTech1='', shiftTech2='';
    function shiftKey(){ return 'ahba_shift_'+myTeam; }
    async function takenAccounts(){
      // accounts currently in use by OTHER teams that are still timed in today
      const taken={};
      try{
        const {data}=await sb.from('attendance').select('username,work_account,time_out').eq('work_date',manilaDate());
        (data||[]).forEach(a=>{ if(a.work_account && !a.time_out && a.username!==myTeam) taken[a.work_account]=a.username; });
      }catch(e){}
      return taken;
    }
    async function openShift(){
      const sel=$('#sf_account');
      const taken=await takenAccounts();
      // Org-scoped work accounts: RLS returns ONLY this org's pool — subcon sees their own, GC sees theirs.
      let names=[]; const sharedSet=new Set();
      try{ const {data}=await sb.from('work_accounts').select('name,shared').eq('active',true).order('name');
        names=(data||[]).map(r=>r.name).filter(Boolean);
        (data||[]).forEach(r=>{ if(r.shared && r.name) sharedSet.add(r.name); });
      }catch(e){}
      // 🔒 EXCLUSIVE locks (owner 2026-11-20): ang account na naka-lock sa IBANG
      // user ay hindi mapipili — disabled na may "reserved" label. Account names
      // lang ang ibinabalik ng RPC (hindi kung kanino), at may server-side
      // trigger pa sa attendance bilang hard guard. Fail-open kung wala ang RPC.
      const reserved=new Set();
      try{ const {data:rv}=await sb.rpc('get_locked_accounts'); (rv||[]).forEach(a=>{ if(a) reserved.add(a); }); }catch(e){}
      // NO hardcoded fallback — an empty pool must stay empty; otherwise a subcon would leak the GC list.
      sel.innerHTML=names.length?'<option value="">— Select account —</option>':'<option value="">— Walang work account na naka-assign. Contact admin. —</option>';
      names.forEach(a=>{ const o=document.createElement('option'); o.value=a;
        // Reserved (locked sa ibang team) ang pinakamataas na priyoridad — kahit shared pa ito.
        if(reserved.has(a)){ o.textContent=a+' — 🔒 reserved'; o.disabled=true; }
        // Shared accounts can be used by multiple devices at once — never disabled, even if another team is on it.
        else if(taken[a] && !sharedSet.has(a)){ o.textContent=a+' — in use'; o.disabled=true; }
        else if(sharedSet.has(a)){ o.textContent=a+(taken[a]?' — shared (in use)':' — shared'); }
        else { o.textContent=a; }
        sel.appendChild(o); });
      // No auto-select of the account — the user must pick it manually each login.
      // (Crew names may prefill for convenience, but the account is always left blank.)
      sel.value='';
      sel.disabled=false;
      // 🔒 Auto-assigned work account (owner 2026-11-20): kapag may assignment ang
      // user na ito sa work_account_locks (sariling row lang ang nababasa via RLS),
      // awtomatikong napipili ang account; kapag LOCKED, hindi na mapapalitan.
      // Fail-open: kapag wala pa ang SQL, offline, o wala sa active pool ang
      // naka-assign na account — normal na malayang pagpili, walang maba-block.
      try{
        const {data:wl}=await sb.from('work_account_locks').select('account,locked').limit(1);
        const asg=(wl&&wl[0])||null;
        if(asg && asg.account && names.includes(asg.account)){
          sel.value=asg.account;
          if(asg.locked) sel.disabled=true;
        }
      }catch(e){}
      try{ const s=JSON.parse(localStorage.getItem(shiftKey())||'null');
        if(s && s.date===manilaDate()){ $('#sf_driver').value=s.driver||''; $('#sf_tech1').value=s.tech1||''; $('#sf_tech2').value=s.tech2||''; }
      }catch(e){}
      // AHBA_OMT = One-Man Team: only Account + Technician name; no Driver / Tech 2.
      const omt=/OMT/i.test(myTeam||'');
      const dw=$('#sf_driver_wrap'), t2w=$('#sf_tech2_wrap'), lab=$('#sf_tech1_label');
      if(dw) dw.style.display=omt?'none':''; if(t2w) t2w.style.display=omt?'none':'';
      if(lab) lab.textContent=omt?'Technician name *':'Technician 1 *';
      shiftRosterApply();   // 📋 dropdowns kapag may crew_roster (fail-open kung wala)
      clearErr('#shiftErr'); show('shiftView');
    }
    // 📋 Crew roster dropdowns (owner 2026-11-20): kapag may crew_roster sa server,
    // ang Driver / Technician 1 / Technician 2 ay nagiging dropdown — DRIVERS lang
    // ang mapipili sa Driver, TECHNICIANS lang sa Tech 1/2. Hiwalay na masterlist
    // bawat role (supabase-crew-roster.sql; ang taong pareho ang role ay dalawang
    // row). FAIL-OPEN: kapag walang roster rows, offline, o hindi pa tumakbo ang
    // SQL, nananatiling free-type ang fields — walang technician na maba-block.
    let crewRoster=null;   // null = hindi pa nahihila · [] = wala/palya (free-type) · [...] = roster
    async function shiftRosterApply(){
      // Owner 2026-11-20: GC (AHBA_*) mobile users LANG ang may roster dropdowns —
      // ang subcon teams ay nananatiling free-type (hindi applicable sa kanila ang
      // GC masterlist, at hindi nila dapat makita; may RLS din sa server).
      if(!/^AHBA_/i.test(myTeam||'')) return;
      if(crewRoster===null){
        try{
          const {data,error}=await sb.from('crew_roster').select('name,role').eq('active',true).order('name');
          crewRoster=(!error&&Array.isArray(data))?data:[];
        }catch(e){ crewRoster=[]; }
      }
      if(!crewRoster.length) return;   // walang masterlist — manatili sa free-type
      const names=role=>crewRoster.filter(r=>r.role===role&&r.name&&String(r.name).trim()).map(r=>String(r.name).trim());
      const drivers=[...new Set(names('driver'))], techsAll=[...new Set(names('technician'))];
      // Owner 2026-11-20: ang DRIVER/INSTALLER ay pwede sa pareho pero PRIORITY bilang
      // driver — sa Technician dropdown, ang mga purong technician ang nasa itaas at
      // ang mga driver ay nasa dulo sa ilalim ng "Drivers (backup)" na separator.
      const dset=new Set(drivers);
      const techsMain=techsAll.filter(n=>!dset.has(n)), techsBackup=techsAll.filter(n=>dset.has(n));
      // ★ Suggestion (owner 2026-11-20): mula sa attendance history ng user
      // account na ito, ang mga pangalang madalas nilang idineklara ay inilalagay
      // sa PINAKAITAAS ng dropdown — hindi na nila hahanapin pa. Hanggang 3 bawat
      // role, dapat nasa roster pa rin (case-insensitive match sa canonical name).
      // Fail-open: palyadong history fetch = walang suggestions, normal ang lista.
      let favD=[], favT=[];
      try{
        const {data:hist}=await sb.from('attendance').select('crew_driver,crew_tech1,crew_tech2').eq('username',myTeam).order('work_date',{ascending:false}).limit(30);
        const cnt={};
        (hist||[]).forEach(a=>[a.crew_driver,a.crew_tech1,a.crew_tech2].forEach((n,i)=>{
          n=String(n||'').trim().toUpperCase(); if(!n) return;
          const k=(i===0?'D:':'T:')+n; cnt[k]=(cnt[k]||0)+1;
        }));
        // Pantay na bilang → mas bago ang nauuna (insertion order mula sa desc history + stable sort)
        const top=p=>Object.keys(cnt).filter(k=>k.startsWith(p)).sort((a,b)=>cnt[b]-cnt[a]).map(k=>k.slice(2));
        const canon=(list,n)=>list.find(x=>x.toUpperCase()===n);
        favD=top('D:').map(n=>canon(drivers,n)).filter(Boolean).slice(0,3);
        favT=top('T:').map(n=>canon(techsAll,n)).filter(Boolean).slice(0,3);
      }catch(e){}
      const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const toSel=(id,groups,ph)=>{
        const flat=groups.flatMap(g=>g.list);
        const old=$('#'+id); if(!old||!flat.length) return;
        const cur=(old.value||'').trim();
        const sel=document.createElement('select');
        sel.id=id;
        sel.innerHTML='<option value="">'+ph+'</option>'+groups.map(g=>
          (g.label&&g.list.length?'<option value="" disabled>— '+esc(g.label)+' —</option>':'')
          +g.list.map(n=>'<option>'+esc(n)+'</option>').join('')).join('');
        old.replaceWith(sel);
        if(cur && flat.includes(cur)) sel.value=cur;   // panatilihin ang prefill kung nasa listahan
      };
      toSel('sf_driver',[{label:favD.length?'★ Suggestion':'',list:favD},{label:favD.length?'All drivers':'',list:drivers}],'— Select driver —');
      toSel('sf_tech1',[{label:favT.length?'★ Suggestion':'',list:favT},{label:favT.length?'Technicians':'',list:techsMain},{label:'Drivers (backup)',list:techsBackup}],'— Select technician —');
      toSel('sf_tech2',[{label:favT.length?'★ Suggestion':'',list:favT},{label:favT.length?'Technicians':'',list:techsMain},{label:'Drivers (backup)',list:techsBackup}],'— None —');
    }

    // ---------- sales agent ----------
    function startSA(){ $('#teamName').textContent=headerName(); show('saView'); saSwitch('new'); saRenderDocs(); populatePlans(); toggleAddonCount(); startComms(); primeSalesStatus(); startSalesWatch(); saLoadSecReq(); saApplyMode(); saBrgyWire(); const dsel=$('#sa_district'); if(dsel&&!dsel._wired){ dsel._wired=true; dsel.onchange=()=>populateSaBrgys(dsel.value); } }
    // Owner 2026-11-05: Secondary contact no. ay MANDATORY sa encoding — laging
    // required sa GC agents (AHBA_*), at per-contractor via orgs flag sa server
    // (my_secondary_contact_required RPC). saSecReq null = RPC hindi pa sumagot
    // (offline o wala pa ang SQL) — GC pa rin ang enforced via prefix fallback,
    // para "effective immediately" sa GC kahit wala pang backend config.
    let saSecReq=null;
    function saSecReqNow(){ return (saSecReq===true) || /^AHBA_/i.test(myTeam||''); }
    async function saLoadSecReq(){
      try{ const {data,error}=await sb.rpc('my_secondary_contact_required'); if(!error) saSecReq=(data===true); }catch(e){}
      const lb=$('#sa_ocn_label'); if(lb) lb.textContent=saSecReqNow()?'Secondary contact no. * (11 digits)':'Secondary contact no. (11 digits, optional)';
    }
    // Load current statuses once at startup so we can detect future changes (without sounding on first load)
    async function primeSalesStatus(){ try{ const {data}=await sb.from('jobs').select('id,status').eq('created_by',myTeam); (data||[]).forEach(j=>{ saStatus[j.id]=j.status; }); }catch(e){} }

    // ---------- SECURITY (gate-out validation) ----------
    let secTab='out';
    function startSecurity(){ $('#teamName').textContent=headerName(); show('secView'); secSwitch(secTab); initSecMap(); setTimeout(()=>{ if(secMap) secMap.invalidateSize(); },200); renderSecMapPins(); loadSecTeams(); clearInterval(startSecurity._t); startSecurity._t=setInterval(()=>{ loadSecTeams(); renderSecMapPins(); },20000); }

    // ---------- QA INSPECTOR (module in mobile-qa.js; mounted lazily) ----------
    let _qaMount=null;
    function startQA(){
      $('#teamName').textContent=headerName(); show('qaView'); try{ startComms(); }catch(e){}
      try{ if(typeof napPilotInit==='function') napPilotInit(); }catch(e){}   // NAP pilot: QA inspectors never reach startApp
      if(_qaMount){ _qaMount.refresh(); return; }
      if(!window.QaApi||!window.MobileQA||!window.QaCore){ $('#qaView').innerHTML='<div style="padding:24px;text-align:center;color:#9aa6a2">QA module not loaded — i-refresh ang app.</div>'; return; }
      const api=QaApi.create(sb,{username:myTeam,supaUrl:SUPA_URL});
      _qaMount=MobileQA.mount($('#qaView'),{api,user:{username:myTeam,display_name:myName},deps:{toast,compressImage,buildStamp,pushNotify,
        getPos:()=>_getPos().then(p=>(p&&p.coords)?{lat:p.coords.latitude,lng:p.coords.longitude}:null).catch(()=>null)}});
    }

    // ---------- FLEET (module in mobile-fms.js): daily BLOWBAGETS checklist gate before the first load + "Report vehicle concern" ----------
    // Pushes (Security "dispatched", fleet admins, equipment missing) are sent by the fms.submit_daily_check RPC on the server — nothing to send from here.
    let _fmsMount=null;
    function fmsApi(){ return FmsApi.create(sb,{username:myTeam,supaUrl:SUPA_URL}); }
    function fmsMount(next,openConcern){
      $('#teamName').textContent=headerName(); show('fmsView');
      if(_fmsMount) _fmsMount.destroy();
      const root=$('#fmsView'); root.innerHTML='';
      const bar=document.createElement('div'); bar.style.cssText='padding:8px 12px 0;display:flex;justify-content:flex-end';
      bar.innerHTML='<button type="button" id="fmsHostBack" style="background:none;border:0;color:#127b5d;font-weight:800;font-size:12px;cursor:pointer">'+(openConcern?'↩ Back to jobs':'Skip for now →')+'</button>';
      const host=document.createElement('div'); root.appendChild(bar); root.appendChild(host);
      const done=()=>{ if(_fmsMount){_fmsMount.destroy();_fmsMount=null;} root.innerHTML=''; next(); };
      bar.querySelector('#fmsHostBack').onclick=done;                                   // never traps the technician (offline, wrong vehicle, no time)
      _fmsMount=MobileFMS.mount(host,{api:fmsApi(),user:{username:myTeam,display_name:myName,driver:shiftDriver},deps:{toast,compressImage,notify:()=>{}},onConfirmed:done});
      if(openConcern) _fmsMount.openConcern();
    }
    function startFMSGate(next){
      if(!window.FmsApi||!window.MobileFMS||!/^AHBA/i.test(myTeam||'')){ next(); return; }       // module missing / not a technician team → never block
      let guard=setTimeout(()=>{ guard=null; next(); },6000);                                   // slow network → let them work
      fmsApi().todayCheck(myTeam).then(c=>{ if(guard===null) return; clearTimeout(guard); if(c){ next(); return; } fmsMount(next,false); })
        .catch(()=>{ if(guard!==null){ clearTimeout(guard); next(); } });                       // schema not exposed / RLS error → never block
    }
    function openFMSConcern(){ if(!window.FmsApi||!window.MobileFMS){ toast('Fleet module not loaded — i-refresh ang app'); return; } fmsMount(()=>startApp(),true); }

    function secSwitch(tab){
      secTab=tab;
      $$('.sec-tab').forEach(b=>b.classList.toggle('active', b.dataset.sectab===tab));
      $('#secOutPane').classList.toggle('hidden', tab!=='out');
      $('#secInPane').classList.toggle('hidden', tab!=='in');
    }
    // ---- Home screen: live team map (VIEW-ONLY, online pins, no history) ----
    let secMap=null, secMarkers={};
    function initSecMap(){
      if(secMap||typeof L==='undefined'||!document.getElementById('secMap'))return;
      secMap=L.map('secMap',{zoomControl:true,attributionControl:false}).setView([14.5995,120.9842],11);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19}).addTo(secMap);
    }
    async function renderSecMapPins(){
      initSecMap(); if(!secMap) return;
      const today=manilaDate(); let rows=[];
      try{ const {data}=await sb.from('technicians').select('username,area,lat,lng,location_at'); rows=data||[]; }catch(e){}
      const seen={};
      rows.forEach(t=>{
        if(t.lat==null||t.lng==null||!t.location_at) return;
        if(new Date(t.location_at).toLocaleDateString('en-CA',{timeZone:TZ})!==today) return;
        if((Date.now()-new Date(t.location_at))>=15*60*1000) return;     // online only (≤15 min)
        seen[t.username]=1;
        const popup=`<b>${t.username}</b><br>${t.area||''}<br>Updated ${manilaTime(t.location_at)}`;
        if(secMarkers[t.username]) secMarkers[t.username].setLatLng([t.lat,t.lng]).bindPopup(popup);
        else secMarkers[t.username]=L.circleMarker([t.lat,t.lng],{radius:9,weight:2,color:'#18a57b',fillColor:'#18a57b',fillOpacity:.9}).addTo(secMap).bindPopup(popup);
      });
      Object.keys(secMarkers).forEach(u=>{ if(!seen[u]){ secMap.removeLayer(secMarkers[u]); delete secMarkers[u]; } });
    }
    async function loadSecTeams(){
      const elOut=$('#secOutList'), elIn=$('#secInList'); if(!elOut||!elIn)return;
      const date=manilaDate();
      let att=[], gates=[];
      try{ const {data}=await sb.from('attendance').select('username,work_account,crew_driver,crew_tech1,crew_tech2,time_in,time_out').eq('work_date',date).order('time_in',{ascending:false}); att=data||[]; }catch(e){}
      try{ const {data}=await sb.from('gate_logs').select('team,gate_type,plate_no,odometer,fuel_level,checked_at').eq('work_date',date).order('checked_at',{ascending:false}); gates=data||[]; }catch(e){}
      const outMap={}, inMap={};
      gates.forEach(g=>{ if((g.gate_type||'outgoing')==='incoming'){ if(!inMap[g.team]) inMap[g.team]=g; } else { if(!outMap[g.team]) outMap[g.team]=g; } });
      const seen={}, rows=[];
      // Owner 2026-12-23: ang gate list ay in-house field teams — SLI + SLR + OMT + QAS (hindi sales/subcon/security)
      att.forEach(a=>{ if(/^AHBA_(SLI|SLR|OMT|QAS)/i.test(a.username) && !seen[a.username]){ seen[a.username]=1; rows.push(a); } });
      $('#secStamp').textContent=rows.length+' team(s) in';
      const card=(a,which)=>{
        const crew=[a.crew_driver,a.crew_tech1,a.crew_tech2].filter(Boolean).join(', ')||'— no declared crew —';
        const go=outMap[a.username], gi=inMap[a.username];
        const outBadge=go?`<span class="badge b-completed">✓ Out ${manilaTime(go.checked_at)}</span>`:`<span class="badge b-pending">Out pending</span>`;
        const inBadge=gi?`<span class="badge b-completed">✓ In ${manilaTime(gi.checked_at)}</span>`:(go?`<span class="badge b-pending">In pending</span>`:'');
        const info=go?`<div class="job-meta"><div class="row">${svg('truck')}<span>Plate ${go.plate_no||'—'} · Out odo ${go.odometer!=null?go.odometer:'—'} · Fuel ${go.fuel_level||'—'}${gi?` · In odo ${gi.odometer!=null?gi.odometer:'—'} · Fuel ${gi.fuel_level||'—'}`:''}</span></div></div>`:'';
        let btn='';
        if(which==='out') btn=go?'':`<button class="act done" data-sec-out="${a.username}" style="flex:1">${svg('check')} Outgoing SVC</button>`;
        else btn=(go&&!gi)?`<button class="act" data-sec-in="${a.username}" style="flex:1;background:#0e6fae;color:#fff">${svg('truck')} Incoming SVC</button>`:'';
        const btns=btn?`<div style="display:flex;gap:8px;margin-top:8px">${btn}</div>`:'';
        const badges=which==='out'?outBadge:`${outBadge}${inBadge}`;
        return `<div class="job"><div class="job-head"><div><span class="job-id">${a.username}</span><h3>${a.work_account||'—'}</h3><p class="plan">${crew}</p></div><div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">${badges}</div></div>${info}${btns}</div>`;
      };
      if(!rows.length){
        const empty=`<div class="empty">${svg('inbox')}No timed-in team right now.<br>Teams that started their shift will appear here.</div>`;
        elOut.innerHTML=empty; elIn.innerHTML=empty; return;
      }
      elOut.innerHTML=rows.map(a=>card(a,'out')).join('');
      const inRows=rows.filter(a=>outMap[a.username]);   // Incoming list: teams that already went out
      elIn.innerHTML=inRows.length?inRows.map(a=>card(a,'in')).join(''):`<div class="empty">${svg('truck')}No vehicle out yet.<br>Teams appear here after their Outgoing SVC.</div>`;
      elOut.querySelectorAll('[data-sec-out]').forEach(b=>b.onclick=()=>openSecCheck(b.dataset.secOut, rows.find(r=>r.username===b.dataset.secOut), 'outgoing', null));
      elIn.querySelectorAll('[data-sec-in]').forEach(b=>b.onclick=()=>openSecCheck(b.dataset.secIn, rows.find(r=>r.username===b.dataset.secIn), 'incoming', outMap[b.dataset.secIn]));
    }
    let secPhotoFile=null;
    function openSecCheck(team,a,mode,outRec){
      const m=$('#secModal'); const isIn=(mode==='incoming');
      m.dataset.team=team; m.dataset.mode=mode||'outgoing'; m.dataset.driver=a.crew_driver||''; m.dataset.t1=a.crew_tech1||''; m.dataset.t2=a.crew_tech2||''; m.dataset.acct=a.work_account||'';
      $('#secTitle').textContent= isIn?'Incoming SVC':'Outgoing SVC';
      $('#secTeam').textContent='Team '+team;
      $('#secAccount').textContent=a.work_account||'—';
      $('#secCrew').textContent=[a.crew_driver&&('Driver: '+a.crew_driver),a.crew_tech1&&('Tech 1: '+a.crew_tech1),a.crew_tech2&&('Tech 2: '+a.crew_tech2)].filter(Boolean).join(' · ')||'no declared crew';
      $('#secOutOnly').classList.toggle('hidden', isIn);
      $('#secInOnly').classList.toggle('hidden', !isIn);
      $('#secOdoLabel').textContent= isIn?'Odometer on return * (km)':'Odometer before departure * (km)';
      $('#sec_crewok').value='yes'; $('#sec_remarks').value='';
      $('#sec_plate').value= isIn ? ((outRec&&outRec.plate_no)||'') : '';
      $('#sec_odo').value=''; $('#sec_fuel').value='';
      $('#sec_veh_remarks').value=''; if($('#sec_photo'))$('#sec_photo').value=''; secPhotoFile=null; if($('#secPhotoName'))$('#secPhotoName').textContent='';
      $('#secSave').textContent= isIn?'Record Incoming SVC':'Record Outgoing SVC';
      clearErr('#secErr');
      $('#secBack').classList.remove('hidden'); m.classList.remove('hidden');
    }
    function closeSec(){ $('#secBack').classList.add('hidden'); $('#secModal').classList.add('hidden'); }
    async function submitGate(){
      const m=$('#secModal'); const team=m.dataset.team; const mode=m.dataset.mode||'outgoing'; const isIn=(mode==='incoming');
      const plate=$('#sec_plate').value.trim(), odo=$('#sec_odo').value.trim(), fuel=$('#sec_fuel').value;
      if(!plate){ showErr('#secErr','Enter the plate no.'); return; }
      if(odo===''||isNaN(Number(odo))){ showErr('#secErr','Enter the odometer (number).'); return; }
      if(!fuel){ showErr('#secErr','Select the fuel tank level.'); return; }
      let crewok=true, rem='';
      if(!isIn){ crewok=$('#sec_crewok').value==='yes'; rem=$('#sec_remarks').value.trim(); if(!crewok && !rem){ showErr('#secErr','Enter remarks if there is a crew discrepancy.'); return; } }
      const vehRem = isIn ? ($('#sec_veh_remarks').value.trim()||'none') : '';
      const btn=$('#secSave'); btn.disabled=true; btn.textContent='Saving…';
      const now=new Date().toISOString();
      // Anti-doble (2026-12-23): minsan nagre-record ulit ang guard habang mabagal ang signal.
      // (a) in-session mark — humaharang kahit offline; (b) fresh DB re-check bago mag-insert.
      const dupKey=team+'|'+mode+'|'+manilaDate();
      submitGate._done=submitGate._done||{};
      if(submitGate._done[dupKey]){ toast((isIn?'Incoming':'Outgoing')+' SVC is already recorded for '+team); closeSec(); loadSecTeams(); btn.disabled=false; btn.textContent=isIn?'Record Incoming SVC':'Record Outgoing SVC'; return; }
      try{
        const {data:dup}=await sb.from('gate_logs').select('id').eq('team',team).eq('work_date',manilaDate()).eq('gate_type',mode).limit(1);
        if(dup&&dup.length){ submitGate._done[dupKey]=1; toast((isIn?'Incoming':'Outgoing')+' SVC is already recorded for '+team); closeSec(); loadSecTeams(); btn.disabled=false; btn.textContent=isIn?'Record Incoming SVC':'Record Outgoing SVC'; return; }
      }catch(e){}   // offline/dead check → tuloy pa rin (ang in-session mark ang proteksyon sa re-tap)
      try{
        let photoPath=null;
        if(isIn && secPhotoFile){
          try{ const blob=await compressImage(secPhotoFile,1000,90,await buildStamp()); photoPath=`gate/${team}_${Date.now()}.jpg`; const {error:e2}=await sb.storage.from('job-photos').upload(photoPath,blob,{contentType:'image/jpeg',upsert:false}); if(e2) photoPath=null; }catch(e){ photoPath=null; }
        }
        const row={ team, account:m.dataset.acct, plate_no:plate, odometer:Number(odo), fuel_level:fuel, gate_type:mode, security_user:myTeam, checked_at:now };
        if(!isIn){ Object.assign(row,{crew_driver:m.dataset.driver, crew_tech1:m.dataset.t1, crew_tech2:m.dataset.t2, crew_ok:crewok, crew_remarks:rem}); }
        else { Object.assign(row,{vehicle_remarks:vehRem, photo_path:photoPath}); }
        const gateOk=await saveWrite('gate_logs','insert',{},row);   // queued if offline
        const gateQueued=saveWrite.queued;   // 4B-3: hulihin bago ang susunod na saveWrite
        if(gateOk||gateQueued) submitGate._done[dupKey]=1;   // anti-doble: na-save/na-pila na → huwag nang tanggapin ang re-tap
        if(!isIn){ await saveWrite('attendance','update',{username:team, work_date:manilaDate()},{deployed_verified:true, verified_by:myTeam, verified_at:now}); }
        // 4B-3: "will sync" LANG kapag talagang naka-pila; sa permanent failure ang
        // saveWrite na mismo ang nagpakita ng ❌ — huwag itong patungan ng "recorded".
        if(gateOk) toast((isIn?'Incoming':'Outgoing')+' SVC recorded for '+team);
        else if(gateQueued) toast((isIn?'Incoming':'Outgoing')+' SVC recorded for '+team+' — will sync when online');
        closeSec(); loadSecTeams();
      }catch(e){ showErr('#secErr','Failed: '+e.message); }
      btn.disabled=false; btn.textContent= isIn?'Record Incoming SVC':'Record Outgoing SVC';
    }
    const saStatusLabel = s => ({for_validation:'For validation',pending:'Approved · for dispatch',rejected:'Rejected',assigned:'Assigned','en-route':'In progress','on-site':'In progress','in-progress':'In progress',completed:'Completed',negative:'Incomplete',cancelled:'Cancelled'}[s]||s);
    // Badge color synced to status — en-route/on-site/in-progress share the "In progress" color so the badge always matches its label.
    const saBadgeCls = s => ({for_validation:'b-for_validation',rejected:'b-rejected',pending:'b-pending',assigned:'b-assigned','en-route':'b-in-progress','on-site':'b-in-progress','in-progress':'b-in-progress',completed:'b-completed',negative:'b-negative',cancelled:'b-cancelled'}[s]||'b-pending');
    function saSwitch(view){
      $('#saTabNew').classList.toggle('active',view==='new');
      $('#saTabMine').classList.toggle('active',view==='mine');
      $('#saTabSched').classList.toggle('active',view==='sched');
      $('#saNew').classList.toggle('hidden',view!=='new');
      $('#saMine').classList.toggle('hidden',view!=='mine');
      $('#saSched').classList.toggle('hidden',view!=='sched');
      if(view==='mine') saRenderMine();
      if(view==='sched') saRenderSched();
    }
    // Plan dropdowns — different lists per unit type, plus optional SKY TV add-on
    const PLANS_SDU=['PLAN 999 - 100MBPS','PLAN 1500 - 300MBPS','PLAN 1699 - 600MBPS / 400MBPS (VICE VERSA)','PLAN 2000 - 500MBPS','PLAN 2500 - 2500MBPS','PLAN 3000 - 700MBPS / 1GBPS (VICE VERSA)','PLAN 3500 - 1GBPS'];
    const PLANS_MDU=['PLAN 999 - 100MBPS','PLAN 1399 - 200MBPS','PLAN 1500 - 300MBPS','PLAN 2000 - 500MBPS'];
    const PLANS_MDU_DOCSIS=['SKY FIBER 999 - 100MBPS','SKY FIBER 1399 - 200MBPS','SKY FIBER 1500 - 300MBPS','SKY FIBER 2000 - 500MBPS'];
    const ADDONS=['SKY TV 99','SKY TV 299','SKY TV 499'];
    // Quezon City barangays grouped by legislative district (1–6). Source: PSA / Wikipedia.
    const QC_BRGYS={
"1":["Alicia","Bagong Pag-asa","Bahay Toro","Balingasa","Bungad","Damar","Damayan","Del Monte","Katipunan","Lourdes","Maharlika","Manresa","Mariblo","Masambong","N.S. Amoranto","Nayong Kanluran","Paang Bundok","Pag-ibig sa Nayon","Paltok","Paraiso","Phil-Am","Project 6","Ramon Magsaysay","Saint Peter","Salvacion","San Antonio","San Isidro Labrador","San Jose","Santa Cruz","Santa Teresita","Sto. Cristo","Santo Domingo","Siena","Talayan","Vasra","Veterans Village","West Triangle"],
"2":["Bagong Silangan","Batasan Hills","Commonwealth","Holy Spirit","Payatas"],
"3":["Amihan","Bagumbayan","Bagumbuhay","Bayanihan","Blue Ridge A","Blue Ridge B","Camp Aguinaldo","Claro (Quirino 3-B)","Dioquino Zobel","Duyan-duyan","E. Rodriguez","East Kamias","Escopa I","Escopa II","Escopa III","Escopa IV","Libis","Loyola Heights","Mangga","Marilag","Masagana","Matandang Balara","Milagrosa","Pansol","Quirino 2-A","Quirino 2-B","Quirino 2-C","Quirino 3-A","St. Ignatius","San Roque","Silangan","Socorro","Tagumpay","Ugong Norte","Villa Maria Clara","West Kamias","White Plains"],
"4":["Bagong Lipunan ng Crame","Botocan","Central","Damayang Lagi","Don Manuel","Doña Aurora","Doña Imelda","Doña Josefa","Horseshoe","Immaculate Concepcion","Kalusugan","Kamuning","Kaunlaran","Kristong Hari","Krus na Ligas","Laging Handa","Malaya","Mariana","Obrero","Old Capitol Site","Paligsahan","Pinagkaisahan","Pinyahan","Roxas","Sacred Heart","San Isidro Galas","San Martin de Porres","San Vicente","Santol","Sikatuna Village","South Triangle","Santo Niño","Tatalon","Teacher's Village East","Teacher's Village West","U.P. Campus","U.P. Village","Valencia"],
"5":["Bagbag","Capri","Fairview","Gulod","Greater Lagro","Kaligayahan","Nagkaisang Nayon","North Fairview","Novaliches Proper","Pasong Putik Proper","San Agustin","San Bartolome","Sta. Lucia","Sta. Monica"],
"6":["Apolonio Samson","Baesa","Balon Bato","Culiat","New Era","Pasong Tamo","Sangandaan","Sauyo","Talipapa","Tandang Sora","Unang Sigaw"]
};
    // ── GC Sales SHORT FORM (owner 2026-11-25): SDU/MDU FTTH = pinaikling encoding;
    // MDU DOCSIS o subcon = ang buong dating form. Barangay ay type-ahead na may
    // typo-autocorrect, at ang District ay awtomatikong hinahango mula sa barangay.
    const QC_BRGY_DISTRICT=(()=>{ const m={}; Object.keys(QC_BRGYS).forEach(d=>QC_BRGYS[d].forEach(b=>{ m[String(b).toUpperCase()]=String(d); })); return m; })();
    function saLev(a2,b2){ a2=String(a2);b2=String(b2); const al=a2.length,bl=b2.length;
      if(Math.abs(al-bl)>3) return 9;
      let prev=Array.from({length:bl+1},(_,i)=>i);
      for(let i=1;i<=al;i++){ const cur=[i];
        for(let j=1;j<=bl;j++) cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a2[i-1]===b2[j-1]?0:1));
        prev=cur; }
      return prev[bl]; }
    function saBrgySuggest(q,limit){
      q=String(q||'').toUpperCase().trim(); if(!q) return [];
      const all=Object.keys(QC_BRGY_DISTRICT);
      const out=all.filter(b=>b.startsWith(q));
      all.forEach(b=>{ if(!b.startsWith(q)&&b.includes(q)) out.push(b); });
      if(!out.length) all.map(b=>[saLev(q,b),b]).filter(x=>x[0]<=3).sort((x,y)=>x[0]-y[0]).forEach(x=>out.push(x[1]));
      return out.slice(0,limit||6); }
    function saBrgyResolve(q){
      const Q=String(q||'').toUpperCase().trim(); if(!Q) return null;
      if(QC_BRGY_DISTRICT[Q]) return Q;
      const s=saBrgySuggest(Q,2);
      if(s.length===1) return s[0];
      if(s.length&&saLev(Q,s[0])<=2) return s[0];
      return null; }
    function saIsGc(){ return /^AHBA_/i.test(myTeam||''); }
    function saShortMode(){ const dw=($('#sa_dwelling')&&$('#sa_dwelling').value)||'SDU'; return saIsGc() && dw!=='MDU DOCSIS'; }
    function saApplyMode(){
      const pane=$('#saNew'); if(!pane) return;
      pane.classList.toggle('sa-short', saShortMode());
      const pd=$('#sa_pref_date'); if(pd){ if(!pd.value) pd.value=manilaDate(); pd.min=manilaDate(); }
    }
    function saBrgyPick(b){
      const inp=$('#sa_brgy_type'); if(inp) inp.value=b;
      const d=$('#sa_district_auto'); if(d) d.value=QC_BRGY_DISTRICT[b]?('District '+QC_BRGY_DISTRICT[b]):'';
      const sug=$('#sa_brgy_sug'); if(sug) sug.innerHTML='';
    }
    function saBrgyWire(){
      const inp=$('#sa_brgy_type'); if(!inp||inp._wired) return; inp._wired=true;
      inp.addEventListener('input',()=>{
        const canon=QC_BRGY_DISTRICT[inp.value.toUpperCase().trim()];
        const d=$('#sa_district_auto'); if(d) d.value=canon?('District '+canon):'';
        const sug=$('#sa_brgy_sug'); if(!sug) return;
        const list=canon?[]:saBrgySuggest(inp.value,6);
        sug.innerHTML=list.map(b=>'<button type="button" class="brgy-chip" data-brgy="'+b+'">'+b+'</button>').join('');
        sug.querySelectorAll('[data-brgy]').forEach(x=>x.onclick=()=>saBrgyPick(x.dataset.brgy));
      });
    }
    function populateSaBrgys(dist){
      const sel=$('#sa_brgy'); if(!sel) return;
      // ALL CAPS na ang sinasave ng form, kaya ALL CAPS din ang mga option — kung hindi,
      // hindi na mapipili ang naka-save na barangay kapag nag-Edit & resubmit.
      const list=(QC_BRGYS[String(dist)]||[]).map(b=>String(b).toUpperCase());
      sel.innerHTML=list.length?'<option value="">— Select barangay —</option>'+list.map(b=>`<option>${b}</option>`).join(''):'<option value="">— Select district first —</option>';
    }
    function populatePlans(){
      const dw=($('#sa_dwelling')&&$('#sa_dwelling').value)||'SDU';
      const list=dw==='MDU DOCSIS'?PLANS_MDU_DOCSIS:(dw==='MDU'?PLANS_MDU:PLANS_SDU);
      const sel=$('#sa_plan');
      if(sel){ const cur=sel.value; sel.innerHTML='<option value="">— Select plan —</option>'+list.map(p=>`<option>${p}</option>`).join(''); sel.value=list.includes(cur)?cur:''; }
      const ad=$('#sa_addon');
      if(ad && !ad.options.length){ ad.innerHTML='<option value="">— None —</option>'+ADDONS.map(a=>`<option>${a}</option>`).join(''); }
    }
    function toggleAddonCount(){ const on=($('#sa_play_type')&&$('#sa_play_type').value)==='2-PLAY'; const w=$('#sa_addon_count_wrap'); if(w) w.classList.toggle('hidden',!on); if(!on && $('#sa_addon_count')) $('#sa_addon_count').value=''; }
    function saRenderDocs(){
      ['id','billing','premise'].forEach(cat=>{
        const arr=saDocs[cat];
        const c=document.querySelector(`[data-cnt="${cat}"]`); if(c){c.textContent=arr.length;c.className='count '+(arr.length?'ok':'need');}
        const t=document.querySelector(`[data-thumbs="${cat}"]`);
        if(t){
          t.innerHTML=arr.map((f,i)=>`<span style="position:relative;display:inline-block"><img src="${f._url||(f._url=URL.createObjectURL(f))}" alt=""><button type="button" data-remdoc="${cat}" data-remi="${i}" title="Tanggalin" style="position:absolute;top:-6px;right:-6px;background:#c2503a;color:#fff;border:0;border-radius:50%;width:19px;height:19px;font-size:11px;line-height:1;padding:0">✕</button></span>`).join('');
          t.querySelectorAll('[data-remdoc]').forEach(b=>b.onclick=()=>{ saDocs[b.dataset.remdoc].splice(Number(b.dataset.remi),1); saRenderDocs(); });
        }
      });
    }
    function saReset(){
      const svb=$('#saValBanner'); if(svb){svb.style.display='none';svb.innerHTML='';}
      ['first_name','middle_name','last_name','birth_date','primary_no','other_contact_no','house_no','street_name','village','ref_no','amount','source_of_sales','referral_name','special_note'].forEach(k=>{const el=$('#sa_'+k);if(el)el.value='';});
      if(typeof saDupClear==='function') saDupClear();
      ['brgy_type','district_auto'].forEach(k=>{const el=$('#sa_'+k);if(el)el.value='';});
      if($('#sa_brgy_sug')) $('#sa_brgy_sug').innerHTML='';
      const _pd=$('#sa_pref_date'); if(_pd) _pd.value=manilaDate();
      if(typeof saApplyMode==='function') saApplyMode();
      if($('#sa_district')) $('#sa_district').value=''; populateSaBrgys('');
      if($('#sa_city')) $('#sa_city').value='QUEZON CITY';
      if($('#sa_dwelling')) $('#sa_dwelling').value='SDU'; if($('#sa_install_fee')) $('#sa_install_fee').value='One Time Payment';
      populatePlans(); if($('#sa_addon')) $('#sa_addon').value='';
      if($('#sa_play_type')) $('#sa_play_type').value='1-PLAY'; toggleAddonCount();
      saDocs={id:[],billing:[],premise:[]}; saRenderDocs();
    }
    let saMineAllDates=false, saMineSearchT=null;
    let saMineView='mon';   // 'mon' = status monitoring · 'action' = rejected na kailangang i-comply
    async function saRenderMine(){
      const el=$('#saMineList'); el.innerHTML=`<div class="empty">Loading…</div>`;
      const dEl=$('#saMineDate'), qEl=$('#saMineSearch');
      const today=manilaDate();
      if(dEl && !dEl.dataset.wired){
        dEl.dataset.wired='1';
        if(!dEl.value) dEl.value=today;                 // default the picker to the present date
        dEl.onchange=()=>{ saMineAllDates=false; saRenderMine(); };
        const allB=$('#saMineAll'); if(allB) allB.onclick=()=>{ saMineAllDates=true; dEl.value=''; saRenderMine(); };
        if(qEl) qEl.oninput=()=>{ clearTimeout(saMineSearchT); saMineSearchT=setTimeout(saRenderMine,120); };
        // Sub-tabs: Monitoring vs Needs action (separate viewing ng rejected na dapat i-comply)
        const tabM=$('#saMineTabMon'), tabA=$('#saMineTabAct');
        const setTab=v=>{ saMineView=v; if(tabM)tabM.classList.toggle('active',v==='mon'); if(tabA)tabA.classList.toggle('active',v==='action'); const dw=$('#saMineDateWrap'); if(dw)dw.style.display=(v==='action')?'none':''; saRenderMine(); };
        if(tabM) tabM.onclick=()=>setTab('mon');
        if(tabA) tabA.onclick=()=>setTab('action');
        // Daily refresh: when the app returns to the foreground, re-render so the "today" view rolls over at midnight.
        document.addEventListener('visibilitychange',()=>{ if(!document.hidden && $('#saMine') && !$('#saMine').classList.contains('hidden')) saRenderMine(); });
      }
      try{
        const {data}=await sb.from('jobs').select('id,subscriber,status,area,team,plan,ref_no,negative_remark,special_note,created_at,updated_at,load_date').eq('created_by',myTeam).is('deleted_at',null).order('created_at',{ascending:false});
        let all=data||[];
        all.forEach(j=>{ saStatus[j.id]=j.status; });   // seed status map for change detection
        const mday = ts => ts ? new Date(ts).toLocaleDateString('en-CA',{timeZone:TZ}) : '';
        const esc=s=>(s||'').replace(/</g,'&lt;');
        // Which day's crew handled this load (dispatch day; falls back to the encode day).
        const jobDay = j => (j.load_date?String(j.load_date).slice(0,10):'') || mday(j.created_at);
        let crewMap={};   // "TEAM|YYYY-MM-DD" → the crew DECLARED for that team that day (from attendance)
        const cardHTML = j => {
          const _sld=j.load_date?String(j.load_date).slice(0,10):'';
          const assigned = j.team
            ? `<div class="row" style="color:#0e7a59;font-weight:700">${svg('truck')}<span>Assigned to: ${esc(j.team)}${(_sld&&_sld>today)?' · 📅 for '+_sld:''}</span></div>`
            : `<div class="row" style="color:#9aa6a2">${svg('truck')}<span>Awaiting team assignment</span></div>`;
          const cw = j.team ? crewMap[j.team+'|'+jobDay(j)] : null;
          const crew = (cw && (cw.d||cw.t1)) ? `<div class="row" style="color:#0e7a59"><span>👷 Driver: ${esc(cw.d||'—')} · Tech: ${esc([cw.t1,cw.t2].filter(Boolean).join(', ')||'—')}</span></div>` : '';
          const neg = (j.status==='negative'&&j.negative_remark) ? `<div class="row" style="color:#c2503a">${svg('note')}<span>${esc(j.negative_remark)}</span></div>` : '';
          const rejReason = (j.status==='rejected'&&j.special_note) ? `<div class="row" style="color:#c2503a">${svg('note')}<span>${esc(j.special_note)}</span></div>` : '';
          const rejBtn = (j.status==='rejected') ? `<button class="act" data-resub="${j.id}" style="width:100%;margin-top:8px;background:#e9a93d;color:#3a2a00">${svg('note')} Edit &amp; resubmit</button>` : '';
          // Still for validation? Let the sales agent edit it before the validator reviews.
          const editBtn = (j.status==='for_validation') ? `<button class="act" data-resub="${j.id}" style="width:100%;margin-top:8px;background:#178262;color:#fff;border-color:#178262">${svg('note')} Edit before validation</button>` : '';
          // NOTE: sales agents can no longer delete their own orders. Mistakes are fixed with
          // "Edit before validation" / "Edit & resubmit"; deleting is a console (GC) action only.
          const enc = j.created_at ? `<div class="row" style="color:#9aa6a2"><span>🗓 Encoded: ${mday(j.created_at)} · ${manilaTime(j.created_at)}</span></div>` : '';
          const meta=[j.plan&&('Plan: '+esc(j.plan)), j.ref_no&&('Ref: '+esc(j.ref_no)), esc(j.area)].filter(Boolean).join(' · ');
          return `<div class="submitted"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><h4>${esc(j.subscriber)||'—'}</h4><span class="badge ${saBadgeCls(j.status)}">${saStatusLabel(j.status)}</span></div><p>${j.id}${meta?' · '+meta:''}</p><div class="job-meta">${enc}${assigned}${crew}${neg}${rejReason}</div><button class="act ghost" data-info="${j.id}" style="width:100%;margin-top:8px">ℹ︎ View full info</button>${editBtn}${rejBtn}</div>`;
        };
        const q=(qEl&&qEl.value.trim().toLowerCase())||'';
        const pick=(dEl&&dEl.value)||'';
        // SEPARATE TAB: lahat ng REJECTED (anumang petsa) — ito ang kailangang i-comply agad.
        const rejAll=all.filter(j=> j.status==='rejected' )
                        .sort((a,b)=> (b.updated_at||b.created_at||'').localeCompare(a.updated_at||a.created_at||''));
        const ac=$('#saActCount'); if(ac) ac.textContent=rejAll.length?`(${rejAll.length})`:'';
        let priority=[], list=[], note='', isDaily=false, isAction=(saMineView==='action');
        if(isAction){                     // NEEDS ACTION tab — rejected lahat, anuman ang petsa
          list=q?rejAll.filter(j=> (j.subscriber||'').toLowerCase().includes(q) || (j.id||'').toLowerCase().includes(q) || (j.ref_no||'').toLowerCase().includes(q) ):rejAll;
          note=`${list.length} rejected — i-edit at i-resubmit${q?` · “${qEl.value.trim()}”`:''}`;
        } else if(q){                     // SEARCH — find a subscriber across ALL submissions (name / JO# / ref)
          list=all.filter(j=> (j.subscriber||'').toLowerCase().includes(q) || (j.id||'').toLowerCase().includes(q) || (j.ref_no||'').toLowerCase().includes(q) );
          note=`${list.length} result${list.length===1?'':'s'} for “${qEl.value.trim()}”`;
        } else if(saMineAllDates){        // full history
          list=all; note=`${all.length} load${all.length===1?'':'s'} · all dates`;
        } else if(pick && pick!==today){  // a specific past date
          list=all.filter(j=> mday(j.created_at)===pick );
          note=`${list.length} load${list.length===1?'':'s'} encoded on ${pick}`;
        } else {                          // DEFAULT daily view — today's loads, then carried-over Incomplete BELOW
          isDaily=true;
          if(dEl && pick!==today) dEl.value=today;   // keep the picker on the current day (midnight roll-over)
          // Ang rejected ay nasa sariling "Needs action" tab na — status monitoring lang dito.
          list=all.filter(j=> mday(j.created_at)===today && j.status!=='rejected' );
          // Follow-up block: Incomplete (negative) ONLY, from previous days. Cancelled are excluded.
          priority=all.filter(j=> j.status==='negative' && mday(j.created_at)!==today )
                      .sort((a,b)=> (b.updated_at||b.created_at||'').localeCompare(a.updated_at||a.created_at||''));
          note=`${list.length} today${rejAll.length?(' · '+rejAll.length+' need action → ⚠ tab'):''}${priority.length?(' · '+priority.length+' for follow-up'):''}`;
        }
        // Monitoring summary — count per status over what's shown (doubles as a quick legend).
        const shown=[...priority,...list];
        const cnt={}; shown.forEach(j=>{ const lab=saStatusLabel(j.status); (cnt[lab]=cnt[lab]||{n:0,cls:saBadgeCls(j.status)}).n++; });
        const sumEl=$('#saMineSummary'); if(sumEl) sumEl.innerHTML=Object.entries(cnt).map(([lab,o])=>`<span class="badge ${o.cls}">${lab}: ${o.n}</span>`).join('');
        const cEl=$('#saMineCount'); if(cEl) cEl.textContent=note;
        if(!shown.length){
          if(sumEl) sumEl.innerHTML='';
          const msg = isAction?(q?('No rejected match for “'+esc(qEl.value.trim())+'”.'):'✅ Walang rejected na kailangang ayusin.')
            : q?('No match for “'+esc(qEl.value.trim())+'”.')
            : saMineAllDates?'No submissions yet.<br>Encode a new job order to get started.'
            : (pick&&pick!==today)?('No loads encoded on '+pick+'.')
            : 'No loads yet today.<br>Encode a new job order to get started.';
          el.innerHTML=`<div class="empty">${svg('inbox')}${msg}</div>`; return;
        }
        // Who actually handled each load: the crew DECLARED for that team on that day (attendance).
        try{
          const teams=[...new Set(shown.map(j=>j.team).filter(Boolean))];
          const days=[...new Set(shown.map(jobDay).filter(Boolean))];
          if(teams.length && days.length){
            const {data:att}=await sb.from('attendance').select('username,work_date,crew_driver,crew_tech1,crew_tech2').in('username',teams).in('work_date',days);
            (att||[]).forEach(a=>{ crewMap[a.username+'|'+a.work_date]={d:a.crew_driver||'',t1:a.crew_tech1||'',t2:a.crew_tech2||''}; });
          }
        }catch(e){}
        let html='';
        if(isAction){
          html+=`<div style="padding:8px 16px 2px;font-size:12px;font-weight:800;color:#c2503a">⚠ Needs action — rejected, edit &amp; resubmit (${list.length})</div>`;
          html+=`<div style="padding:0 16px 6px;font-size:10.5px;color:#8a9894">Ayusin muna ang mga ito — ibinalik ng Validator. Makikita mo sa bawat card ang dahilan ng reject.</div>`;
          html+=list.map(cardHTML).join('');
        } else if(isDaily){
          if(list.length) html+=`<div style="padding:8px 16px 2px;font-size:12px;font-weight:800;color:#2a3a36">Today · ${today} — status monitoring</div>`;
          html+=list.map(cardHTML).join('');
          if(priority.length){
            html+=`<div style="padding:14px 16px 2px;font-size:12px;font-weight:800;color:#c2503a">⚠ Incomplete — previous days (${priority.length})</div>`;
            html+=`<div style="padding:0 16px 6px;font-size:10.5px;color:#8a9894">Follow up on these — they were not completed on an earlier day.</div>`;
            html+=priority.map(cardHTML).join('');
          }
        } else html+=list.map(cardHTML).join('');
        el.innerHTML=html;
        el.querySelectorAll('[data-resub]').forEach(b=>b.onclick=()=>saEditResubmit(b.dataset.resub));
        el.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>showJobInfo(b.dataset.info));
      }catch(e){ el.innerHTML=`<div class="empty">Could not load submissions.</div>`; }
    }
    // READ-ONLY dispatcher-style timeline for the sales agent. Shows, per team the agent has a
    // load on, the whole team's day as a horizontal strip: the agent's own loads are named &
    // tappable; every other stop is a faded block (time + status only — no name). Data comes
    // from the anonymised sales_team_lineup RPC, so other subscribers' PII never reaches here.
    async function saRenderSched(){
      const el=$('#saSchedBody'); el.innerHTML=`<div class="empty">Loading…</div>`;
      const dEl=$('#saSchedDate'); const today=manilaDate();
      if(dEl && !dEl.dataset.wired){ dEl.dataset.wired='1'; if(!dEl.value) dEl.value=today; dEl.onchange=saRenderSched; }
      const day=(dEl&&dEl.value)||today;
      const esc=s=>(s||'').replace(/</g,'&lt;');
      const START=8, END=20, SPAN=END-START;   // time axis 8AM–8PM (Manila)
      const manilaHour=ts=>{ if(!ts) return null; const s=new Date(ts).toLocaleString('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit',hour12:false}); const m=s.match(/(\d+):(\d+)/); return m?(+m[1]+(+m[2])/60):null; };
      const manilaLabel=ts=>ts?new Date(ts).toLocaleTimeString('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit'}):'—';
      let rows=[];
      try{ const {data,error}=await sb.rpc('sales_team_lineup',{p_date:day}); if(error) throw error; rows=data||[]; }
      catch(e){ el.innerHTML=`<div class="empty">${svg('inbox')}Couldn't load the schedule. Tap Schedule again to retry.</div>`; return; }
      if(!rows.length){ $('#saSchedCount').textContent=''; el.innerHTML=`<div class="empty">${svg('inbox')}No dispatched loads for ${day}.</div>`; return; }
      const teams=[...new Set(rows.map(r=>r.team).filter(Boolean))];
      let crew={};
      try{ const {data:att}=await sb.from('attendance').select('username,crew_driver,crew_tech1,crew_tech2').in('username',teams).eq('work_date',day);
        (att||[]).forEach(a=>{ crew[a.username]={d:a.crew_driver||'',t1:a.crew_tech1||'',t2:a.crew_tech2||''}; }); }catch(e){}
      const byTeam={}; rows.forEach(r=>{ (byTeam[r.team]=byTeam[r.team]||[]).push(r); });
      const mineTotal=rows.filter(r=>r.is_mine).length;
      $('#saSchedCount').textContent=`${mineTotal} of your load${mineTotal===1?'':'s'} · ${teams.length} team${teams.length===1?'':'s'} · ${day}`;
      const ticks=[]; for(let h=START;h<=END;h+=2){ const pct=((h-START)/SPAN)*100; const lab=(h>12?h-12:h)+(h>=12?'PM':'AM'); ticks.push(`<span style="position:absolute;left:${pct}%;transform:translateX(-50%);font-size:10px;color:#9aa6a2">${lab}</span>`); }
      let html=`<div style="overflow-x:auto"><div style="min-width:560px">`;
      html+=`<div style="position:relative;height:16px;margin-left:104px;border-bottom:1px solid #e3e8e2">${ticks.join('')}</div>`;
      teams.forEach(t=>{
        const list=(byTeam[t]||[]).slice().sort((a,b)=>String(a.scheduled_at||'').localeCompare(String(b.scheduled_at||'')));
        const c=crew[t]; const crewTxt=c&&(c.d||c.t1)?`${esc(c.d||'—')} / ${esc([c.t1,c.t2].filter(Boolean).join(', ')||'—')}`:'—';
        const mineCnt=list.filter(r=>r.is_mine).length;
        html+=`<div style="display:flex;align-items:stretch;border-bottom:1px solid #f0f2ef">`;
        html+=`<div style="width:104px;flex:none;padding:6px 6px 6px 2px"><div style="font-size:12px;font-weight:800;color:#2a3a36">${esc(t)}</div><div style="font-size:9.5px;color:#9aa6a2">${crewTxt}</div><div style="font-size:9.5px;color:#0e7a59">${mineCnt} yours</div></div>`;
        html+=`<div style="position:relative;flex:1;min-height:40px">`;
        list.forEach(r=>{
          const h=manilaHour(r.scheduled_at); if(h==null) return;
          const left=Math.max(0,Math.min(100,((h-START)/SPAN)*100));
          const wPct=Math.max(9,Math.min(30,((r.est_minutes||60)/60)/SPAN*100));
          const cls=saBadgeCls(r.status);
          if(r.is_mine){
            html+=`<button class="sched-blk ${cls}" data-info="${r.id}" title="${manilaLabel(r.scheduled_at)} · ${esc(saStatusLabel(r.status))}" style="position:absolute;left:${left}%;width:${wPct}%;top:4px;bottom:4px;border-radius:6px;padding:3px 5px;overflow:hidden;text-align:left;border:1.5px solid #178262"><span style="font-size:9.5px;font-weight:800;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.subscriber||'Your load')}</span><span style="font-size:9px">${manilaLabel(r.scheduled_at)}</span></button>`;
          } else {
            html+=`<div class="sched-blk ${cls}" title="${manilaLabel(r.scheduled_at)} · ${esc(saStatusLabel(r.status))}" style="position:absolute;left:${left}%;width:${wPct}%;top:8px;bottom:8px;border-radius:5px;opacity:.4"></div>`;
          }
        });
        html+=`</div></div>`;
      });
      html+=`</div></div>`;
      html+=`<div style="font-size:10px;color:#8a9894;padding:8px 4px 20px">Faded blocks are the team's other stops (time only). Your loads are outlined — tap for details.</div>`;
      el.innerHTML=html;
      el.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>showJobInfo(b.dataset.info));
    }
    // Sales: delete their OWN submitted order (only while still for-validation / rejected, pre-dispatch).
    async function saDeleteOrder(jobId){
      if(!confirm('Delete this job order?\nIt will be removed from your list. (The record is kept for the office / Superadmin.)')) return;
      // Soft-delete: keep the row + its docs so the office can still see it; hide it from the sales list.
      const now=new Date().toISOString();
      // P5: pre.status = server-confirmed status mula sa MINE list/realtime (saStatus),
      // kinunan BAGO ang local na delete — ang stale queued delete ay hindi na makakapatay
      // ng order na inaprubahan/na-assign na habang offline.
      const _pst=saStatus[jobId]||'';
      const ok=await saveWrite('jobs','update',{id:jobId},{deleted_at:now, deleted_by:myTeam, updated_at:now}, _pst?{status:_pst}:undefined);
      delete saStatus[jobId];
      // 4B-3: "will sync" LANG kapag naka-pila; sa permanent failure, ang ❌ ng saveWrite ang mananatili.
      if(ok) toast('Job order deleted'); else if(saveWrite.queued) toast('Deleted — will sync when online');
      saRenderMine();
    }
    // Edit a REJECTED order and resubmit it for validation (loads info back into the form)
    let saEditingId=null;
    // ---- Duplicate check (2026-09-07; policy rework 2026-11-12) ----
    // Owner 2026-11-12: ang SALES ENCODER ay hindi na nakakakita ng duplicate % at
    // hindi na hinaharang — lahat ng encode ay tuloy. Ang check ay tahimik na
    // tumatakbo PAGKATAPOS ng matagumpay na submit (saDupLog → jo_dup_flags,
    // GC-only Duplicate registry sa console). Ang VALIDATOR pa rin ang nakakakita
    // ng live % at nagdedesisyon bago ang dispatch (100% = superadmin approval).
    let saSubmitBusy=false;   // in-flight guard — see saSubmit
    function saDupClear(){ const p=$('#saDupPanel'); if(p){p.style.display='none';p.innerHTML='';} }
    // Tahimik na post-submit logger — fire-and-forget: hindi hinihintay, walang UI,
    // walang history line. Fails open (console.warn lang) kung wala pa ang RPC.
    async function saDupLog(jobId,p,source){
      try{
        const {data:dup,error}=await sb.rpc('check_duplicate_jo',{
          p_first:p.first,p_middle:p.middle||'',p_last:p.last,p_birth:p.birth||null,
          p_primary:p.primary||'',p_ocn:p.ocn||'',p_email:p.email||'',
          p_house:p.house||'',p_street:p.street||'',p_village:p.village||'',
          p_brgy:p.brgy||'',p_district:p.district||'',p_order_type:'SLI',p_exclude_id:jobId});
        if(error||!dup||!dup.matches||!dup.matches.length) return;
        const r=await sb.rpc('log_dup_flags',{p_job_id:jobId,p_matches:dup.matches,p_source:source||'mobile'});
        if(r&&r.error) console.warn('dup registry log unavailable:',r.error.message);
      }catch(e){ console.warn('dup registry log unavailable:',e); }
    }
    // History lines "[Aug 5, 2:14 PM] Rejected by X: reason" / "Approved at intake by X (...)" →
    // ipakita kung SINO ang UNANG nag-check for validation at ANO ang remarks (+ latest kung iba).
    function saValBanner(j){
      const esc=s=>(s==null?'':String(s)).replace(/</g,'&lt;');   // walang global esc sa mobile — lokal ito sa bawat function
      const cs=[];
      String((j&&j.history)||'').split('\n').forEach(ln=>{
        const m=ln.match(/^\[([^\]]+)\]\s+(Rejected by|Approved at intake by)\s+(.+)$/i);
        if(!m) return;
        const rej=/^Rejected/i.test(m[2]); let who=m[3].trim(), remarks='';
        if(rej){ const i=who.indexOf(':'); if(i>=0){ remarks=who.slice(i+1).trim(); who=who.slice(0,i).trim(); } remarks=remarks||'No reason given'; }
        else { who=who.replace(/\s*\(JO .*$/i,'').trim(); remarks='APPROVED → sent to dispatch'; }
        cs.push({when:m[1], who, remarks});
      });
      if(!cs.length && j && j.validated_by){ const r=((j.special_note||'').replace(/^REJECTED:?\s*/i,'').trim())||'—'; cs.push({when:'', who:j.validated_by, remarks:r}); }
      if(!cs.length) return '';
      const f=cs[0], l=cs[cs.length-1];
      let h=`<div class="vfc-t">🔎 Validation check — this order was reviewed</div>`
        +`<div class="vfc-row"><b>First checked for validation by:</b> ${esc(f.who)}${f.when?` <span class="vfc-when">· ${esc(f.when)}</span>`:''}</div>`
        +`<div class="vfc-row"><b>JO remarks:</b> ${esc(f.remarks)}</div>`;
      if(cs.length>1) h+=`<div class="vfc-row vfc-sep"><b>Latest check by:</b> ${esc(l.who)}${l.when?` <span class="vfc-when">· ${esc(l.when)}</span>`:''}</div>`
        +`<div class="vfc-row"><b>Latest remarks:</b> ${esc(l.remarks)}</div>`;
      return `<div class="val-first-check">${h}</div>`;
    }
    async function saEditResubmit(jobId){
      try{
        const {data:j}=await sb.from('jobs').select('*').eq('id',jobId).single();
        if(!j){ toast('Order not found'); return; }
        saEditingId=jobId;
        const svb=$('#saValBanner');
        if(svb){ const h=saValBanner(j); svb.innerHTML=h; svb.style.display=h?'':'none'; }
        const set=(id,val)=>{const el=$('#sa_'+id); if(el) el.value=(val==null?'':val);};
        set('first_name',j.first_name); set('middle_name',j.middle_name); set('last_name',j.last_name);
        set('birth_date',j.birth_date); saDupClear();
        set('primary_no',j.primary_no); set('other_contact_no',j.other_contact_no); set('email',j.email);
        set('house_no',j.house_no); set('street_name',j.street_name); set('village',j.village);
        if($('#sa_district')) $('#sa_district').value=j.district||''; populateSaBrgys(j.district||'');
        if($('#sa_brgy')) $('#sa_brgy').value=String(j.brgy||'').toUpperCase();   // itugma sa ALL CAPS na options
        if($('#sa_city')) $('#sa_city').value=j.city||'QUEZON CITY';
        if($('#sa_dwelling')) $('#sa_dwelling').value=(['MDU','MDU DOCSIS'].includes(j.dwelling_type)?j.dwelling_type:'SDU');
        populatePlans(); if($('#sa_plan')) $('#sa_plan').value=j.plan||'';
        if($('#sa_brgy_type')) saBrgyPick(String(j.brgy||'').toUpperCase());
        if($('#sa_pref_date')) $('#sa_pref_date').value=(/^\d{4}-\d{2}-\d{2}$/.test(String(j.schedule||''))?j.schedule:manilaDate());
        saApplyMode();
        if($('#sa_addon')) $('#sa_addon').value=j.add_on||'';
        set('ref_no',j.ref_no);
        if($('#sa_play_type')) $('#sa_play_type').value=j.play_type||'1-PLAY';
        toggleAddonCount(); if($('#sa_addon_count')) $('#sa_addon_count').value=(j.addon_count!=null?String(j.addon_count):'');
        if($('#sa_install_fee')) $('#sa_install_fee').value=j.install_fee_type||'One Time Payment';
        set('amount', j.amount_to_collect!=null?j.amount_to_collect:'');
        if($('#sa_source_of_sales')) $('#sa_source_of_sales').value=j.source_of_sales||'Referral';
        set('referral_name',j.referral_name);
        set('special_note', (j.special_note&&/^REJECTED/i.test(j.special_note))?'':j.special_note);
        saDocs={id:[],billing:[],premise:[]}; saRenderDocs();
        $('#saSubmit').textContent='Resubmit for validation';
        saSwitch('new'); window.scrollTo(0,0);
        toast('Editing order — update the info, then Resubmit for validation');
      }catch(e){ toast('Could not load: '+e.message); }
    }
    // Realtime watch on the sales agent's OWN submitted orders (status + distinct sounds)
    let saChan=null;
    function startSalesWatch(){
      if(saChan) sb.removeChannel(saChan);
      saChan=sb.channel('sa-'+myTeam).on('postgres_changes',
        {event:'*',schema:'public',table:'jobs',filter:'created_by=eq.'+myTeam},
        p=>{
          const j=p.new||{}; if(!j.id) return;
          const prev=saStatus[j.id]; const now=j.status; saStatus[j.id]=now;
          if(p.eventType==='UPDATE' && prev && now && prev!==now){
            const subj=j.subscriber||j.id;
            if(prev==='for_validation' && (now==='pending'||now==='assigned')){ playValidatedSound(); notify('✅ Job order validated', subj+(j.team?(' · assigned to '+j.team):'')); }
            else if(now==='completed'){ playCompletedSound(); notify('🎉 Job order completed', subj); }
            else if(now==='negative'){ playNegativeSound(); notify('⚠️ Job order negative', subj+(j.negative_remark?(' · '+j.negative_remark):'')); }
            else if(now==='cancelled'){ playCancelledSound(); notify('🚫 Job order cancelled', subj); }
            else if(now==='assigned' && j.team){ playValidatedSound(); notify('👷 Team assigned', subj+' · '+j.team); }
          }
          if(!$('#saMine').classList.contains('hidden')) saRenderMine();
        }).subscribe();
    }
    async function saSubmit(){
      // DOUBLE-SUBMIT GUARD (owner 2026-10-01): isang pindot = isang JO. Habang may
      // submission na tumatakbo, bawat sumunod na tawag (double-tap, Proceed anyway
      // habang nag-a-upload) ay binabalewala — ito ang gumagawa ng kambal na JO dati.
      if(saSubmitBusy) return; saSubmitBusy=true;
      try{ await saSubmitInner(); } finally { saSubmitBusy=false; }
    }
    async function saSubmitInner(){
      clearErr('#saErr');
      // ALL CAPS lahat ng ini-encode — pantay sa console at sa extraction.
      const v=id=>($('#'+id)?$('#'+id).value.trim().toUpperCase():'');
      // Email is NOT uppercased (case matters in the local part) — read raw, lowercased.
      const email=($('#sa_email')?$('#sa_email').value.trim().toLowerCase():'');
      const fn=v('sa_first_name'), ln=v('sa_last_name'), dist=v('sa_district'), brgy=v('sa_brgy'), city=v('sa_city')||'QUEZON CITY', pno=v('sa_primary_no'), ono=v('sa_other_contact_no');
      // SHORT FORM (GC Sales, SDU/MDU FTTH): mas kaunting required — ang natanggal ay
      // ide-edit na lang ng dispatcher/console pagkatapos ng validation (owner 2026-11-25).
      const shortMode=saShortMode();
      let shortBrgy='', shortDist='', shortPref='';
      if(shortMode){
        shortPref=($('#sa_pref_date')?$('#sa_pref_date').value:'')||manilaDate();
        const canon=saBrgyResolve($('#sa_brgy_type')?$('#sa_brgy_type').value:'');
        if(!fn||!ln){ showErr('#saErr','Please fill: first & last name.'); return; }
        if(!v('sa_street_name')){ showErr('#saErr','Street name is required.'); return; }
        if(!canon){ showErr('#saErr','Barangay not recognized — type it and pick from the suggestions.'); return; }
        shortBrgy=canon; shortDist=QC_BRGY_DISTRICT[canon]||'';
        if(shortPref<manilaDate()){ showErr('#saErr','Preferred installation date cannot be in the past.'); return; }
      }
      if(!shortMode && (!fn||!ln||!pno||!dist||!brgy)){ showErr('#saErr','Please fill: first & last name, primary no., district, and barangay.'); return; }
      if(!email){ showErr('#saErr','Email address is required.'); return; }
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ showErr('#saErr','Enter a valid email address (name@email.com).'); return; }
      if(!/^\d{11}$/.test(pno)){ showErr('#saErr','Primary no. must be exactly 11 digits (numbers only).'); return; }
      const editing=!!saEditingId;
      // Owner 2026-11-05: Secondary contact no. ay REQUIRED sa BAGONG encode kapag
      // GC agent (laging on) o naka-ON ang contractor flag. Resubmit ng rejected na
      // lumang order = hindi hinaharang (parehong patakaran ng birth_date).
      if(saSecReq===null){ try{ await saLoadSecReq(); }catch(_e){} }
      if(!editing && !shortMode && saSecReqNow() && !ono){ showErr('#saErr','Secondary contact no. is required (11 digits).'); return; }
      if(ono && !/^\d{11}$/.test(ono)){ showErr('#saErr','Secondary contact no. must be 11 digits (numbers only).'); return; }
      // Date of birth: required on NEW encodes; optional on edit/resubmit (old JOs predate the field).
      const bday=($('#sa_birth_date')?$('#sa_birth_date').value.trim():'');
      if(!editing && !shortMode && !bday){ showErr('#saErr','Date of birth is required.'); return; }
      if(bday && bday>manilaDate()){ showErr('#saErr','Date of birth cannot be in the future.'); return; }
      if(!shortMode && v('sa_play_type')==='2-PLAY' && !v('sa_addon_count')){ showErr('#saErr','For 2-PLAY, select how many add-ons are included.'); return; }
      if(!editing && !saDocs.id.length){ showErr('#saErr','A Valid ID photo is required.'); return; }
      const btn=$('#saSubmit'); btn.disabled=true; btn.textContent=editing?'Resubmitting…':'Submitting…';
      // Owner 2026-11-12: WALANG duplicate gate sa sales encoder — lahat ng encode ay
      // tuloy, walang % na ipinapakita, walang block. Ang check ay tahimik na tatakbo
      // PAGKATAPOS ng matagumpay na submit (saDupLog, fire-and-forget) at mapupunta sa
      // GC-only Duplicate registry; ang VALIDATOR pa rin ang nagdedesisyon sa dispatch.
      const dupPayload={first:fn,middle:v('sa_middle_name'),last:ln,birth:bday||null,
        primary:pno,ocn:ono,email:email,
        house:v('sa_house_no'),street:v('sa_street_name'),village:v('sa_village'),
        brgy:shortMode?shortBrgy:brgy,district:shortMode?shortDist:dist};
      const full=[fn,v('sa_middle_name'),ln].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
      const addr=[v('sa_house_no'),v('sa_street_name'),v('sa_village'),(shortMode?shortBrgy:brgy),'District '+(shortMode?shortDist:dist),city].filter(Boolean).join(', ');
      const fields={subscriber:full,plan:v('sa_plan'),ref_no:v('sa_ref_no'),area:city,address:addr,status:'for_validation',
        first_name:fn,middle_name:v('sa_middle_name'),last_name:ln,primary_no:pno,other_contact_no:v('sa_other_contact_no'),email:email,
        house_no:v('sa_house_no'),street_name:v('sa_street_name'),village:v('sa_village'),district:(shortMode?shortDist:dist),brgy:(shortMode?shortBrgy:brgy),city:city,
        play_type:v('sa_play_type'),source_of_sales:v('sa_source_of_sales'),referral_name:v('sa_referral_name'),
        dwelling_type:v('sa_dwelling'),install_fee_type:v('sa_install_fee'),amount_to_collect:(v('sa_amount')!==''?Number(v('sa_amount')):null),add_on:v('sa_addon'),addon_count:(v('sa_play_type')==='2-PLAY'&&v('sa_addon_count')!==''?Number(v('sa_addon_count')):null),
        special_note:v('sa_special_note'),updated_at:new Date().toISOString()};
      if(shortMode){ Object.assign(fields,{play_type:'',source_of_sales:'',install_fee_type:'',
        amount_to_collect:null,add_on:'',addon_count:null,other_contact_no:'',
        schedule:shortPref}); }
      if(bday) fields.birth_date=bday;   // blank on edit = keep whatever the record already has
      try{
        let jobId;
        if(editing){
          jobId=saEditingId;
          // 4B-4 A2 (owner 2026-10-06): ang resubmit ay tatanggapin LANG habang
          // Sales-editable pa ang order sa SERVER (for_validation o rejected, hindi
          // deleted). Kung inaprubahan/na-assign/binago na ito habang nakabukas ang edit
          // form, HINDI ito mahihila pabalik sa for_validation at HINDI mapapatungan ang
          // fields — 4B-2 pattern: eksaktong ISANG kumpirmadong row ang success.
          const _r=await sb.from('jobs').update(fields).eq('id',jobId)
            .in('status',['for_validation','rejected']).is('deleted_at',null).select('id');
          if(_r.error) throw _r.error;
          const _n=Array.isArray(_r.data)?_r.data.length:0;
          if(_n===0){
            // Conflict — hindi na editable. WALANG docs upload, walang success, walang overwrite.
            showErr('#saErr','This order was already reviewed or changed and can no longer be edited. Check MINE for its current status.');
            saEditingId=null; saDupClear(); $('#saSubmit').textContent='Submit for validation';
            btn.disabled=false; btn.textContent='Submit for validation';
            saSwitch('mine'); try{ saRenderMine(); }catch(_e){}
            return;
          }
          if(_n!==1) throw new Error('server reported '+_n+' rows changed for one order — refusing to treat as success');
        } else {
          jobId='WO-'+new Date().getFullYear()+'-'+Date.now().toString().slice(-6)+Math.random().toString(36).slice(2,5);
          const ins=Object.assign({id:jobId,service_type:'Installation',wait_time:'Just now',priority:'Normal',schedule:manilaDate()+', 9:00 AM',team:null,created_by:myTeam},fields);
          const {error}=await sb.from('jobs').insert(ins); if(error) throw error;
        }
        // 🗂 Duplicate registry (owner 2026-11-12): tahimik, fire-and-forget — hindi
        // naaantala ang submit at hindi nakikita ng encoder ang resulta.
        try{ saDupLog(jobId, dupPayload, editing?'mobile-resubmit':'mobile'); }catch(_de){}
        // Phase 2B: HIWALAY na try ang documents — naka-save na ang JO sa puntong ito.
        // 4B-4 A1 (owner 2026-10-06): bawat file ay HIWALAY nang sinusubukan — ang isang
        // palyadong document ay hindi na pumipigil sa natitirang files/categories (dating
        // abort-all ang buong loop sa unang failure). Document = successful LANG kapag
        // nag-succeed PAREHO ang storage upload at ang job_docs insert; kapag upload ok
        // pero insert palya, failed ang bilang (orphan object sa storage — kilalang
        // limitasyon, walang cleanup architecture sa phase na ito).
        let docTotal=0, docFail=0;
        for(const cat of ['id','billing','premise']){
          for(let i=0;i<saDocs[cat].length;i++){
            docTotal++;
            try{
              const blob=await compressImage(saDocs[cat][i],1000,90,await buildStamp());
              const path=`${jobId}/docs/${cat}_${Date.now()}_${i}.jpg`;
              const {error:e2}=await sb.storage.from('job-photos').upload(path,blob,{contentType:'image/jpeg',upsert:false}); if(e2) throw e2;
              const {error:e3}=await sb.from('job_docs').insert({job_id:jobId, category:cat, path}); if(e3) throw e3;
            }catch(de){ docFail++; console.warn('doc upload failed ('+cat+' #'+(i+1)+'):', de.message||de); }
          }
        }
        if(docFail) toast('⚠ Order was submitted, BUT '+docFail+' of '+docTotal+' document photo(s) failed to upload. Open it in MINE → Edit before validation to re-attach only the missing ones.');
        else toast(editing?'Order resubmitted for validation':'Job order submitted for validation');
        saEditingId=null; saDupClear(); $('#saSubmit').textContent='Submit for validation'; saReset(); saSwitch('mine');
      }catch(e){ showErr('#saErr','Submit failed — the order was NOT saved: '+e.message); }
      btn.disabled=false; btn.textContent= saEditingId?'Resubmit for validation':'Submit for validation';
    }
