(function(root) {
  'use strict';
  function seconds(value) {
    if (!/^\d{1,4}:\d{2}(?::\d{2})?$/.test(value)) return null;
    const parts=value.split(':').map(Number);
    if (parts.at(-1)>59 || (parts.length===3 && parts[1]>59)) return null;
    return parts.reduce((sum,n)=>sum*60+n,0);
  }
  function timestamp(s) {
    const h=Math.floor(s/3600), m=Math.floor(s%3600/60), sec=s%60;
    return (h ? h+':' : '')+String(m).padStart(2,'0')+':'+String(sec).padStart(2,'0');
  }
  function buildChapters(input, duration) {
    const lines=String(input||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const rows=[]; const errors=[];
    for (const [i,line] of lines.entries()) {
      const match=line.match(/^(\d{1,4}:\d{2}(?::\d{2})?)\s*[-–—]?\s+(.+)$/);
      const time=match ? seconds(match[1]) : null;
      if (time===null || !match[2].trim()) { errors.push('Line '+(i+1)+': enter a timestamp and chapter name.'); continue; }
      rows.push({time,title:match[2].trim()});
    }
    if (rows.length<3) errors.push('Add at least three chapters.');
    if (rows.length && rows[0].time!==0) errors.push('Start the first chapter at 00:00.');
    for(let i=1;i<rows.length;i++) if(rows[i].time-rows[i-1].time<10) errors.push('Each chapter must be in order and at least 10 seconds long.');
    const end=seconds(String(duration||'').trim());
    if (end===null) errors.push('Enter the full video duration (for example 12:30).');
    else if (rows.length && end-rows.at(-1).time<10) errors.push('The final chapter must end at least 10 seconds before the video ends.');
    return {errors:[...new Set(errors)],output:errors.length?'':rows.map(r=>timestamp(r.time)+' '+r.title).join('\n')};
  }
  function auditMetadata(title, description, keyword) {
    title=String(title||'').trim(); description=String(description||'').trim(); keyword=String(keyword||'').trim().toLowerCase();
    const titleCount=Array.from(title).length, descriptionCount=Array.from(description).length;
    const checks=[
      {ok:titleCount>0 && titleCount<=100, text:'Title length: '+titleCount+' / 100 characters'},
      {ok:descriptionCount>0 && descriptionCount<=5000,text:'Description length: '+descriptionCount+' / 5,000 characters'},
      {ok:!/[<>]/.test(title+description),text:'No angle-bracket characters'},
      {ok:description.split(/\n/).some(line=>line.trim().length>=40),text:'Include a useful summary that explains the video'},
    ];
    if(keyword) {
      checks.push({ok:title.toLowerCase().includes(keyword),text:'Primary topic appears in title (optional editorial suggestion)'});
      checks.push({ok:description.toLowerCase().includes(keyword),text:'Primary topic appears in description (optional editorial suggestion)'});
    }
    return {checks,titleCount,descriptionCount};
  }
  if(typeof module==='object' && module.exports) module.exports={buildChapters,auditMetadata};
  if(!root.document) return;
  const doc=root.document, form=doc.querySelector('[data-creator-tool]');
  if(!form) return;
  const output=doc.getElementById('tool-output'), message=doc.getElementById('tool-message'), copy=doc.getElementById('tool-copy');
  const val=id=>doc.getElementById(id).value;
  form.addEventListener('submit',e=>{
    e.preventDefault();
    if(form.dataset.creatorTool==='chapters') {
      const result=buildChapters(val('chapter-input'),val('video-duration'));
      output.value=result.output; copy.disabled=!result.output;
      message.textContent=result.errors.length?result.errors.join(' '):'Chapters validated. Paste the result into your YouTube description.';
    } else {
      const result=auditMetadata(val('video-title'),val('video-description'),val('primary-keyword'));
      output.value=result.checks.map(c=>(c.ok?'PASS: ':'REVIEW: ')+c.text).join('\n'); copy.disabled=false;
      message.textContent='Review complete. This is an editorial checklist, not a ranking prediction.';
    }
  });
  copy.addEventListener('click',async()=>{
    try { await root.navigator.clipboard.writeText(output.value); message.textContent='Copied to clipboard.'; }
    catch (_) { output.focus(); output.select(); message.textContent='Select and copy the text manually.'; }
  });
})(typeof window==='undefined'?{}:window);
