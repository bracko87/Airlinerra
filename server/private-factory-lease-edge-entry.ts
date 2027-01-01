/** Private one-aircraft lease endpoint; no flight activation. */
import {Pool} from 'npm:pg@8.16.3';
import {createHostedAuthVerifier} from './hosted-auth-verifier.mjs';
import {createPrivateFactoryLeaseHandler} from './private-factory-lease-service.mjs';
import {AIRLINERRA_INVITED_TESTER_PUBLIC_SETTINGS as settings}
 from '../website/invited-tester-public-settings.mjs';

const DB_URL=Deno.env.get('SUPABASE_DB_URL');
let pool:any=null;
const verify=createHostedAuthVerifier({publishableKey:settings.publishableKey});
const database={
 async connect(){
  if(!DB_URL)throw Error('PRIVATE_FLEET_DATABASE_NOT_CONFIGURED');
  if(!pool)pool=new Pool({
   connectionString:DB_URL,ssl:{rejectUnauthorized:true},
   max:2,idleTimeoutMillis:10000,connectionTimeoutMillis:5000
  });
  return pool.connect();
 }
};
// Owner-approved acquisition pilot. The expiring DB authorization row is the kill switch.
// This dedicated endpoint cannot order for any other airline.
const handler=createPrivateFactoryLeaseHandler({verifyUserToken:verify,database,enabled:true});
Deno.serve(async(request:Request)=>handler(request));
