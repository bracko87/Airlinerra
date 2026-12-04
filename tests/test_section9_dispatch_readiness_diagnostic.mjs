import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const diagnostic=()=>readFile(new URL('../server/sql/section9_dispatch_readiness_diagnostic.sql',import.meta.url),'utf8');
const telemetry=()=>readFile(new URL('../supabase/migrations/20261202170000_section9_dispatch_blocker_observability.sql',import.meta.url),'utf8');

test('readiness diagnostic is read-only and never invokes production writers',async()=>{
 const sql=await diagnostic();
 const executable=sql.replace(/^--.*$/gm,'');
 assert.match(executable,/BEGIN READ ONLY/);
 assert.match(executable,/ROLLBACK/);
 assert.match(executable,/section9_game_reserve_aware_fuel_quote_v1/);
 assert.match(executable,/insufficient_fuel_including_reserve/);
 assert.match(executable,/aircraft_fuel_custody_not_at_origin/);
 assert.match(executable,/no_custody_or_eligible_airport_fuel_service/);
 assert.match(executable,/candidate_schedule_join_excluded/);
 assert.match(executable,/schedule_version_mismatch/);
 assert.doesNotMatch(executable,/section9_auto_dispatch_due_flight_events_v1|section9_auto_supply_game_only_fuel_v1|section9_cancel_unflown_occurrence_v1|section9_record_signed_operated_flight_movement_v1/);
 assert.match(executable,/supplierCalled',false/);
 assert.match(executable,/ledgerWritten',false/);
});

test('dispatcher telemetry stores flight-scoped blocker codes without secret or passenger payloads',async()=>{
 const sql=await telemetry();
 assert.match(sql,/physical_flight_id text NOT NULL/);
 assert.match(sql,/occurrence_id uuid NOT NULL/);
 assert.match(sql,/blocker_code text NOT NULL/);
 assert.match(sql,/ON CONFLICT\(physical_flight_id,phase,blocker_code,observed_game_hour_utc\)/);
 assert.match(sql,/evt\.physical_id,evt\.occurrence_id,evt\.phase,reason,evt\.event_time/);
 assert.match(sql,/section9_record_dispatch_candidate_exclusions_v1\(p_limit,now_utc\)/);
 assert.match(sql,/p_observation_source text DEFAULT 'dispatcher_blocker'/);
 assert.match(sql,/p_game_hour_utc,'candidate_exclusion'/);
 assert.match(sql,/interval '30 days'/);
 assert.match(sql,/last_seen_at\);/);
 assert.match(sql,/pg_try_advisory_xact_lock\(583729,10042\)/);
 assert.match(sql,/expected one exact blocker branch/);
 assert.match(sql,/expected one candidate loop/);
 assert.match(sql,/FROM PUBLIC,anon,authenticated,service_role/);
 assert.doesNotMatch(sql,/decrypted_secret|passenger|signer_key|event_signature/i);
});
