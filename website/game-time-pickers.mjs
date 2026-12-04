/**
 * Game-styled HH:MM picker for player controls.
 * Keeps the original input/value/change event as the single source of truth.
 * Does not depend on the browser's native <input type="time"> popup.
 */
export const gameTimeValue=value=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value||''))?
 String(value):null;
const two=n=>String(n).padStart(2,'0');

export function installGameTimePickers({doc,root}={}){
 if(!doc?.querySelectorAll||!root?.querySelectorAll)throw Error('Game time picker needs document and root');
 const controls=new Map();
 const calendars=installGameCalendarPickers({doc,root});
 let opened=null;
 const eligible=node=>node?.tagName==='INPUT'&&node.type==='time'&&
  !node.hasAttribute('data-native-time')&&!controls.has(node);
 const close=()=>{
  if(!opened)return;
  opened.popup.hidden=true;
  opened.trigger.setAttribute('aria-expanded','false');
  opened=null;
 };
 const attach=input=>{
  if(!eligible(input))return;
  const originalType=input.type;
  // Removing the "time" type is necessary: readonly alone does not suppress
  // native browser picker UIs across desktop browsers.
  input.type='text';input.readOnly=true;input.inputMode='none';
  input.classList.add('game-time-input');
  const wrap=doc.createElement('span');wrap.className='game-time-wrap';
  input.before(wrap);
  const trigger=doc.createElement('button');trigger.type='button';
  trigger.className='game-time-trigger';
  trigger.textContent='◷';
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-label','Choose '+(input.getAttribute('aria-label')||'time'));
  const popup=doc.createElement('div');popup.className='game-time-popup';popup.hidden=true;
  popup.setAttribute('role','dialog');
  popup.setAttribute('aria-label','Select hours and minutes');
  wrap.append(input,trigger,popup);
  let chosen=gameTimeValue(input.value)||'09:00';
  const refresh=()=>{trigger.disabled=input.disabled;input.setAttribute('aria-readonly','true');
   if(!gameTimeValue(input.value))input.value=chosen;};
  const render=()=>{
   popup.replaceChildren();
   const heading=doc.createElement('div');heading.className='game-time-heading';
   heading.textContent='Select time · '+chosen;
   popup.append(heading);
   const columns=doc.createElement('div');columns.className='game-time-columns';
   for(const [type,total,active] of [['hour',24,chosen.slice(0,2)],['minute',60,chosen.slice(3,5)]]){
    const group=doc.createElement('div');group.className='game-time-list';
    group.setAttribute('role','group');
    group.setAttribute('aria-label',type==='hour'?'Hours':'Minutes');
    for(let n=0;n<total;n++){
     const time=two(n),button=doc.createElement('button');button.type='button';
     button.className='game-time-option';button.textContent=time;
     button.dataset.gameTimePart=type;button.dataset.gameTimeValue=time;
     button.setAttribute('aria-pressed',String(time===active));
     button.addEventListener('click',()=>{
      chosen=type==='hour'?time+chosen.slice(2):chosen.slice(0,3)+time;
      // Do not rebuild the popup during this click. Removing the clicked
      // button before the event bubbles would make the document's outside
      // click handler think the user clicked outside and close the menu.
      heading.textContent='Select time · '+chosen;
      for(const option of group.querySelectorAll('.game-time-option'))
       option.setAttribute('aria-pressed',String(option.dataset.gameTimeValue===time));
     });
     group.append(button);
    }
    columns.append(group);
   }
   popup.append(columns);
   const actions=doc.createElement('div');actions.className='game-time-actions';
   for(const [label,action] of [['Cancel','cancel'],['Apply time','apply']]){
    const button=doc.createElement('button');button.type='button';
    button.textContent=label;button.dataset.gameTimeAction=action;
    button.className=action==='apply'?'primary':'secondary';
    button.addEventListener('click',()=>{
     if(action==='apply'&&gameTimeValue(chosen)&&input.value!==chosen){
      input.value=chosen;input.dispatchEvent(new Event('change',{bubbles:true}));
     }
     close();trigger.focus();
    });
    actions.append(button);
   }
   popup.append(actions);
  };
  const open=()=>{
   if(input.disabled)return;
   if(opened?.input===input){close();return;}
   close();chosen=gameTimeValue(input.value)||'09:00';
   render();popup.hidden=false;
   const rect=wrap.getBoundingClientRect();
   popup.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-304))+'px';
   const required=370;
   const above=window.innerHeight-rect.bottom<required&&rect.top>required;
   popup.style.top=Math.max(8,above?rect.top-required:Math.min(window.innerHeight-required-8,rect.bottom+5))+'px';
   trigger.setAttribute('aria-expanded','true');
   opened={input,popup,trigger,wrap};
   popup.querySelector('.game-time-option[aria-pressed="true"]')?.focus();
  };
  trigger.addEventListener('click',open);
  input.addEventListener('click',open);
  input.addEventListener('keydown',event=>{
   if(event.key==='Enter'||event.key===' '||event.key==='ArrowDown'){
    event.preventDefault();open();
   }
  });
  controls.set(input,{refresh,destroy(){
   if(opened?.input===input)close();
   wrap.before(input);wrap.remove();input.type=originalType;
   input.readOnly=false;input.classList.remove('game-time-input');
  }});
  refresh();
 };
 const scan=()=>{for(const input of root.querySelectorAll('input[type="time"]'))attach(input)};
 scan();
 const observer=new MutationObserver(records=>{
  let rescan=false;
  for(const record of records){
   if(record.type==='attributes'&&controls.has(record.target))
    controls.get(record.target).refresh();
   if(record.type==='childList')
    for(const node of record.addedNodes){
     if(node.nodeType===1&&(node.matches?.('input[type="time"]')||
       node.querySelector?.('input[type="time"]')))rescan=true;
    }
  }
  if(rescan)scan();
  for(const [input,ctrl] of controls){
   if(!input.isConnected){ctrl.destroy();controls.delete(input)}
  }
 });
 observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']});
 const onClick=event=>{
  if(!opened)return;
  // The event path is stable even if another listener changes popup DOM.
  const path=typeof event.composedPath==='function'?event.composedPath():null;
  if(path?.includes(opened.wrap)||opened.wrap.contains(event.target))return;
  close();
 };
 const onKey=event=>{if(opened&&event.key==='Escape'){const active=opened;close();active.trigger.focus()}};
 const onScroll=event=>{if(opened&&!opened.popup.contains(event.target))close()};
 doc.addEventListener('click',onClick);
 doc.addEventListener('keydown',onKey);
 doc.addEventListener('scroll',onScroll,true);
 const refresh=()=>{scan();for(const ctrl of controls.values())ctrl.refresh();calendars.refresh()};
 return Object.freeze({refresh,destroy(){
  calendars.destroy();observer.disconnect();doc.removeEventListener('click',onClick);
  doc.removeEventListener('keydown',onKey);doc.removeEventListener('scroll',onScroll,true);
  close();for(const ctrl of controls.values())ctrl.destroy();controls.clear();
 }});
}

