import {assertWorld1LocalDatabase} from './local-world1-acquisition-proof.mjs';
import {readCachedFleetCrewCapacity} from './fleet-crew-capacity-cache.mjs';
/** Secure World 1 aircraft purchase/lease market, server-side only.
 * Monetary price, airline ownership and registration checks live in PostgreSQL.
 * This service never activates live flights.
 */
export const FLEET_ACQUISITION_API_ROUTE='/api/v1/player/fleet-acquisition';
const ORIGIN='https://airlinerra.com';
const BEARER=/^Bearer ([A-Za-z0-9._~-]{16,8192})$/u;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const REGISTRATION=/^[A-Z0-9][A-Z0-9-]{2,18}[A-Z0-9]$/u;
const HEADERS={'content-type':'application/json; charset=utf-8','cache-control':'no-store',
 'x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const respond=(status,value)=>Response.json(value,{status,headers:HEADERS});
const uuid=value=>typeof value==='string'&&UUID.test(value);
export function validateFleetAcquisitionRequest(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    typeof body.action!=='string'||!uuid(body.airlineId))return false;
 if(['transfer-destinations','transfer-select','transfer-confirm'].includes(body.action)){
  const search=body.action==='transfer-destinations',field=search?'search':'destinationAirportKey';
  return Object.keys(body).length===4&&Object.keys(body).every(k=>['action','airlineId','orderId',field].includes(k))&&uuid(body.orderId)&&
   (search?typeof body.search==='string'&&body.search.trim().length>=2&&body.search.length<=60&&!/[\u0000-\u001f\u007f]/u.test(body.search):
   typeof body.destinationAirportKey==='string'&&/^[A-Za-z0-9:_-]{1,100}$/u.test(body.destinationAirportKey));
 }
 if(['crew-capacity','management-responsibilities'].includes(body.action))return Object.keys(body).length===2;
 if(body.action==='management-responsibilities-save'){
  const keys=['pilots','cabin','station','ground','maintenance','customer','administrative'];
  return Object.keys(body).length===4&&Number.isInteger(body.version)&&body.version>=0&&body.version<2147483647&&body.policies&&typeof body.policies==='object'&&!Array.isArray(body.policies)&&Object.keys(body.policies).length===keys.length&&keys.every(k=>['manual','approval','auto'].includes(body.policies[k]));
 }
 if(body.action==='crew-hire-overview')return Object.keys(body).length===2;
 if(['crew-hire-quote','crew-hire-confirm'].includes(body.action)){
  const confirm=body.action==='crew-hire-confirm';
  return Object.keys(body).length===(confirm?9:7)&&Object.keys(body).every(k=>['action','airlineId','baseAirportKey','qualificationGroup','captains','firstOfficers','cabinCrew',...(confirm?['requestId','monthlyLimitUsd']:[])].includes(k))&&
   typeof body.baseAirportKey==='string'&&/^[A-Za-z0-9:_-]{1,100}$/u.test(body.baseAirportKey)&&
   (body.qualificationGroup===null||typeof body.qualificationGroup==='string'&&/^(family:[0-9]+|atr:42-72)$/u.test(body.qualificationGroup))&&
   ['captains','firstOfficers','cabinCrew'].every(k=>Number.isInteger(body[k])&&body[k]>=0&&body[k]<=200)&&
   body.captains+body.firstOfficers+body.cabinCrew>=1&&body.captains+body.firstOfficers+body.cabinCrew<=200&&
   ((body.captains+body.firstOfficers>0)===(body.qualificationGroup!==null))&&
   (!confirm||uuid(body.requestId)&&typeof body.monthlyLimitUsd==='string'&&/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/u.test(body.monthlyLimitUsd)&&Number(body.monthlyLimitUsd)<=1000000000);
 }
 if(body.action==='crew-settings')return Object.keys(body).length===2;
 if(body.action==='crew-settings-save')return Object.keys(body).length===6 &&
  Object.keys(body).every(k=>['action','airlineId','mode','reservePercent','monthlyBudgetUsd','version'].includes(k)) &&
  ['manual','automatic_minimum','automatic_reserves'].includes(body.mode)&&Number.isInteger(body.reservePercent)&&
  (body.mode==='automatic_reserves'?[5,10,15,20,25,30].includes(body.reservePercent):body.reservePercent===0)&&
  Number.isSafeInteger(body.monthlyBudgetUsd)&&body.monthlyBudgetUsd>=0&&body.monthlyBudgetUsd<=1000000000&&
  Number.isSafeInteger(body.version)&&body.version>=0&&body.version<=2147483646;
 if(body.action==='crew-notice-ack')return Object.keys(body).length===3&&uuid(body.aircraftId);
 if(body.action==='list')return Object.keys(body).length===2 &&
  Object.keys(body).every(k=>['action','airlineId'].includes(k));
 if(body.action==='list-used')return Object.keys(body).length>=5 &&
  Object.keys(body).every(k=>['action','airlineId','page','filterMode','search','manufacturer','family','model','configuration'].includes(k)) &&
  Number.isInteger(body.page)&&body.page>=0&&body.page<=1000 &&
  ['all','purchase','lease'].includes(body.filterMode)&&
  typeof body.search==='string'&&body.search.length<=60&&
  !/[\u0000-\u001F\u007F]/u.test(body.search)&&
  ['manufacturer','family','model','configuration'].every(k=>
    body[k]===undefined||(typeof body[k]==='string'&&body[k].length<=100&&
      !/[\u0000-\u001F\u007F]/u.test(body[k])));
 if(body.action==='used-detail')return Object.keys(body).length===3 &&
  Object.keys(body).every(k=>['action','airlineId','listingId'].includes(k)) &&
  uuid(body.listingId);
 if(body.action==='bid-used')return Object.keys(body).length===6 &&
  Object.keys(body).every(k=>['action','airlineId','listingId','bidUsd','registration','requestId'].includes(k)) &&
  uuid(body.listingId)&&uuid(body.requestId)&&typeof body.bidUsd==='string' &&
  /^[1-9][0-9]{2,11}(?:\.[0-9]{1,2})?$/u.test(body.bidUsd) &&
  typeof body.registration==='string' &&
  REGISTRATION.test(body.registration.trim().toUpperCase());
 if(body.action==='cabin-overview')return Object.keys(body).length===2 &&
  Object.keys(body).every(k=>['action','airlineId'].includes(k));
 if(body.action==='cabin-save-model-design')return Object.keys(body).length>=12 &&
  Object.keys(body).length<=13 &&
  Object.keys(body).every(k=>['action','airlineId','configurationId','name',
   'economy','premium','business','first','economyType','premiumType',
   'businessType','firstType','extraLegroomCm'].includes(k)) &&
  Number.isSafeInteger(body.configurationId)&&body.configurationId>0 &&
  typeof body.name==='string'&&body.name===body.name.trim() &&
  body.name.length>=2&&body.name.length<=80 &&
  !/[\u0000-\u001F\u007F]/u.test(body.name) &&
  (body.extraLegroomCm===undefined||
   (typeof body.extraLegroomCm==='number'&&Number.isFinite(body.extraLegroomCm)&&
    body.extraLegroomCm>=0&&body.extraLegroomCm<=20&&
    Math.abs(body.extraLegroomCm*10-Math.round(body.extraLegroomCm*10))<1e-8)) &&
  ['economy','premium','business','first'].every(k=>
   Number.isInteger(body[k])&&body[k]>=0&&body[k]<=850) &&
  ['economyType','premiumType','businessType','firstType'].every(k=>
   typeof body[k]==='string'&&/^[a-z][a-z0-9_]{2,39}$/u.test(body[k])) &&
  body.economy+body.premium+body.business+body.first>0;
 if(body.action==='cabin-save-draft')return Object.keys(body).length>=11 &&
  Object.keys(body).length<=12 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId',
   'economy','premium','business','first','economyType','premiumType','businessType','firstType','extraLegroomCm'].includes(k)) &&
  (body.extraLegroomCm===undefined||
   (typeof body.extraLegroomCm==='number'&&Number.isFinite(body.extraLegroomCm)&&
    body.extraLegroomCm>=0&&body.extraLegroomCm<=20&&
    Math.abs(body.extraLegroomCm*10-Math.round(body.extraLegroomCm*10))<1e-8)) &&
  uuid(body.aircraftInventoryId)&&
  ['economy','premium','business','first'].every(k=>
   Number.isInteger(body[k])&&body[k]>=0&&body[k]<=850) &&
  ['economyType','premiumType','businessType','firstType'].every(k=>
   typeof body[k]==='string'&&/^[a-z][a-z0-9_]{2,39}$/u.test(body[k])) &&
  body.economy+body.premium+body.business+body.first>0;
 if(body.action==='cabin-refit-availability')return Object.keys(body).length===4&&Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId','startUtc'].includes(k))&&uuid(body.aircraftInventoryId)&&typeof body.startUtc==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?Z$/.test(body.startUtc)&&Number.isFinite(Date.parse(body.startUtc));
 if(body.action==='cabin-refit-book')return (Object.keys(body).length===10||Object.keys(body).length===11)&&Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId','layoutSource','layoutKey','airportKey','providerKey','startUtc','expectedCostUsd','requestId','confirmHealthyReplacement'].includes(k))&&(body.confirmHealthyReplacement===undefined||typeof body.confirmHealthyReplacement==='boolean')&&uuid(body.aircraftInventoryId)&&uuid(body.requestId)&&['default','model','aircraft'].includes(body.layoutSource)&&(body.layoutSource==='default'?body.layoutKey==='default':uuid(body.layoutKey))&&typeof body.airportKey==='string'&&/^[A-Za-z0-9:_-]{1,100}$/.test(body.airportKey)&&typeof body.providerKey==='string'&&/^[A-Za-z0-9:_-]{1,100}$/.test(body.providerKey)&&typeof body.startUtc==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?Z$/.test(body.startUtc)&&Number.isFinite(Date.parse(body.startUtc))&&Number.isSafeInteger(body.expectedCostUsd)&&body.expectedCostUsd>0;
 if(body.action==='cabin-quote-status')return Object.keys(body).length===3 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId'].includes(k))&&
  uuid(body.aircraftInventoryId);
 if(body.action==='cabin-prepare-quote')return Object.keys(body).length===6 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId',
    'airportKey','providerKey','requestId'].includes(k)) &&
  uuid(body.aircraftInventoryId)&&uuid(body.requestId)&&
  typeof body.airportKey==='string'&&/^[A-Za-z0-9:_-]{2,100}$/u.test(body.airportKey)&&
  typeof body.providerKey==='string'&&/^[a-z0-9-]{2,100}$/u.test(body.providerKey);
 if(body.action==='storage-book-confirm'){
  const {requestId,expectedCostUsd,...preview}=body;
  return uuid(requestId)&&typeof expectedCostUsd==='string'&&/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}$/u.test(expectedCostUsd)&&Number(expectedCostUsd)>0&&validateFleetAcquisitionRequest({...preview,action:'storage-cost-preview'});
 }
 if(body.action==='storage-book-cancel')return Object.keys(body).length===4&&Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId','requestId'].includes(k))&&uuid(body.aircraftInventoryId)&&uuid(body.requestId);
 if(['storage-destinations','storage-cost-preview'].includes(body.action)){
  const quote=body.action==='storage-cost-preview';
  return Object.keys(body).length===(quote?6:5)&&Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId','purpose',...(quote?['destinationAirportKey','departureUtc']:['search'])].includes(k))&&
   uuid(body.aircraftInventoryId)&&['storage_inbound','storage_reactivation'].includes(body.purpose)&&
   (quote?typeof body.destinationAirportKey==='string'&&/^[A-Za-z0-9:_-]{1,100}$/u.test(body.destinationAirportKey)&&typeof body.departureUtc==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(body.departureUtc)&&Number.isFinite(Date.parse(body.departureUtc))&&new Date(body.departureUtc).toISOString()===body.departureUtc.replace('Z','.000Z'):
    typeof body.search==='string'&&body.search.length<=80&&!/[\u0000-\u001f\u007f]/u.test(body.search));
 }
 if(body.action==='storage-overview')return Object.keys(body).length===3 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId'].includes(k)) && uuid(body.aircraftInventoryId);
 if(body.action==='maintenance-preview')return Object.keys(body).length===3 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId'].includes(k)) &&
  uuid(body.aircraftInventoryId);
 if(body.action==='check-delivery')return Object.keys(body).length===3 &&
  Object.keys(body).every(k=>['action','airlineId','orderId'].includes(k)) && uuid(body.orderId);
 if(body.action==='update-nickname')return Object.keys(body).length===4 &&
  Object.keys(body).every(k=>['action','airlineId','aircraftInventoryId','nickname'].includes(k)) &&
  uuid(body.aircraftInventoryId) && typeof body.nickname==='string' &&
  body.nickname.trim().length<=40 && !/[\u0000-\u001F\u007F]/u.test(body.nickname);
 if(body.action==='acquire-bulk')return Object.keys(body).length===5 &&
  Object.keys(body).every(k=>['action','airlineId','offerId','requestId','quantity'].includes(k)) &&
  uuid(body.offerId)&&uuid(body.requestId)&&Number.isInteger(body.quantity)&&body.quantity>=1&&body.quantity<=10;
 if(body.action==='acquire-auto')return Object.keys(body).length===4 &&
  Object.keys(body).every(k=>['action','airlineId','offerId','requestId'].includes(k)) &&
  uuid(body.offerId)&&uuid(body.requestId);
 if(body.action==='acquire')return Object.keys(body).length===5 &&
  Object.keys(body).every(k=>['action','airlineId','offerId','registration','requestId'].includes(k)) &&
  uuid(body.offerId)&&uuid(body.requestId)&&typeof body.registration==='string' &&
  REGISTRATION.test(body.registration.trim().toUpperCase());
 return false;
}
export const FLEET_SQL=Object.freeze({
 acquireBulk:"SELECT airlinerra_game.order_new_factory_aircraft_bulk_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::integer) AS result",
 acquireAuto:"SELECT airlinerra_game.order_new_factory_aircraft_auto_v3($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
 storageBookConfirm:"SELECT airlinerra_game.confirm_player_automatic_storage_booking_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::timestamptz,$7::numeric,$8::uuid) AS result",
 storageBookCancel:"SELECT airlinerra_game.cancel_owned_aircraft_storage_booking_v1($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS result",
 storageDestinations:"SELECT airlinerra_game.owned_aircraft_storage_destinations_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result",
 storageCostPreview:"SELECT airlinerra_game.owned_aircraft_storage_automatic_booking_preview_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::timestamptz) AS result",
 storageOverview:"SELECT airlinerra_game.owned_aircraft_storage_player_overview_v1($1::uuid,$2::uuid,$3::uuid) AS result",
 owner:"SELECT a.id,a.cash_usd::text AS \"cashUsd\" FROM airlinerra_game.airlines a "+
  "JOIN airlinerra_game.world_memberships w ON w.world_id=a.world_id AND w.player_id=a.owner_player_id "+
  "WHERE a.id=$1::uuid AND a.owner_player_id=$2::uuid AND a.world_id=1 AND w.state='active'",
 offers:"SELECT (SELECT to_jsonb(cp) FROM airlinerra_game.section9_flight_crew_model_policy_v1 cp WHERE cp.configuration_id=o.configuration_id) AS \"crewPolicy\", o.offer_id::text AS \"offerId\",o.configuration_id::int AS \"configurationId\", "+
  "o.transaction_type AS \"transactionType\",o.offer_status AS \"offerStatus\", "+
  "c.configuration_review_status AS \"configurationReviewStatus\", "+
  "o.upfront_price_usd::text AS \"upfrontPriceUsd\", "+
  "o.recurring_monthly_usd::text AS \"recurringMonthlyUsd\",o.contract_months AS \"contractMonths\", "+
  "o.delivery_days AS \"deliveryDays\",c.manufacturer_name AS manufacturer,c.model_name AS model, "+
  "c.family_name AS family,c.configuration_code AS configuration, "+
  "c.use_type AS \"useType\",c.reference_passenger_capacity AS \"referenceSeats\", "+
  "stock.stocked_units AS \"stockUnits\",stock.stock_delivery_days AS \"stockDeliveryDays\", "+
  "cap.aircraft_per_day AS \"manufacturerDailyCapacity\", "+
  "CASE WHEN stock.stocked_units>0 THEN 'stock' ELSE 'factory_queue' END AS \"deliverySource\", "+
  "CASE WHEN stock.stocked_units>0 THEN clock_timestamp()+make_interval(days=>stock.stock_delivery_days) "+
  "ELSE ((greatest(coalesce(cap.next_factory_day,current_date+14),current_date+14)+ "+
  "CASE WHEN cap.next_factory_day>=current_date+14 AND cap.scheduled_on_next_day>=cap.aircraft_per_day "+
  "THEN 1 ELSE 0 END)::timestamp AT TIME ZONE 'UTC')+interval '1 day' "+
  "END AS \"estimatedDeliveryUtc\", "+
  "r.reference_price_usd::text AS \"referencePriceUsd\", "+
  "r.reference_year AS \"referencePriceYear\",r.evidence_kind AS \"priceEvidence\" "+
  "FROM airlinerra_game.aircraft_acquisition_offers_v1 o "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=o.configuration_id "+
  "LEFT JOIN airlinerra_game.factory_model_stock_v1 stock "+
  "ON stock.world_id=1 AND stock.configuration_id=o.configuration_id "+
  "LEFT JOIN airlinerra_game.factory_manufacturer_capacity_v1 cap "+
  "ON cap.world_id=1 AND cap.manufacturer_name=c.manufacturer_name "+
  "LEFT JOIN airlinerra_game.aircraft_model_reference_prices_v1 r "+
  "ON r.configuration_id=o.configuration_id "+
  "WHERE o.world_id=1 AND o.offer_status IN('published','draft') "+
  "AND o.pricing_basis='AIRLINERRA_NEW_FACTORY_GAME_ESTIMATE_V2' "+
  "AND c.production_status='in_production' "+
  "AND c.production_start_year<=extract(year from now()) "+
  "AND (c.production_end_year IS NULL OR c.production_end_year>=extract(year from now())) "+
  "AND c.model_catalog_status='service_verified' AND c.civilian_service_status='active' "+
  "AND NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 x WHERE x.configuration_id=o.configuration_id) "+
  "ORDER BY c.manufacturer_name,c.model_name,o.transaction_type,o.offer_id LIMIT 150",
 marketState:"SELECT m.release_state AS \"releaseState\",m.lease_enabled AS \"leaseEnabled\", "+
  "w.state AS \"worldState\", "+
  "(m.release_state='live' AND w.state='active' AND "+
  "w.opens_at IS NOT NULL AND w.opens_at<=clock_timestamp()) AS \"marketOpen\", "+
  "clock_timestamp() AS \"serverNowUtc\" "+
  "FROM airlinerra_game.aircraft_market_control_v1 m "+
  "JOIN public.airlinerra_game_worlds w ON w.id=m.world_id WHERE m.world_id=1",
 usedLots:"SELECT (SELECT to_jsonb(cp) FROM airlinerra_game.section9_flight_crew_model_policy_v1 cp WHERE cp.configuration_id=l.configuration_id) AS \"crewPolicy\", l.listing_id::text AS \"listingId\", "+
  "l.configuration_id::int AS \"configurationId\", "+
  "l.offering_type AS \"offeringType\",l.manufacture_year AS \"manufactureYear\", "+
  "l.condition_pct::text AS \"conditionPct\", "+
  "l.next_c_check_in_hours::text AS \"nextCCheckInHours\", "+
  "l.provisional_new_value_usd::text AS \"provisionalNewValueUsd\", "+
  "l.opening_bid_usd::text AS \"openingBidUsd\", "+
  "l.min_bid_increment_usd::text AS \"minIncrementUsd\", "+
  "l.highest_bid_usd::text AS \"highestBidUsd\", "+
  "l.fixed_lease_deposit_usd::text AS \"leaseDepositUsd\", "+
  "l.lease_months AS \"leaseMonths\", "+
  "l.status,l.bid_count AS \"bidCount\", "+
  "l.close_after_utc AS \"closeAfterUtc\", "+
  "(l.highest_bid_airline_id=$1::uuid) AS \"myHighestBid\", "+
  "c.manufacturer_name AS manufacturer,c.model_name AS model, "+
  "c.family_name AS family,c.configuration_code AS configuration,c.use_type AS \"useType\", "+
  "to_jsonb(l)->>'origin_airport_key' AS \"originAirportKey\", "+
  "(SELECT a.airport_code FROM airlinerra_game.approved_game_airports a WHERE a.world_id=l.world_id AND a.airport_key=to_jsonb(l)->>'origin_airport_key' LIMIT 1) AS \"originAirportCode\", "+
  "((l.offering_type='purchase' OR (l.offering_type='lease' AND EXISTS(SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 m WHERE m.world_id=l.world_id AND m.lease_enabled) AND l.lease_months BETWEEN 1 AND 240 AND l.fixed_lease_deposit_usd>=100)) AND l.source_inventory_id IS NULL AND l.source_kind='fictional_game_generated_used_airframe' "+
  "AND (l.cabin_snapshot IS NULL OR (l.cabin_origin='model_default' AND jsonb_typeof(l.cabin_snapshot)='object')) AND to_jsonb(l)->>'origin_airport_key' IS NOT NULL AND c.model_catalog_status='service_verified' "+
  "AND c.civilian_service_status='active' AND c.configuration_review_status='verified' "+
  "AND NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 gg WHERE gg.configuration_id=l.configuration_id)) AS \"bidEligible\", "+
  "seller.display_name AS \"sellerName\",seller.is_fictional AS \"sellerFictional\", "+
  "r.reference_price_usd::text AS \"referencePriceUsd\", "+
  "r.reference_year AS \"referencePriceYear\",r.evidence_kind AS \"priceEvidence\", "+
  "c.production_start_year AS \"productionStartYear\", "+
  "c.production_end_year AS \"productionEndYear\", "+
  "l.price_basis AS \"pricingBasis\", "+
  "l.cabin_snapshot AS \"cabinSnapshot\",l.cabin_origin AS \"cabinOrigin\" "+
  "FROM airlinerra_game.used_aircraft_auction_lots_v1 l "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c "+
  "ON c.configuration_id=l.configuration_id "+
  "JOIN airlinerra_game.aircraft_market_sellers_v1 seller ON seller.seller_id=l.seller_id "+
  "LEFT JOIN airlinerra_game.aircraft_model_reference_prices_v1 r ON r.configuration_id=l.configuration_id "+
  "WHERE l.world_id=1 AND l.status IN('available','bidding') "+
  "AND ($2::text='all' OR l.offering_type=$2::text) "+
  "AND ($3::text='' OR position(lower($3::text) in lower("+
  "c.manufacturer_name||' '||c.model_name||' '||coalesce(c.family_name,'')||' '||seller.display_name))>0) "+
  "AND ($5::text='' OR c.manufacturer_name=$5::text) "+
  "AND ($6::text='' OR c.family_name=$6::text) "+
  "AND ($7::text='' OR c.model_name=$7::text) "+
  "AND ($8::text='' OR c.configuration_code=$8::text) "+
  "ORDER BY CASE WHEN l.status='bidding' THEN 0 ELSE 1 END, "+
  "CASE WHEN l.status='bidding' THEN l.close_after_utc END NULLS LAST,"+
  "c.manufacturer_name,c.model_name,l.opening_bid_usd,l.listing_id "+
  "LIMIT 30 OFFSET ($4::integer*30)",
 usedDetail:"SELECT (SELECT to_jsonb(cp) FROM airlinerra_game.section9_flight_crew_model_policy_v1 cp WHERE cp.configuration_id=l.configuration_id) AS \"crewPolicy\", l.listing_id::text AS \"listingId\", "+
  "l.configuration_id::int AS \"configurationId\", "+
  "l.offering_type AS \"offeringType\",l.manufacture_year AS \"manufactureYear\", "+
  "l.condition_pct::text AS \"conditionPct\",l.source_kind AS \"sourceKind\", "+
  "l.next_c_check_in_hours::text AS \"nextCCheckInHours\", "+
  "l.provisional_new_value_usd::text AS \"provisionalNewValueUsd\", "+
  "l.opening_bid_usd::text AS \"openingBidUsd\", "+
  "l.min_bid_increment_usd::text AS \"minIncrementUsd\", "+
  "l.highest_bid_usd::text AS \"highestBidUsd\", "+
  "l.fixed_lease_deposit_usd::text AS \"leaseDepositUsd\", "+
  "l.lease_months AS \"leaseMonths\",l.status,l.bid_count AS \"bidCount\", "+
  "l.close_after_utc AS \"closeAfterUtc\", "+
  "(l.highest_bid_airline_id=$1::uuid) AS \"myHighestBid\", "+
  "l.price_basis AS \"pricingBasis\",l.cabin_snapshot AS \"cabinSnapshot\", "+
  "l.cabin_origin AS \"cabinOrigin\", "+
  "c.manufacturer_name AS manufacturer,c.family_name AS family,c.model_name AS model, "+
  "c.configuration_code AS configuration,c.use_type AS \"useType\", "+
  "c.civilian_service_status AS \"serviceStatus\", "+
  "c.production_start_year AS \"productionStartYear\", "+
  "c.production_end_year AS \"productionEndYear\", "+
  "c.technical_review_status AS \"technicalReviewStatus\", "+
  "c.reference_passenger_capacity AS \"referenceSeats\", "+
  "c.maximum_passenger_seats AS \"maxSeats\", "+
  "c.maximum_cargo_payload_kg::text AS \"cargoKg\", "+
  "c.range_km::text AS \"rangeKm\",c.cruise_speed_kmh::text AS \"cruiseSpeedKmh\", "+
  "c.takeoff_runway_m::text AS \"takeoffRunwayM\", "+
  "c.landing_runway_m::text AS \"landingRunwayM\", "+
  "c.mtow_kg::text AS \"mtowKg\",c.mlw_kg::text AS \"mlwKg\", "+
  "c.wingspan_m::text AS \"wingspanM\", "+
  "c.length_m::text AS \"lengthM\",c.height_m::text AS \"heightM\", "+
  "c.engine_option AS \"engineOption\", "+
  "coalesce(t.maximum_fuel_capacity_kg,t.manufacturer_usable_fuel_mass_kg,"+
  "t.gameplay_placeholder_fuel_capacity_kg)::text AS \"fuelTankKg\", "+
  "p.simultaneous_passenger_seats AS \"serviceSeats\", "+
  "p.simultaneous_freight_kg::text AS \"serviceFreightKg\", "+
  "p.belly_hold_reference_kg::text AS \"bellyHoldReferenceKg\", "+
  "p.belly_hold_reference_type AS \"bellyHoldReferenceType\", "+
  "to_jsonb(l)->>'origin_airport_key' AS \"originAirportKey\", "+
  "(SELECT a.airport_code FROM airlinerra_game.approved_game_airports a WHERE a.world_id=l.world_id AND a.airport_key=to_jsonb(l)->>'origin_airport_key' LIMIT 1) AS \"originAirportCode\", "+
  "((l.offering_type='purchase' OR (l.offering_type='lease' AND EXISTS(SELECT 1 FROM airlinerra_game.aircraft_market_control_v1 m WHERE m.world_id=l.world_id AND m.lease_enabled) AND l.lease_months BETWEEN 1 AND 240 AND l.fixed_lease_deposit_usd>=100)) AND l.source_inventory_id IS NULL AND l.source_kind='fictional_game_generated_used_airframe' "+
  "AND (l.cabin_snapshot IS NULL OR (l.cabin_origin='model_default' AND jsonb_typeof(l.cabin_snapshot)='object')) AND to_jsonb(l)->>'origin_airport_key' IS NOT NULL AND c.model_catalog_status='service_verified' "+
  "AND c.civilian_service_status='active' AND c.configuration_review_status='verified' "+
  "AND NOT EXISTS(SELECT 1 FROM airlinerra.aircraft_expansion_group3 gg WHERE gg.configuration_id=l.configuration_id)) AS \"bidEligible\", "+
  "seller.display_name AS \"sellerName\",seller.is_fictional AS \"sellerFictional\", "+
  "r.reference_price_usd::text AS \"referencePriceUsd\", "+
  "r.reference_year AS \"referencePriceYear\",r.evidence_kind AS \"priceEvidence\", "+
  "g.economy_columns AS \"economyColumns\", "+
  "g.premium_columns AS \"premiumColumns\", "+
  "g.business_columns AS \"businessColumns\", "+
  "g.first_columns AS \"firstColumns\", "+
  "g.review_status AS \"rowReviewStatus\", "+
  "s.reference_seat_units::text AS \"referenceUnits\", "+
  "media.storage_object_path AS \"imagePath\" "+
  "FROM airlinerra_game.used_aircraft_auction_lots_v1 l "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=l.configuration_id "+
  "JOIN airlinerra_game.aircraft_market_sellers_v1 seller ON seller.seller_id=l.seller_id "+
  "LEFT JOIN airlinerra.aircraft_technical_specs t ON t.id=c.selected_technical_spec_id "+
  "LEFT JOIN airlinerra.aircraft_service_payload_game_v1 p ON p.configuration_id=c.configuration_id "+
  "LEFT JOIN airlinerra_game.cabin_model_row_geometry_v1 g ON g.configuration_id=c.configuration_id "+
  "LEFT JOIN airlinerra_game.cabin_model_standard_v1 s ON s.configuration_id=c.configuration_id "+
  "LEFT JOIN airlinerra_game.aircraft_model_reference_prices_v1 r ON r.configuration_id=c.configuration_id "+
  "LEFT JOIN LATERAL (SELECT m.storage_object_path "+
  "FROM airlinerra.aircraft_configuration_media m "+
  "WHERE m.configuration_id=c.configuration_id AND m.is_approved=true "+
  "ORDER BY CASE WHEN m.image_role='hero' THEN 0 ELSE 1 END,m.storage_object_path LIMIT 1) media ON true "+
  "WHERE l.world_id=1 AND l.listing_id=$2::uuid "+
  "AND l.status IN('available','bidding') LIMIT 1",
 usedCount:"SELECT count(*)::int AS total "+
  "FROM airlinerra_game.used_aircraft_auction_lots_v1 l "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c "+
  "ON c.configuration_id=l.configuration_id "+  "JOIN airlinerra_game.aircraft_market_sellers_v1 seller ON seller.seller_id=l.seller_id "+

  "WHERE l.world_id=1 AND l.status IN('available','bidding') "+
  "AND ($1::text='all' OR l.offering_type=$1::text) "+
  "AND ($2::text='' OR position(lower($2::text) in lower("+
  "c.manufacturer_name||' '||c.model_name||' '||coalesce(c.family_name,'')||' '||seller.display_name))>0) "+
  "AND ($3::text='' OR c.manufacturer_name=$3::text) "+
  "AND ($4::text='' OR c.family_name=$4::text) "+
  "AND ($5::text='' OR c.model_name=$5::text) "+
  "AND ($6::text='' OR c.configuration_code=$6::text)",
 usedCatalog:"SELECT DISTINCT c.configuration_id::int AS \"configurationId\", "+
  "c.manufacturer_name AS manufacturer,c.family_name AS family, "+
  "c.model_name AS model,c.configuration_code AS configuration,c.use_type AS \"useType\" "+
  "FROM airlinerra_game.used_aircraft_auction_lots_v1 l "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=l.configuration_id "+
  "WHERE l.world_id=1 AND l.status IN('available','bidding') "+
  "ORDER BY manufacturer,family,model,configuration,\"configurationId\"",
 usedBid:"SELECT airlinerra_game.place_used_aircraft_bid_v1("+
  "$1::uuid,$2::uuid,$3::uuid,$4::numeric,$5::text,$6::uuid) AS result",
 fleet:"SELECT i.id::text AS id,i.configuration_id::int AS \"configurationId\", "+
  "i.registration,i.nickname,i.ownership_type AS \"ownershipType\",i.fleet_status AS \"fleetStatus\", "+
  "airlinerra_game.cabin_condition_summary_v1(i.airline_id,i.id)->>'conditionPct' AS \"cabinConditionPct\", "+
  "airlinerra_game.cabin_condition_summary_v1(i.airline_id,i.id)->>'configurationLabel' AS \"cabinConfigurationLabel\", "+
  "c.manufacturer_name AS manufacturer,c.model_name AS model,c.family_name AS family, "+
  "c.configuration_code AS configuration,c.use_type AS \"useType\", "+
  "c.reference_passenger_capacity AS \"referenceSeats\",c.maximum_cargo_payload_kg::text AS \"cargoKg\", "+
  "p.location_status AS \"locationStatus\",p.airport_key AS \"locationAirportKey\", "+
  "ap.airport_name AS \"locationAirportName\",ap.airport_code AS \"locationAirportCode\", "+
  "p.current_flight_occurrence_id AS \"currentFlightOccurrenceId\", "+
  "o.order_id::text AS \"orderId\",o.order_status AS \"deliveryStatus\",o.delivery_due_at AS \"deliveryDueAt\", "+
  "o.delivery_home_airport_key AS \"deliveryAirportKey\",o.transaction_type AS \"acquisitionType\", "+
  "o.paid_upfront_usd::text AS \"paidUpfrontUsd\", "+
  "o.recurring_monthly_usd::text AS \"recurringMonthlyUsd\", "+
  "o.contract_months AS \"contractMonths\",o.created_at AS \"acquisitionDate\", "+
  "i.created_at AS \"fleetAddedAt\", "+
  "c.production_start_year AS \"modelProductionStartYear\", "+
  "c.production_end_year AS \"modelProductionEndYear\", "+
  "c.technical_review_status AS \"technicalReviewStatus\", "+
  "c.engine_option AS \"engineOption\",c.crew_required AS \"referenceCrewRequired\", "+
  "c.range_km::text AS \"rangeKm\",c.cruise_speed_kmh::text AS \"cruiseSpeedKmh\", "+
  "c.fuel_burn_full_kg_per_hour::text AS \"cruiseFuelKgPerHour\", "+
  "fuelplans.empty_kg_per_100km::text AS \"emptyFuelKgPer100Km\", "+
  "fuelplans.half_kg_per_100km::text AS \"halfFuelKgPer100Km\", "+
  "fuelplans.full_kg_per_100km::text AS \"fullFuelKgPer100Km\", "+
  "fuelplans.rate_evidence AS \"fuelRateStatus\", "+
  "fuelplans.confidence_class AS \"fuelConfidenceClass\", "+
  "fuelplans.reference_peer_model AS \"fuelPeerModel\", "+
  "fuelplans.reference_peer_configuration_id::text AS \"fuelPeerConfigurationId\", "+
  "fuelplans.fuel_type_status AS \"fuelTypeStatus\", "+
  "fueltype.fuel_family AS \"fuelFamily\", "+
  "fueltype.fuel_evidence_class AS \"fuelFamilyEvidence\", "+
  "fueltype.evidence_source_url AS \"fuelFamilySourceUrl\", "+
  "fueltype.verified_aircraft_fuel_grade AS \"verifiedFuelGrade\", "+
  "fueltype.inferred_without_installed_engine AS \"fuelModelWithoutEngine\", "+
  "fueltype.research_fuel_family AS \"historicalModelFuelFamily\", "+
  "fuelcap.fuel_tank_capacity_kg::text AS \"fuelTankCapacityKg\", "+
  "fuelcap.capacity_source_quality AS \"fuelTankEvidence\", "+
  "c.mtow_kg::text AS \"mtowKg\",c.mlw_kg::text AS \"mlwKg\", "+
  "c.wingspan_m::text AS \"wingspanM\",c.length_m::text AS \"lengthM\", "+
  "c.height_m::text AS \"heightM\",c.takeoff_runway_m::text AS \"takeoffRunwayM\", "+
  "c.landing_runway_m::text AS \"landingRunwayM\", "+
  "media.storage_bucket_id AS \"catalogImageBucket\", "+
  "media.storage_object_path AS \"catalogImagePath\" "+
  "FROM airlinerra_game.airline_aircraft_inventory i "+
  "LEFT JOIN airlinerra_game.aircraft_acquisition_orders_v1 o "+
  "ON o.aircraft_inventory_id=i.id AND o.airline_id=i.airline_id "+
  "LEFT JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.aircraft_fuel_planning_profiles_v1 fuelplans "+
  "ON fuelplans.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.aircraft_game_fuel_family_v1 fueltype "+
  "ON fueltype.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra.aircraft_catalog_fuel_capacity_game_v1 fuelcap "+
  "ON fuelcap.configuration_id=i.configuration_id "+
  "LEFT JOIN LATERAL (SELECT m.storage_bucket_id,m.storage_object_path "+
  "FROM airlinerra.aircraft_configuration_media m "+
  "WHERE m.configuration_id=i.configuration_id AND m.is_approved=true "+
  "ORDER BY CASE WHEN m.image_role='hero' THEN 0 ELSE 1 END,m.storage_object_path LIMIT 1) media ON true "+
  "LEFT JOIN airlinerra_game.section9_aircraft_current_position_v1 p "+
  "ON p.aircraft_inventory_id=i.id AND p.airline_id=i.airline_id "+
  "LEFT JOIN airlinerra_game.approved_game_airports ap "+
  "ON ap.world_id=p.world_id AND ap.airport_key=p.airport_key "+
  "WHERE i.airline_id=$1::uuid ORDER BY i.created_at DESC,i.id LIMIT 250",
 maintenance:"SELECT v.check_code AS \"checkCode\",v.display_name AS label, "+
  "v.downtime_hours AS \"durationHours\",v.airport_scope AS \"airportScope\", "+
  "p.calendar_interval_hours AS \"calendarIntervalHours\", "+
  "p.calendar_interval_months AS \"calendarIntervalMonths\", "+
  "p.flight_hour_interval::text AS \"flightHourInterval\", "+
  "v.group_id AS \"groupId\",v.group_name AS \"groupName\", "+
  "v.manufacture_year AS \"manufactureYear\",v.condition_pct::text AS \"conditionPct\", "+
  "v.verified_tracking_started_utc AS \"verifiedTrackingStartedUtc\", "+
  "v.tracked_flight_hours::text AS \"trackedFlightHours\", "+
  "v.tracked_flight_cycles::text AS \"trackedFlightCycles\", "+
  "v.last_completed_utc AS \"lastCompletedUtc\", "+
  "v.last_completed_at_flight_hours::text AS \"lastCompletedFlightHours\", "+
  "v.base_estimate_usd::text AS \"baseEstimateUsd\", "+
  "v.cost_evidence AS \"costEvidence\" "+
  "FROM airlinerra_game.aircraft_maintenance_check_overview_v1 v "+
  "JOIN airlinerra_game.maintenance_check_policy_v1 p ON p.check_code=v.check_code "+
  "WHERE v.airline_id=$1::uuid AND v.aircraft_inventory_id=$2::uuid "+
  "ORDER BY CASE v.check_code WHEN 'daily' THEN 1 WHEN 'weekly' THEN 2 "+
  "WHEN 'a' THEN 3 WHEN 'b' THEN 4 WHEN 'c' THEN 5 ELSE 6 END",
 maintenanceSites:"SELECT c.check_code AS \"checkCode\",a.airport_key AS \"airportKey\", "+
  "a.airport_code AS \"airportCode\",a.airport_name AS \"airportName\", "+
  "f.provider_name AS provider,f.continent,f.game_cost_multiplier::text AS \"siteMultiplier\" "+
  "FROM airlinerra_game.maintenance_airport_capabilities_v1 c "+
  "JOIN airlinerra_game.maintenance_facility_locations_v1 f "+
  "ON f.world_id=c.world_id AND f.airport_key=c.airport_key AND f.provider_key=c.provider_key "+
  "JOIN airlinerra_game.approved_game_airports a "+
  "ON a.world_id=c.world_id AND a.airport_key=c.airport_key "+
  "WHERE c.approval_status='game_approved' "+
  "AND c.configuration_id=(SELECT i.configuration_id FROM airlinerra_game.airline_aircraft_inventory i "+
  "WHERE i.airline_id=$1::uuid AND i.id=$2::uuid) "+
  "ORDER BY a.airport_code,c.check_code,f.provider_name",
 cabinTypes:"SELECT seat_code AS \"code\",cabin_class AS \"cabinClass\",label, "+
  "seat_pitch_inches::text AS \"pitchInches\", "+
  "seat_width_inches::text AS \"widthInches\", "+
  "equivalent_economy_units::text AS \"spaceUnits\", "+
  "indicative_install_usd AS \"installUsd\", "+
  "real_product_reference AS \"realProduct\",source_url AS \"sourceUrl\", "+
  "geometry_basis AS \"geometryBasis\" "+
  "FROM airlinerra_game.cabin_seat_types_v1 "+
  "ORDER BY CASE cabin_class WHEN 'economy' THEN 1 WHEN 'premium' THEN 2 "+
  "WHEN 'business' THEN 3 ELSE 4 END,equivalent_economy_units,seat_code",
 cabinStandards:"SELECT s.configuration_id::int AS \"configurationId\", "+
  "s.use_type AS \"useType\",s.reference_seat_units::text AS \"referenceUnits\", "+
  "s.standard_economy_seats AS \"economy\", "+
  "f.economy AS \"factoryEconomy\",f.premium AS \"factoryPremium\", "+
  "f.business AS \"factoryBusiness\",f.first AS \"factoryFirst\", "+
  "f.economy_type AS \"factoryEconomyType\", "+
  "f.premium_type AS \"factoryPremiumType\", "+
  "f.business_type AS \"factoryBusinessType\", "+
  "f.first_type AS \"factoryFirstType\", "+
  "f.extra_legroom_cm::text AS \"factoryExtraLegroomCm\", "+
  "f.profile_tier AS \"factoryProfileTier\",f.space_used_pct::text AS \"factorySpacePct\" "+
  "FROM airlinerra_game.cabin_model_standard_v1 s "+
  "LEFT JOIN airlinerra_game.cabin_model_factory_layout_v2 f "+
  "ON f.configuration_id=s.configuration_id "+
  "ORDER BY s.configuration_id LIMIT 400",
 cabinGeometry:"SELECT configuration_id::int AS \"configurationId\", "+
  "to_jsonb(economy_columns) AS \"economyColumns\", "+
  "to_jsonb(premium_columns) AS \"premiumColumns\", "+
  "to_jsonb(business_columns) AS \"businessColumns\", "+
  "to_jsonb(first_columns) AS \"firstColumns\", "+
  "review_status AS \"reviewStatus\",source_url AS \"sourceUrl\", "+
  "manually_verified AS \"manuallyVerified\" "+
  "FROM airlinerra_game.cabin_model_row_geometry_v1 "+
  "ORDER BY configuration_id LIMIT 400",
 cabinAircraft:"SELECT i.id::text AS \"aircraftInventoryId\",i.configuration_id::int AS \"configurationId\", "+
  "i.registration,i.ownership_type AS \"ownershipType\",i.fleet_status AS \"fleetStatus\", "+
  "c.manufacturer_name AS manufacturer,c.family_name AS family,c.model_name AS model, "+
  "c.use_type AS \"useType\",s.reference_seat_units::text AS \"referenceUnits\", "+
  "s.standard_economy_seats AS \"standardEconomy\", "+
  "airlinerra_game.cabin_condition_summary_v1(i.airline_id,i.id)->>'conditionPct' AS \"cabinConditionPct\", "+
  "airlinerra_game.cabin_condition_summary_v1(i.airline_id,i.id)->>'configurationLabel' AS \"cabinConfigurationLabel\", "+
  "installed.installed_economy AS \"installedEconomy\", "+
  "installed.installed_premium AS \"installedPremium\", "+
  "installed.installed_business AS \"installedBusiness\", "+
  "installed.installed_first AS \"installedFirst\", "+
  "installed.installed_source AS \"installedSource\", "+
  "installed.installed_economy_type AS \"installedEconomyType\", "+
  "installed.installed_premium_type AS \"installedPremiumType\", "+
  "installed.installed_business_type AS \"installedBusinessType\", "+
  "installed.installed_first_type AS \"installedFirstType\", "+
  "installed.installed_extra_legroom_cm::text AS \"installedExtraLegroomCm\", "+
  "draft.economy_seats AS \"draftEconomy\",draft.premium_seats AS \"draftPremium\", "+
  "draft.business_seats AS \"draftBusiness\",draft.first_seats AS \"draftFirst\", "+
  "draft.economy_type AS \"draftEconomyType\", "+
  "draft.premium_type AS \"draftPremiumType\", "+
  "draft.business_type AS \"draftBusinessType\", "+
  "draft.first_type AS \"draftFirstType\", "+
  "draft.extra_legroom_cm::text AS \"draftExtraLegroomCm\", "+
  "draft.updated_at AS \"draftUpdatedAt\" "+
  "FROM airlinerra_game.airline_aircraft_inventory i "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=i.configuration_id "+
  "JOIN airlinerra_game.cabin_model_standard_v1 s ON s.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.aircraft_installed_cabins_v1 installed ON installed.aircraft_inventory_id=i.id "+
  "LEFT JOIN airlinerra_game.aircraft_cabin_drafts_v1 draft ON draft.aircraft_inventory_id=i.id "+
  "WHERE i.airline_id=$1::uuid ORDER BY i.registration LIMIT 250",
 cabinDirectory:"SELECT f.continent,a.airport_code AS \"airportCode\",a.airport_key AS \"airportKey\", "+
  "a.airport_name AS \"airportName\",f.provider_key AS \"providerKey\", "+
  "f.provider_name AS provider,f.research_status AS \"researchStatus\", "+
  "f.source_url AS \"sourceUrl\",f.game_cost_multiplier::text AS \"siteMultiplier\" "+
  "FROM airlinerra_game.maintenance_facility_locations_v1 f "+
  "JOIN airlinerra_game.approved_game_airports a "+
  "ON a.world_id=f.world_id AND a.airport_key=f.airport_key "+
  "WHERE f.world_id=1 ORDER BY f.continent,a.airport_code,f.provider_name LIMIT 150",
 cabinRefitSites:"SELECT i.id::text AS \"aircraftInventoryId\",a.airport_code AS \"airportCode\", "+
  "a.airport_name AS \"airportName\",a.airport_key AS \"airportKey\", "+
  "f.provider_name AS provider,f.provider_key AS \"providerKey\",f.continent,f.game_cost_multiplier::text AS \"siteMultiplier\" "+
  "FROM airlinerra_game.airline_aircraft_inventory i "+
  "JOIN airlinerra_game.cabin_refit_facility_types_v1 r ON r.configuration_id=i.configuration_id "+
  "JOIN airlinerra_game.maintenance_facility_locations_v1 f "+
  "ON f.world_id=r.world_id AND f.airport_key=r.airport_key AND f.provider_key=r.provider_key "+
  "JOIN airlinerra_game.approved_game_airports a "+
  "ON a.world_id=r.world_id AND a.airport_key=r.airport_key "+
  "WHERE i.airline_id=$1::uuid AND r.planning_status='game_planning_approved' "+
  "ORDER BY i.registration,a.airport_code LIMIT 500",
 cabinModelDesigns:"SELECT d.design_id::text AS \"designId\",d.configuration_id::int AS \"configurationId\", "+
  "d.name,d.economy_seats AS \"economy\",d.premium_seats AS \"premium\", "+
  "d.business_seats AS \"business\",d.first_seats AS \"first\", "+
  "d.economy_type AS \"economyType\",d.premium_type AS \"premiumType\", "+
  "d.business_type AS \"businessType\",d.first_type AS \"firstType\", "+
  "d.extra_legroom_cm::text AS \"extraLegroomCm\" "+
  "FROM airlinerra_game.airline_cabin_model_designs_v1 d "+
  "WHERE d.airline_id=$1::uuid ORDER BY d.updated_at DESC LIMIT 250",
 cabinModelOwner:"SELECT s.reference_seat_units::text AS \"referenceUnits\", "+
  "c.use_type AS \"useType\", "+
  "to_jsonb(g.economy_columns) AS \"economyColumns\", "+
  "to_jsonb(g.premium_columns) AS \"premiumColumns\", "+
  "to_jsonb(g.business_columns) AS \"businessColumns\", "+
  "to_jsonb(g.first_columns) AS \"firstColumns\" "+
  "FROM airlinerra_game.airline_aircraft_inventory i "+
  "JOIN airlinerra_game.cabin_model_standard_v1 s ON s.configuration_id=i.configuration_id "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.cabin_model_row_geometry_v1 g ON g.configuration_id=i.configuration_id "+
  "WHERE i.airline_id=$1::uuid AND i.configuration_id=$2::bigint LIMIT 1",
 cabinModelSave:"INSERT INTO airlinerra_game.airline_cabin_model_designs_v1 "+
  "(airline_id,configuration_id,name,economy_seats,premium_seats,business_seats,first_seats, "+
  "economy_type,premium_type,business_type,first_type,extra_legroom_cm) "+
  "VALUES($1::uuid,$2::bigint,$3::text,$4::int,$5::int,$6::int,$7::int,$8::text,$9::text,$10::text,$11::text,$12::numeric) "+
  "ON CONFLICT(airline_id,configuration_id,name) DO UPDATE "+
  "SET economy_seats=EXCLUDED.economy_seats,premium_seats=EXCLUDED.premium_seats, "+
  "business_seats=EXCLUDED.business_seats,first_seats=EXCLUDED.first_seats, "+
  "economy_type=EXCLUDED.economy_type,premium_type=EXCLUDED.premium_type, "+
  "business_type=EXCLUDED.business_type,first_type=EXCLUDED.first_type, "+
  "extra_legroom_cm=EXCLUDED.extra_legroom_cm,updated_at=now() "+
  "RETURNING design_id::text AS \"designId\",configuration_id::int AS \"configurationId\",name",
 cabinOwnerAircraft:"SELECT s.reference_seat_units::text AS \"referenceUnits\", "+
  "c.use_type AS \"useType\",i.configuration_id::int AS \"configurationId\", "+
  "COALESCE(installed.installed_economy,0)+COALESCE(installed.installed_premium,0)+ "+
  "COALESCE(installed.installed_business,0)+COALESCE(installed.installed_first,0) "+
  "AS \"installedSeatCount\" "+
  "FROM airlinerra_game.airline_aircraft_inventory i "+
  "JOIN airlinerra_game.cabin_model_standard_v1 s ON s.configuration_id=i.configuration_id "+
  "JOIN airlinerra.aircraft_catalog_configuration_inventory c ON c.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.aircraft_installed_cabins_v1 installed ON installed.aircraft_inventory_id=i.id "+
  "WHERE i.airline_id=$1::uuid AND i.id=$2::uuid",
 cabinSave:"INSERT INTO airlinerra_game.aircraft_cabin_drafts_v1 "+
  "(aircraft_inventory_id,airline_id,economy_seats,premium_seats,business_seats,first_seats, "+
  "economy_type,premium_type,business_type,first_type,extra_legroom_cm) "+
  "VALUES($2::uuid,$1::uuid,$3::int,$4::int,$5::int,$6::int,$7::text,$8::text,$9::text,$10::text,$11::numeric) "+
  "ON CONFLICT(aircraft_inventory_id) DO UPDATE "+
  "SET economy_seats=EXCLUDED.economy_seats,premium_seats=EXCLUDED.premium_seats, "+
  "business_seats=EXCLUDED.business_seats,first_seats=EXCLUDED.first_seats, "+
  "economy_type=EXCLUDED.economy_type,premium_type=EXCLUDED.premium_type, "+
  "business_type=EXCLUDED.business_type,first_type=EXCLUDED.first_type, "+
  "extra_legroom_cm=EXCLUDED.extra_legroom_cm,updated_at=now() "+
  "WHERE airlinerra_game.aircraft_cabin_drafts_v1.airline_id=EXCLUDED.airline_id "+
  "RETURNING aircraft_inventory_id::text AS \"aircraftInventoryId\",updated_at AS \"savedAt\"",
 cabinLatestQuote:"SELECT q.quote_id::text AS \"quoteId\",q.status, "+ 
  "q.airport_key AS \"airportKey\",q.provider_key AS \"providerKey\", "+
  "q.total_usd::text AS \"estimatedTotalUsd\", "+
  "q.equipment_usd::text AS \"equipmentUsd\", "+
  "q.installation_usd::text AS \"removalInstallationUsd\", "+
  "q.estimated_downtime_hours AS \"estimatedDowntimeHours\", "+
  "q.created_at AS \"preparedAt\", "+
  "COALESCE(q.draft_updated_at=d.updated_at,false) AS \"matchesCurrentDraft\", "+
  "COALESCE(r.configuration_id=i.configuration_id AND r.planning_status='game_planning_approved',false) "+
  "AS \"providerStillEligible\", "+
  "COALESCE(p.location_status='grounded' AND p.airport_key=q.airport_key,false) "+
  "AS \"confirmedAtRefitSite\", "+
  "COALESCE(g.authoritative_clock_connected,false) AS \"clockConnected\", "+
  "COALESCE(g.trusted_flight_execution_release='ACTIVATED',false) "+
  "AS \"flightEngineReleased\", "+
  "COALESCE(g.automatic_flight_and_fuel_settlement_enabled,false) "+
  "AS \"financialSystemReleased\" "+
  "FROM airlinerra_game.cabin_refit_prepared_quotes_v1 q "+
  "JOIN airlinerra_game.airline_aircraft_inventory i "+
  "ON i.id=q.aircraft_inventory_id AND i.airline_id=q.airline_id "+
  "LEFT JOIN airlinerra_game.aircraft_cabin_drafts_v1 d "+
  "ON d.aircraft_inventory_id=q.aircraft_inventory_id AND d.airline_id=q.airline_id "+
  "LEFT JOIN airlinerra_game.cabin_refit_facility_types_v1 r "+
  "ON r.world_id=1 AND r.airport_key=q.airport_key AND "+
  "r.provider_key=q.provider_key AND r.configuration_id=i.configuration_id "+
  "LEFT JOIN airlinerra_game.section9_aircraft_current_position_v1 p "+
  "ON p.world_id=1 AND p.aircraft_inventory_id=q.aircraft_inventory_id "+
  "AND p.airline_id=q.airline_id "+
  "LEFT JOIN airlinerra_game.section9_flight_engine_readiness_audit_v1 g "+
  "ON g.world_id=1 "+
  "WHERE q.airline_id=$1::uuid AND q.aircraft_inventory_id=$2::uuid "+
  "ORDER BY q.created_at DESC,q.quote_id DESC LIMIT 1",
 cabinRefitRelease:"SELECT to_regprocedure('airlinerra_game.book_owned_cabin_refit_v1(uuid,uuid,uuid,text,text,text,text,timestamp with time zone,numeric,uuid,boolean)') IS NOT NULL AS enabled,airlinerra_game.section9_verified_world_instant_v1() AS \"gameNowUtc\"",
 cabinRefitAvailability:`WITH target AS (
 SELECT i.id,i.airline_id,i.fleet_status,i.ownership_type,c.use_type
 FROM airlinerra_game.airline_aircraft_inventory i
 JOIN airlinerra_game.airlines a ON a.id=i.airline_id AND a.owner_player_id=$1::uuid AND a.world_id=1
 JOIN airlinerra_game.world_memberships w ON w.player_id=$1::uuid AND w.world_id=1 AND w.state='active'
 JOIN airlinerra_game.cabin_model_standard_v1 c ON c.configuration_id=i.configuration_id
 WHERE i.airline_id=$2::uuid AND i.id=$3::uuid
 ), clock AS (SELECT airlinerra_game.section9_verified_world_instant_v1() AS t),
 details AS (
 SELECT f.*,CASE WHEN f.fleet_status='in_service' AND f.ownership_type='owned' AND f.use_type<>'cargo' AND $4::timestamptz>=clock.t+interval '1 minute' AND $4::timestamptz<=clock.t+interval '7 days'
 THEN airlinerra_game.section9_owned_hourly_maintenance_slot_preflight_v1($1::uuid,$2::uuid,$3::uuid,$4::timestamptz,$4::timestamptz+interval '48 hours') END AS proof,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('flightNumber',s.flight_number) ORDER BY s.flight_number),'[]'::jsonb) FROM airlinerra_game.airline_flight_schedule_drafts_v1 s WHERE s.airline_id=f.airline_id AND s.aircraft_inventory_id=f.id AND s.status='active') AS routes,
 EXISTS(SELECT 1 FROM airlinerra_game.section9_game_maintenance_jobs_v1 j WHERE j.aircraft_inventory_id=f.id AND j.status IN('scheduled','in_progress','payment_required')) OR EXISTS(SELECT 1 FROM airlinerra_game.section9_maintenance_relocation_trips_v1 r WHERE r.aircraft_inventory_id=f.id AND r.status='reserved') OR EXISTS(SELECT 1 FROM airlinerra_game.aircraft_storage_relocation_requests_v1 r WHERE r.aircraft_inventory_id=f.id AND r.status NOT IN('completed','cancelled')) AS other_booking
 FROM target f CROSS JOIN clock
 )
 SELECT jsonb_build_object('airlineId',airline_id,'aircraftInventoryId',id,'startUtc',$4::timestamptz,'endUtc',$4::timestamptz+interval '48 hours','readOnly',true,
 'available',coalesce(proof->>'slotClear'='true',false) AND jsonb_array_length(routes)=0 AND NOT other_booking,
 'status',CASE WHEN fleet_status<>'in_service' OR ownership_type<>'owned' OR use_type='cargo' THEN 'aircraft_not_eligible_for_refit' WHEN proof IS NULL THEN 'invalid_maintenance_start' WHEN proof->>'slotClear' IS DISTINCT FROM 'true' THEN 'maintenance_flight_conflict' WHEN jsonb_array_length(routes)>0 THEN 'active_routes_require_closure' WHEN other_booking THEN 'aircraft_already_booked_for_maintenance' ELSE 'schedule_clear' END,
 'slotEvidence',proof,'activeRoutes',routes,'otherBooking',other_booking) AS result FROM details`,
 cabinRefitBook:"SELECT airlinerra_game.book_owned_cabin_refit_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text,$8::timestamptz,$9::numeric,$10::uuid,$11::boolean) AS result",
 cabinPrepareQuote:"SELECT airlinerra_game.prepare_owned_cabin_refit_quote_v1("+
  "$1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::uuid) AS result",
 delivery:"SELECT airlinerra_game.check_owned_aircraft_delivery_v1($1::uuid,$2::uuid,$3::uuid) AS result",
 nickname:"UPDATE airlinerra_game.airline_aircraft_inventory i "+
  "SET nickname=NULLIF(btrim($3::text),''),updated_at=now() "+
  "WHERE i.id=$2::uuid AND i.airline_id=$1::uuid "+
  "RETURNING i.id::text AS id,i.nickname",
 acquire:"SELECT airlinerra_game.order_new_factory_aircraft_v2("+
  "$1::uuid,$2::uuid,$3::uuid,$4::text,$5::uuid) AS result"
});
// Only the fully installed local World 1 schema has acquisition ferry tables.
// Keep the hosted Edge fleet query unchanged until a separate deployment.
export const LOCAL_ACQUISITION_TRANSFER_SQL=`SELECT i.aircraft_inventory_id::text AS id,i.status,i.origin_airport_key AS "originAirportKey",
 origin.airport_code AS "originAirportCode",i.destination_airport_key AS "destinationAirportKey",
 dest.airport_code AS "destinationAirportCode",i.available_for_transfer_at AS "availableForTransferAt",
 i.quote->>'directOperatingCostUsd' AS "estimatedDirectCostUsd",
 i.quote->>'crewCostUsd' AS "estimatedCrewCostUsd",
 i.order_id::text AS "orderId",to_jsonb(i)->>'hybrid_planning_starts_at' AS "planningStartsAt",
 to_jsonb(i)->>'hybrid_planning_deadline_at' AS "planningDeadlineAt",to_jsonb(i)->>'hybrid_confirmed_at' AS "confirmedAt",
 to_jsonb(i)->'hybrid_review' AS "planningReview",
 CASE WHEN EXISTS(SELECT 1 FROM airlinerra_game.acquisition_ferry_legs_v1 l WHERE l.order_id=i.order_id AND l.status='departed') THEN 'in_transfer' ELSE i.status END AS "transferPhase",

 coalesce((SELECT sum(-e.amount_usd) FROM airlinerra_game.acquisition_ferry_legs_v1 l
 JOIN airlinerra_game.airline_ledger e ON e.id=l.expense_ledger_id AND e.airline_id=i.airline_id AND e.entry_kind='EXPENSE'
 WHERE l.order_id=i.order_id AND l.status IN ('departed','arrived')),0)::text AS "paidDirectCostUsd"
 FROM airlinerra_game.aircraft_acquisition_delivery_intents_v1 i
 LEFT JOIN airlinerra_game.approved_game_airports origin ON origin.world_id=i.world_id AND origin.airport_key=i.origin_airport_key
 LEFT JOIN airlinerra_game.approved_game_airports dest ON dest.world_id=i.world_id AND dest.airport_key=i.destination_airport_key
 WHERE i.world_id=1 AND i.airline_id=$1::uuid`;

