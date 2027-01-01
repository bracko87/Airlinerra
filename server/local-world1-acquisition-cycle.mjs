import {assertWorld1LocalDatabase} from './local-world1-acquisition-proof.mjs';
// Separate local tick. Only a populated clone may maintain its own due-time clock; no hosted jobs.
export function startLocalWorld1AcquisitionCycle({database,onResult=()=>{},intervalMs=60_000,populated=false}={}){
 if(typeof database?.connect!=='function'||!Number.isSafeInteger(intervalMs)||intervalMs<60_000)throw Error('Invalid local cycle configuration');
 let running=false,stopped=false;
 async function tick(){
  if(running||stopped)return;
  running=true;let c;
  try{
   c=await database.connect();
   await assertWorld1LocalDatabase(c);
   const r=await c.query(populated?'SELECT airlinerra_game.run_populated_local_world1_cycle_v1() AS result':'SELECT airlinerra_game.run_local_world1_acquisition_cycle_v1() AS result');
   const result=r.rows?.[0]?.result;
   if(!result||typeof result.status!=='string')throw Error('Invalid cycle result');
   onResult(result);
  }catch{onResult({status:'local_cycle_unavailable'});}
  finally{c?.release();running=false;}
 }
 const timer=setInterval(()=>void tick(),intervalMs);timer.unref?.();
 void tick();
 return ()=>{stopped=true;clearInterval(timer);};
}
