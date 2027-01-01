// Developer regression runner, only for a NEW empty loopback fixture database.
// It never connects to Supabase or creates/drops any database.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const base=new URL('./',import.meta.url);
const file=name=>readFileSync(new URL(name,base),'utf8');
const port=process.env.AIRLINERRA_AIR007_TEST_PORT||'55432';
if(!/^\d{1,5}$/.test(port)||Number(port)>65535||Number(port)<1)throw Error('Invalid local PostgreSQL port');
const args=['-h','127.0.0.1','-p',port,'-U','postgres','-d','airlinerra_world1_local','-X','-v','ON_ERROR_STOP=1','-q'];
const psql=process.env.AIRLINERRA_PSQL||'psql';
function run(input){
 const r=spawnSync(psql,args,{input,encoding:'utf8',stdio:['pipe','inherit','inherit'],env:{...process.env,PGHOST:'127.0.0.1',PGPORT:port,PGDATABASE:'airlinerra_world1_local',PGUSER:'postgres'}});
 if(r.status!==0)throw Error('AIR007 fixture failed');
}
run("DO $$ BEGIN IF current_database()<>'airlinerra_world1_local' OR current_user<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR to_regnamespace('airlinerra_game') IS NOT NULL OR to_regnamespace('airlinerra') IS NOT NULL THEN RAISE EXCEPTION 'Empty disposable AIR007 database required'; END IF; IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$;");
run(file('bootstrap-air-001-local.sql').replaceAll('airlinerra_air001_test','airlinerra_world1_local'));
run(file('review-air-001-private-auto-registration.sql'));
run(file('review-air-001-bulk-purchase.sql'));
run('BEGIN;\n'+file('install-air-001-private-acquisition-pilot.sql')+'\nCOMMIT;');
run('BEGIN;\n'+file('install-air-002-private-credit-pilot.sql').replaceAll('b4524f20-b24f-4225-b475-5db2042f7bf7','00000000-0000-4000-8000-000000000001')+'\nCOMMIT;');
run("CREATE TABLE airlinerra.airport_game_world1_registration_source(world_id smallint,airport_key text,country_iso text); INSERT INTO airlinerra.airport_game_world1_registration_source VALUES(1,'BEG','RS');");
for(const name of ['review-air-007-general-world1-acquisition.sql','test-air-007-general-world1-acquisition.sql','review-air-007-local-world1-cycle.sql','test-air-007-local-world1-cycle.sql'])run(file(name));
console.log('PASS: AIR007 isolated acquisition and lifecycle interface regression');
