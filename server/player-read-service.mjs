/**
 * Airlinerra Batch 2: server-side READ-ONLY player data provider.
 * Source only: no Netlify Function or browser-accessible database credentials.
 * A future credential-scoped runtime injects verifyUserToken and a private pg pool.
 */
import {verifiedPlayerId} from './airline-activation.mjs';
import {AIRCRAFT_LIBRARY_PATH,AIRCRAFT_LIBRARY_SQL,serializeAircraftLibrary} from './aircraft-library-query.mjs';
import {AIRPORT_PROFILE_PATH,AIRPORT_PROFILE_SQL,GROUP2_AIRPORT_PROFILE_SQL,serializeAirportProfile,validAirportKey} from './airport-profile-service.mjs';
import {countrySqlExpression,GAME_COUNTRY_CODES,GAME_COUNTRY_SET} from './country-policy.mjs';
const PARENT_ISO=countrySqlExpression('country_iso');
const MEMBER_CODES=GAME_COUNTRY_CODES.map(code=>"'"+code+"'").join(',');
export const PREPARED_AIRPORTS_PATH='/api/v1/player/prepared-airports';
export const LICENSES_LIBRARY_PATH='/api/v1/player/licenses';
export const HOLDING_STATUS_PATH='/api/v1/player/holding-status';

