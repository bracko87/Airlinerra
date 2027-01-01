import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {LOCAL_PLAYER_API_PATHS,makeRealLocalPlayerHandler} from './real-player-read-gateway.mjs';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = process.argv.includes('--built') ? path.resolve(sourceRoot,'../dist') : sourceRoot;
const port = Number(process.env.PORT || (process.argv.includes('--built') ? 5188 : 5187));
const isBuilt=process.argv.includes('--built');
const localApiEnabled=isBuilt&&port===5188;
const useLocalDb=process.argv.includes('--local-db');
const ownerDev=process.argv.includes('--owner-dev');
if(ownerDev&&(!localApiEnabled||useLocalDb))throw Error('Owner development requires the built site on localhost:5188');
const env={...process.env,AIRLINERRA_LOCAL_USE_DATABASE:useLocalDb?'1':'0'};
if(ownerDev){
  env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE=env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE??'1';
  env.AIRLINERRA_LOCAL_FLEET_BACKEND=env.AIRLINERRA_LOCAL_FLEET_BACKEND??(env.AIRLINERRA_LOCAL_LEASE_BACKEND==='1'?'0':env.AIRLINERRA_LOCAL_DATABASE_URL?'1':'0');
}
let revision='unknown',branch='unknown',dirty=null;
try{
 const git=(...args)=>execFileSync('git',args,{cwd:sourceRoot,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 revision=git('rev-parse','--short','HEAD');branch=git('branch','--show-current')||'detached';
 dirty=Boolean(git('status','--porcelain','--untracked-files=no'));
}catch{}
const localWorld1=Boolean(env.AIRLINERRA_LOCAL_WORLD1_DATABASE_URL);
const status={revision,branch,dirty,build:isBuilt?'built':'source',fleetBackend:localWorld1?'isolated-world1':useLocalDb?'legacy-canonical':env.AIRLINERRA_LOCAL_FLEET_BACKEND==='1'?'local-source':'hosted-edge',
 leaseBackend:localWorld1?'isolated-world1':env.AIRLINERRA_LOCAL_LEASE_BACKEND==='1'&&env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE==='1'?'local-source':'hosted-edge (owner-verified pilot)',
 otherApiBackend:localWorld1?'isolated-world1 (supported canonical routes)':useLocalDb?'legacy-canonical':'hosted-edge',
 localWorld1Cycle:localWorld1&&env.AIRLINERRA_LOCAL_WORLD1_CYCLE==='1',
 localWorld1Populated:localWorld1&&env.AIRLINERRA_LOCAL_WORLD1_POPULATED==='1',
 testCashPurchase:localApiEnabled&&(localWorld1||!useLocalDb&&env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_PURCHASE==='1'),
 testPrivateLease:localApiEnabled&&(localWorld1||!useLocalDb&&env.AIRLINERRA_LOCAL_PRIVATE_FACTORY_LEASE==='1'),
 routeCancellation:env.AIRLINERRA_LOCAL_ROUTE_CANCELLATION==='1',
 routineMaintenance:env.AIRLINERRA_LOCAL_MAINTENANCE_BOOKINGS==='1'};
const realPlayerHandler=localApiEnabled
  ?await makeRealLocalPlayerHandler({env}):null;
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon'};
createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
    if(pathname==='/__airlinerra/dev'){
      if(!localApiEnabled||req.headers.host!=='localhost:5188'||req.method!=='GET'){res.writeHead(403).end('Local-only status');return;}
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify(status,null,2));return;
    }
    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/health') pathname = '/health.html';
    if(LOCAL_PLAYER_API_PATHS.includes(pathname)){
      if(!realPlayerHandler||port!==5188||
        req.headers.host!=='localhost:5188'){
        res.writeHead(403).end('Local-only API');return;
      }
      let size=0;
      const chunks=[];
      const maxBodyBytes=pathname==='/api/v1/player/workspace-drafts'?32768:
        pathname==='/api/v1/player/cabin-services'?16384:2048;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>maxBodyBytes){res.writeHead(413).end('Body too large');return;}
        chunks.push(chunk);
      }
      const request=new Request('http://localhost:5188'+pathname,{
        method:req.method,headers:{
          origin:req.headers.origin||'',
          authorization:req.headers.authorization||'',
          'content-type':req.headers['content-type']||''
        },body:req.method==='POST'?Buffer.concat(chunks):undefined
      });
      const response=await realPlayerHandler(request);
      res.writeHead(response.status,Object.fromEntries(response.headers.entries()));
      res.end(await response.text());return;
    }
    const filename = path.resolve(root, '.' + pathname);
    if (!filename.startsWith(root + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
    if (!(await stat(filename)).isFile()) { res.writeHead(404).end('Not found'); return; }
    const body = await readFile(filename);
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch {
    if((req.url||'').startsWith('/api/')){
      console.warn('Airlinerra local API request could not be completed');
      res.writeHead(503,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'LOCAL_GAME_API_UNAVAILABLE'}));
    }else res.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Airlinerra ${isBuilt?'built-site preview':'source development'} server: http://localhost:${port}`);
  if(localApiEnabled){
    console.log('Revision:',revision,'branch:',branch,'tracked changes:',dirty===null?'unknown':dirty?'YES':'none');
    console.log('Fleet backend:',status.fleetBackend,'| Other API:',status.otherApiBackend);
    if(localWorld1)console.log('World 1 acquisition backend: isolated local database | Cash, lease, credit and used market use local rules and owner authorization');
    else{
      console.log('Test airline cash purchase:',status.testCashPurchase?'ENABLED (owner authorization still required)':'disabled');
      console.log('Private lease gateway:',status.leaseBackend,status.testPrivateLease?'ENABLED (separate backend authorization and readiness required)':'disabled');
    }
    console.log('Route cancellation:',status.routeCancellation?'enabled':'disabled','| Routine maintenance:',status.routineMaintenance?'enabled':'disabled');
    console.log('Development status: http://localhost:5188/__airlinerra/dev');
    if(ownerDev&&status.fleetBackend==='hosted-edge')console.log('Fleet requests use deployed Supabase code; set private AIRLINERRA_LOCAL_DATABASE_URL to test checked-out fleet server code.');
  }
});


