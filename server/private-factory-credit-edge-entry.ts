/** Owner-approved one-aircraft acquisition pilot. No delivery or billing release. */
import {Pool} from 'npm:pg@8.16.3';
import {createHostedAuthVerifier} from './hosted-auth-verifier.mjs';
import {createLocalFactoryCreditHandler} from './private-factory-credit-service.mjs';
import {AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS as settings} from '../website/invited-tester-public-settings.mjs';
const DB_URL=Deno.env.get('SUPABASE_DB_URL');
let pool:any=null;
const database={async connect(){
 if(!DB_URL)throw Error('PRIVATE_FLEET_DATABASE_NOT_CONFIGURED');
 if(!pool)pool=new Pool({connectionString:DB_URL,ssl:{rejectUnauthorized:true},max:2,idleTimeoutMillis:10000,connectionTimeoutMillis:5000});
 return pool.connect();
}};
const handler=createLocalFactoryCreditHandler({verifyUserToken:createHostedAuthVerifier({publishableKey:settings.publishableKey}),database,enabled:true,hostedPilot:true});
Deno.serve(async(request:Request)=>handler(request));
