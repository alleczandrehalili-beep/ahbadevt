// ---------- data ----------
    // ── Egress fix (2026-09-09) ── Dating select('*') → kasama ang buong `history` jsonb
    // (~kalahati ng payload) + LAHAT ng jobs ng team kahit napaka-luma. Ang list poll na ito
    // ay tumatakbo kada 30s per technician → siya ang pangunahing PostgREST egress source.
    //   #1  Piliin LANG ang mga column na kailangan ng listahan (WALANG `history`; ito ay
    //       kinukuha on-demand ng freshHist()/getHistory()). Katulad ng console liveSelect().
    //   #2  Live-window: aktibong jobs (kahit anong petsa) + anumang nagalaw/na-load/naka-
    //       schedule sa nakaraang JOB_LIVE_WINDOW_DAYS. Nasa DB pa rin ang luma (Load History).
    const JOB_LIST_COLS = 'id,subscriber,service_type,plan,area,address,status,wait_time,priority,schedule,team,updated_at,validated,validated_at,load_date,dispatch_status,driver,tech1,mapping_team,mapping_remarks,dispatched_remarks,ibass_acct_no,job_order_no,vas_no,play_type,special_note,ref_no,new_ref,primary_no,other_contact_no,first_name,middle_name,last_name,house_no,street_name,village,brgy,city,in_charge,source_of_sales,referral_name,negative_remark,negative_at,dispatch_count,created_at,payment_mode,payment_amount,ar_no,work_account,crew_driver,crew_tech1,crew_tech2,remittance_received,remittance_received_by,remittance_received_at,dwelling_type,install_fee_type,amount_to_collect,completed_at,add_on,addon_count,scheduled_at,est_minutes,district,deleted_at,deleted_by,load_type,current_plan,ticket_no,created_by,new_address,cpe_option,birth_date,org_id,assigned_org_id,validated_by,lock_bypass,cancel_remark,email,qa_audit_id,qa_status,qa_assessment,qa_inspected_at';
    // ↩ Returned-by-QA (2026-10-09): ang QA/GC ay pwedeng ibalik ang completed JO sa team para
    // palitan ang isang picture (qa.return_job_for_photos). Hiwalay na listahan para may fallback
    // kapag hindi pa na-apply ang SQL (42703 undefined column) — hindi masisira ang job list.
    const JOB_QA_RETURN_COLS = 'qa_return_remarks,qa_returned_at,qa_returned_by,qa_return_resolved_at';
    let _qaRetColsOk = true;
    const JOB_LIVE_WINDOW_DAYS = 14;
    async function loadJobs(){
      const cutoff = new Date(Date.now() - JOB_LIVE_WINDOW_DAYS*24*3600*1000).toISOString();
      const cutoffDate = cutoff.slice(0,10);
      const q = cols => sb.from('jobs')
        .select(cols)
        .eq('team',myTeam).is('deleted_at',null)
        .or(`status.not.in.(completed,cancelled,negative),updated_at.gte.${cutoff},load_date.gte.${cutoffDate},scheduled_at.gte.${cutoff}`)
        .order('updated_at',{ascending:false});
      let {data,error} = await q(_qaRetColsOk ? JOB_LIST_COLS+','+JOB_QA_RETURN_COLS : JOB_LIST_COLS);
      if(error && _qaRetColsOk && (error.code==='42703' || /qa_return/i.test(error.message||''))){
        _qaRetColsOk=false; ({data,error} = await q(JOB_LIST_COLS));
      }
      if(error) throw error; return data||[];
    }
    async function loadPhotos(){
      // FIX 2026-09-01: dating kinukuha ang photos ng LAHAT ng jobs kailanman — kapag ang
      // team ay lumampas na sa 1,000 photos all-time, pinuputol ng PostgREST ang sagot sa
      // 1,000 rows at ang mga BAGONG photos ang nawawala → hindi makita/mabilang ng tech
      // ang sarili niyang uploads → hindi maka-close ng JO (nakita ito sa 4 na team na
      // 1,437–2,545 photos na). Photos ay kailangan lang ng AKTIBO/kamakailang cards.
      const cut=Date.now()-3*24*3600*1000;
      const ids=jobs.filter(j=>!['completed','cancelled','negative'].includes(j.status)
        || (j.updated_at&&new Date(j.updated_at).getTime()>=cut)
        || (j.negative_at&&new Date(j.negative_at).getTime()>=cut)).map(j=>j.id);
      if(!ids.length){photoData={};return;}
      try{
        // Pagination guard pa rin sakaling lumaki ang working set (1,000/page hanggang maubos).
        const rows=[];
        for(let off=0; off<10000; off+=1000){
          const {data,error}=await sb.from('job_photos').select('job_id,path,label').in('job_id',ids).order('created_at',{ascending:true}).range(off,off+999);
          if(error) break;
          rows.push(...(data||[]));
          if(!data||data.length<1000) break;
        }
        const m={}; rows.forEach(r=>{(m[r.job_id]=m[r.job_id]||[]).push({path:r.path,label:r.label||''})}); photoData=m;
      }catch(e){ /* keep previous counts */ }
      // Validator/Dispatcher remarks (owner 2026-09-24): AHBA technicians na lang ang
      // pwedeng makakita sa SARILING assigned JOs (RLS ang tunay na bakod; sales at
      // subcon ay walang makukuha — empty lang ang sagot).
      try{
        if(myRole!=='sales_agent'){
          const {data:nts}=await sb.from('jo_approver_notes').select('job_id,note').in('job_id',ids);
          const nm={}; (nts||[]).forEach(r=>{ if((r.note||'').trim()) nm[r.job_id]=r.note.trim(); });
          gcNotes=nm;
        }
      }catch(e){ /* keep previous notes */ }
    }
    let gcNotes={};   // jobId -> Validator/Dispatcher internal remark (AHBA techs only)
    const jobPhotos = id => (photoData[id]||[]);
    // Legacy alias (QAP12): ang dating GUI-SCREENSHOT uploads ay bilang sa ONU slot
    const canonLabel = l => PHOTO_LABEL_ALIAS[l]||l;
    const labelsDone = id => new Set(jobPhotos(id).map(p=>canonLabel(p.label)).filter(Boolean));
    // Per-load-type photo checklist: Transfer/IPTV = 3 lang; lahat ng iba = buong 25
    // (o 15 para sa mga JO na na-load bago ang PHOTO_V2_CUTOFF — grandfather rule).
    const jobById = id => jobs.find(j=>j.id===id);
    // ↩ Ibinalik ng QA at hindi pa na-re-complete (trigger ang nagse-set ng qa_return_resolved_at).
    const isQaReturned = j => !!(j && j.qa_returned_at && !j.qa_return_resolved_at);
    const photoLabelsFor = job => {
      if(job && PHOTO_LABELS_BY_TYPE[job.load_type]) return PHOTO_LABELS_BY_TYPE[job.load_type];
      const ld=job&&job.load_date?String(job.load_date).slice(0,10):'';
      if(ld && ld<PHOTO_V2_CUTOFF) return PHOTO_LABELS_V1;
      if(ld && ld<PHOTO_V3_CUTOFF) return PHOTO_LABELS_V2;
      return PHOTO_LABELS;
    };
    const photosReqFor = job => photoLabelsFor(job).length;
    const relaxedPay = job => !!(job&&PHOTO_LABELS_BY_TYPE[job.load_type]);   // Transfer/IPTV: optional ang payment

    // ---------- 🔌 Port availability upon completion (owner 2026-12-22) ----------
    // Si TECHNICIAN ang nagta-type ng NAP stencil na ginamit niya; mula sa NP identifier ang
    // bilang ng ports: bawat NP box = 8 (NP1=8 · NP1-2=16 · NP1-2-3=24), PER-NP ang numbering
    // (NP1 P1–P8, NP2 P1–P8 …) na may TAB kada NP. Bawat port: vacant (available) o occupied
    // (not available). REQUIRED bago ma-complete — lahat ng SLI types; hindi kasama ang
    // SLR-TICKET at ang DOCSIS dwellings (walang NAP ang coax). Table: public.job_port_readings
    // (ports-01 SQL); file-first ang save kagaya ng WIMS.
    const portNpCount = v => { const m=String(v||'').toUpperCase().match(/NP\s*(\d+(?:\s*-\s*\d+)*)/); return m?m[1].split('-').length:0; };
    const portApplies = j => !!j && j.load_type!=='SLR-TICKET' && !/DOCSIS/i.test(j.dwelling_type||'');
    const portStore = {};   // per JO: { stencil, cur (aktibong NP tab), marks['vacant'|'occupied'] global index = np*8+port }
    const portStOf = id => portStore[id] || (portStore[id] = { stencil:'', cur:0, marks:[] });
    function portPaint(slot, id){
      const s = portStOf(id), n = portNpCount(s.stencil), N = n*8;
      if(s.cur >= n) s.cur = 0;
      const esc = v => String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
      let h = '<div class="pslot'+(n&&s.marks.slice(0,N).filter(Boolean).length===N?' done':'')+'" style="margin-top:8px">'
        + '<div class="pslot-head"><span>🔌 PORT AVAILABILITY UPON COMPLETION <span style="color:#c2503a">· REQUIRED</span></span>'
        + '<span class="pchk '+(n&&s.marks.slice(0,N).filter(Boolean).length===N?'ok':'need')+'">'+(n&&s.marks.slice(0,N).filter(Boolean).length===N?'✓':'•')+'</span></div>'
        + '<div style="font-size:11px;font-weight:700;color:#4a5c56;margin-top:7px">NAP Stencil (i-type ang ginamit mo)</div>'
        + '<input data-psten="'+esc(id)+'" value="'+esc(s.stencil)+'" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off" maxlength="60" placeholder="e.g. QCY03 LP114 NP1-2" style="width:100%;box-sizing:border-box;border:1px solid #dfe5df;border-radius:10px;padding:10px;font-family:monospace;font-size:13px;text-transform:uppercase;margin-top:3px">';
      if(!n){
        h += '<div style="font-size:10.5px;font-weight:700;color:#c2503a;margin-top:5px">I-type ang stencil na may NP number — bawat NP = 8 ports (NP1 → 8 · NP1-2 → 16 · NP1-2-3 → 24)</div></div>';
        slot.innerHTML = h; return;
      }
      h += '<div style="font-size:10.5px;font-weight:700;color:#0e6f52;margin-top:5px">✓ '+n+' NP box'+(n>1?'es':'')+' = '+N+' ports</div>';
      if(n>1){
        h += '<div style="display:flex;gap:6px;margin-top:7px">'+Array.from({length:n}).map((_,b)=>{
          const mk = s.marks.slice(b*8,b*8+8).filter(Boolean).length;
          return '<button type="button" data-pnp="'+b+'" style="flex:1;border:1px solid '+(b===s.cur?'#107b5e':'#dfe5df')+';background:'+(b===s.cur?'#107b5e':'#fff')+';color:'+(b===s.cur?'#fff':'#56655f')+';border-radius:9px;padding:7px 4px;font-weight:800;font-size:11px">NP'+(b+1)+(mk===8?' ✓':' · '+mk+'/8')+'</button>';
        }).join('')+'</div>';
      }
      h += '<div style="display:grid;grid-template-columns:34px 1fr 1fr;margin-top:8px;border:1px solid #e3e8e2;border-radius:9px;overflow:hidden">'
        + '<div style="background:#0e3531;color:#eaf5f1;font-weight:800;font-size:10px;padding:7px 4px"></div>'
        + '<div style="background:#0e3531;color:#eaf5f1;font-weight:800;font-size:10px;padding:7px 4px;text-align:center">VACANT<br><small style="font-weight:600;font-size:8px">(available)</small></div>'
        + '<div style="background:#5c1f18;color:#fbe9e7;font-weight:800;font-size:10px;padding:7px 4px;text-align:center">OCCUPIED<br><small style="font-weight:600;font-size:8px">(not available)</small></div>';
      for(let j2=0;j2<8;j2++){
        const i = s.cur*8+j2;
        h += '<div style="font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;background:#f4f8f5;border-top:1px solid #e9eeeb">P'+(j2+1)+'</div>';
        [['vacant','#18a57b'],['occupied','#c2503a']].forEach(pv=>{
          h += '<label style="display:flex;justify-content:center;align-items:center;padding:9px 0;border-top:1px solid #e9eeeb"><input type="radio" name="pr_'+esc(id)+'_'+i+'" data-pmark="'+i+'" data-pval="'+pv[0]+'" '+(s.marks[i]===pv[0]?'checked':'')+' style="width:17px;height:17px;accent-color:'+pv[1]+'"></label>';
        });
      }
      const vac = s.marks.slice(0,N).filter(v=>v==='vacant').length;
      const per = n>1 ? ' ('+Array.from({length:n}).map((_,b)=>'NP'+(b+1)+': '+s.marks.slice(b*8,b*8+8).filter(v=>v==='vacant').length).join(' · ')+')' : '';
      h += '</div><div style="margin-top:8px;font-weight:800;font-size:12px;color:#0b5e44">Vacant: '+vac+' / '+N+per+'</div></div>';
      slot.innerHTML = h;
    }
    function wirePortSlots(el){
      el.querySelectorAll('.port-slot[data-pjob]').forEach(slot=>{
        const id = slot.dataset.pjob;
        portPaint(slot, id);
        slot.oninput = e => { const t=e.target; if(t&&t.hasAttribute('data-psten')){ const s=portStOf(id); const was=portNpCount(s.stencil); s.stencil=t.value; const now2=portNpCount(s.stencil);
          if(now2!==was){ s.marks=[]; s.cur=0; const keep=t.selectionStart; portPaint(slot,id); const inp=slot.querySelector('[data-psten]'); if(inp){ inp.focus(); try{ inp.setSelectionRange(keep,keep); }catch(_e){} } } } };
        slot.onchange = e => { const t=e.target; if(t&&t.hasAttribute('data-pmark')){ const s=portStOf(id); s.marks[+t.dataset.pmark]=t.dataset.pval; portPaint(slot,id); } };
        slot.onclick = e => { const b=e.target.closest('[data-pnp]'); if(b){ const s=portStOf(id); s.cur=+b.dataset.pnp; portPaint(slot,id); } };
      });
    }
    function portGate(job){
      if(!portApplies(job)) return '';
      const s = portStOf(job.id), n = portNpCount(s.stencil);
      if(!n) return 'Port reading: i-type ang NAP stencil na may NP number (hal. QCY03 LP114 NP1-2).';
      const N = n*8, marked = s.marks.slice(0,N).filter(Boolean).length;
      if(marked < N) return 'Port reading: markahan lahat ng ports — '+marked+'/'+N+' pa lang.';
      return '';
    }
    async function portSubmit(id, job){
      if(!portApplies(job)) return '';
      const s = portStOf(id), n = portNpCount(s.stencil), N = n*8;
      const ports = []; let vac = 0;
      for(let i=0;i<N;i++){ const v=s.marks[i]; if(v==='vacant') vac++; ports.push({ np: Math.floor(i/8)+1, port: (i%8)+1, status: v }); }
      try{
        const { error } = await sb.from('job_port_readings').upsert(
          { job_id:id, team:myTeam, stencil:s.stencil.trim().toUpperCase(), np_count:n, total_ports:N, vacant_count:vac, ports },
          { onConflict:'job_id' });
        if(error) throw error;
        return '';
      }catch(e){
        const m = String((e&&e.message)||e);
        if(/job_port_readings/.test(m) && /does not exist|relation|schema cache/i.test(m))
          return 'Port reading: hindi pa naka-setup ang database (ports-01) — sabihan ang system owner.';
        return 'Port reading save failed: '+m;
      }
    }
    // Bilangin lang ang mga label na kasama sa checklist ng MISMONG load type na ito.
    // FIX 2026-11-20 (slot #10 bug): i-canonicalize DIN ang checklist label sa paghahambing —
    // ang v1 (grandfathered) na "GUI SCREENSHOT" slot ay tumutugma na sa canon na "ONU" labels.
    const photoCount = id => { const L=photoLabelsFor(jobById(id)); const d=labelsDone(id); return L.filter(l=>d.has(canonLabel(l))).length; };
    function photoSlots(id){
      const LABELS=photoLabelsFor(jobById(id)), REQ=LABELS.length;
      const byLabel={}; jobPhotos(id).forEach(p=>{ const cl=canonLabel(p.label); if(cl)(byLabel[cl]=byLabel[cl]||[]).push(p.path); });
      const done=LABELS.filter(l=>byLabel[l]&&byLabel[l].length).length;
      const rows=LABELS.map((l,i)=>{
        const arr=byLabel[canonLabel(l)]||[]; const has=arr.length>0; const lab=l.replace(/"/g,'&quot;');   // FIX: canon ang slot label (v1 GUI slot ↔ canon ONU photos)
        const thumb=has?`<div class="thumbs">${arr.map(p=>`<span style="position:relative;display:inline-block"><img src="${pubUrl(p)}" data-vw="${p}" data-vjob="${id}" data-vlab="${lab}" alt="" loading="lazy" decoding="async"><button type="button" data-delp="${p}" data-deljob="${id}" title="Delete" style="position:absolute;top:-6px;right:-6px;background:#c2503a;color:#fff;border:0;border-radius:50%;width:19px;height:19px;font-size:11px;line-height:1;padding:0">✕</button></span>`).join('')}</div>`:'';   // lazy: 25 thumbs ay hindi na sabay-sabay nagda-download (owner 2026-11-20 perf)
        return `<div class="pslot ${has?'done':''}"><div class="pslot-head"><span>${i+1}. ${l}</span><span class="pchk ${has?'ok':'need'}">${has?'✓':'•'}</span></div>${thumb}<div style="display:flex;gap:6px;margin-top:6px"><label class="addphoto pmini">${svg('camera')} Camera<input type="file" accept="image/*" capture="environment" hidden data-up="${id}" data-label="${lab}"></label><label class="addphoto pmini">${svg('note')} Album<input type="file" accept="image/*" hidden data-up="${id}" data-label="${lab}"></label></div></div>`;
      }).join('');
      // Owner 2026-10-13: TINANGGAL ang bulk "Quick upload" — bawat slot ay isa-isang
      // pinipili/kinukunan para SIGURADO ang tech na tama ang picture sa tamang label
      // (dati, ang maramihang pili ay basta pumupuno sa remaining slots in order —
      // madalas magkamali ng pagkakapareha).
      return `<div class="photos"><div class="photos-head"><span>Proof photos (${REQ} required)</span><span class="count ${done>=REQ?'ok':'need'}">${done}/${REQ}</span></div>
        <div style="font-size:10px;color:#8a9894;margin:2px 0 6px">Upload one photo per slot — make sure the picture matches the label.</div>
        <div class="pslots">${rows}</div></div>`;
    }
    let knownJobIds=null;   // for detecting newly-arrived loads (sound)
    async function refresh(){
      await flushQueue();   // retry any queued (offline) writes before showing status
      flushPhotoQueue();    // retry any queued photo uploads (background)
      try{
        jobs=await loadJobs();
        // Keep not-yet-synced (queued) job changes visible so a poll can't flicker them back to old state.
        try{ syncQLoad().forEach(it=>{ if(!_qMine(it))return; if((it.table||'jobs')!=='jobs')return; const id=(it.match&&it.match.id)||it.id; const j=jobs.find(x=>x.id===id); if(j) Object.assign(j, it.payload||it.patch); }); }catch(e){}   // 4B-3 P4: sariling pending changes LANG ang pinapatong sa view (_qMine: UUID o username ng PAREHONG account)
        await loadPhotos();
        // QA loads na ibinigay ng dispatcher sa team (qa-08): sariling RPC, throttled sa module, at HINDI kailanman nagpapabagsak ng refresh.
        if(window.MobileQaLoads){ try{ const q=await MobileQaLoads.refresh(); if(q&&q.fresh&&q.fresh.length){ playLoadSound(); notify('🆕 New QA load', q.fresh[0].subscriber||q.fresh[0].id); } }catch(e){} }
        // Detect brand-new load(s) for this team → distinct sound + notification
        const ids=new Set(jobs.map(j=>j.id));
        if(knownJobIds){
          const fresh=jobs.filter(j=>!knownJobIds.has(j.id) && !['completed','cancelled'].includes(j.status));
          if(fresh.length){ playLoadSound(); notify('🆕 New load', fresh[0].subscriber||fresh[0].id); }
        }
        knownJobIds=ids;
        render(); if(syncQCount()>0) setSync('syncing', syncQCount()+' pending sync'); else setSync('live','Synced');
      }
      catch(err){ setSync('error', syncQCount()>0 ? (syncQCount()+' pending — offline') : 'Sync error'); console.warn('sync:',err.message) }
    }
    // Serial workflow — a technician works ONE load at a time. Cannot update another load
    // until the current in-progress one is Completed / Cancelled / Incomplete.
    function serialBlocked(id){
      const x=jobs.find(j=>j.id===id);
      if(x && x.load_type==='SLR-TICKET') return false;   // 🎫 tickets: exempt sa serial lock
      if(isQaReturned(x)) return false;   // ↩ ibinalik ng QA: exempt (hindi dapat maipit ang re-complete)
      if(x && ['en-route','on-site','in-progress'].includes(x.status)) return false;   // acting on the active load — OK
      // qa-08: iisang lock para sa JO at QA load — habang may tumatakbong QA inspection, walang ibang load na magagalaw.
      const qaBusy=window.MobileQaLoads?MobileQaLoads.activeId():'';
      if(qaBusy){ toast('⚠ Tapusin muna ang kasalukuyang QA inspection: '+qaBusy+' — ipasa muna ang resulta bago mag-update ng iba.'); return true; }
      const busy=jobs.find(j=>j.load_type!=='SLR-TICKET'&&!isQaReturned(j)&&['en-route','on-site','in-progress'].includes(j.status));
      if(busy){ toast('⚠ Tapusin muna ang kasalukuyang load: '+busy.id+(busy.subscriber?' ('+busy.subscriber+')':'')+' — Complete, Cancel, o Incomplete bago mag-update ng iba.'); return true; }
      return false;
    }
    async function advance(id,next){
      if(serialBlocked(id)) return;
      const job=jobs.find(j=>j.id===id); if(!job) return;
      // Advance dispatch: naka-lock hanggang sa mismong load date
      const _ald=job.load_date?String(job.load_date).slice(0,10):'';
      if(_ald && _ald>manilaDate()){ toast('📅 Scheduled for '+_ald+' — locked until that day.'); return; }
      if(next==='completed'){
        const REQ=photosReqFor(job);   // Transfer/IPTV = 3 lang; iba = 25 (15 kung bago ang cutoff — grandfathered)
        if(photoCount(id)<REQ){ toast(`Attach ${REQ} photos first (${photoCount(id)}/${REQ})`); return; }
        if(isQaReturned(job)){ recompleteReturned(id); return; }   // ↩ ibinalik ng QA: picture lang — light path
        openComplete(id); return;   // capture payment before completing
      }
      // P5: kunin ang pre-action state BAGO ang optimistic mutation — ito ang magiging
      // replay precondition (sa sunud-sunod na offline advances, ang prev ng bawat isa ay
      // ang naunang queued transition — tamang CHAIN ito dahil in-order ang flushQueue).
      const prev=job.status, _preTeam=job.team; job.status=next; render(); setSync('syncing','Saving…');
      const hist=appendHist(await freshHist(id, job.history), `→ ${statusLabel(next)} (by ${myTeam})`);
      job.history=hist;
      // Never roll back / lose the action: on failure it is queued and retried automatically.
      const ok=await saveJobPatch(id, {status:next, history:hist, updated_at:new Date().toISOString()}, {status:prev, team:_preTeam});
      if(ok){ setSync('live','Synced'); toast(`${id} → ${statusLabel(next)}`); }
      else if(saveWrite.queued){ setSync('syncing', syncQCount()+' pending sync'); toast('Saved — will sync when back online'); }
      // 4B-3: permanent failure → ang saveWrite na ang nagpakita ng ❌; walang pekeng "saved" kahit saglit
      logTrack('status:'+next, job.area||job.city);
    }
    // Compress/resize a photo to the smallest readable size (~60 KB) to save cloud space + data.
    function compressImage(file, maxDim=900, targetKB=60, stamp=null){
      return new Promise(resolve=>{
        if(!file || !(file.type||'').startsWith('image/')){ resolve(file); return; }
        const img=new Image(); const url=URL.createObjectURL(file);
        img.onload=async ()=>{
          let w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;
          let scale=Math.min(1, maxDim/Math.max(w,h)); w=Math.round(w*scale); h=Math.round(h*scale);
          // render() draws the image and, for proof photos, bakes in the GPS/date watermark.
          const render=(ww,hh)=>{const cv=document.createElement('canvas');cv.width=ww;cv.height=hh;const cx=cv.getContext('2d');cx.drawImage(img,0,0,ww,hh);if(stamp)drawStamp(cx,ww,hh,stamp);return cv;};
          let cv=render(w,h);
          const toBlob=(c,q)=>new Promise(r=>c.toBlob(b=>r(b),'image/jpeg',q));
          let q=0.5, blob=await toBlob(cv,q);
          // step quality down to 0.3
          while(blob && blob.size>targetKB*1024 && q>0.3){ q=Math.round((q-0.05)*100)/100; blob=await toBlob(cv,q); }
          // still too big? shrink dimensions once more and retry at low quality (watermark re-applied)
          if(blob && blob.size>targetKB*1024 && Math.max(w,h)>640){ w=Math.round(w*0.75); h=Math.round(h*0.75); cv=render(w,h); blob=await toBlob(cv,0.4); }
          URL.revokeObjectURL(url); resolve(blob||file);
        };
        img.onerror=()=>{ URL.revokeObjectURL(url); resolve(file); };
        img.src=url;
      });
    }
    // ---- Photo watermark (proof photos only): date/time + GPS + address, baked into the JPEG ----
    let _stampCache={t:0,data:null}, _geoCache={};
    function _getPos(){ return new Promise(res=>{ if(!navigator.geolocation){ res(null); return; }
      navigator.geolocation.getCurrentPosition(p=>res(p), ()=>res(null), {enableHighAccuracy:true, timeout:8000, maximumAge:60000}); }); }
    async function _revGeocode(lat,lng){
      const key=lat.toFixed(4)+','+lng.toFixed(4);
      if(_geoCache[key]!==undefined) return _geoCache[key];
      try{
        const r=await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,{headers:{Accept:'application/json'}});
        if(!r.ok){ _geoCache[key]=''; return ''; }
        const j=await r.json(); const a=(j&&j.address)||{};
        const parts=[a.road||a.pedestrian||a.footway||a.neighbourhood||'', a.suburb||a.village||a.town||a.city_district||'', a.city||a.municipality||a.state||''].filter(Boolean);
        const addr=parts.join(', ') || String(j.display_name||'').split(',').slice(0,3).join(', ').trim();
        _geoCache[key]=addr; return addr;
      }catch(e){ _geoCache[key]=''; return ''; }
    }
    async function buildStamp(){
      const now=Date.now();
      if(_stampCache.data && (now-_stampCache.t)<20000) return _stampCache.data;   // reuse one fix per burst
      let dt=''; try{ dt=new Date().toLocaleString('en-PH',{timeZone:TZ,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true}).replace(',','').replace(/(\d) (\d)/,'$1 · $2'); }catch(e){ dt=new Date().toLocaleString(); }
      let lat=null,lng=null,addr='';
      const pos=await _getPos();
      if(pos&&pos.coords){ lat=pos.coords.latitude; lng=pos.coords.longitude; try{ addr=await _revGeocode(lat,lng); }catch(e){} }
      const data={dt,lat,lng,addr}; _stampCache={t:now,data}; return data;
    }
    function drawStamp(ctx,w,h,s){
      if(!s) return;
      const lines=[ s.dt||'' ];
      if(s.lat!=null && s.lng!=null){ const ns=s.lat>=0?'N':'S', ew=s.lng>=0?'E':'W';
        lines.push(Math.abs(s.lat).toFixed(6)+'°'+ns+', '+Math.abs(s.lng).toFixed(6)+'°'+ew); }
      else { lines.push('Location unavailable'); }
      if(s.addr) lines.push(s.addr);
      const fs=Math.max(13, Math.round(w*0.032)), pad=Math.round(fs*0.6), lh=Math.round(fs*1.34);
      const boxH=lh*lines.length + pad*2;
      ctx.save();
      const g=ctx.createLinearGradient(0,h-boxH-pad*2,0,h);
      g.addColorStop(0,'rgba(0,0,0,0)'); g.addColorStop(0.4,'rgba(0,0,0,0.55)'); g.addColorStop(1,'rgba(0,0,0,0.74)');
      ctx.fillStyle=g; ctx.fillRect(0,h-boxH-pad*2,w,boxH+pad*2);
      ctx.textAlign='left'; ctx.textBaseline='alphabetic'; ctx.font='600 '+fs+'px system-ui,Arial,sans-serif';
      ctx.shadowColor='rgba(0,0,0,0.9)'; ctx.shadowBlur=3; ctx.shadowOffsetY=1;
      let y=h-boxH+pad+fs;
      lines.forEach((ln,i)=>{ ctx.fillStyle=(i===0)?'#c9f36a':'#ffffff'; ctx.fillText(ln, pad, y); y+=lh; });
      ctx.restore();
    }
    // Upload one image to a given label
    // ---- Photo upload queue (IndexedDB) ----
    // A proof photo attached on a flaky connection is never lost: the compressed blob is
    // persisted and retried on reconnect. Per policy, it counts toward the required set only
    // AFTER it actually uploads — so completion still requires photos in the cloud.
    let _pqDb=null;
    function pqOpen(){ return new Promise((res,rej)=>{ if(_pqDb) return res(_pqDb); const r=indexedDB.open('ahba_photoq',1);
      r.onupgradeneeded=()=>{ r.result.createObjectStore('q',{keyPath:'key',autoIncrement:true}); };
      r.onsuccess=()=>{ _pqDb=r.result; res(_pqDb); }; r.onerror=()=>rej(r.error); }); }
    async function pqAdd(rec){ const db=await pqOpen(); return new Promise((res,rej)=>{ const tx=db.transaction('q','readwrite'); tx.objectStore('q').add(rec); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); }); }
    async function pqAll(){ const db=await pqOpen(); return new Promise(res=>{ const out=[]; const tx=db.transaction('q','readonly'); const cur=tx.objectStore('q').openCursor(); cur.onsuccess=e=>{ const c=e.target.result; if(c){ out.push(c.value); c.continue(); } else res(out); }; cur.onerror=()=>res(out); }); }
    async function pqDel(key){ const db=await pqOpen(); return new Promise(res=>{ const tx=db.transaction('q','readwrite'); tx.objectStore('q').delete(key); tx.oncomplete=()=>res(); tx.onerror=()=>res(); }); }
    async function pqCount(){ try{ return (await pqAll()).length; }catch(e){ return 0; } }
    // Retry any queued photo uploads; on success, insert the row + count it, then re-render.
    async function flushPhotoQueue(){
      let items=[]; try{ items=await pqAll(); }catch(e){ return; }
      if(!items.length) return; let changed=false;
      for(const it of items){
        try{
          const {error}=await sb.storage.from('job-photos').upload(it.path, it.blob, {contentType:'image/jpeg', upsert:false});
          // Phase 2B: kapag ang file ay NAKA-UPLOAD NA pala (queue replay pagkatapos mag-insert-fail),
          // ituloy sa DB row sa halip na ma-ipit ang buong queue sa "already exists".
          if(error && !/exist|duplicate/i.test(error.message||'')) throw error;
          const {error:ie}=await sb.from('job_photos').insert({job_id:it.jobId, team:myTeam, path:it.path, label:it.label||''});
          if(ie && !/duplicate/i.test(ie.message||'')) throw ie;
          await pqDel(it.key);
          (photoData[it.jobId]=photoData[it.jobId]||[]).push({path:it.path,label:it.label||''});
          changed=true;
        }catch(e){ break; }   // still offline / failing → stop, retry next cycle
      }
      if(changed) render();
    }
    async function uploadOne(jobId, file, label){
      const blob=await compressImage(file, 1000, 90, await buildStamp());
      const safe=(label||'photo').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'').slice(0,40);
      const path=`${jobId}/${safe}_${Date.now()}_${Math.random().toString(36).slice(2,7)}.jpg`;
      try{
        const {error}=await sb.storage.from('job-photos').upload(path, blob, {contentType:'image/jpeg', upsert:false});
        if(error) throw error;
        // Phase 2B: chine-check na rin ang DB row — kapag pumalya ito, HINDI bibilangin ang
        // photo (dati ay bilang agad kahit invisible pala sa console) at mapupunta sa queue.
        const {error:e2}=await sb.from('job_photos').insert({job_id:jobId, team:myTeam, path, label:label||''});
        if(e2) throw e2;
        (photoData[jobId]=photoData[jobId]||[]).push({path,label:label||''});
      }catch(e){
        // Persist the photo so a flaky connection can't lose it; it retries on reconnect.
        try{ await pqAdd({jobId, label:label||'', path, blob}); }catch(_){}
        throw e;   // caller still treats it as not-yet-uploaded (gate unchanged)
      }
    }
    // Delete a wrongly-uploaded proof photo (DB row + storage file), then re-render.
    async function deletePhoto(jobId, path){
      if(!confirm('Delete this photo? This cannot be undone.')) return;
      try{
        const {error}=await sb.from('job_photos').delete().eq('job_id',jobId).eq('path',path); if(error) throw error;
        try{ await sb.storage.from('job-photos').remove([path]); }catch(e){}
        photoData[jobId]=(photoData[jobId]||[]).filter(p=>p.path!==path);
        toast('Photo deleted'); render();
      }catch(e){ toast('Delete failed: '+e.message); }
    }
    // Bulk: pick many photos at once → auto-assign to the remaining empty slots in order, upload in parallel
    async function uploadPhotos(jobId, fileList, label){
      const files=[...fileList]; if(!files.length)return;
      label=label||'';
      toast(`Uploading ${label||'photo'}…`);
      let ok=0;
      // upload all selected (for this label) in parallel
      await Promise.all(files.map(async f=>{ try{ await uploadOne(jobId,f,label); ok++; }catch(e){ console.warn('upload',e.message); } }));
      render();
      toast(ok===files.length?`${ok} photo${ok>1?'s':''} added`:`${ok}/${files.length} uploaded — try the rest again`);
    }

    // ---------- technician expense ----------
    function openMobileExpense(jobId){
      $('#mexpModal').dataset.job=jobId; $('#mexpJob').textContent='For '+jobId;
      $('#mexp_amount').value=''; $('#mexp_desc').value=''; clearErr('#mexpErr');
      $('#mexpBack').classList.remove('hidden'); $('#mexpModal').classList.remove('hidden');
    }
    function closeMobileExpense(){ $('#mexpBack').classList.add('hidden'); $('#mexpModal').classList.add('hidden'); }
    async function saveMobileExpense(){
      const jobId=$('#mexpModal').dataset.job, cat=$('#mexp_cat').value, amt=Number($('#mexp_amount').value), desc=$('#mexp_desc').value.trim();
      if(!amt||amt<=0){ showErr('#mexpErr','Enter a valid amount.'); return; }
      const btn=$('#mexpSave'); btn.disabled=true; btn.textContent='Saving…';
      try{
        const {error}=await sb.from('expenses').insert({team:myTeam, job_id:jobId, category:cat, description:desc, amount:amt, status:'Pending', work_date:manilaDate()});
        if(error) throw error;
        toast('Expense submitted'); closeMobileExpense();
      }catch(e){ showErr('#mexpErr','Failed: '+e.message); }
      btn.disabled=false; btn.textContent='Save expense';
    }

    // ---------- negative job order ----------
    let negPhotoFiles=[];   // mandatory reference photo(s) for an Incomplete/Negative load
    function renderNegThumbs(){ const t=$('#negPhotoThumbs'); if(!t) return; t.innerHTML=negPhotoFiles.map((f,i)=>`<span style="position:relative;display:inline-block"><img src="${URL.createObjectURL(f)}" alt=""><button type="button" data-negdel="${i}" style="position:absolute;top:-6px;right:-6px;background:#c2503a;color:#fff;border:0;border-radius:50%;width:19px;height:19px;font-size:11px;line-height:1;padding:0">✕</button></span>`).join(''); t.querySelectorAll('[data-negdel]').forEach(b=>b.onclick=()=>{ negPhotoFiles.splice(Number(b.dataset.negdel),1); renderNegThumbs(); }); }
    const NEG_REASONS=['RS BY SUBS','UNCONTACTED/UNLOCATED','BARANGAY/ADMIN/PERMIT ISSUE','SUBS FACILITY CONCERN','FULL NAP','OTHERS'];
    const CANCEL_REASONS=['DUPLICATE ENTRY','WRONG/INCOMPLETE INFO','SUBS BACKED OUT','NO LONGER INTERESTED','NOT SERVICEABLE','OTHERS'];
    function openNegative(jobId, mode){
      if(serialBlocked(jobId)) return;
      mode = mode==='cancel' ? 'cancel' : 'negative';
      const m=$('#negModal'); m.dataset.job=jobId; m.dataset.mode=mode; $('#negJob').textContent='For '+jobId;
      const h3=m.querySelector('h3'); if(h3) h3.textContent = mode==='cancel' ? 'Cancel job (photo required)' : 'Mark as Incomplete';
      const sb=$('#negSave'); if(sb) sb.textContent = mode==='cancel' ? 'Cancel job' : 'Save as Negative';
      const sel=$('#neg_remark'); if(sel){ sel.innerHTML=(mode==='cancel'?CANCEL_REASONS:NEG_REASONS).map(o=>`<option>${o}</option>`).join(''); sel.onchange=()=>$('#negOtherWrap').classList.toggle('hidden', sel.value!=='OTHERS'); }
      $('#neg_other').value=''; $('#negOtherWrap').classList.add('hidden'); clearErr('#negErr');
      negPhotoFiles=[]; if($('#neg_photo_cam'))$('#neg_photo_cam').value=''; if($('#neg_photo_alb'))$('#neg_photo_alb').value=''; renderNegThumbs();
      $('#negBack').classList.remove('hidden'); $('#negModal').classList.remove('hidden');
    }
    function closeNegative(){ $('#negBack').classList.add('hidden'); $('#negModal').classList.add('hidden'); }
    async function saveNegative(){
      const m=$('#negModal'); const jobId=m.dataset.job; const mode=m.dataset.mode==='cancel'?'cancel':'negative';
      const sel=$('#neg_remark').value, other=$('#neg_other').value.trim();
      if(sel==='OTHERS'&&!other){ showErr('#negErr','Please specify the reason.'); return; }
      // NAP pilot: GC pilot teams must complete the NAP Details before a FULL NAP can be saved (server trigger enforces it too).
      if(mode==='negative' && sel==='FULL NAP' && window.NapMobile && await NapMobile.gateActive()){
        const job=jobs.find(x=>x.id===jobId)||{id:jobId};
        closeNegative();
        const done=await NapMobile.submitForJob({id:job.id, napcode:job.napcode||job.nap||''});
        if(!done){ napReopenFullNap(jobId,'Kailangan ng kumpletong NAP Details para sa FULL NAP.'); return; }
        negPhotoFiles=[]; // the audit photos are already stored with the audit
        return saveNegativeAfterNap(jobId);
      }
      if(!negPhotoFiles.length){ showErr('#negErr', mode==='cancel'?'At least one reference photo is required to cancel this load.':'At least one reference photo is required to mark Incomplete.'); return; }
      const remark=sel==='OTHERS'?('OTHERS: '+other):sel;
      const btn=$('#negSave'); btn.disabled=true; btn.textContent='Uploading photo…';
      try{
        // Upload the mandatory reference photo(s) FIRST — must succeed before closing the JO.
        const label = mode==='cancel'?'Cancelled proof':'Incomplete proof';
        let ok=0; for(const f of negPhotoFiles){ try{ await uploadOne(jobId, f, label); ok++; }catch(e){ console.warn('proof',e.message); } }
        if(!ok){ btn.disabled=false; btn.textContent=(mode==='cancel'?'Cancel job':'Save as Negative'); showErr('#negErr','Photo upload failed — please try again.'); return; }
        btn.textContent='Saving…';
        const now=new Date().toISOString();
        const j=jobs.find(x=>x.id===jobId);
        const verb = mode==='cancel'?'Cancelled':'Negative';
        const hist=appendHist(await freshHist(jobId, j&&j.history), verb+': '+remark+' ('+ok+' photo'+(ok>1?'s':'')+') (by '+myTeam+(shiftAccount?' / '+shiftAccount:'')+')');
        // Ang dahilan ng Cancelled ay dating naitatala LANG sa history, kaya hindi ito
        // lumalabas sa extraction ng Billing Validation. Isinusulat na rin ito ngayon sa
        // sariling column — katumbas ng negative_remark para sa Incomplete.
        const patch = mode==='cancel'
          ? {status:'cancelled', cancel_remark:remark, updated_at:now, history:hist}
          : {status:'negative', negative_remark:remark, negative_at:now, updated_at:now, history:hist};
        if(mode!=='cancel' && shiftAccount){ patch.work_account=shiftAccount; patch.crew_driver=shiftDriver; patch.crew_tech1=shiftTech1; patch.crew_tech2=shiftTech2; }
        // P5: j ay server-derived at HINDI pa namu-mutate sa puntong ito (ang Object.assign
        // ay pagkatapos pa ng await) — ito ang server-confirmed pre-action state.
        const _pre={status:(j&&j.status)||'', team:(j&&j.team)||''};
        const synced=await saveJobPatch(jobId, patch, _pre);
        // Phone push sa encoder (sales agent) — banner kahit sarado ang app niya.
        // 4B-3: ang push ay para sa KUMPIRMADONG saved state LANG — kapag queued/permanent/
        // 0-row ang write, WALANG ipapadalang state-change push (mas mabuti ang walang push
        // kaysa sinungaling na push). Ang replay ng pila ay WALANG deferred push — dokumentado.
        try{ if(synced && j&&j.created_by&&typeof pushNotify==='function') pushNotify(mode==='cancel'
          ? {team:j.created_by,title:'🚫 JO cancelled',body:(j.subscriber||jobId)+' — '+remark}
          : {team:j.created_by,title:'⚠ JO incomplete',body:(j.subscriber||jobId)+' — '+remark}); }catch(e){}
        if(j){ Object.assign(j, patch); logTrack('status:'+patch.status, j.area||j.city); }
        closeNegative(); viewMode = mode==='cancel'?'todo':'negative'; render();
        // 4B-3: "will sync" LANG kapag talagang naka-pila; permanent → ❌ na ng saveWrite ang nakikita
        if(synced) toast(mode==='cancel'?'Job cancelled':'Marked as Incomplete');
        else if(saveWrite.queued){ toast('Saved — will sync when back online'); setSync('syncing', syncQCount()+' pending sync'); }
      }catch(e){ showErr('#negErr','Failed: '+e.message); }
      btn.disabled=false; btn.textContent = ($('#negModal').dataset.mode==='cancel'?'Cancel job':'Save as Negative');
    }

    // NAP pilot: FULL NAP close-out after a saved NAP audit (declared_full). No single-photo upload (the audit holds the photos).
    // Does the jobs update itself FIRST so the server NAP_GATE trigger's rejection is seen (saveWrite/saveJobPatch would swallow it into the retry queue).
    // NAP pilot: reopen the Negative modal with FULL NAP selected again (cancel or gate rejection); toast when openNegative returns early.
    function napReopenFullNap(jobId, msg){
      openNegative(jobId,'negative');
      const m=$('#negModal'), sel=$('#neg_remark');
      if(!m || m.classList.contains('hidden') || !sel){ toast(msg); return; }   // openNegative returned early (serialBlocked)
      sel.value='FULL NAP'; if(typeof sel.onchange==='function') sel.onchange();
      showErr('#negErr', msg);
    }
    async function saveNegativeAfterNap(jobId){
      try{
        const now=new Date().toISOString();
        const j=jobs.find(x=>x.id===jobId);
        const hist=appendHist(await freshHist(jobId, j&&j.history), 'Negative: FULL NAP (NAP audit linked) (by '+myTeam+(shiftAccount?' / '+shiftAccount:'')+')');
        const patch={status:'negative', negative_remark:'FULL NAP', negative_at:now, updated_at:now, history:hist};
        if(shiftAccount){ patch.work_account=shiftAccount; patch.crew_driver=shiftDriver; patch.crew_tech1=shiftTech1; patch.crew_tech2=shiftTech2; }
        const _pre={status:(j&&j.status)||'', team:(j&&j.team)||''};   // server-confirmed pre-action state (P5), same as saveNegative
        const r=await sb.from('jobs').update(patch).eq('id', jobId).select('id');
        if(r.error && /NAP_GATE/.test(r.error.message||'')){
          // server gate rejected it: show the message, reopen the modal, touch neither the local jobs array nor the sync queue
          napReopenFullNap(jobId, (r.error.message||'').split('NAP_GATE:').pop().trim());
          return;
        }
        // confirmed row -> synced now; any other error or 0 rows -> the normal saveJobPatch path (queues transient failures, reports permanent ones) like the other negative saves
        const synced=(!r.error && Array.isArray(r.data) && r.data.length>=1) ? true : await saveJobPatch(jobId, patch, _pre);
        try{ if(synced && j&&j.created_by&&typeof pushNotify==='function') pushNotify({team:j.created_by,title:'⚠ JO incomplete',body:(j.subscriber||jobId)+' — FULL NAP'}); }catch(e){}
        if(j){ Object.assign(j, patch); logTrack('status:'+patch.status, j.area||j.city); }
        closeNegative(); viewMode='negative'; render();
        if(synced) toast('Marked as Incomplete');
        else if(saveWrite.queued){ toast('Saved — will sync when back online'); setSync('syncing', syncQCount()+' pending sync'); }
      }catch(e){ showErr('#negErr','Failed: '+e.message); }
    }

    // Re-read the latest history straight from the cloud right before appending, so a concurrent
    // console/dispatcher edit isn't clobbered by a stale in-memory copy (last-writer-wins guard).
    async function freshHist(id, fallback){
      try{ const {data}=await sb.from('jobs').select('history').eq('id',id).single(); if(data) return data.history; }catch(e){}
      return fallback;
    }
    // ---------- cancel job (→ Cancelled column on dashboard) ----------
    async function cancelJob(id){
      const job=jobs.find(j=>j.id===id); if(!job)return;
      const reason=prompt('Cancel this job order?\nIt will go to Cancelled on the dashboard.\n\nReason (optional):');
      if(reason===null) return;   // dismissed
      const now=new Date().toISOString();
      const hist=appendHist(await freshHist(id, job.history), 'Cancelled (by '+myTeam+')'+(reason.trim()?': '+reason.trim():''));
      const patch={status:'cancelled', updated_at:now, history:hist};
      try{
        // P5: pre-action state bago ang anumang local mutation (Object.assign ay pagkatapos ng await)
        const _pre={status:job.status||'', team:job.team||''};
        const ok=await saveJobPatch(id, patch, _pre);
        Object.assign(job, patch);
        render(); logTrack('status:cancelled', job.area||job.city);
        // 4B-3: "will sync" LANG kapag naka-pila; permanent → ❌ na ng saveWrite
        if(ok){ toast('Job cancelled'); setSync('live','Synced'); }
        else if(saveWrite.queued){ toast('Cancelled — will sync when back online'); setSync('syncing', syncQCount()+' pending sync'); }
      }catch(e){ toast('Failed: '+e.message); }
    }

    // ---------- ↩ re-complete a JO the QA returned (photo replacement only) ----------
    // Owner decision: ang team ay PICTURE LANG ang pinapalitan. Walang payment modal, walang
    // WIMS gate/submit, walang push sa sales agent, at HINDI ginagalaw ang completed_at
    // (ang orihinal na petsa ng completion ang nananatili). Ang DB trigger (qa.on_job_completed)
    // ang nag-i-stamp ng qa_return_resolved_at at nagbabalik ng qa_status.
    const _recompBusy=new Set();
    async function recompleteReturned(id){
      const job=jobs.find(j=>j.id===id); if(!job || _recompBusy.has(id)) return;
      if(!confirm('Napalitan na ang picture? I-complete ulit ang JO.')) return;
      _recompBusy.add(id);
      try{
        const now=new Date().toISOString();
        const patch={status:'completed', history:appendHist(await freshHist(id, job.history), '→ Re-completed after QA photo replacement (by '+myTeam+')'), updated_at:now};
        // P5: pre-action state bago ang anumang local mutation (Object.assign ay pagkatapos ng await)
        const _pre={status:job.status||'', team:job.team||''};
        setSync('syncing','Saving…');
        const ok=await saveJobPatch(id, patch, _pre);
        if(ok || saveWrite.queued) job.qa_return_resolved_at=now;   // lokal: mawala agad ang banner (trigger ang source of truth)
        Object.assign(job, patch);
        render(); logTrack('status:completed', job.area||job.city);
        if(ok){ toast('JO re-completed'); setSync('live','Synced'); }
        else if(saveWrite.queued){ toast('Re-completed — will sync when back online'); setSync('syncing', syncQCount()+' pending sync'); }
        // 4B-3: permanent failure → nananatili ang ❌ ng saveWrite; walang pekeng "re-completed"
      }catch(e){ toast('Failed: '+e.message); }
      finally{ _recompBusy.delete(id); }
    }

    // ---------- complete with payment ----------
    let payProofFile=null;   // Proof of Remittance photo (required when Gcash)
    function togglePayProof(){ const g=$('#pay_mode').value==='Gcash'; $('#payProofWrap').classList.toggle('hidden',!g); }
    function openComplete(jobId){
      $('#payModal').dataset.job=jobId; $('#payJob').textContent='For '+jobId;
      const _cj=jobs.find(x=>x.id===jobId);
      const _isTkC=!!(_cj&&_cj.load_type==='SLR-TICKET');
      // Transfer/IPTV/tickets: ipakita ang paalala na optional ang payment dito.
      const oh=$('#payOptionalHint');
      if(oh){ oh.classList.toggle('hidden', !relaxedPay(_cj));
        oh.textContent=_isTkC?'Repair ticket — payment is optional; leave the amount and AR No. blank if no collection. Describe the service done below.'
                             :'No collection for this load? Leave the amount and AR No. blank — payment is optional for Transfer / IPTV Only loads.'; }
      // SLR ticket: REQUIRED ang service remarks (anong serbisyo ang ginawa).
      const sw=$('#payServiceWrap'); if(sw) sw.classList.toggle('hidden', !_isTkC);
      if($('#pay_service_remarks')) $('#pay_service_remarks').value='';
      $('#pay_amount').value=''; $('#pay_ar').value=''; clearErr('#payErr');
      payProofFile=null; if($('#pay_proof_cam'))$('#pay_proof_cam').value=''; if($('#pay_proof_alb'))$('#pay_proof_alb').value=''; if($('#payProofName'))$('#payProofName').textContent='';
      togglePayProof();
      $('#payBack').classList.remove('hidden'); $('#payModal').classList.remove('hidden');
    }
    function closeComplete(){ $('#payBack').classList.add('hidden'); $('#payModal').classList.add('hidden'); }
    async function confirmComplete(){
      const id=$('#payModal').dataset.job, mode=$('#pay_mode').value, amtRaw=$('#pay_amount').value.trim(), ar=$('#pay_ar').value.trim();
      const job=jobs.find(j=>j.id===id); if(!job)return;
      const isTkJob=job.load_type==='SLR-TICKET';
      // SLR ticket: REQUIRED ang remarks kung anong serbisyo ang ginawa.
      const svcRem=isTkJob?(($('#pay_service_remarks')&&$('#pay_service_remarks').value.trim())||''):'';
      if(isTkJob && !svcRem){ showErr('#payErr','Describe the service done — remarks are required for SLR tickets.'); return; }
      // Transfer/IPTV: kadalasang walang koleksyon — optional ang amount/AR (parehong blanko = no collection).
      const noPay=relaxedPay(job) && amtRaw==='' && !ar;
      const amt=noPay?0:Number(amtRaw);
      if(!noPay){
        if(isNaN(amt)||amt<0){ showErr('#payErr','Enter a valid amount.'); return; }
        if(!ar){ showErr('#payErr','Enter the AR No.'); return; }
        if(mode==='Gcash' && !payProofFile){ showErr('#payErr','Proof of Remittance photo is required for Gcash.'); return; }
      }
      // WIMS MANDATORY (enrolled techs): kumpletong report bago makapag-complete
      if(window.wimsGate){ const wmsg=await window.wimsGate(id); if(wmsg){ showErr('#payErr', wmsg); return; } }
      // WIMS FILE-FIRST (2026-09-18): ang report ay ini-file BAGO ang completion.
      // Kapag bigo ang server (dating TAHIMIK na nawawala ang report), HARANG ang
      // completion at makikita ng tech ang tunay na dahilan. Idempotent ang mga
      // WIMS RPC (complete_install/ticket_usage) kaya ligtas ang retry.
      if(window.wimsSubmit){
        const wbtn=$('#paySave'); wbtn.disabled=true; wbtn.textContent='Filing WIMS…';
        const werr=await window.wimsSubmit(id, job);
        wbtn.disabled=false; wbtn.textContent='Complete job';
        if(werr){ showErr('#payErr', werr); return; }
      }
      // 🔌 Port reading — REQUIRED (owner 2026-12-22); file-first kagaya ng WIMS:
      // kapag hindi nai-save ang reading, HINDI tutuloy ang completion.
      { const perr=portGate(job); if(perr){ showErr('#payErr', perr); return; }
        const pbtn=$('#paySave'); pbtn.disabled=true; pbtn.textContent='Saving ports…';
        const perr2=await portSubmit(id, job);
        pbtn.disabled=false; pbtn.textContent='Complete job';
        if(perr2){ showErr('#payErr', perr2); return; } }
      const btn=$('#paySave'); btn.disabled=true; btn.textContent='Saving…';
      const now=new Date().toISOString();
      const hist=appendHist(await freshHist(id, job.history), `→ Completed (by ${myTeam} / ${shiftAccount}) · ${noPay?'no collection':(mode+' ₱'+amt+' · AR '+ar)}`+(svcRem?` · Service: ${svcRem}`:''));
      const patch={status:'completed', payment_mode:(noPay?null:mode), payment_amount:(noPay?null:amt), ar_no:(noPay?null:ar), history:hist, updated_at:now, completed_at:now};
      if(svcRem) patch.service_remarks=svcRem;
      if(shiftAccount){ patch.work_account=shiftAccount; patch.crew_driver=shiftDriver; patch.crew_tech1=shiftTech1; patch.crew_tech2=shiftTech2; }
      // Never lose the completion/payment: queued + retried automatically if the write fails.
      // P5: pre-action state (job hindi pa namu-mutate — Object.assign ay pagkatapos ng await);
      // ang stale completion ay hindi na papatungan ang redispatch/cancel ng office.
      const _pre={status:job.status||'', team:job.team||''};
      const ok=await saveJobPatch(id, patch, _pre);
      // Phone push sa encoder (sales agent) — banner kahit sarado ang app niya.
      // 4B-3: push LANG kapag kumpirmadong nai-save ang completion — hindi sa queued/
      // permanent/0-row. Walang deferred push sa replay (dokumentadong limitasyon).
      try{ if(ok && job.created_by&&typeof pushNotify==='function') pushNotify({team:job.created_by,title:'✔ JO completed',body:(job.subscriber||id)}); }catch(e){}
      // (WIMS submit lumipat sa ITAAS ng completion save — file-first, 2026-09-18)
      // Upload the Gcash Proof of Remittance (best-effort) so it appears with the load's photos.
      if(mode==='Gcash' && payProofFile){ try{ await uploadOne(id, payProofFile, 'Proof of Remittance'); }catch(e){ console.warn('proof upload',e.message); } }
      btn.disabled=false; btn.textContent='Complete job';
      Object.assign(job, patch);
      // ↩ Ibinalik ng QA: ang DB trigger ang nagse-set ng qa_return_resolved_at; lokal din para
      // mawala agad ang banner nang walang refetch.
      if(ok && isQaReturned(job)) job.qa_return_resolved_at=now;
      closeComplete(); render(); logTrack('status:completed', job.area||job.city);
      if(ok){ toast('Job completed'); setSync('live','Synced'); }
      else if(saveWrite.queued){ toast('Completed — will sync when back online'); setSync('syncing', syncQCount()+' pending sync'); }
      // 4B-3: permanent failure → nananatili ang ❌ ng saveWrite; walang pekeng "Completed"
    }
    // ---------- 🎫 Tech-created SLR ticket (AHBA teams) ----------
    // Simpleng 5-field na ticket: agad naka-assign sa sariling team, walang approval.
    // Ang dispatcher ay nano-notify via console badge/toast + push (audience: dispatcher).
    function openTicket(){
      clearErr('#tkErr');
      ['tk_ticket_no','tk_name','tk_ibas','tk_contact','tk_address'].forEach(k=>{const el=$('#'+k); if(el) el.value='';});
      $('#tkBack').classList.remove('hidden'); $('#tkModal').classList.remove('hidden');
    }
    function closeTicket(){ $('#tkBack').classList.add('hidden'); $('#tkModal').classList.add('hidden'); }
    async function saveTicket(){
      clearErr('#tkErr');
      const v=id=>($('#'+id)?$('#'+id).value.trim().toUpperCase():'');
      const tn=v('tk_ticket_no'), nm=v('tk_name'), ib=v('tk_ibas'), ad=v('tk_address');
      const ct=($('#tk_contact')?$('#tk_contact').value.trim():'');
      if(!tn||!nm||!ib||!ct||!ad){ showErr('#tkErr','Fill in ALL fields — ticket no., name, IBAS, contact, and address.'); return; }
      if(!/^\d{11}$/.test(ct)){ showErr('#tkErr','Contact no. must be exactly 11 digits (numbers only).'); return; }
      const btn=$('#tkSave'); btn.disabled=true; btn.textContent='Creating…';
      try{
        // Duplicate ticket-no check sa LAHAT ng umiiral (server-side, RLS-independent).
        try{ const {data:taken}=await sb.rpc('ticket_no_taken',{p_ticket:tn});
          if(taken){ showErr('#tkErr','Ticket No. is already used by another ticket or job order.'); btn.disabled=false; btn.textContent='Create ticket'; return; } }catch(e){}
        const now=new Date().toISOString();
        const id='SLRT-'+new Date().getFullYear()+'-'+Date.now().toString().slice(-6)+Math.random().toString(36).slice(2,4);
        const row={id, service_type:'SLR Ticket', load_type:'SLR-TICKET', status:'assigned', team:myTeam, created_by:myTeam,
          subscriber:nm, ibass_acct_no:ib, ticket_no:tn, primary_no:ct, address:ad, area:'',
          priority:'Normal', wait_time:'Just now', schedule:manilaDate()+', 9:00 AM', load_date:manilaDate(),
          history:appendHist('','SLR ticket created by '+myTeam+(shiftAccount?' / '+shiftAccount:'')), updated_at:now};
        const {error}=await sb.from('jobs').insert(row); if(error) throw error;
        jobs.unshift(row);
        try{ if(typeof pushNotify==='function') pushNotify({audience:'dispatcher', title:'🎫 New SLR ticket', body:tn+' · '+nm+' (by '+myTeam+')'}); }catch(e){}
        closeTicket(); viewMode='tickets'; render();
        toast('SLR ticket created — assigned to your team');
        try{ logTrack('ticket:created',''); }catch(e){}
      }catch(e){ showErr('#tkErr','Create failed: '+(e.message||e)); }
      btn.disabled=false; btn.textContent='Create ticket';
    }
    const sameManilaDay = ts => ts && new Date(ts).toLocaleDateString('en-CA',{timeZone:TZ})===manilaDate();
    // Clickable JO → full info (sales + installer)
    async function showJobInfo(id){
      const body=$('#mInfoBody'); if(!body) return;
      $('#mInfoBack').classList.remove('hidden'); $('#mInfoModal').classList.remove('hidden');
      body.innerHTML='<div class="empty">Loading…</div>';
      try{
        const {data:j}=await sb.from('jobs').select('*').eq('id',id).single();
        if(!j){ body.innerHTML='<div class="empty">Not found.</div>'; return; }
        $('#mInfoTitle').textContent=(j.id||'')+' · '+(j.subscriber||'');
        // Sales Agent = account · renamed mobile-user name (same format as the Validation page).
        let agentLbl=j.created_by||'—';
        if(j.created_by && !/^(CONSOLE|IMPORT)$/i.test(j.created_by)){
          try{ const {data:t}=await sb.from('technicians').select('display_name').eq('username',j.created_by).maybeSingle();
            if(t && t.display_name) agentLbl=j.created_by+' · '+t.display_name; }catch(e){}
        }
        const esc=s=>(s==null?'':String(s)).replace(/</g,'&lt;');
        const row=(label,val)=>(val==null||val==='')?'':`<div class="row" style="justify-content:space-between;gap:12px"><span style="color:#9aa6a2">${label}</span><span style="text-align:right;font-weight:600">${esc(val)}</span></div>`;
        const sec=t=>`<div class="form-sec" style="margin-top:8px">${t}</div>`;
        const money=v=>(v!=null&&v!=='')?('₱'+Number(v).toLocaleString()):'';
        body.innerHTML=[
          sec('Status'), row('Status',saStatusLabel(j.status)), row('Team',j.team), row('Sales Agent',agentLbl), row('Priority',j.priority),
          sec('Subscriber'), row('Name',j.subscriber), row('Primary no.',j.primary_no), row('Other no.',j.other_contact_no),
          sec('Address'), row('Address',j.address), row('District',j.district?('District '+j.district):''), row('Barangay',j.brgy), row('City',j.city||j.area),
          sec('Service'), row('Unit type',j.dwelling_type), row('Plan',j.plan), row('Add-on',j.add_on), row('Reference no.',j.ref_no),
          row('1P/2P',j.play_type), row('Add-ons (2P)',j.addon_count), row('Installation fee',j.install_fee_type), row('Amount to collect',money(j.amount_to_collect)),
          row('JO Number',j.job_order_no), row('IBAS',j.ibass_acct_no), row('VAS no.',j.vas_no), row('Source',j.source_of_sales), row('Referral',j.referral_name),
          row('Special note',j.special_note),
          (j.dispatched_remarks?sec('Dispatcher')+row('Remarks',j.dispatched_remarks):''),
          (j.negative_remark?sec('Incomplete')+row('Reason',j.negative_remark):''),
          (j.payment_mode||j.payment_amount?sec('Payment')+row('Mode',j.payment_mode)+row('Amount',money(j.payment_amount))+row('AR No.',j.ar_no):'')
        ].join('');
      }catch(e){ body.innerHTML='<div class="empty">Could not load.</div>'; }
    }
    function closeMInfo(){ $('#mInfoBack').classList.add('hidden'); $('#mInfoModal').classList.add('hidden'); }
    // Technician history — browse ALL previously dispatched JOs (any date/status); tap a JO for full detail.
    function renderTechHistory(el){
      const dEl=$('#techHistDate');
      if(dEl && !dEl.dataset.wired){
        dEl.dataset.wired='1';
        dEl.onchange=render;
        const allB=$('#techHistAll'); if(allB) allB.onclick=()=>{ dEl.value=''; dEl.dataset.cur=''; render(); };
      }
      const mday=ts=>ts?new Date(ts).toLocaleDateString('en-CA',{timeZone:TZ}):'';
      const escq=s=>(s==null?'':String(s)).replace(/"/g,'&quot;').replace(/</g,'&lt;');
      const pick=(dEl&&dEl.value)||'';
      let rows=jobs.slice().sort((a,b)=>new Date(b.scheduled_at||b.created_at||b.updated_at||0)-new Date(a.scheduled_at||a.created_at||a.updated_at||0));
      if(pick) rows=rows.filter(j=>mday(j.scheduled_at||j.created_at)===pick);
      const cEl=$('#techHistCount'); if(cEl) cEl.textContent=`${rows.length} JO${rows.length===1?'':'s'}${pick?(' · '+pick):' total'}`;
      if(!rows.length){ el.innerHTML=`<div class="empty">${svg('inbox')}${pick?('Walang JO noong '+pick+'.'):'Wala pang naunang job order.'}<br>Lalabas dito ang mga naunang na-dispatch sa inyo.</div>`; return; }
      el.innerHTML=rows.map(j=>{
        const when=mday(j.scheduled_at||j.created_at);
        const meta=[j.plan,j.play_type].filter(Boolean).map(escq).join(' · ');
        return `<div class="job" data-info="${escq(j.id)}" style="cursor:pointer">
          <div class="job-head"><div><span class="job-id">${escq(j.id)}</span><h3>${escq(j.subscriber)||'—'}</h3>${meta?`<p class="plan">${meta}</p>`:''}</div><span class="badge b-${j.status}">${statusLabel(j.status)}</span></div>
          <div class="job-meta"><div class="row">${svg('pin')}<span>${escq(j.area||j.address||'—')}</span></div>${when?`<div class="row">${svg('clock')}<span>${when}</span></div>`:''}${j.job_order_no?`<div class="row">${svg('note')}<span>JO ${escq(j.job_order_no)}</span></div>`:''}</div>
          <button class="act ghost" data-info="${escq(j.id)}" style="width:100%;margin-top:8px">${svg('note')} Tingnan ang buong detalye</button>
        </div>`;
      }).join('');
      el.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>showJobInfo(b.dataset.info));
    }

    // qa-08: QA loads ng AHBA team — module sa mobile-qa-load.js. Tinatawag sa startApp (technician lang ang umaabot doon).
    function qaLoadsInit(){
      try{
        if(!window.MobileQaLoads||!window.QaApi||!window.QaTeamDispatch||myRole!=='technician') return;
        MobileQaLoads.init({api:QaApi.create(sb,{username:myTeam,supaUrl:SUPA_URL}), team:myTeam, toast, svg, compressImage, buildStamp, rerender:render, today:manilaDate,
          getPos:()=>_getPos().then(p=>(p&&p.coords)?{lat:p.coords.latitude,lng:p.coords.longitude}:null).catch(()=>null),
          jobBusy:()=>jobs.find(j=>j.load_type!=='SLR-TICKET'&&!isQaReturned(j)&&['en-route','on-site','in-progress'].includes(j.status))||null});
      }catch(e){ console.warn('[QA loads] init',e&&e.message); }
    }
    function render(){
      if(window.MobileQaLoads&&MobileQaLoads.typing()) return;   // qa-08: huwag i-redraw habang nagta-type ng remarks ang tech (mawawala ang keyboard)
      const order={'en-route':0,'on-site':1,'in-progress':2,assigned:0,pending:1};
      // SLR tickets (gawa ng tech mismo) ay HIWALAY sa loads — sariling 🎫 Tickets tab.
      const isTk=j=>j.load_type==='SLR-TICKET';
      const todo=jobs.filter(j=>!isTk(j)&&['assigned','pending'].includes(j.status));
      const inprog=jobs.filter(j=>!isTk(j)&&['en-route','on-site','in-progress'].includes(j.status));
      const negs=jobs.filter(j=>!isTk(j)&&j.status==='negative'&&sameManilaDay(j.negative_at||j.updated_at));
      const doneToday=jobs.filter(j=>!isTk(j)&&j.status==='completed'&&sameManilaDay(j.updated_at));
      const cut7=Date.now()-7*24*3600*1000;
      const tickets=jobs.filter(j=>isTk(j)&&(!['completed','cancelled','negative'].includes(j.status)||(j.updated_at&&new Date(j.updated_at).getTime()>=cut7)));
      // qa-08: kasama sa bilang at sa listahan ang QA loads ng team (kasunod ng mga JO ng parehong tab)
      const qaC=window.MobileQaLoads?MobileQaLoads.counts():{todo:0,inprogress:0,done:0};
      $('#cToDo').textContent=todo.length+qaC.todo;
      $('#cActive').textContent=inprog.length+qaC.inprogress;
      $('#cDone').textContent=doneToday.length+qaC.done;
      document.querySelectorAll('.jobtabs .jt').forEach(b=>b.classList.toggle('active',b.dataset.view===viewMode));

      let list = viewMode==='todo'?todo : viewMode==='inprogress'?inprog : viewMode==='negative'?negs : viewMode==='tickets'?tickets : doneToday;
      list=list.slice();
      // Ang mga future-dated (advance dispatch) na load ay sa DULO ng listahan — today muna.
      const _futOf=x=>((x.load_date&&String(x.load_date).slice(0,10)>manilaDate())?1:0);
      if(viewMode==='todo'||viewMode==='inprogress') list.sort((a,b)=>(_futOf(a)-_futOf(b))||((order[a.status]??9)-(order[b.status]??9)));
      else list.sort((a,b)=>new Date(b.updated_at)-new Date(a.updated_at));

      const el=$('#jobsList');
      const _thb=$('#techHistBar'); if(_thb) _thb.style.display=(viewMode==='history')?'':'none';
      if(viewMode==='history'){ renderTechHistory(el); return; }
      // 🎫 Tickets tab: laging may Create button sa itaas (AHBA technician teams).
      const tkBtnHtml=(viewMode==='tickets')?`<button class="addphoto" id="tkOpen" style="color:#0e6f52;border-color:#bfe6d5;background:#f3fbf7;font-weight:800">➕ Create SLR ticket</button>`:'';
      const jobBusyId=(jobs.find(x=>!isTk(x)&&!isQaReturned(x)&&['en-route','on-site','in-progress'].includes(x.status))||{}).id;
      const qaCards=(window.MobileQaLoads&&['todo','inprogress','done'].includes(viewMode))?MobileQaLoads.cards(viewMode,!!jobBusyId):'';
      if(!list.length&&qaCards){ el.innerHTML=qaCards; MobileQaLoads.bind(el); return; }
      if(!list.length){
        const msg={todo:'No jobs to do right now.',inprogress:'No jobs in progress.',negative:'No negative job orders today.',done:'No completed jobs yet today.',tickets:'No SLR tickets yet. Create one for a repair job.'}[viewMode];
        el.innerHTML=tkBtnHtml+`<div class="empty">${svg('inbox')}${msg}<br>${viewMode==='tickets'?'Tickets you create appear here.':'New assignments appear here automatically.'}</div>`;
        const _tb0=$('#tkOpen'); if(_tb0) _tb0.onclick=openTicket;
        return;
      }
      // serial lock: the one active LOAD (tickets are exempt — hindi sila nagla-lock at hindi nala-lock)
      const busyId=jobBusyId||((window.MobileQaLoads&&MobileQaLoads.activeId())?'__qa-load__':undefined);   // qa-08: ang tumatakbong QA load ay nagla-lock din ng mga JO
      el.innerHTML=tkBtnHtml+list.map(j=>{
        const f=FLOW[j.status]||{};
        const prio=j.priority?`<span class="prio" style="${j.priority!=='1st Load'?'color:#687974;background:#f1f3f1':''}">${j.priority}</span>`:'';
        const addr=(j.address||j.area||'').replace(/"/g,'');
        const n=photoCount(j.id);
        const allPhotos=jobPhotos(j.id);
        const thumbs=allPhotos.slice(0,6).map((p,pi)=>`<img src="${pubUrl(p.path)}" alt="proof" data-pv="${j.id}" data-pvi="${pi}">`).join('')+(allPhotos.length>6?`<span class="more">+${allPhotos.length-6}</span>`:'');

        let extra='', actions='';
        const mapLink=`<a class="act ghost" href="https://maps.google.com/?q=${encodeURIComponent(addr)}" target="_blank" rel="noopener" aria-label="Map">${svg('pin')}</a>`;

        if(j.status==='in-progress'){
          const REQ=photosReqFor(j);
          const canDone=n>=REQ;
          extra=photoSlots(j.id)+(portApplies(j)?'<div class="port-slot" data-pjob="'+j.id+'"></div>':'')+'<div class="wims-slot" data-wjob="'+j.id+'" data-ticket="'+(['SLR-TICKET','Transfer','IPTV'].includes(j.load_type)?'1':'')+'" data-lt="'+(j.load_type||'')+'" data-dwell="'+(j.dwelling_type||'')+'" data-iptvn="'+((j.play_type==='2-PLAY'||j.load_type==='IPTV')?Math.max(1,parseInt(j.addon_count,10)||1):0)+'"></div>';
          actions=`<div class="job-actions">${mapLink}<button class="act done" data-next="completed" data-id="${j.id}" ${canDone?'':'disabled'}>${svg('check')}Mark complete${canDone?'':` (${n}/${REQ})`}</button></div>`;
        } else if(j.status==='completed'){
          extra=allPhotos.length?`<div class="photos"><div class="photos-head"><span>Proof photos</span><span class="count ok">${allPhotos.length}</span></div><div class="thumbs">${thumbs}</div></div>`:'';
          actions=`<div class="job-actions">${mapLink}<span class="act ghost" style="flex:1;justify-content:center">Completed ${j.updated_at?manilaTime(j.updated_at):''}</span></div>`;
        } else if(j.status==='negative'){
          actions=`<div class="job-actions">${mapLink}<span class="act ghost" style="flex:1;justify-content:center;color:#c2503a">Incomplete</span></div>`;
        } else {
          const _fld=j.load_date?String(j.load_date).slice(0,10):'';
          if(_fld && _fld>manilaDate()){
            // Advance dispatch: kita agad ang bukas na trabaho pero naka-lock hanggang sa araw
            extra=`<div style="background:#fff6e0;border:1px solid #eedca8;color:#8a6400;border-radius:10px;padding:9px 11px;font-weight:700;font-size:11.5px;margin:4px 0">📅 FOR ${_fld} — locked until this day</div>`;
            actions=`<div class="job-actions">${mapLink}<span class="act ghost" style="flex:1;justify-content:center">🔒 Starts on ${_fld}</span></div>`;
          } else {
            const act=f.next?`<button class="act ${f.cls}" data-next="${f.next}" data-id="${j.id}">${svg(f.icon)}${f.action}</button>`:'<button class="act ghost" disabled style="flex:1;opacity:.5">No action</button>';
            actions=`<div class="job-actions">${mapLink}${act}</div>`;
          }
        }
        const contact=j.primary_no?`<div class="row">${svg('phone')}<a href="tel:${j.primary_no}" style="color:inherit;text-decoration:none">${j.primary_no}${j.other_contact_no?' / '+j.other_contact_no:''}</a></div>`:'';
        const acct=isTk(j)
          ?`<div class="row">${svg('note')}<span>🎫 Ticket ${j.ticket_no||'—'} · IBAS ${j.ibass_acct_no||'—'}</span></div>`
          :((j.job_order_no||j.ibass_acct_no)?`<div class="row">${svg('note')}<span>JO ${j.job_order_no||'—'} · Acct ${j.ibass_acct_no||'—'}</span></div>`:'');
        const svc=(j.plan||j.play_type)?`<div class="row">${svg('note')}<span>${[j.plan,j.play_type].filter(Boolean).join(' · ')}</span></div>`:'';
        const src=(j.source_of_sales||j.referral_name)?`<div class="row">${svg('note')}<span>${[j.source_of_sales,j.referral_name&&('Ref: '+j.referral_name)].filter(Boolean).join(' · ')}</span></div>`:'';
        const drem=j.dispatched_remarks?`<div class="row" style="color:#107b5e;font-weight:700">${svg('note')}<span>Dispatcher: ${j.dispatched_remarks}</span></div>`:'';
        const vnote=gcNotes[j.id]?`<div class="row" style="color:#8a6400;font-weight:700;background:#fff6e0;border:1px solid #eedca8;border-radius:9px;padding:7px 9px">${svg('note')}<span>📝 Validator/Dispatcher: ${String(gcNotes[j.id]).replace(/</g,'&lt;')}</span></div>`:'';
        const note=j.special_note?`<div class="row" style="color:#c2503a">${svg('note')}<span>${j.special_note}</span></div>`:'';
        // ↩ Ibinalik ng QA: pulang banner sa itaas ng card hanggang ma-re-complete.
        let qaRet='';
        if(isQaReturned(j)){
          const e=s=>(s==null?'':String(s)).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
          let when=''; try{ when=new Date(j.qa_returned_at).toLocaleString('en-PH',{timeZone:TZ,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}); }catch(_){}
          qaRet=`<div style="background:#fdecea;border:1.5px solid #e0857a;color:#a3261a;border-radius:10px;padding:9px 11px;margin:2px 0 8px;font-size:12px;line-height:1.4"><div style="font-weight:800">↩ IBINALIK NG QA (${e(j.qa_returned_by||'QA')}${when?' · '+e(when):''}): ${e(j.qa_return_remarks||'')}</div><div style="font-weight:600;margin-top:3px">Palitan ang picture na nabanggit, tapos i-complete ulit ang JO.</div></div>`;
        }
        const negRemark=(j.status==='negative'&&j.negative_remark)?`<div class="row" style="color:#c2503a;font-weight:700">${svg('note')}<span>${j.negative_remark}</span></div>`:'';
        const activeJob=!['completed','negative'].includes(j.status);
        const expBtn=activeJob?`<button class="addphoto" style="margin-top:10px;color:#a4690f;border-color:#f0d9a8;background:#fff8eb" data-exp="${j.id}">+ Add expense for this job</button>`:'';
        // ↩ ibinalik ng QA: picture lang ang papalitan — walang Negative / Cancel habang naka-return
        const negBtn=(activeJob&&!isQaReturned(j))?`<button class="addphoto" style="margin-top:8px;color:#c2503a;border-color:#f0c4b9;background:#fff3f0" data-neg="${j.id}">⚠ Mark as Negative</button>`:'';
        const cancelBtn=(activeJob&&!isQaReturned(j))?`<button class="addphoto" style="margin-top:8px;color:#7a7f7d;border-color:#d8dcd9;background:#f5f6f5" data-cancel="${j.id}">✖ Cancel job</button>`:'';
        // Serial lock: while another load is active, the NEXT job order stays LOCKED — its full
        // details are hidden until the current one is updated (Completed / Incomplete / Cancelled).
        // A dispatcher can exempt one specific job order via lock_bypass
        // (console → job detail → "🔓 Unlock for technician").
        const locked = busyId && j.id!==busyId && !isTk(j) && !isQaReturned(j) && !['completed','negative','cancelled'].includes(j.status) && !j.lock_bypass;
        if(locked){
          return `<div class="job"><div class="job-head"><div><span class="job-id">${j.id}</span><h3>🔒 Locked</h3></div><span class="badge b-${j.status}">${statusLabel(j.status)}</span></div>
        <div class="job-meta"><div class="row" style="color:#a4690f;font-weight:700">${svg('note')}<span>Update your current job order first. Finish it — Completed, Incomplete, or Cancelled — before you can view and start your next job order.</span></div></div></div>`;
        }
        return `<div class="job">${qaRet}<div class="job-head"><div><span class="job-id" data-info="${j.id}" style="cursor:pointer;text-decoration:underline">${j.id} ℹ︎</span><h3>${j.subscriber||'—'}${prio}</h3><p class="plan">${j.service_type||''} · ${j.plan||''}</p></div><span class="badge b-${j.status}">${statusLabel(j.status)}</span></div>
        <div class="job-meta"><div class="row">${svg('pin')}<span>${addr||'—'}</span></div><div class="row">${svg('clock')}<span>${(j.schedule||'Today').replace('Today, ','Today · ')}</span></div>${contact}${acct}${svc}${src}${drem}${vnote}${note}${negRemark}</div>
        ${extra}${actions}${expBtn}${negBtn}${cancelBtn}</div>`;
      }).join('')+qaCards;
      if(qaCards) MobileQaLoads.bind(el);
      const _tkb=$('#tkOpen'); if(_tkb) _tkb.onclick=openTicket;
      el.querySelectorAll('[data-next]').forEach(b=>b.onclick=()=>advance(b.dataset.id,b.dataset.next));
      el.querySelectorAll('[data-up]').forEach(inp=>inp.onchange=()=>{const id=inp.dataset.up,files=inp.files;uploadPhotos(id,files,inp.dataset.label);inp.value='';});
      el.querySelectorAll('[data-delp]').forEach(b=>b.onclick=()=>deletePhoto(b.dataset.deljob,b.dataset.delp));
      // In-page lightbox (owner 2026-12-22): tap sa thumbnail = buksan sa app, hindi sa bagong tab; fallback new tab kung wala ang helper.
      el.querySelectorAll('[data-vw]').forEach(im=>im.onclick=()=>{ const sib=[...im.closest('.thumbs').querySelectorAll('[data-vw]')]; const items=sib.map(x=>({url:pubUrl(x.dataset.vw),label:x.dataset.vlab||'',name:(jobById(x.dataset.vjob)||{}).subscriber})); if(window.openLightbox) openLightbox(items,sib.indexOf(im)); else window.open(pubUrl(im.dataset.vw),'_blank','noopener'); });
      el.querySelectorAll('[data-pv]').forEach(im=>im.onclick=()=>{ const j2=jobById(im.dataset.pv); const items=jobPhotos(im.dataset.pv).map((p,i2)=>({url:pubUrl(p.path),label:p.label||('Photo '+(i2+1)),name:j2&&j2.subscriber})); if(window.openLightbox) openLightbox(items,(+im.dataset.pvi)||0); else if(items.length) window.open(items[(+im.dataset.pvi)||0].url,'_blank','noopener'); });
      el.querySelectorAll('[data-exp]').forEach(b=>b.onclick=()=>openMobileExpense(b.dataset.exp));
      el.querySelectorAll('[data-neg]').forEach(b=>b.onclick=()=>openNegative(b.dataset.neg));
      el.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>openNegative(b.dataset.cancel,'cancel'));
      try{ if(window.wimsMountAll) window.wimsMountAll(); }catch(e){}
      try{ wirePortSlots(el); }catch(e){}
      el.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>showJobInfo(b.dataset.info));
    }

    // ---------- Auto-logout (technicians only): past 7PM AND idle >= 2 hours ----------
    let lastActivity = Date.now();
    ['click','touchstart','pointerdown','keydown','input'].forEach(ev=>
      document.addEventListener(ev, ()=>{ lastActivity = Date.now(); }, {passive:true, capture:true}));
    const manilaHourNow = () => {
      try{ return Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:TZ}).format(new Date())); }
      catch(e){ return new Date().getHours(); }
    };
    const IDLE_MS = 2*60*60*1000;   // 2 hours
    function checkAutoLogout(){
      if(myRole!=='technician' || !myTeam) return;          // technicians only, must be signed in
      if(manilaHourNow() >= 19 && (Date.now()-lastActivity) >= IDLE_MS){
        signOff('Auto-logged out: past 7PM and 2 hours of inactivity');
      }
    }
    // NAP pilot: NAP Audit tile + Full NAP gate. Called from startApp (technicians) and startQA (QA inspectors, who never reach startApp).
    // Runs once per signed-in team; the guard is set only after init resolved, so an offline start retries on the next call. Never blocks the app.
    function napPilotInit(){
      try{ if(window.NapMobile && napPilotInit._napTeam!==myTeam && napPilotInit._napBusy!==myTeam){ const t=myTeam; napPilotInit._napBusy=t; Promise.resolve(NapMobile.init({sb:sb, team:t, name:myName, technicians:function(){return [shiftTech1,shiftTech2].filter(Boolean).join(', ');}, toast:toast})).then(function(){ if(myTeam===t) napPilotInit._napTeam=t; }, function(e){ console.warn('[NAP] init',e&&e.message); }).then(function(){ if(napPilotInit._napBusy===t) napPilotInit._napBusy=''; }); } }catch(e){ console.warn('[NAP] init',e&&e.message); }
    }
    function startApp(){
      try{ const mfc=$('#mFmsConcern'); if(mfc) mfc.classList.toggle('hidden', !(/^AHBA/i.test(myTeam||'') && window.MobileFMS)); }catch(e){}
      $('#teamName').textContent=headerName();
      show('appView'); setSync('syncing','Connecting…'); signature=''; knownJobIds=null; primeAudio();
      napPilotInit();
      qaLoadsInit();
      refresh();
      // Coalesce realtime bursts + the poll into ≤1 refetch per ~4s — lighter on the DB, still live.
      if(!startApp._coal){ startApp._coal=function(){ var now=Date.now(), gap=now-(startApp._rlast||0); if(gap>=4000){ startApp._rlast=now; refresh(); return; } if(startApp._rt) return; startApp._rt=setTimeout(function(){ startApp._rt=null; startApp._rlast=Date.now(); refresh(); }, 4000-gap); }; }
      var refreshC=startApp._coal;
      if(realtimeChan) sb.removeChannel(realtimeChan);
      realtimeChan = sb.channel('ahba-tech-'+myTeam).on('postgres_changes',{event:'*',schema:'public',table:'jobs',filter:'team=eq.'+myTeam},refreshC).subscribe();
      // #3 egress fix (2026-09-09): huwag mag-poll kapag naka-background/naka-lock ang app.
      // Ang phone ng technician ay naka-background halos buong araw → dating patuloy pa ring
      // nag-fe-fetch kada 30s. Realtime (habang aktibo) + isang catch-up refresh pagbalik sa
      // foreground (tingnan ang visibilitychange sa baba) na ang bahala.
      clearInterval(startApp._t); startApp._t=setInterval(function(){ if(!document.hidden) refreshC(); },30000);   // was 15000 — realtime already covers live changes
      if(!startApp._onhook){ startApp._onhook=1; window.addEventListener('online', ()=>{ flushQueue(); flushPhotoQueue(); }); }
      clearInterval(startApp._loc); startApp._loc=setInterval(()=>captureLocation(false),600000); // refresh GPS every 10 min
      clearInterval(startApp._track); startApp._track=setInterval(()=>logTrack('auto'),1200000); // travel trail every 20 min
      lastActivity=Date.now();
      clearInterval(startApp._idle); startApp._idle=setInterval(checkAutoLogout,60000); // auto-logout check every minute
      startComms();
    }

    // ---------- auth ----------
    // fresh=true means an explicit sign-in (record a new time-in);
    // fresh=false means resuming an existing session (reuse open time-in).
    async function afterLogin(email, fresh){
      myTeam = teamFromEmail(email);
      let must=false;
      // ROLE FALLBACK (owner 2026-12-04): kapag nag-fail/nag-timeout ang role fetch, HUWAG
      // basta mag-default sa technician — ang SA account ay napupunta noon sa SLI flow at
      // hinihingan ng shift/crew info ("nag-cross ang account"). Ayos: (1) cached na huling
      // kumpirmadong role bawat account, (2) pattern ng account code bilang panghuling sandigan.
      const roleGuess=u=>{ u=String(u||'').toUpperCase();
        if(/^AHBA_SA/.test(u)) return 'sales_agent';
        if(/^AHBA_QAS/.test(u)) return 'qa_inspector';
        if(/^AHBA_SG/.test(u)) return 'security';
        return 'technician'; };
      let roleKnown=false;
      try{
        const {data}=await sb.from('technicians').select('must_change,role,display_name').eq('username',myTeam).maybeSingle();
        must = !!(data && data.must_change);
        if(data && data.role){ myRole=data.role; roleKnown=true; try{ localStorage.setItem('ahba_role_'+myTeam, data.role); }catch(_e){} }
        myName = (data && data.display_name) || '';
        sb.from('technicians').update({last_login:new Date().toISOString(), updated_at:new Date().toISOString()}).eq('username',myTeam).then(()=>{});
      }catch(e){}
      if(!roleKnown){
        let cached=''; try{ cached=localStorage.getItem('ahba_role_'+myTeam)||''; }catch(_e){}
        myRole = cached || roleGuess(myTeam);
      }
      if(must){ pwForced = true; openPw(true); return; }
      await enterFlow(fresh);
    }

    // Clock in (fresh sign-in) or re-attach to an open time-in (resume), then open the right home.
    async function enterFlow(fresh){
      if(fresh){ await clockIn(); } else { await findOpenAttendance(); }
      captureLocation(false);   // grab GPS on entry (prompts for permission first time)
      if(myRole==='sales_agent'){ startSA(); return; }
      if(myRole==='security'){ startSecurity(); return; }
      if(myRole==='qa_inspector'){ startQA(); return; }
      // On a FRESH login, always make the user pick the account manually (no auto-select).
      // On a refresh/resume of the SAME open session, restore the locked account.
      // resumeShift() already adopted the cloud's crew/account, so there's nothing to write
      // back — writing here is what used to clobber dispatcher edits with stale values.
      if(!fresh && await resumeShift()){ startFMSGate(startApp); return; }
      openShift();              // otherwise technicians must set account + crew first
    }
    // Restore today's account+crew. Cloud is the SOURCE OF TRUTH — a dispatcher may have
    // changed the crew/account, so read the attendance row FIRST; the local cache is used
    // only as an offline fallback (never to overwrite newer cloud data).
    async function resumeShift(){
      let cloudReached=false;
      try{
        const {data}=await sb.from('attendance').select('work_account,crew_driver,crew_tech1,crew_tech2')
          .eq('username',myTeam).eq('work_date',manilaDate()).not('work_account','is',null).is('time_out',null)
          .order('time_in',{ascending:false}).limit(1);
        cloudReached=true;
        const a=data&&data[0];
        if(a && a.work_account && a.crew_driver && a.crew_tech1){
          shiftAccount=a.work_account; shiftDriver=a.crew_driver; shiftTech1=a.crew_tech1; shiftTech2=a.crew_tech2||'';
          try{ localStorage.setItem(shiftKey(), JSON.stringify({date:manilaDate(),account:shiftAccount,driver:shiftDriver,tech1:shiftTech1,tech2:shiftTech2})); }catch(e){}
          return true;
        }
      }catch(e){}
      // Cloud reachable but no active shift row (account freed / timed out) → do NOT resume
      // from a stale cache; send the tech back to the shift picker.
      if(cloudReached) return false;
      // Offline only: cloud unreachable → use today's local cache so the tech isn't blocked.
      try{ const s=JSON.parse(localStorage.getItem(shiftKey())||'null');
        if(s && s.date===manilaDate() && s.account && s.driver && s.tech1){
          shiftAccount=s.account; shiftDriver=s.driver; shiftTech1=s.tech1; shiftTech2=s.tech2||''; return true;
        }
      }catch(e){}
      return false;
    }

    // Pwede bang simulan ang shift sa account na ito? Hinaharang lang kapag may ibang
    // AKTIBONG team na gumagamit ngayon AT hindi naka-mark na shared sa work_accounts.
    // Fail-open sa network error — gaya ng dating gawi, hindi dapat maipit ang shift.
    async function waCanStart(acc){
      try{
        const {data}=await sb.from('attendance').select('username').eq('work_date',manilaDate()).eq('work_account',acc).is('time_out',null).neq('username',myTeam);
        if(!(data && data.length)) return {ok:true};
        let shared=false;
        try{ const {data:wa}=await sb.from('work_accounts').select('shared').eq('name',acc).eq('active',true).limit(1); shared=!!(wa&&wa[0]&&wa[0].shared); }catch(e){}
        return shared ? {ok:true} : {ok:false, by:data[0].username};
      }catch(e){ return {ok:true}; }
    }

    $('#shiftForm').addEventListener('submit', async e=>{
      e.preventDefault(); clearErr('#shiftErr');
      const omt=/OMT/i.test(myTeam||'');
      const acc=$('#sf_account').value, t1=$('#sf_tech1').value.trim();
      let drv=$('#sf_driver').value.trim(), t2=$('#sf_tech2').value.trim();
      if(!acc){ showErr('#shiftErr','Select an account.'); return; }
      if(omt){ if(!t1){ showErr('#shiftErr','Technician name is required.'); return; } drv=t1; t2=''; }   // one-man team: technician also drives
      else { if(!drv){ showErr('#shiftErr','Driver is required.'); return; } if(!t1){ showErr('#shiftErr','Technician 1 is required.'); return; } }
      if(t2 && t2===t1){ showErr('#shiftErr','Technician 2 must be a different person from Technician 1.'); return; }   // roster dropdowns (owner 2026-11-20)
      const btn=$('#shiftBtn'); btn.disabled=true; btn.textContent='Starting…';
      // make sure no other active team grabbed this account in the meantime —
      // MALIBAN kapag SHARED (multi-device) ang account: pwede itong gamitin nang
      // SABAY ng magkakahiwalay na device/team (owner 2026-11-23).
      const chk=await waCanStart(acc);
      if(!chk.ok){ btn.disabled=false; btn.textContent='Start shift'; showErr('#shiftErr','Account '+acc+' is already in use by '+chk.by+'. Please pick another.'); openShift(); return; }
      shiftAccount=acc; shiftDriver=drv; shiftTech1=t1; shiftTech2=t2;
      try{ localStorage.setItem(shiftKey(), JSON.stringify({date:manilaDate(),account:acc,driver:drv,tech1:t1,tech2:t2})); }catch(e){}
      // record the shift on today's open attendance row → dashboard + account lock
      try{
        if(!attendanceId) await findOpenAttendance();
        if(attendanceId) await saveWrite('attendance','update',{id:attendanceId},{work_account:acc,crew_driver:drv,crew_tech1:t1,crew_tech2:t2});   // queued if offline
      }catch(e){ console.warn('shift save',e.message); }
      btn.disabled=false; btn.textContent='Start shift';
      startFMSGate(startApp);
    });

    function openPw(forced){
      $('#pwForceHint').classList.toggle('hidden', !forced);
      $('#pwCancel').classList.toggle('hidden', !!forced);
      $('#pwTitle').textContent = forced ? 'Set a new password' : 'Change password';
      clearErr('#pwErr'); $('#np1').value=''; $('#np2').value='';
      show('pwView');
    }

    $('#loginForm').addEventListener('submit', async e=>{
      e.preventDefault(); clearErr('#loginErr');
      const u=$('#uName').value.trim(), p=$('#uPass').value;
      if(!u||!p) return;
      const btn=$('#loginBtn'); btn.disabled=true; btn.textContent='Signing in…';
      const {data,error}=await sb.auth.signInWithPassword({email:emailFor(u), password:p});
      btn.disabled=false; btn.textContent='Sign in';
      if(error){ const m=error&&error.message?error.message:'Sign-in failed. Please try again.'; showErr('#loginErr', /invalid/i.test(m)?'Wrong username or password.':m); return; }
      try{ localStorage.setItem('ahba_last_active', String(Date.now())); }catch(_){}
      afterLogin(data.user.email, true);
    });

    $('#pwForm').addEventListener('submit', async e=>{
      e.preventDefault(); clearErr('#pwErr');
      const a=$('#np1').value, b=$('#np2').value;
      if(a.length<8){ showErr('#pwErr','Password must be at least 8 characters.'); return; }
      if(a!==b){ showErr('#pwErr','Passwords do not match.'); return; }
      const btn=$('#pwBtn'); btn.disabled=true; btn.textContent='Saving…';
      const {error}=await sb.auth.updateUser({password:a});
      btn.disabled=false; btn.textContent='Save password';
      if(error){ showErr('#pwErr', error.message); return; }
      sb.from('technicians').update({must_change:false, password_changed_at:new Date().toISOString(), updated_at:new Date().toISOString()}).eq('username',myTeam).then(()=>{});
      toast('Password updated');
      if(pwForced){ pwForced=false; await enterFlow(true); }   // first-login: clock in now
      else { startApp(); }                                      // voluntary change: already clocked in
    });

    $('#pwCancel').onclick=()=>{ pwForced=false; startApp(); };
    $('#menuBtn').onclick=e=>{e.stopPropagation();$('#menuPop').classList.toggle('hidden')};
    // 🔄 One-tap HARD REFRESH: buong reload ng app na may cache-bust sa HTML — sariwang
    // session, sariwang data, at agad makukuha ang pinakabagong deployed na bersyon
    // (hindi na maghihintay ng version nudge). Walang data na nabubura; ang hindi pa
    // nai-save na tina-type sa bukas na form lang ang mawawala.
    const _hrb=$('#btnHardRefresh');
    if(_hrb) _hrb.onclick=()=>{ try{toast('Refreshing the whole app…');}catch(e){} setTimeout(()=>{ location.href='mobile.html?r='+Date.now(); },150); };
    document.addEventListener('click',()=>$('#menuPop').classList.add('hidden'));
    $('#menuPop').onclick=e=>e.stopPropagation();
    $('#secSave')?.addEventListener('click',submitGate);
    $('#sec_photo')?.addEventListener('change',e=>{ secPhotoFile=e.target.files[0]||null; const n=$('#secPhotoName'); if(n){ n.innerHTML=secPhotoFile?('📎 '+secPhotoFile.name+' <span id="secPhotoClear" style="color:#c2503a;text-decoration:underline;cursor:pointer">✕ remove</span>'):''; const c=$('#secPhotoClear'); if(c) c.onclick=()=>{ secPhotoFile=null; if($('#sec_photo'))$('#sec_photo').value=''; n.innerHTML=''; }; } });
    $('#secCancel')?.addEventListener('click',closeSec);
    $('#secBack')?.addEventListener('click',closeSec);
    $$('.sec-tab').forEach(b=>b.addEventListener('click',()=>secSwitch(b.dataset.sectab)));
    $('#chatFab').onclick=openChat;
    $('#mChat').onclick=()=>{$('#menuPop').classList.add('hidden');openChat()};
    $('#mAnnounce').onclick=()=>{$('#menuPop').classList.add('hidden');openAnn()};
    $('#chatSend').onclick=sendChat;
    $('#chatTo')?.addEventListener('change',e=>selectChatThread(e.target.value));
    $('#chatInput').addEventListener('keydown',e=>{if(e.key==='Enter')sendChat();});
    $('#chatPhotoCamBtn')?.addEventListener('click',()=>$('#chat_photo_cam')?.click());
    $('#chatPhotoAlbBtn')?.addEventListener('click',()=>$('#chat_photo_alb')?.click());
    ['chat_photo_cam','chat_photo_alb'].forEach(id=>{ const el=$('#'+id); if(el) el.onchange=()=>{ const f=el.files&&el.files[0]; if(f) setChatPhoto(f); }; });
    $('#chatClose').onclick=closeChat; $('#chatBack').onclick=closeChat;
    $('#annClose').onclick=closeAnn; $('#annBack').onclick=closeAnn;
    $('#mChangePw').onclick=()=>{$('#menuPop').classList.add('hidden');openPw(false)};
    const msc=$('#mSysCheck'); if(msc) msc.onclick=()=>{$('#menuPop').classList.add('hidden');mobileSystemCheck();};
    const mfc=$('#mFmsConcern'); if(mfc) mfc.onclick=()=>{$('#menuPop').classList.add('hidden');openFMSConcern();};
    $('#mName').onclick=async()=>{
      $('#menuPop').classList.add('hidden');
      const n=prompt('Your full name (as it should appear on records):', myName||'');
      if(n===null)return;
      myName=n.trim();
      try{ await sb.from('technicians').update({display_name:myName, updated_at:new Date().toISOString()}).eq('username',myTeam); toast('Name updated'); }
      catch(e){ toast('Could not save name'); }
      $('#teamName').textContent=headerName();
    };
    $('#mLocate').onclick=()=>{$('#menuPop').classList.add('hidden');captureLocation(true)};
    document.querySelectorAll('.jobtabs .jt').forEach(b=>b.onclick=()=>{viewMode=b.dataset.view;render()});
    $('#neg_remark')?.addEventListener('change',()=>$('#negOtherWrap').classList.toggle('hidden',$('#neg_remark').value!=='OTHERS'));
    $('#negCancel')?.addEventListener('click',closeNegative);
    $('#negSave')?.addEventListener('click',saveNegative);
    ['neg_photo_cam','neg_photo_alb'].forEach(id=>{ const el=$('#'+id); if(el) el.onchange=()=>{ [...el.files].forEach(f=>negPhotoFiles.push(f)); el.value=''; renderNegThumbs(); }; });
    $('#mInfoClose')?.addEventListener('click',closeMInfo); $('#mInfoBack')?.addEventListener('click',closeMInfo);
    $('#negBack')?.addEventListener('click',closeNegative);
    // sales agent bindings
    document.querySelectorAll('[data-doc]').forEach(inp=>inp.onchange=()=>{const cat=inp.dataset.doc;[...inp.files].forEach(f=>saDocs[cat].push(f));inp.value='';saRenderDocs();});
    $('#saTabNew')?.addEventListener('click',()=>{ if(saEditingId){ saEditingId=null; $('#saSubmit').textContent='Submit for validation'; saReset(); } saSwitch('new'); });
    $('#saTabMine')?.addEventListener('click',()=>saSwitch('mine'));
    ['sa_primary_no','sa_other_contact_no'].forEach(id=>{const el=$('#'+id);if(el)el.oninput=()=>{el.value=el.value.replace(/\D/g,'').slice(0,11)};});
    $('#sa_dwelling')?.addEventListener('change',()=>{ populatePlans(); if(typeof saApplyMode==='function') saApplyMode(); });
    $('#sa_play_type')?.addEventListener('change',toggleAddonCount);
    $('#saSubmit')?.addEventListener('click',saSubmit);
    // Any edit to the encode form invalidates a pending "Proceed anyway" duplicate acknowledgement.
    $('#saNew')?.addEventListener('input',()=>{ if(typeof saDupClear==='function') saDupClear(); });
    $('#mexpCancel')?.addEventListener('click',closeMobileExpense);
    $('#mexpSave')?.addEventListener('click',saveMobileExpense);
    $('#mexpBack')?.addEventListener('click',closeMobileExpense);
    $('#payCancel')?.addEventListener('click',closeComplete);
    $('#paySave')?.addEventListener('click',confirmComplete);
    $('#tkCancel')?.addEventListener('click',closeTicket);
    $('#tkBack')?.addEventListener('click',closeTicket);
    $('#tkSave')?.addEventListener('click',saveTicket);
    $('#pay_mode')?.addEventListener('change',togglePayProof);
    ['pay_proof_cam','pay_proof_alb'].forEach(id=>{ const el=$('#'+id); if(el) el.onchange=()=>{ payProofFile=el.files&&el.files[0]||null; const n=$('#payProofName'); if(n) n.textContent=payProofFile?('📎 '+payProofFile.name):''; }; });
    $('#payBack')?.addEventListener('click',closeComplete);
    async function signOff(message){
      $('#menuPop')?.classList.add('hidden');
      try{ await clockOut(); }catch(e){}      // record time-out
      if(realtimeChan)sb.removeChannel(realtimeChan);
      if(chatChan)sb.removeChannel(chatChan); if(annChan)sb.removeChannel(annChan);
      clearInterval(startApp._t); clearInterval(startApp._loc); clearInterval(startApp._track); clearInterval(startApp._idle);
      if(typeof _qaMount!=='undefined'&&_qaMount){ try{_qaMount.destroy();}catch(e){} _qaMount=null; }   // QA inspector: drop realtime + online listeners
      try{ localStorage.removeItem(shiftKey()); }catch(e){}   // clear saved shift → next login picks account manually
      shiftAccount=''; shiftDriver=''; shiftTech1=''; shiftTech2='';
      try{ ['napTile','napViewTile'].forEach(function(id){ const nt=document.getElementById(id); if(nt) nt.remove(); }); napPilotInit._napTeam=''; napPilotInit._napBusy=''; }catch(e){}   // NAP pilot: drop the floating tiles (NAP Audit + NAP VIEW) so they never show on the login screen / for the next user
      try{ await sb.auth.signOut(); }catch(e){}
      myTeam=''; jobs=[]; $('#uName').value=''; $('#uPass').value='';
      toast(message||'Signed off');
      show('loginView');
    }
    $('#mLogout').onclick=()=>signOff('Timed out — signed off');

    // Show/Hide password toggles (all login + change-password fields)
    document.querySelectorAll('[data-eye]').forEach(b=>b.onclick=()=>{ const inp=$('#'+b.dataset.eye); if(!inp)return; const reveal=inp.type==='password'; inp.type=reveal?'text':'password'; b.textContent=reveal?'Hide':'Show'; });

    // Keep the "last opened" timestamp fresh while the app is in use (auto-logout counts 48h of NOT opening).
    function _touchActive(){ try{ localStorage.setItem('ahba_last_active', String(Date.now())); }catch(_){} }
    document.addEventListener('visibilitychange', ()=>{ if(!document.hidden){ _touchActive(); try{ if(startApp._coal) startApp._coal(); }catch(_){} } });   // #3: isang catch-up refresh pagbalik sa foreground (habulin ang mga pagbabagong nangyari habang naka-background)
    setInterval(_touchActive, 5*60*1000);

    _stampVersion(); checkAppVersion(); setInterval(checkAppVersion, 5*60*1000);   // version stamp + auto refresh-nudge

    // resume existing session on refresh/reopen; auto-logout ONLY after 48h of not opening the app.
    (async function init(){
      const {data}=await sb.auth.getSession();
      const last=Number(localStorage.getItem('ahba_last_active')||0);
      const idleTooLong=last>0 && (Date.now()-last > 48*3600*1000);
      if(data.session && data.session.user && !idleTooLong){
        _touchActive();
        afterLogin(data.session.user.email, false);
      } else {
        if(data.session && idleTooLong){ try{ await sb.auth.signOut(); }catch(_){} }   // 48h idle → clear session
        show('loginView');
      }
    })();