export const PLAYER_READ_PATHS=Object.freeze([
 '/api/v1/player/overview','/api/v1/player/airports',PREPARED_AIRPORTS_PATH,AIRPORT_PROFILE_PATH,AIRCRAFT_LIBRARY_PATH,LICENSES_LIBRARY_PATH,HOLDING_STATUS_PATH
]);
// The populated local snapshot deliberately has UUID-only auth.users and no premium-email data.
// Keep the hosted entitlement check intact. A local preview cannot verify this display badge.
const HOSTED_PREMIUM_SQL="(e.membership_state='active' and exists(select 1 from airlinerra_game.owner_premium_email_reservations r join auth.users u on r.email=lower(btrim(u.email)) where u.id=a.owner_player_id and u.email_confirmed_at is not null))";
export const PLAYER_READ_SQL=Object.freeze({
 worlds:'select id,name,state from public.airlinerra_game_worlds order by id',
 licenses:'select permission_code,category,holder_scope,reference_basis,title,purpose,requirements,application_guidance,source_url,research_status,game_fee_usd::text as game_fee_usd,processing_game_days,enabled_in_game from airlinerra_game.business_permission_catalog_v1 order by case category when \'company\' then 1 when \'airline\' then 2 when \'maintenance\' then 3 else 4 end,title limit 60',
 holdingStatus:`select airline_id::text as airline_id,world_id::int as world_id,world_state,minimum_registration_age_days,completed_registration_days,remaining_registration_days,minimum_age_met,holding_registration_open,eligibility_status,to_char(airline_registered_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as registered_at_utc,to_char(eligibility_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as eligible_at_utc,to_char(eligibility_at at time zone 'UTC','YYYY-MM-DD') as eligible_utc_date from airlinerra_game.holding_registration_eligibility_v2 where owner_player_id=$1::uuid order by world_id limit 3`,
 countries:"select "+PARENT_ISO+" as country_iso,count(*)::integer as airport_count from airlinerra_game.airport_location_eligibility_v1 where world_id=1 and "+PARENT_ISO+" in ("+MEMBER_CODES+") group by "+PARENT_ISO+" order by "+PARENT_ISO,
 airlines:"select a.id,a.world_id,a.name,a.home_airport_key,a.cash_usd::text as cash_usd,a.created_at,a.icao_code,a.iata_code,h.airport_name as home_airport_name,h.airport_code as home_airport_code, COALESCE((select jsonb_agg(jsonb_build_object('id',t.id::text,'registration',t.display_registration,'configurationId',c.id,'model',v.model_name,'testOnly',t.test_only,'operationallyAllowed',t.operationally_allowed) order by t.display_registration) from airlinerra_game.airline_aircraft_test_fixtures t join airlinerra.aircraft_configurations c on c.id=t.configuration_id join airlinerra.aircraft_variants v on v.id=c.variant_id where t.airline_id=a.id and t.test_only=true and t.operationally_allowed=false),'[]'::jsonb) as test_aircraft, "+HOSTED_PREMIUM_SQL+" as complimentary_premium, case when a.world_id=1 then airlinerra_game.section9_airline_reputation_v1(a.id) else null end as passenger_reputation from airlinerra_game.airlines a left join airlinerra_game.account_entitlements e on e.player_id=a.owner_player_id left join airlinerra_game.airport_location_eligibility_v1 h on h.world_id=a.world_id and h.airport_key=a.home_airport_key where a.owner_player_id=$1::uuid order by a.world_id limit 3",
 ledger:"select entry_kind,amount_usd::text as amount_usd,recorded_at,count(*) over ()::int as total_count, sum(amount_usd) over ()::text as ledger_balance, coalesce(sum(amount_usd) filter (where entry_kind=\'REVENUE\') over (),0)::text as posted_income, coalesce(-sum(amount_usd) filter (where entry_kind=\'EXPENSE\') over (),0)::text as posted_expenses from airlinerra_game.airline_ledger where airline_id=$1::uuid order by recorded_at desc,id desc limit 5",
 preparedAirports:"select c.airport_key,c.airport_name,l.airport_code as airport_code,c.country_iso,g.game_locality_display as municipality,c.latitude_deg::text as latitude_deg,c.longitude_deg::text as longitude_deg,c.game_category,c.game_data_status,c.commercial_access_scope from airlinerra_game.airport_sections1_8_combined_catalog_v1 c join airlinerra_game.airport_group2_game_profiles_v1 g using(airport_key) join airlinerra_game.airport_location_eligibility_v1 l on l.world_id=1 and l.airport_key=c.airport_key and l.source_group='GROUP_2' where c.world_id=1 and c.source_group='GROUP_2' and c.commercial_access_scope='GROUP2_PREPARED_NOT_ADMITTED' and ($1::text='' or c.country_iso=$1::text) and ($2::text='' or strpos(lower(c.airport_name),lower($2::text))>0 or strpos(lower(l.airport_code),lower($2::text))>0 or strpos(lower(c.game_lookup_code),lower($2::text))>0 or strpos(lower(g.game_locality_display),lower($2::text))>0) order by c.airport_name,c.airport_key limit 51 offset $3::integer",
 airports:"select a.airport_key,a.airport_name,a.airport_code,"+PARENT_ISO+" as country_iso,a.municipality,c.latitude_deg::text as latitude_deg,c.longitude_deg::text as longitude_deg,a.source_group from airlinerra_game.airport_location_eligibility_v1 a left join lateral (select latitude_deg,longitude_deg from airlinerra_game.airport_sections1_8_combined_catalog_v1 c where c.world_id=1 and c.airport_key=a.airport_key limit 1) c on true where a.world_id=1 and ($1::text='' or "+PARENT_ISO+"=$1::text) and "+PARENT_ISO+" in ("+MEMBER_CODES+") and ($2::text='' or strpos(lower(coalesce(a.airport_name,'')),lower($2::text))>0 or strpos(lower(coalesce(a.airport_code,'')),lower($2::text))>0 or strpos(lower(coalesce(a.municipality,'')),lower($2::text))>0) order by a.airport_name nulls last,a.airport_key limit 51 offset $3::integer"
});
export const LOCAL_WORLD1_AIRLINES_SQL=PLAYER_READ_SQL.airlines.replace(HOSTED_PREMIUM_SQL,'false');
export const LOCAL_DASHBOARD_SQL=`WITH completed AS (
 SELECT m.flight_occurrence_id,m.origin_airport_key,m.destination_airport_key,m.schedule_id,m.engine_event_id
 FROM airlinerra_game.section9_operated_flight_movements_v1 m
 JOIN airlinerra_game.section9_arrived_aircraft_usage_receipts_v1 u ON u.arrived_engine_event_id=m.engine_event_id AND u.airline_id=m.airline_id AND u.physical_flight_id=m.flight_occurrence_id
 WHERE m.airline_id=$1::uuid AND m.phase='arrived'
), traffic AS (
 SELECT count(*)::int AS completed_count,
 count(*) FILTER(WHERE c.schedule_id IS NOT NULL AND (f.physical_flight_id IS NULL OR f.passenger_count IS NULL)) AS passenger_unknown,
 count(*) FILTER(WHERE c.schedule_id IS NOT NULL AND (f.physical_flight_id IS NULL OR f.cargo_tonnes IS NULL)) AS cargo_unknown,
 coalesce(sum(f.passenger_count),0)::text AS passengers,coalesce(sum(f.cargo_tonnes),0)::text AS cargo
 FROM completed c LEFT JOIN airlinerra_game.section9_route_posted_flight_financials_v1 f ON f.physical_flight_id=c.flight_occurrence_id AND f.airline_id=$1::uuid AND f.arrived_event_id=c.engine_event_id AND f.schedule_id=c.schedule_id AND f.record_status='posted_complete'
)
SELECT (SELECT count(*)::int FROM airlinerra_game.airline_aircraft_inventory WHERE airline_id=$1::uuid AND fleet_status<>'returned_to_lessor') AS "aircraftCount",
 (SELECT count(DISTINCT (origin_airport_key,destination_airport_key))::int FROM airlinerra_game.airline_flight_schedule_drafts_v1 WHERE airline_id=$1::uuid AND status='active' AND operationally_verified) AS "activeRoutes",
 (SELECT count(*)::int FROM (SELECT origin_airport_key AS airport FROM completed WHERE schedule_id IS NOT NULL UNION SELECT destination_airport_key FROM completed WHERE schedule_id IS NOT NULL) served) AS "airportsServed",
 completed_count AS "completedFlights", CASE WHEN passenger_unknown=0 THEN passengers ELSE NULL END AS "passengersTransported", CASE WHEN cargo_unknown=0 THEN cargo ELSE NULL END AS "cargoTonnes" FROM traffic`;