export function createFleetAcquisitionHandler({verifyUserToken,database,generalLocal=false}={}){
 if(typeof verifyUserToken!=='function'||typeof database?.connect!=='function')
  throw Error('Protected fleet dependencies required');
 return async function handleFleetAcquisition(request){
  if(!(request instanceof Request))return respond(400,{error:'Invalid request'});
  if(request.method!=='POST')return respond(405,{error:'POST required'});
  // The function is mounted at the fleet-acquisition slug by Supabase.
  // The Edge runtime may internally rewrite Request.url. Do not treat that
  // internal URL as a browser-origin security signal. Like the already-working
  // schedule service, require the pinned external origin and route header.
  // Auth, company ownership and every action are still checked below.
  const url=new URL(request.url);
  if(url.search||url.hash||request.headers.get('origin')!==ORIGIN||
     request.headers.get('x-airlinerra-route')!==FLEET_ACQUISITION_API_ROUTE)
    return respond(403,{error:'Forbidden'});
  if(request.headers.get('content-type')!=='application/json')
    return respond(415,{error:'JSON required'});
  const token=BEARER.exec(request.headers.get('authorization')||'')?.[1];
  if(!token)return respond(401,{error:'Verified session required'});
  let body;
  try{
   const raw=await request.arrayBuffer();
   if(raw.byteLength>1024)return respond(413,{error:'Request too large'});
   body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  }catch{return respond(400,{error:'Invalid JSON request'});}
  if(!validateFleetAcquisitionRequest(body))
    return respond(400,{error:'Invalid aircraft request'});
  const verification=await verifyUserToken(token);
  const playerId=verification?.user?.id;
  if(verification?.error||!uuid(playerId))
    return respond(401,{error:'Verified session required'});
  let client;
  try{
   client=await database.connect();
   if(generalLocal)await assertWorld1LocalDatabase(client);
   if(['crew-capacity','management-responsibilities','management-responsibilities-save'].includes(body.action)){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const params=[playerId,body.airlineId];
    if(body.action==='crew-capacity'){
     const capacity=await readCachedFleetCrewCapacity(client,playerId,body.airlineId);
     if(capacity.status==='capacity_changed_retry')return respond(409,{reason:'CAPACITY_CHANGED_RETRY'});
     return respond(200,capacity);
    }
    let sql='SELECT airlinerra_game.section9_owned_management_responsibilities_v1($1::uuid,$2::uuid) AS result';
    if(body.action==='management-responsibilities-save'){
     sql='SELECT airlinerra_game.section9_save_owned_management_responsibilities_v1($1::uuid,$2::uuid,$3::int,$4::jsonb) AS result';
     params.push(body.version,JSON.stringify(body.policies));
    }
    const r=await client.query(sql,params),value=r.rows?.[0]?.result;
    if(value?.status==='management_version_conflict')return respond(409,{reason:'MANAGEMENT_VERSION_CONFLICT'});
    if(value?.airlineId!==body.airlineId)return respond(503,{error:'Staffing data unavailable'});
    return respond(200,value);
   }
   if(['crew-hire-overview','crew-hire-quote','crew-hire-confirm'].includes(body.action)){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const params=[playerId,body.airlineId];
    let sql='SELECT airlinerra_game.section9_owned_shared_crew_hiring_overview_v1($1::uuid,$2::uuid) AS result';
    if(body.action==='crew-hire-quote'){
     sql='SELECT airlinerra_game.section9_owned_shared_crew_hire_quote_v1($1::uuid,$2::uuid,$3::text,$4::text,$5::int,$6::int,$7::int) AS result';
     params.push(body.baseAirportKey,body.qualificationGroup,body.captains,body.firstOfficers,body.cabinCrew);
    }
    if(body.action==='crew-hire-confirm'){
     sql='SELECT airlinerra_game.section9_confirm_owned_shared_crew_hire_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::int,$7::int,$8::int,$9::numeric) AS result';
     params.push(body.requestId,body.baseAirportKey,body.qualificationGroup,body.captains,body.firstOfficers,body.cabinCrew,body.monthlyLimitUsd);
    }
    const r=await client.query(sql,params),value=r.rows?.[0]?.result;
    if(!value||typeof value.status!=='string')return respond(503,{error:'Crew hiring unavailable'});
    return respond(200,{...value,airlineId:body.airlineId});
   }
   if(['crew-settings','crew-settings-save','crew-notice-ack'].includes(body.action)){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const sql=body.action==='crew-settings'?
     'SELECT airlinerra_game.section9_owned_crew_recruitment_settings_v1($1::uuid,$2::uuid) AS result':
     body.action==='crew-settings-save'?
     'SELECT airlinerra_game.section9_save_owned_crew_recruitment_settings_v1($1::uuid,$2::uuid,$3::text,$4::integer,$5::bigint,$6::integer) AS result':
     'SELECT airlinerra_game.section9_ack_owned_crew_acquisition_notice_v1($1::uuid,$2::uuid,$3::uuid) AS result';
    const params=[playerId,body.airlineId];
    if(body.action==='crew-settings-save')params.push(body.mode,body.reservePercent,body.monthlyBudgetUsd,body.version);
    if(body.action==='crew-notice-ack')params.push(body.aircraftId);
    const r=await client.query(sql,params),value=r.rows?.[0]?.result;
    if(value?.status==='settings_version_conflict')return respond(409,{reason:'CREW_SETTINGS_VERSION_CONFLICT'});
    if(value?.airlineId!==body.airlineId||value?.status!=='crew_recruitment_settings')return respond(503,{error:'Crew settings unavailable'});
    return respond(200,value);
   }
   if(['transfer-destinations','transfer-select','transfer-confirm'].includes(body.action)){
    if(!generalLocal)return respond(403,{error:'LOCAL_HYBRID_TRANSFER_REQUIRED'});
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    if(body.action==='transfer-destinations'){
     const order=await client.query("SELECT 1 FROM airlinerra_game.aircraft_acquisition_orders_v1 WHERE order_id=$1::uuid AND airline_id=$2::uuid AND player_id=$3::uuid",[body.orderId,body.airlineId,playerId]);
     if(order.rowCount!==1)return respond(403,{error:'Aircraft order not owned'});
     const matches=await client.query(`SELECT airport_key AS "airportKey",airport_code AS code,airport_name AS name,country_iso AS country
      FROM airlinerra_game.approved_game_airports WHERE world_id=1
      AND (strpos(lower(coalesce(airport_code,'')),lower($1))>0 OR strpos(lower(coalesce(airport_name,'')),lower($1))>0 OR strpos(lower(coalesce(municipality,'')),lower($1))>0)
      ORDER BY (lower(coalesce(airport_code,''))=lower($1)) DESC,airport_code,airport_key LIMIT 30`,[body.search.trim()]);
     return respond(200,{airports:matches.rows});
    }
    const result=await client.query("SELECT airlinerra_game.hybrid_transfer_action_v1($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS result",[playerId,body.airlineId,body.orderId,body.action==='transfer-select'?'select':'confirm',body.destinationAirportKey]);
    return respond(200,result.rows[0].result);
   }
   if(body.action==='list'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [offers,fleet]=await Promise.all([
     client.query(FLEET_SQL.offers),client.query(FLEET_SQL.fleet,[body.airlineId])
    ]);
    let fleetRows=fleet.rows;let transferNotices=[];
    if(generalLocal){
     const installed=await client.query("SELECT to_regclass('airlinerra_game.aircraft_acquisition_delivery_intents_v1') IS NOT NULL AND to_regclass('airlinerra_game.acquisition_ferry_legs_v1') IS NOT NULL AS ready");
     if(installed.rows?.[0]?.ready===true){
      const transfers=await client.query(LOCAL_ACQUISITION_TRANSFER_SQL,[body.airlineId]);
      const byId=new Map(transfers.rows.map(({id,...transfer})=>[id,transfer]));
      fleetRows=fleetRows.map(row=>byId.has(row.id)?{...row,acquisitionTransfer:byId.get(row.id)}:row);
      if(transfers.rows.some(row=>row.planningStartsAt)){
       const notices=await client.query(`SELECT n.kind,n.reason,n.created_at AS "createdAt",i.aircraft_inventory_id::text AS "aircraftId",
        o.registration,d.airport_code AS "destinationCode"
        FROM airlinerra_game.acquisition_transfer_notices_v1 n
        JOIN airlinerra_game.aircraft_acquisition_delivery_intents_v1 i ON i.order_id=n.order_id
        JOIN airlinerra_game.aircraft_acquisition_orders_v1 o ON o.order_id=n.order_id
        LEFT JOIN airlinerra_game.approved_game_airports d ON d.world_id=i.world_id AND d.airport_key=n.destination_airport_key
        WHERE i.world_id=1 AND i.airline_id=$1::uuid ORDER BY n.created_at DESC,n.order_id,n.event_key LIMIT 50`,[body.airlineId]);
       transferNotices=notices.rows;
      }

     }
    }
    return respond(200,{airlineId:body.airlineId,cashUsd:owner.rows[0].cashUsd,
     offers:offers.rows,fleet:fleetRows,liveFlightActivation:false,
     ...(generalLocal?{transferNotices,generalAcquisitionAvailable:(await client.query(FLEET_SQL.marketState)).rows?.[0]?.marketOpen===true}:{})});
   }
   if(body.action==='list-used'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [state,listed,count,catalog]=await Promise.all([
     client.query(FLEET_SQL.marketState),
     client.query(FLEET_SQL.usedLots,[body.airlineId,body.filterMode,body.search.trim(),body.page,
      body.manufacturer||'',body.family||'',body.model||'',body.configuration||'']),
     client.query(FLEET_SQL.usedCount,[body.filterMode,body.search.trim(),
      body.manufacturer||'',body.family||'',body.model||'',body.configuration||'']),
     client.query(FLEET_SQL.usedCatalog)
    ]);
    const market=state.rows?.[0];
    return respond(200,{airlineId:body.airlineId,page:body.page,
     pageSize:30,total:count.rows?.[0]?.total||0,offers:listed.rows,catalog:catalog.rows,
     marketOpen:market?.marketOpen===true,leaseEnabled:market?.leaseEnabled===true,
     worldState:market?.worldState||'unavailable',
     serverNowUtc:market?.serverNowUtc||null,
     auctionRule:'rolling_15_minutes_after_each_valid_higher_bid',
     noBidsNoExpiry:true});
   }
   if(body.action==='used-detail'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [detail,state]=await Promise.all([
     client.query(FLEET_SQL.usedDetail,[body.airlineId,body.listingId]),
     client.query(FLEET_SQL.marketState)
    ]);
    if(detail.rowCount!==1)return respond(404,{error:'Used aircraft listing no longer available'});
    return respond(200,{airlineId:body.airlineId,offer:detail.rows[0],
     marketOpen:state.rows?.[0]?.marketOpen===true,
     leaseEnabled:state.rows?.[0]?.leaseEnabled===true,
     readOnly:true,serverNowUtc:state.rows?.[0]?.serverNowUtc||null});
   }
   if(body.action==='bid-used'){
    const result=await client.query(FLEET_SQL.usedBid,[
     playerId,body.airlineId,body.listingId,body.bidUsd,
     body.registration.trim().toUpperCase(),body.requestId
    ]);
    if(result.rowCount!==1||!result.rows?.[0]?.result)
     return respond(503,{error:'Auction bid could not be confirmed'});
    return respond(200,result.rows[0].result);
   }
   if(['storage-book-confirm','storage-book-cancel'].includes(body.action)){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const confirm=body.action==='storage-book-confirm';
    const args=[playerId,body.airlineId,body.aircraftInventoryId,...(confirm?[body.purpose,body.destinationAirportKey,body.departureUtc,body.expectedCostUsd,body.requestId]:[body.requestId])];
    const result=await client.query(confirm?FLEET_SQL.storageBookConfirm:FLEET_SQL.storageBookCancel,args);
    const value=result.rows?.[0]?.result;
    if(result.rowCount!==1||typeof value?.status!=='string'||typeof value[confirm?'booked':'cancelled']!=='boolean'||
       ((value.booked===true||value.cancelled===true)&&!uuid(value.requestId))||
       (!confirm&&value.requestId!==body.requestId))
      return respond(503,{error:'Storage booking status unavailable'});
    return respond(200,{...value,airlineId:body.airlineId,aircraftId:body.aircraftInventoryId});
   }
   if(['storage-destinations','storage-cost-preview'].includes(body.action)){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const quote=body.action==='storage-cost-preview';
    const args=[playerId,body.airlineId,body.aircraftInventoryId,body.purpose,...(quote?[body.destinationAirportKey,body.departureUtc]:[body.search])];
    const result=await client.query(quote?FLEET_SQL.storageCostPreview:FLEET_SQL.storageDestinations,args);
    const value=result.rows?.[0]?.result;
    if(result.rowCount!==1||typeof value?.status!=='string'||value.airlineId!==body.airlineId||
       value.aircraftId!==body.aircraftInventoryId||value.purpose!==body.purpose||value.readOnly!==true||value.actionsReleased!==false||
       (quote?(value.bookable!==false||value.destinationAirportKey!==body.destinationAirportKey||Date.parse(value.departureUtc)!==Date.parse(body.departureUtc)):!Array.isArray(value.airports)||value.airports.length>50))
      return respond(503,{error:'Verified storage planning unavailable'});
    return respond(200,value);
   }
   if(body.action==='storage-overview'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const result=await client.query(FLEET_SQL.storageOverview,[playerId,body.airlineId,body.aircraftInventoryId]);
    const value=result.rows?.[0]?.result;
    if(result.rowCount!==1||value?.status!=='storage_overview_verified'||
      value.airlineId!==body.airlineId||value.aircraftId!==body.aircraftInventoryId||
      value.readOnly!==true||value.actionsReleased!==false)
     return respond(503,{error:'Verified storage information unavailable'});
    return respond(200,value);
   }
   if(body.action==='cabin-overview'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [types,aircraft,directory,refitSites,geometry,modelDesigns,standards]=await Promise.all([
     client.query(FLEET_SQL.cabinTypes),
     client.query(FLEET_SQL.cabinAircraft,[body.airlineId]),
     client.query(FLEET_SQL.cabinDirectory),
     client.query(FLEET_SQL.cabinRefitSites,[body.airlineId]),
     client.query(FLEET_SQL.cabinGeometry),
     client.query(FLEET_SQL.cabinModelDesigns,[body.airlineId]),
     client.query(FLEET_SQL.cabinStandards)
    ]);
    let release=null;
    try{release=(await client.query(FLEET_SQL.cabinRefitRelease)).rows?.[0];}catch(error){if(!['55000','42883'].includes(error?.code))throw error;}
    return respond(200,{airlineId:body.airlineId,seatTypes:types.rows,aircraft:aircraft.rows,
     directory:directory.rows,refitSites:refitSites.rows,geometries:geometry.rows,
     modelDesigns:modelDesigns.rows,standards:standards.rows,
     previewOnly:true,installedLayoutsImmutable:true,canActivateRefit:release?.enabled===true,gameNowUtc:release?.gameNowUtc??null});
   }
   if(body.action==='cabin-save-model-design'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const model=await client.query(FLEET_SQL.cabinModelOwner,[body.airlineId,body.configurationId]);
    const reference=model.rows?.[0];
    if(!reference)return respond(404,{error:'Aircraft model not found in this airline'});
    if(reference.useType==='cargo')return respond(409,{reason:'CARGO_MODEL_NO_PASSENGER_CABIN'});
    const choices=[['economy',body.economyType,body.economy],
     ['premium',body.premiumType,body.premium],
     ['business',body.businessType,body.business],
     ['first',body.firstType,body.first]];
    const defs=await client.query(FLEET_SQL.cabinTypes);
    const types=new Map(defs.rows.map(t=>[t.code,t]));
    const capacity=Number(reference.referenceUnits);
    if(!(capacity>0))return respond(503,{reason:'MODEL_CABIN_CAPACITY_UNAVAILABLE'});
    let used=0;
    for(const [group,type,count] of choices){
     const seat=types.get(type);
     if(!seat||seat.cabinClass!==group)
      return respond(400,{reason:'INVALID_CABIN_SEAT_TYPE'});
     const row=reference[group+'Columns'];
     if(!Array.isArray(row)||!row.length||!row.every(n=>Number.isInteger(n)&&n>0))
      return respond(503,{reason:'MODEL_ROW_GEOMETRY_UNAVAILABLE'});
     const seatsPerRow=row.reduce((sum,n)=>sum+n,0);
     if(count%seatsPerRow!==0)
      return respond(409,{reason:'INCOMPLETE_CABIN_ROW',cabinClass:group,seatsPerRow});
     const pitch=Number(seat.pitchInches);
     if(!(pitch>0))return respond(503,{reason:'SEAT_PITCH_REFERENCE_UNAVAILABLE'});
     used+=count*Number(seat.spaceUnits)*
      (1+(body.extraLegroomCm??0)/(pitch*2.54));
    }
    if(used>capacity+1e-8)return respond(409,{
     reason:'CABIN_LAYOUT_EXCEEDS_REFERENCE_SPACE',spaceUsed:Math.round(used*100)/100,
     availableSpace:capacity});
    const stored=await client.query(FLEET_SQL.cabinModelSave,[
     body.airlineId,body.configurationId,body.name,
     body.economy,body.premium,body.business,body.first,
     body.economyType,body.premiumType,body.businessType,body.firstType,
     body.extraLegroomCm??0
    ]);
    if(stored.rowCount!==1)return respond(409,{reason:'MODEL_DESIGN_CANNOT_BE_SAVED'});
    return respond(200,{...stored.rows[0],airlineId:body.airlineId,
     status:'model_design_saved_not_installed',usedSpace:Math.round(used*100)/100,
     availableSpace:capacity,liveSeatsUnchanged:true,cashDebited:false,
     chargedUsd:0,canScheduleRefit:false});
   }
   if(body.action==='cabin-save-draft'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const aircraft=await client.query(FLEET_SQL.cabinOwnerAircraft,[body.airlineId,body.aircraftInventoryId]);
    const airframe=aircraft.rows?.[0];
    if(!airframe)return respond(404,{error:'Aircraft not found in your airline'});
    if(airframe.useType==='cargo')return respond(409,{reason:'CARGO_AIRCRAFT_NO_PASSENGER_CABIN'});
    const choices=[['economy',body.economyType,body.economy],
     ['premium',body.premiumType,body.premium],
     ['business',body.businessType,body.business],
     ['first',body.firstType,body.first]];
    const defs=await client.query(FLEET_SQL.cabinTypes);
    const types=new Map(defs.rows.map(t=>[t.code,t]));
    let used=0,installUsd=0;
    const extraCm=body.extraLegroomCm??0;
    for(const [group,type,count] of choices){
     const seat=types.get(type);
     if(!seat||seat.cabinClass!==group)
      return respond(400,{reason:'INVALID_CABIN_SEAT_TYPE'});
     const pitch=Number(seat.pitchInches);
     if(!Number.isFinite(pitch)||pitch<=0)
      return respond(503,{reason:'SEAT_PITCH_REFERENCE_UNAVAILABLE'});
     used+=count*Number(seat.spaceUnits)*(1+extraCm/(pitch*2.54));
     installUsd+=count*Number(seat.installUsd);
    }
    const capacity=Number(airframe.referenceUnits);
    if(!Number.isFinite(capacity)||capacity<=0||used>capacity+1e-8)
      return respond(409,{reason:'CABIN_LAYOUT_EXCEEDS_REFERENCE_SPACE',spaceUsed:Math.round(used*100)/100,
       availableSpace:capacity});
    const stored=await client.query(FLEET_SQL.cabinSave,[
     body.airlineId,body.aircraftInventoryId,body.economy,body.premium,
     body.business,body.first,body.economyType,body.premiumType,body.businessType,body.firstType,extraCm]);
    if(stored.rowCount!==1)return respond(409,{reason:'CABIN_DRAFT_CANNOT_BE_SAVED'});
    const nextSeatCount=body.economy+body.premium+body.business+body.first;
    const existing=Number(airframe.installedSeatCount||0);
    const laborUsd=5000+nextSeatCount*150+existing*75;
    return respond(200,{...stored.rows[0],airlineId:body.airlineId,
     totalSeats:nextSeatCount,extraLegroomCm:extraCm,
     usedSpace:Math.round(used*100)/100,availableSpace:capacity,
     spacePct:Math.round(used/capacity*1000)/10,
     estimatedSeatEquipmentUsd:Math.round(installUsd),
     estimatedRemovalAndInstallationUsd:Math.round(laborUsd),
     estimatedRefitTotalUsd:Math.round(installUsd+laborUsd),
     quoteOnly:true,chargedUsd:0,
     indicativeDowntimeHours:body.premium+body.business+body.first>0?48:24,
     status:'draft_saved_not_installed',canScheduleRefit:false,
     aircraftLocationUnchanged:true,liveSeatsUnchanged:true,cashDebited:false});
   }
   if(body.action==='cabin-refit-availability'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const result=await client.query(FLEET_SQL.cabinRefitAvailability,[playerId,body.airlineId,body.aircraftInventoryId,body.startUtc]);
    const r=result.rows?.[0]?.result;
    if(result.rowCount===0)return respond(403,{error:'Aircraft not owned by this account'});
    if(result.rowCount!==1||!r||r.readOnly!==true||r.airlineId!==body.airlineId||r.aircraftInventoryId!==body.aircraftInventoryId||Date.parse(r.startUtc)!==Date.parse(body.startUtc)||typeof r.available!=='boolean'||!Array.isArray(r.activeRoutes))return respond(503,{error:'Unverified refit availability'});
    return respond(200,r);
   }
   if(body.action==='cabin-refit-book'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const release=(await client.query(FLEET_SQL.cabinRefitRelease)).rows?.[0];
    if(release?.enabled!==true)return respond(200,{status:'refit_booking_not_released',created:false});
    const result=await client.query(FLEET_SQL.cabinRefitBook,[playerId,body.airlineId,body.aircraftInventoryId,body.layoutSource,body.layoutKey,body.airportKey,body.providerKey,body.startUtc,body.expectedCostUsd,body.requestId,body.confirmHealthyReplacement===true]);
    const r=result.rows?.[0]?.result;
    if(result.rowCount!==1||!r||typeof r.status!=='string'||typeof r.created!=='boolean'||(r.created===true&&(r.status!=='scheduled'||r.airlineId!==body.airlineId||r.aircraftInventoryId!==body.aircraftInventoryId||!uuid(r.jobId)||Date.parse(r.startUtc)!==Date.parse(body.startUtc)||Date.parse(r.endUtc)-Date.parse(r.startUtc)!==48*3600000)))return respond(503,{error:'Unverified refit booking result'});
    return respond(200,r);
   }
   if(body.action==='cabin-quote-status'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const latest=await client.query(FLEET_SQL.cabinLatestQuote,[
     body.airlineId,body.aircraftInventoryId
    ]);
    const q=latest.rows?.[0];
    if(!q)return respond(200,{status:'no_quote',airlineId:body.airlineId,
     aircraftInventoryId:body.aircraftInventoryId,canBookRefit:false});
    const blockers=['REFIT_APPOINTMENTS_NOT_RELEASED','GAME_HOUR_CLOCK_NOT_CONNECTED'];
    if(q.matchesCurrentDraft!==true)blockers.push('SAVED_DESIGN_CHANGED');
    if(q.providerStillEligible!==true)blockers.push('PROVIDER_NOT_TYPE_ELIGIBLE');
    if(q.confirmedAtRefitSite!==true)blockers.push('AIRCRAFT_NOT_CONFIRMED_AT_FACILITY');
    if(q.clockConnected!==true)blockers.push('GAME_DAY_CLOCK_NOT_CONNECTED');
    if(q.flightEngineReleased!==true)blockers.push('FLIGHT_OPERATIONS_NOT_ACTIVATED');
    if(q.financialSystemReleased!==true)blockers.push('FINANCIAL_SETTLEMENT_NOT_ACTIVATED');
    return respond(200,{
     status:q.status,airlineId:body.airlineId,aircraftInventoryId:body.aircraftInventoryId,
     quoteId:q.quoteId,airportKey:q.airportKey,providerKey:q.providerKey,
     estimatedTotalUsd:q.estimatedTotalUsd,equipmentUsd:q.equipmentUsd,
     removalInstallationUsd:q.removalInstallationUsd,
     estimatedDowntimeHours:q.estimatedDowntimeHours,preparedAt:q.preparedAt,
     matchesCurrentDraft:q.matchesCurrentDraft===true,
     blockers,canBookRefit:false,appointmentBooked:false,
     moneyCharged:false,installedSeatsChanged:false
    });
   }
   if(body.action==='cabin-prepare-quote'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const quote=await client.query(FLEET_SQL.cabinPrepareQuote,[
     playerId,body.airlineId,body.aircraftInventoryId,body.airportKey,
     body.providerKey,body.requestId
    ]);
    if(quote.rowCount!==1||!quote.rows?.[0]?.result)
     return respond(503,{error:'Verified cabin refit quote unavailable'});
    return respond(200,quote.rows[0].result);
   }
   if(body.action==='maintenance-preview'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const [checks,sites]=await Promise.all([
     client.query(FLEET_SQL.maintenance,[body.airlineId,body.aircraftInventoryId]),
     client.query(FLEET_SQL.maintenanceSites,[body.airlineId,body.aircraftInventoryId])
    ]);
    if(!checks.rows.length)return respond(404,{error:'No maintenance profile for this owned aircraft'});
    return respond(200,{
     airlineId:body.airlineId,aircraftInventoryId:body.aircraftInventoryId,
     checks:checks.rows,maintenanceSites:sites.rows,
     previewOnly:true,canScheduleMaintenance:false,canBookFerryFlight:false,
     status:'planning_not_activated'
    });
   }
   if(body.action==='check-delivery'){
    const result=await client.query(FLEET_SQL.delivery,[playerId,body.airlineId,body.orderId]);
    if(result.rowCount!==1||!result.rows[0]?.result)
      return respond(503,{error:'Delivery status could not be confirmed'});
    return respond(200,result.rows[0].result);
   }
   if(body.action==='update-nickname'){
    const owner=await client.query(FLEET_SQL.owner,[body.airlineId,playerId]);
    if(owner.rowCount!==1)return respond(403,{error:'Airline not owned by this account'});
    const changed=await client.query(FLEET_SQL.nickname,[
     body.airlineId,body.aircraftInventoryId,body.nickname
    ]);
    if(changed.rowCount!==1)return respond(404,{error:'Aircraft not found in your fleet'});
    return respond(200,changed.rows[0]);
   }
   if(body.action==='acquire-bulk'){
    const result=await client.query(FLEET_SQL.acquireBulk,[playerId,body.airlineId,body.offerId,body.requestId,body.quantity]);
    if(result.rowCount!==1||!result.rows[0]?.result)return respond(503,{error:'Aircraft order was not confirmed'});
    return respond(200,result.rows[0].result);
   }
   if(body.action==='acquire-auto'){
    const result=await client.query(FLEET_SQL.acquireAuto,[playerId,body.airlineId,body.offerId,body.requestId]);
    if(result.rowCount!==1||!result.rows[0]?.result)
     return respond(503,{error:'Aircraft order was not confirmed'});
    return respond(200,result.rows[0].result);
   }
   const registration=body.registration.trim().toUpperCase();
   const result=await client.query(FLEET_SQL.acquire,[
    playerId,body.airlineId,body.offerId,registration,body.requestId
   ]);
   if(result.rowCount!==1||!result.rows[0]?.result)
    return respond(503,{error:'Aircraft order was not confirmed'});
   return respond(200,result.rows[0].result);
  }catch(err){
   const code=typeof err?.code==='string'?err.code:'';
   if(code==='42501'&&err?.message==='PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED')
    return respond(403,{reason:'PRIVATE_FACTORY_PURCHASE_NOT_AUTHORIZED'});
   if(code==='42501')return respond(403,{error:'Airline not owned by verified player'});
   if(code==='22023')return respond(400,{error:'Invalid aircraft registration or request'});
   if(code==='23505')return respond(409,{reason:'AIRCRAFT_REGISTRATION_ALREADY_TAKEN'});
   if(code==='P0001'){
    const allowed=new Set([
     'AIRLINE_WORLD_NOT_ACTIVE_FOR_ACQUISITION',
     'ACQUISITION_IDEMPOTENCY_KEY_REUSED','AIRCRAFT_OFFER_NOT_AVAILABLE',
     'AIRCRAFT_CONFIGURATION_NOT_RELEASED_FOR_PLAYER_MARKET',
     'GROUP3_AIRCRAFT_NOT_RELEASED_FOR_FLEET',
     'AIRCRAFT_REGISTRATION_ALREADY_TAKEN','INSUFFICIENT_AIRLINE_CASH',
     'AIRLINE_WORLD_NOT_ACTIVE_FOR_DELIVERY',
     'AIRCRAFT_MARKET_NOT_OPEN','NEW_AIRCRAFT_MODEL_NOT_ELIGIBLE',
     'AIRCRAFT_LEASE_BILLING_NOT_ACTIVE','USED_AIRCRAFT_OFFER_NOT_AVAILABLE',
     'AUCTION_REQUEST_ID_ALREADY_USED','AUCTION_IDEMPOTENCY_KEY_REUSED',
     'AUCTION_CLOSED_PENDING_SETTLEMENT','ALREADY_HIGHEST_BIDDER',
     'AUCTION_BID_BELOW_REQUIRED_AMOUNT','AUCTION_ESCROW_INCONSISTENT',
     'CABIN_REFIT_NOT_PASSENGER_AIRCRAFT',
     'CABIN_REFIT_PROVIDER_NOT_APPROVED_FOR_MODEL',
     'CABIN_REFIT_SAVE_DESIGN_FIRST','CABIN_REFIT_INVALID_SEAT_SELECTION',
     'CABIN_REFIT_INVALID_SEAT_COUNT','CABIN_REFIT_LAYOUT_EXCEEDS_SPACE',
     'CABIN_REFIT_INSTALLED_LAYOUT_NOT_FOUND',
     'CABIN_REFIT_IDEMPOTENCY_KEY_REUSED'
    ]);
    return respond(409,{reason:allowed.has(err.message)?err.message:'AIRCRAFT_ACQUISITION_UNAVAILABLE'});
   }
   return respond(503,{error:'Fleet service temporarily unavailable'});
  }finally{try{client?.release()}catch{/* no sensitive DB details */}}
 };
}

