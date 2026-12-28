/** Airlinerra player application: prelaunch read model and navigation contracts.
 * This module performs no network, database, mutation or storage operations.
 * Game records must come from a future verified server API, never from static previews.
 */
/** Display dates only; ISO values used in APIs, calendar arithmetic and input fields stay intact. */
export function formatPlayerDate(value,{timeZone,includeTime=false}={}){
 if(value===null||value===undefined||value==='')return '—';
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!includeTime){
  return value.slice(8,10)+'.'+value.slice(5,7)+'.'+value.slice(0,4);
 }
 const date=value instanceof Date?value:new Date(value);
 if(!Number.isFinite(date.getTime()))return '—';
 const options={year:'numeric',month:'2-digit',day:'2-digit',...(timeZone?{timeZone}:{}),...(includeTime?{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}:{})};
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',options).formatToParts(date).map(x=>[x.type,x.value]));
 return p.day+'.'+p.month+'.'+p.year+(includeTime?' '+p.hour+':'+p.minute:'');
}
export const PLAYER_APP_PATH='/player.html';
export const PLAYER_LOGIN_PATH='/account.html?screen=sign-in';
export const PLAYER_VIEWS=Object.freeze([
  'overview','onboarding','profile','worlds','airports','aircraft-library','aircraft-profile','airport-profile','fleet','fleet-aircraft',
  'routes','route-list','route-details','interline','hubs','tickets','cabin-configurations','licenses','schedule','finances','settings','roadmap','airline','staff','fleet-crew-capacity','management-responsibilities','salary-management','rankings',
  'service','aircraft-new-orders','aircraft-market','maintenance','interface','notifications','help',
  'holding','infrastructure','infrastructure-hq','infrastructure-maintenance','infrastructure-facilities',
  'employees-pilots','employees-cabin','employees-ground','employees-technical','employees-board','employees-payroll',
  'marketing-reputation','marketing-campaigns','marketing-research',
  'statistics','statistics-airlines','statistics-airports','statistics-aircraft'
]);
const VIEW_SET=new Set(PLAYER_VIEWS);
export const WORLD_LABELS=Object.freeze([
  Object.freeze({id:1,name:'Horizon',status:'Private testing'}),
  Object.freeze({id:2,name:'Atlas',status:'Planned'}),
  Object.freeze({id:3,name:'Odyssey',status:'Planned'})
]);
const AIRCRAFT_ROUTE=/^fleet-aircraft\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/iu;
const USED_AIRCRAFT_ROUTE=/^aircraft-market\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/iu;
export function safePlayerView(hash){
  const candidate=typeof hash==='string'?hash.replace(/^#/u,''):'';
  if(AIRCRAFT_ROUTE.test(candidate))return 'fleet-aircraft';
  if(USED_AIRCRAFT_ROUTE.test(candidate))return 'aircraft-market';
  return VIEW_SET.has(candidate)?candidate:'overview';
}
export function playerViewUrl(view){
  const candidate=String(view||'').replace(/^#/u,'');
  const aircraft=AIRCRAFT_ROUTE.exec(candidate);
  if(aircraft)return PLAYER_APP_PATH+'#fleet-aircraft/'+aircraft[1].toLowerCase();
  const used=USED_AIRCRAFT_ROUTE.exec(candidate);
  if(used)return PLAYER_APP_PATH+'#aircraft-market/'+used[1].toLowerCase();
  return PLAYER_APP_PATH+'#'+safePlayerView('#'+candidate);
}
/** User-initiated page changes create a history entry; redirects do not. */
export function playerHistoryTransition(currentUrl,currentState,view,context={}){
 const url=playerViewUrl(view);
 const routeFlight=typeof context.routeFlight==='string'&&/^[A-Z0-9]{2}[0-9]{1,4}$/.test(context.routeFlight)?context.routeFlight:null;
 const state={airlinerra:true,...(safePlayerView(view)==='route-details'&&routeFlight?{routeFlight}:{})};
 return {url,state,push:currentUrl!==url||(currentState?.routeFlight||null)!==(state.routeFlight||null)};
}
/**
 * Only a verified empty airline list permits the creation wizard.
 * Unknown ownership and existing airlines land on Overview.
 * Non-landing routes (profile, airports, etc.) remain unchanged.
 */
export function managerLandingView({requestedView='overview',hasAirline=null}={}){
  const view=safePlayerView('#'+requestedView);
  if(view!=='overview'&&view!=='onboarding')return view;
  return hasAirline===false?'onboarding':'overview';
}
export function verifiedManagerIdentity(user){
  if(!user||typeof user.id!=='string'||typeof user.email!=='string'||
    !user.email_confirmed_at||user.is_anonymous===true||user.deleted_at){
    return null;
  }
  // User metadata is display-only; never use it for permissions or airline access.
  const raw=user.user_metadata?.display_name;
  const name=typeof raw==='string'&&raw.trim().length<=40&&raw.trim().length>=2
    ?raw.trim().replace(/[<>]/gu,''):null;
  return Object.freeze({
    email:user.email,
    name:name||'Invited manager',
    joined:typeof user.created_at==='string' && !Number.isNaN(Date.parse(user.created_at))
      ?new Date(user.created_at).toISOString().slice(0,10):null,
    verified:true
  });
}
export const AIRLINE_CREATION_ENABLED=false;
export const GAME_READ_API_CONNECTED=false;
export function onboardingReadiness({worlds,airports,legal,gate}={}){
  // Additional release switches are mandatory; no static world labels grant access.
  return Object.freeze({
    canCreate:Boolean(AIRLINE_CREATION_ENABLED&&GAME_READ_API_CONNECTED&&gate===true&&
      legal?.published===true&&Array.isArray(worlds)&&worlds.some(w=>w.state==='registration_open')&&
      Array.isArray(airports)&&airports.length>0),
    reason:'Game registration is closed while secure database services and legal documents are prepared.'
  });
}

/** UI formatting only - ledger amounts remain exact server-side. */
export function formatWholeUsd(value){
 const amount=Number(value);
 if(!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(Math.round(amount)))return '-';
 return new Intl.NumberFormat('en-US',{
  style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:0
 }).format(amount);
}