const ORIGIN='https://airlinerra.com';
const BEARER=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/u;
const GOOD_STATES=new Set(['planned','registration_open','active','closed']);
const SAFE_SEARCH=/^[\p{L}\p{N} .,'()\-]{0,40}$/u;
const headers={
 'content-type':'application/json; charset=utf-8','cache-control':'no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer',
 'content-security-policy':"default-src 'none'"
};
function respond(status,body){return new Response(JSON.stringify(body),{status,headers});}
function expectArray(x){if(!Array.isArray(x))throw Error('Invalid private data');return x;}
function airport(row){
 if(typeof row?.airport_key!=='string'||!(/^(?:OURAIRPORTS:[1-9][0-9]{0,18}|FICTIONAL:fictional:[A-Z]{2}:[A-Z0-9]{3,8})$/u.test(row.airport_key))||
   typeof row.airport_name!=='string'||!row.airport_name.trim()||
   typeof row.country_iso!=='string'||!/^[A-Z]{2}$/u.test(row.country_iso))throw Error('Invalid approved airport');
 const latitude=row.latitude_deg===null||row.latitude_deg===undefined?null:Number(row.latitude_deg);
 const longitude=row.longitude_deg===null||row.longitude_deg===undefined?null:Number(row.longitude_deg);
 const coordinatesOk=Number.isFinite(latitude)&&Number.isFinite(longitude)&&
  Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
 return {key:row.airport_key,name:row.airport_name,code:String(row.airport_code||''),
   countryIso:row.country_iso,municipality:typeof row.municipality==='string'?row.municipality:'',
   latitude:coordinatesOk?latitude:null,longitude:coordinatesOk?longitude:null};
}
async function readBody(request){
 const n=request.headers.get('content-length');
 if(n!==null&&(!/^\d+$/u.test(n)||Number(n)>512))return null;
 if(!request.body)return null;
 const reader=request.body.getReader();
 let bytes=0;
 const chunks=[];
 try{
   while(true){
     const {done,value}=await reader.read();
     if(done)break;
     bytes+=value.byteLength;
     if(bytes>512){await reader.cancel().catch(()=>{});return null;}
     chunks.push(value);
   }
 }finally{reader.releaseLock();}
 const buffer=new Uint8Array(bytes);
 let offset=0;
 for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length;}
 let raw;
 try{raw=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
 catch{return null;}
 try{const v=JSON.parse(raw);return v && typeof v==='object'&&!Array.isArray(v)?v:null;}
 catch{return null;}
}
export function createPlayerReadHandler({enabled=false,verifyUserToken,database,origin=ORIGIN,localWorld1=false}={}){
 if(!enabled)return async()=>respond(503,{error:'Player data service is not available.'});
 if(![ORIGIN,'http://localhost:5188'].includes(origin)||typeof verifyUserToken!=='function'||typeof database?.connect!=='function')
   throw Error('Private player backend configuration required');
 return async(request)=>{
   if(!(request instanceof Request))return respond(400,{error:'Invalid request'});
   const url=new URL(request.url);
   if(url.origin!==origin||request.headers.get('origin')!==origin)return respond(403,{error:'Forbidden'});
   if(!PLAYER_READ_PATHS.includes(url.pathname)||url.search||url.hash)return respond(404,{error:'Not found'});
   if(request.method!=='POST')return respond(405,{error:'Method not allowed'});
   if(request.headers.get('content-type')!=='application/json')return respond(415,{error:'JSON only'});
   const token=BEARER.exec(request.headers.get('authorization')||'')?.[1];
   if(!token)return respond(401,{error:'Verified account required'});
   const data=await readBody(request);
   if(!data)return respond(400,{error:'Invalid request'});
   if((url.pathname===PLAYER_READ_PATHS[0]||url.pathname===AIRCRAFT_LIBRARY_PATH||url.pathname===LICENSES_LIBRARY_PATH||url.pathname===HOLDING_STATUS_PATH)&&Object.keys(data).length!==0)
     return respond(400,{error:'Invalid request'});
   let country='',search='',offset=0;
   const profileKey=url.pathname===AIRPORT_PROFILE_PATH?data.airportKey:null;
   if(url.pathname===AIRPORT_PROFILE_PATH&&
      (Object.keys(data).length!==1||!validAirportKey(profileKey)))
     return respond(400,{error:'Invalid airport profile request'});
   if(url.pathname===PLAYER_READ_PATHS[1]||url.pathname===PREPARED_AIRPORTS_PATH){
     country=data.countryIso;search=data.search??'';offset=data.offset??0;
     if(Object.keys(data).some(k=>!['countryIso','search','offset'].includes(k))||
       typeof country!=='string'||typeof search!=='string'||!SAFE_SEARCH.test(search)||
       !(url.pathname===PREPARED_AIRPORTS_PATH?(/^[A-Z]{2}$/.test(country)||(country===''&&(search.trim().length===0||search.trim().length>=2))):(GAME_COUNTRY_SET.has(country)||(country===''&&search.trim().length>=2)))||
       !Number.isInteger(offset)||offset<0||offset>3100)return respond(400,{error:'Invalid airport search'});
   }
   let playerId;
   try{playerId=verifiedPlayerId(await verifyUserToken(token));}
   catch{return respond(401,{error:'Verified account required'});}
   let client;
   let phase='db-connect';
   try{
     client=await database.connect();
     if(url.pathname===PLAYER_READ_PATHS[0]){
       phase='world-directory';
       const worlds=expectArray((await client.query(PLAYER_READ_SQL.worlds)).rows).map(row=>{
         const id=Number(row.id);
         if(!Number.isInteger(id)||id<1||id>3||typeof row.name!=='string'||
           !GOOD_STATES.has(row.state))throw Error('Invalid world record');
         return {id,name:row.name,state:row.state};
       });
       if(worlds.length!==3||new Set(worlds.map(w=>w.id)).size!==3)throw Error('Incomplete worlds');
       phase='country-directory';
       const countries=expectArray((await client.query(PLAYER_READ_SQL.countries)).rows).map(row=>{
         const airportCount=Number(row.airport_count);
         if(!/^[A-Z]{2}$/u.test(row.country_iso||'')||!Number.isInteger(airportCount)||airportCount<1)
           throw Error('Invalid country record');
         return {countryIso:row.country_iso,airportCount};
       });
       if(countries.length>250||new Set(countries.map(c=>c.countryIso)).size!==countries.length)
         throw Error('Invalid country directory');
       phase='airline-directory';
       const airlines=expectArray((await client.query(localWorld1?LOCAL_WORLD1_AIRLINES_SQL:PLAYER_READ_SQL.airlines,[playerId])).rows).map(row=>{
         if(typeof row.id!=='string'||!Number.isInteger(Number(row.world_id))||
           typeof row.name!=='string'||!/^\d+(\.\d+)?$/u.test(String(row.cash_usd)))
           throw Error('Invalid airline record');
         const airline={id:row.id,worldId:Number(row.world_id),name:row.name,
           homeAirportKey:row.home_airport_key,homeAirportName:typeof row.home_airport_name==='string'?row.home_airport_name:null,
           homeAirportCode:typeof row.home_airport_code==='string'?row.home_airport_code:null,
           icaoCode:typeof row.icao_code==='string'?row.icao_code:null,
           iataCode:typeof row.iata_code==='string'?row.iata_code:null,cashUsd:String(row.cash_usd),
           testAircraft:Array.isArray(row.test_aircraft)?row.test_aircraft.filter(t=>
             typeof t?.id==='string'&&typeof t?.registration==='string'&&
             typeof t?.model==='string'&&t.testOnly===true&&t.operationallyAllowed===false).slice(0,10):[]};
         if(row.complimentary_premium===true)airline.premiumUnlimited=true;
         const rep=row.passenger_reputation;
         if(rep?.status==='airline_reputation_game_estimate'&&typeof rep.reputation==='number'&&rep.reputation>=0&&rep.reputation<=100&&Number.isSafeInteger(rep.passengerExperiences)&&rep.passengerExperiences>=0){
           airline.passengerReputation={reputation:rep.reputation,averageSatisfaction:typeof rep.averageSatisfaction==='number'&&rep.averageSatisfaction>=0&&rep.averageSatisfaction<=100?rep.averageSatisfaction:null,passengerExperiences:rep.passengerExperiences,windowDays:90,demandEffectEnabled:rep.demandEffectEnabled===true,potentialDemandMultiplier:typeof rep.potentialDemandMultiplier==='number'&&rep.potentialDemandMultiplier>=0.75&&rep.potentialDemandMultiplier<=1.15?rep.potentialDemandMultiplier:null};
         }
         return airline;
       });
       // The ledger query is strictly scoped to the already-verified owner's
       // airline. It contains real financial events only, not fake operating profit.
       let ledgerEntries=[],financialSummary=null;
       if(airlines.length>0){
         phase='owner-ledger';
         const rows=expectArray((await client.query(PLAYER_READ_SQL.ledger,[airlines[0].id])).rows);
         if(rows.length>5)throw Error('Invalid ledger page');
         const totals=rows[0];
         if(totals&&Number.isSafeInteger(totals.total_count)&&totals.total_count>=rows.length&&
           [totals.ledger_balance,totals.posted_income,totals.posted_expenses].every(v=>/^-?\d+(\.\d+)?$/.test(String(v)))){
           financialSummary={airlineId:airlines[0].id,transactionCount:totals.total_count,
             ledgerBalanceUsd:String(totals.ledger_balance),postedIncomeUsd:String(totals.posted_income),
             postedExpensesUsd:String(totals.posted_expenses)};
         }
         ledgerEntries=rows.map(row=>{
           if(typeof row.entry_kind!=='string'||!/^[A-Z][A-Z0-9_]{0,40}$/.test(row.entry_kind)||
             !/^-?\d+(\.\d+)?$/.test(String(row.amount_usd)))
             throw Error('Invalid ledger event');
           const date=new Date(row.recorded_at);
           if(!Number.isFinite(date.getTime()))throw Error('Invalid ledger date');
           return {kind:row.entry_kind,amountUsd:String(row.amount_usd),recordedAt:date.toISOString()};
         });
       }
       let operationalStats=null;
       if(localWorld1&&airlines.length){
         try{operationalStats=(await client.query(LOCAL_DASHBOARD_SQL,[airlines[0].id])).rows[0]||null;}
         catch(error){console.warn('Airlinerra local dashboard statistics unavailable',/^[A-Z0-9]{5}$/.test(error?.code||'')?error.code:'NONE');}
       }
       return respond(200,{worlds,countries,airlines,ledgerEntries,financialSummary,...(localWorld1?{operationalStats}:{}),
         airportsTotal:countries.reduce((n,c)=>n+c.airportCount,0),gameplayAvailable:false});
     }
     if(url.pathname===HOLDING_STATUS_PATH){
       phase='holding-registration-eligibility';
       const rows=expectArray((await client.query(PLAYER_READ_SQL.holdingStatus,[playerId])).rows);
       if(rows.length>3)throw Error('Invalid holding eligibility rows');
       const statuses=new Set(['waiting_for_60_registration_days','holding_registration_not_released','world_not_active','eligible_for_application']);
       const isoUtc=value=>typeof value==='string'&&/^(20|21|22)[0-9]{2}-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z$/.test(value)&&
         Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,19)===value.slice(0,19);
       const worlds=rows.map(row=>{
         if(typeof row.airline_id!=='string'||!Number.isInteger(row.world_id)||row.world_id<1||row.world_id>3||
           row.minimum_registration_age_days!==60||row.holding_registration_open!==false||
           !statuses.has(row.eligibility_status)||typeof row.minimum_age_met!=='boolean'||
           !Number.isInteger(row.completed_registration_days)||row.completed_registration_days<0||
           !Number.isInteger(row.remaining_registration_days)||row.remaining_registration_days<0||
           row.remaining_registration_days>60||
           !isoUtc(row.registered_at_utc)||!isoUtc(row.eligible_at_utc)||
           row.eligible_utc_date!==row.eligible_at_utc.slice(0,10)||
           row.eligibility_status==='eligible_for_application'||
           (row.minimum_age_met&&row.remaining_registration_days!==0)||
           (!row.minimum_age_met&&row.remaining_registration_days===0))
           throw Error('Invalid company registration age evidence');
         return {
           airlineId:row.airline_id,worldId:row.world_id,
           worldState:row.world_state,minimumDays:60,
           completedDays:row.completed_registration_days,
           remainingDays:row.remaining_registration_days,
           registeredAtUtc:row.registered_at_utc,
           earliestDate:row.eligible_utc_date,
           eligibleAtUtc:row.eligible_at_utc,
           ageThresholdMet:row.minimum_age_met,
           reason:row.eligibility_status,registrationOpen:false
         };
       });
       if(new Set(worlds.map(w=>w.worldId)).size!==worlds.length)throw Error('Repeated holding world');
       return respond(200,{worlds,holdingFormationAvailable:false,
         subsidiaryCreationAvailable:false,treasuryTransfersAvailable:false,
         ageBasis:'elapsed_calendar_days_since_airline_registration'});
     }
     if(url.pathname===LICENSES_LIBRARY_PATH){
       phase='license-catalogue';
       const rows=expectArray((await client.query(PLAYER_READ_SQL.licenses)).rows);
       if(rows.length<1||rows.length>60)throw Error('Unverified permission catalogue');
       const categories=new Set(['company','airline','maintenance','traffic_rights']);
       const scopes=new Set(['holding','operating_company','route']);
       const bases=new Set(['game_proposal','eu_reference','jurisdiction_research']);
       const licenses=rows.map(row=>{
         if(typeof row.permission_code!=='string'||!/^[A-Z][A-Z0-9_]{2,79}$/.test(row.permission_code)||
           !categories.has(row.category)||!scopes.has(row.holder_scope)||
           !bases.has(row.reference_basis)||row.enabled_in_game!==false||
           row.game_fee_usd!==null||row.processing_game_days!==null||
           !['reference_only','needs_local_verification'].includes(row.research_status)||
           [row.title,row.purpose,row.requirements,row.application_guidance].some(
             value=>typeof value!=='string'||!value.trim()||value.length>1300)||
           (row.source_url!==null&&(typeof row.source_url!=='string'||
             !/^https:\/\/[A-Za-z0-9.-]+\//.test(row.source_url))))throw Error('Invalid permission catalogue row');
         return {
           code:row.permission_code,category:row.category,holderScope:row.holder_scope,
           referenceBasis:row.reference_basis,title:row.title,purpose:row.purpose,
           requirements:row.requirements,howToObtain:row.application_guidance,
           sourceUrl:row.source_url,researchStatus:row.research_status,
           gameFeeUsd:null,processingGameDays:null,enabledInGame:false
         };
       });
       if(new Set(licenses.map(x=>x.code)).size!==licenses.length)throw Error('Repeated permission catalogue code');
       return respond(200,{licenses,applicationsAvailable:false,companyApprovalsAvailable:false,
         trafficRightsVerified:false,referenceOnly:true});
     }
     if(url.pathname===AIRCRAFT_LIBRARY_PATH){
       phase='aircraft-library';
       return respond(200,serializeAircraftLibrary(expectArray((await client.query(AIRCRAFT_LIBRARY_SQL)).rows)));
     }
     if(url.pathname===AIRPORT_PROFILE_PATH){
       phase='airport-profile';
       const rows=expectArray((await client.query(AIRPORT_PROFILE_SQL,[profileKey])).rows);
       if(rows.length>1)return respond(503,{error:'Airport profile is unavailable'});
       if(rows.length===1)return respond(200,{airport:serializeAirportProfile(rows[0])});
       const prepared=expectArray((await client.query(GROUP2_AIRPORT_PROFILE_SQL,[profileKey])).rows);
       if(prepared.length===0)return respond(404,{error:'Airport not in location catalog'});
       if(prepared.length!==1)return respond(503,{error:'Airport profile unavailable'});
       return respond(200,{airport:{...serializeAirportProfile(prepared[0]),
         sourceGroup:'GROUP_2',locationSelectable:true,
         bookable:false,commercialAccess:false,canActivateFlights:false}});
     }
     if(url.pathname===PREPARED_AIRPORTS_PATH){
       phase='prepared-airport-search';
       const rows=expectArray((await client.query(PLAYER_READ_SQL.preparedAirports,[country,search.trim(),offset])).rows);
       if(rows.length>51)throw Error('Invalid prepared airport page size');
       const hasMore=rows.length>50;
       const airports=rows.slice(0,50).map(row=>{
         if(row.commercial_access_scope!=='GROUP2_PREPARED_NOT_ADMITTED'||row.game_data_status!=='game_complete_estimated')
           throw Error('Unexpected prepared airport admission');
         const item=airport(row);
         if(!/^[A-Z]{2}$/.test(item.countryIso)||(country&&item.countryIso!==country))
           throw Error('Unexpected prepared airport country');
         return {...item,category:row.game_category,sourceGroup:'GROUP_2',status:'prepared_only',
           commercialAccess:false,bookable:false,canActivateFlights:false};
       });
       return respond(200,{airports,nextOffset:hasMore?offset+50:null,countryIso:country,
         scope:'prepared_information_only',bookable:false,canActivateFlights:false});
     }
     phase='airport-search';
     const rows=expectArray((await client.query(PLAYER_READ_SQL.airports,[country,search.trim(),offset])).rows);
     if(rows.length>51)throw Error('Invalid page size');
     const hasMore=rows.length>50;
     const airports=rows.slice(0,50).map(row=>{
        const entry=airport(row);
        if(!['GROUP_1','GROUP_2'].includes(row.source_group))
          throw Error('Invalid airport location group');
        return {...entry,sourceGroup:row.source_group,
          locationSelectable:true,commercialAccess:row.source_group==='GROUP_1',
          bookable:row.source_group==='GROUP_1',
          canActivateFlights:false};
      });
     if(country&&airports.some(a=>a.countryIso!==country))throw Error('Cross-country airport data');
     if(airports.some(a=>!GAME_COUNTRY_SET.has(a.countryIso)))throw Error('Unsupported country airport');
     return respond(200,{airports,nextOffset:hasMore?offset+50:null,countryIso:country});
   }catch(error){
     // Do not log SQL, tokens, user IDs, airline records or stack traces.
     // A fixed phase name and optional PostgreSQL SQLSTATE are sufficient
     // for debugging without leaking the authenticated user's information.
     const sqlstate=typeof error?.code==='string'&&/^[A-Z0-9]{5}$/.test(error.code)
       ?error.code:'NONE';
     console.error('Airlinerra player read failure',phase,'SQLSTATE',sqlstate);
     return respond(503,{error:'Player data service unavailable'});
   }finally{try{client?.release();}catch{/* no unsafe log */}}
 };
}
