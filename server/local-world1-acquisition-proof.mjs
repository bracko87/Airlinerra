/** Dedicated local database proof. Never use hosted database credentials here. */
export function validWorld1LocalDatabaseUrl(value){
 try{const u=new URL(value);return ['postgres:','postgresql:'].includes(u.protocol)&&u.hostname==='127.0.0.1'&&u.username==='postgres'&&u.pathname==='/airlinerra_world1_local'&&!!u.port&&!u.search&&!u.hash}catch{return false;}
}
export const WORLD1_LOCAL_PROOF_SQL="SELECT inet_server_addr()='127.0.0.1'::inet AND current_database()='airlinerra_world1_local' AND current_user='postgres' AND to_regprocedure('airlinerra_game.assert_world1_acquisition_owner_v1(uuid,uuid)') IS NOT NULL AND to_regprocedure('airlinerra_game.allocate_world1_registration_v1(uuid,uuid)') IS NOT NULL AS local";
export async function assertWorld1LocalDatabase(client){
 const r=await client.query(WORLD1_LOCAL_PROOF_SQL);
 if(r.rows?.[0]?.local!==true)throw Object.assign(Error('LOCAL_WORLD1_DATABASE_REQUIRED'),{code:'42501'});
}