/** Consistent civil date display while preserving the original native control's
 * ISO value, validation and events. Native browser calendar popups are hidden. */
export function gameCalendarLabel(value){
 const match=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/);
 return match?match[3]+'.'+match[2]+'.'+match[1]+(match[4]?' '+match[4]:''):'Choose date';
}
export function gameCalendarDays(year,month){
 const first=new Date(Date.UTC(year,month,1)),count=new Date(Date.UTC(year,month+1,0)).getUTCDate();
 const offset=(first.getUTCDay()+6)%7;
 return [...Array(offset).fill(null),...Array.from({length:count},(_,i)=>year+'-'+two(month+1)+'-'+two(i+1))];
}
export function installGameCalendarPickers({doc,root}={}){
 const controls=new Map(),view=doc.defaultView||window;
 const selector='input[type="date"],input[type="datetime-local"]';
 let opened=null;
 const make=(tag,cls,label)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(label!=null)n.textContent=label;return n};
 const close=()=>{if(!opened)return;opened.popup.hidden=true;opened.trigger.setAttribute('aria-expanded','false');opened=null};
 const attach=input=>{
  if(controls.has(input)||input.hasAttribute('data-native-date'))return;
  const withTime=input.type==='datetime-local';
  const wrap=make('span','game-calendar-wrap'),trigger=make('button','game-calendar-trigger'),popup=make('div','game-calendar-popup');
  trigger.type='button';trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-label',input.getAttribute('aria-label')||input.labels?.[0]?.textContent?.trim()||'Choose date'+(withTime?' and time':''));
  popup.hidden=true;popup.setAttribute('role','dialog');popup.setAttribute('aria-label','Choose date'+(withTime?' and time':''));
  const originalTabIndex=input.getAttribute('tabindex'),originalAria=input.getAttribute('aria-hidden');
  input.before(wrap);wrap.append(input,trigger,popup);input.classList.add('game-calendar-source');input.tabIndex=-1;input.setAttribute('aria-hidden','true');
  let chosen='',time='00:00',month=0,year=2026;
  const refresh=()=>{
   wrap.hidden=input.hidden;trigger.disabled=input.disabled;
   trigger.textContent=input.value?gameCalendarLabel(input.value):'Choose date'+(withTime?' and time':'');
   if(opened?.input===input&&(input.disabled||input.hidden))close();
  };
  const full=()=>chosen+(withTime?'T'+time:'');
  const allowed=()=>!!chosen&&(!input.min||full()>=input.min.slice(0,withTime?16:10))&&(!input.max||full()<=input.max.slice(0,withTime?16:10));
  const dayAllowed=day=>(!input.min||day>=input.min.slice(0,10))&&(!input.max||day<=input.max.slice(0,10));
  const button=(label,cls,action)=>{const b=make('button',cls,label);b.type='button';b.addEventListener('click',action);return b};
  const render=()=>{
   popup.replaceChildren();
   const heading=make('div','game-calendar-heading');
   const prev=button('‹','secondary',()=>{if(--month<0){month=11;year--}render()});
   const next=button('›','secondary',()=>{if(++month>11){month=0;year++}render()});
   prev.setAttribute('aria-label','Previous month');next.setAttribute('aria-label','Next month');
   const monthLabel=make('strong','',new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,month,1))));
   heading.append(prev,monthLabel,next);popup.append(heading);
   const grid=make('div','game-calendar-days');
   for(const day of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])grid.append(make('span','game-calendar-weekday',day));
   for(const date of gameCalendarDays(year,month)){
    if(!date){grid.append(make('span'));continue;}
    const b=button(date.slice(8),'game-time-option',()=>{chosen=date;render()});
    b.disabled=!dayAllowed(date);b.setAttribute('aria-label',gameCalendarLabel(date));b.setAttribute('aria-pressed',String(date===chosen));grid.append(b);
   }
   popup.append(grid);
   if(withTime){
    const timeLabel=make('strong','game-calendar-time-label','Time · '+time),lists=make('div','game-time-columns game-calendar-time-columns');
    for(const [part,count] of [['hour',24],['minute',60]]){
     const group=make('div','game-time-list');group.setAttribute('role','group');group.setAttribute('aria-label',part==='hour'?'Hours':'Minutes');
     for(let i=0;i<count;i++){
      const n=two(i),b=button(n,'game-time-option',()=>{time=part==='hour'?n+time.slice(2):time.slice(0,3)+n;timeLabel.textContent='Time · '+time;for(const item of group.querySelectorAll('button'))item.setAttribute('aria-pressed',String(item.textContent===n));apply.disabled=!allowed()});
      b.setAttribute('aria-pressed',String(n===(part==='hour'?time.slice(0,2):time.slice(3,5))));group.append(b);
     }
     lists.append(group);
    }
    popup.append(timeLabel,lists);
   }
   const actions=make('div','game-time-actions');
   const commit=value=>{
    if(input.disabled)return;
    const before=input.value;input.value=value;
    if(input.value!==before){input.dispatchEvent(new view.Event('input',{bubbles:true}));input.dispatchEvent(new view.Event('change',{bubbles:true}));}
    refresh();close();trigger.focus();
   };
   if(!input.required)actions.append(button('Clear','secondary',()=>commit('')));
   actions.append(button('Cancel','secondary',()=>{close();trigger.focus()}));
   const apply=button('Apply','primary',()=>{if(allowed())commit(full())});apply.disabled=!allowed();actions.append(apply);popup.append(actions);
  };
  const open=()=>{
   if(input.disabled||input.hidden)return;
   if(opened?.input===input){close();return;}close();
   chosen=input.value.slice(0,10);time=gameTimeValue(input.value.slice(11,16))||'00:00';
   const initial=chosen||input.min.slice(0,10)||new Date().toISOString().slice(0,10);
   year=Number(initial.slice(0,4));month=Number(initial.slice(5,7))-1;
   render();popup.hidden=false;trigger.setAttribute('aria-expanded','true');opened={input,wrap,popup,trigger};
   const rect=wrap.getBoundingClientRect(),width=Math.min(330,view.innerWidth-16),height=Math.min(popup.offsetHeight,view.innerHeight-16);
   popup.style.left=Math.max(8,Math.min(rect.left,view.innerWidth-width-8))+'px';
   popup.style.top=Math.max(8,Math.min(rect.bottom+5,view.innerHeight-height-8))+'px';
   popup.querySelector('[aria-pressed="true"]')?.focus();
  };
  trigger.addEventListener('click',event=>{event.preventDefault();open()});
  input.addEventListener('change',refresh);input.addEventListener('input',refresh);
  const onInvalid=()=>trigger.focus();input.addEventListener('invalid',onInvalid);
  // Programmatic assignment of ISO values is common when restoring route drafts.
  // Keep the display in sync without changing the native value semantics.
  const native=Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype,'value');
  let wrappedValue=false;
  if(native?.get&&native?.set&&!Object.hasOwn(input,'value')){
   Object.defineProperty(input,'value',{configurable:true,get(){return native.get.call(this)},set(value){native.set.call(this,value);refresh()}});
   wrappedValue=true;
  }
  controls.set(input,{refresh,destroy(){
   if(opened?.input===input)close();
   input.removeEventListener('change',refresh);input.removeEventListener('input',refresh);input.removeEventListener('invalid',onInvalid);
   if(wrappedValue)delete input.value;
   input.classList.remove('game-calendar-source');
   if(originalTabIndex===null)input.removeAttribute('tabindex');else input.setAttribute('tabindex',originalTabIndex);
   if(originalAria===null)input.removeAttribute('aria-hidden');else input.setAttribute('aria-hidden',originalAria);
   if(wrap.parentNode){wrap.before(input);wrap.remove();}
  }});
  refresh();
 };
 const scan=()=>{for(const input of root.querySelectorAll(selector))attach(input)};
 scan();
 const Observer=view.MutationObserver||globalThis.MutationObserver;
 const observer=new Observer(records=>{
  let rescan=false;
  for(const record of records){
   if(record.type==='attributes'&&controls.has(record.target))controls.get(record.target).refresh();
   if(record.type==='childList')for(const node of record.addedNodes)if(node.nodeType===1&&(node.matches?.(selector)||node.querySelector?.(selector)))rescan=true;
  }
  if(rescan)scan();
  for(const [input,ctrl] of controls)if(!input.isConnected){ctrl.destroy();controls.delete(input);}
 });
 observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden','min','max','value','required']});
 const onClick=event=>{if(opened&&!(event.composedPath?.().includes(opened.wrap)||opened.wrap.contains(event.target)))close()};
 const onKey=event=>{if(opened&&event.key==='Escape'){event.preventDefault();const active=opened;close();active.trigger.focus()}};
 const onScroll=event=>{if(opened&&!opened.popup.contains(event.target))close()};
 doc.addEventListener('click',onClick);doc.addEventListener('keydown',onKey);doc.addEventListener('scroll',onScroll,true);
 return Object.freeze({refresh(){scan();for(const c of controls.values())c.refresh()},destroy(){observer.disconnect();close();doc.removeEventListener('click',onClick);doc.removeEventListener('keydown',onKey);doc.removeEventListener('scroll',onScroll,true);for(const c of controls.values())c.destroy();controls.clear()}});
}
