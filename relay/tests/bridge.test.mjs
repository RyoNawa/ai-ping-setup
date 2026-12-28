import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac,generateKeyPairSync} from 'node:crypto';
import {createWorker, normalize, sign, submit, diagnoseFCM, sendFCM, cleanHealth, cleanReceipt, replayTest} from '../dist/server/index.js';
const first='7ff2fac7-0ff2-4f60-8ac1-9c875b60823b';
const second='c7974abc-1850-497a-973c-a46b278a539a';
const key='c'.repeat(64);
function database(){
 const db=new DatabaseSync(':memory:');for(const name of readdirSync(new URL('../drizzle/',import.meta.url)).filter(name=>name.endsWith('.sql')).sort())db.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
 return {
  prepare(sql) {
   return {bind(...params) {
    return {
     async first() {return db.prepare(sql).get(...params) || null},
     async all() {return {results:db.prepare(sql).all(...params)}},
     async run() {const r=db.prepare(sql).run(...params);return {meta:{changes:Number(r.changes)}}}
    };
   }};
  }
 };
}
function env(){return {DB:database(),DEVICE_KEY:key,FIREBASE_OPTIONS:JSON.stringify({project_id:'test-project',application_id:'test-app',api_key:'public-test-key',sender_id:'123'}),FCM_SERVICE_ACCOUNT:'{}',SITE_ACCESS_TOKEN:'test-gate-for-private-relay'}};
async function pair(e){await e.DB.prepare('INSERT INTO devices (id,fcm_token,last_seen_ms,enabled) VALUES (?,?,?,1)').bind('phone','not-a-real-token-for-tests',Date.now()).run()}
const input={id:first,kind:'timer',label:'接続テスト'};
const req=(path,data,headers={})=>new Request('https://bridge.example'+path,{method:data?'POST':'GET',headers:{'content-type':'application/json',...headers},body:data?JSON.stringify(data):undefined});
const owner={'oai-authenticated-user-id':'owner-1'};
test('timer expires in two minutes and carries five seconds',()=>{const c=normalize(input,1000);assert.equal(c.expires_ms,121000);assert.equal(c.timer_seconds,5)});
test('reject wrong date, ambiguous zone, seconds and old commands',()=>{
 const now=Date.parse('2026-11-17T12:00:00Z');
 for(const at of ['2026-11-17T11:59:00Z','2026-11-19T12:00:00Z','2026-11-17T12:03:01Z','2026-11-17T12:03:00'])assert.throws(()=>normalize({...input,kind:'alarm',alarm_at:at},now));
 assert.equal(normalize({...input,kind:'alarm',alarm_at:'2026-11-17T21:03:00+09:00'},now).alarm_ms,now+180000);
});
test('reject fields or labels that cannot be represented',()=>{for(const extra of [{id:'no'}, {label:'\n'}, {kind:'other'},{alarm_at:'unexpected'},{device:'someone-else'}])assert.throws(()=>normalize({...input,...extra}))});
test('wire signature matches independent HMAC implementation',async()=>{const data=JSON.stringify(normalize(input,1000));assert.equal(await sign(data,key),createHmac('sha256',Buffer.from(key,'hex')).update(data).digest('hex'))});
test('unconnected phone cannot receive and is not marked accepted',async()=>{await assert.rejects(submit(input,'owner',env(),async()=>({state:'FCM_ACCEPTED'})),/Phone not connected/)});
test('parallel and later retries send exactly once',async()=>{const e=env();await pair(e);let sends=0;const transport=async()=>{sends++;return {state:'FCM_ACCEPTED'}};await Promise.all([submit(input,'owner',e,transport),submit(input,'owner',e,transport)]);const c=await submit(input,'owner',e,transport);assert.equal(sends,1);assert.equal(c.delivery_state,'FCM_ACCEPTED');assert.equal(c.clock_registration_confirmed,false)});
test('same id with another label or caller is rejected',async()=>{const e=env();await pair(e);await submit(input,'owner',e,async()=>({state:'FCM_ACCEPTED'}));await assert.rejects(submit({...input,label:'another'},'owner',e),/already used/);await assert.rejects(submit(input,'muse',e),/already used/)});
test('network uncertainty never produces an automatic resend',async()=>{const e=env();await pair(e);let sends=0;const t=async()=>{sends++;throw Error('timeout after send')};const c=await submit(input,'owner',e,t);assert.equal(c.delivery_state,'SEND_UNCERTAIN');await submit(input,'owner',e,t);assert.equal(sends,1)});
test('unauthenticated and foreign origin writes are denied',async()=>{const w=createWorker();const e=env();assert.equal((await w.fetch(req('/api/commands',input),e)).status,401);assert.equal((await w.fetch(req('/api/commands',input,{...owner,origin:'https://evil.example'}),e)).status,403)});
test('a former service key cannot export setup or read commands',async()=>{const e=env();e.MUSE_API_KEY='e'.repeat(64);await pair(e);await submit(input,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));const w=createWorker();const auth={authorization:`Bearer ${e.MUSE_API_KEY}`};assert.equal((await w.fetch(req('/api/setup',{},auth),e)).status,401);assert.equal((await w.fetch(req('/api/commands/'+first,null,auth),e)).status,401)});
test('ack never upgrades to registered or ringing',async()=>{const e=env();await pair(e);await submit(input,'owner',e,async()=>({state:'FCM_ACCEPTED'}));const w=createWorker();const auth={authorization:`Bearer ${key}`};assert.equal((await w.fetch(req('/api/device/ack',{id:first,state:'RINGING'},auth),e)).status,400);assert.equal((await w.fetch(req('/api/device/ack',{id:second,state:'REQUESTED_UNVERIFIED'},auth),e)).status,409);assert.equal((await w.fetch(req('/api/device/ack',{id:first,state:'REQUESTED_UNVERIFIED'},auth),e)).status,200);const state=await (await w.fetch(req('/api/commands/'+first,null,owner),e)).json();assert.equal(state.device_state,'REQUESTED_UNVERIFIED');assert.equal(state.clock_registration_confirmed,false)});
test('MCP tool listing and error results',async()=>{const e=env(),w=createWorker();const list=await(await w.fetch(req('/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'},owner),e)).json();assert.equal(list.result.tools.length,5);const r=await(await w.fetch(req('/mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'ping',arguments:input}},owner),e)).json();assert.equal(r.result.isError,true)});

test('diagnostic validates without sending or exposing credentials',async()=>{
 const e=env();const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'test@example.invalid',private_key:privateKey});
 const calls=[];const fetcher=async(url,init)=>{assert.equal(init.redirect,'manual');calls.push({url,init});return new Response(JSON.stringify(url.includes('oauth2')?{access_token:'never-expose-this-token',expires_in:3600}:{}),{status:200});};
 const result=await diagnoseFCM(e,fetcher);assert.equal(result.ok,true);assert.equal(result.message_sent,false);assert.equal(calls.length,2);
 const sent=JSON.parse(calls[1].init.body);assert.equal(sent.validate_only,true);assert.equal(sent.message.topic,'aiping-setup-validation-only');assert.equal('token' in sent.message,false);assert.equal(JSON.stringify(result).includes('never-expose'),false);
});
test('diagnostic errors do not include raw exception messages',async()=>{
 const e=env();const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'test2@example.invalid',private_key:privateKey});
 const result=await diagnoseFCM(e,async()=>{throw new TypeError('sensitive values must never be included');});
 assert.equal(result.stage,'oauth_request');assert.equal(result.error_type,'TypeError');assert.equal(result.message_sent,false);assert.equal(JSON.stringify(result).includes('sensitive'),false);
 const w=createWorker();e.MUSE_API_KEY='e'.repeat(64);assert.equal((await w.fetch(req('/api/diagnostics/fcm',{}, {authorization:`Bearer ${e.MUSE_API_KEY}`}),e)).status,401);
});

test('owner can inspect an uncertain command with validation-only diagnostics',async()=>{
 const e=env();await pair(e);await submit(input,'owner:owner-1',e,async()=>{throw Error('uncertain');});
 const r=await(await createWorker().fetch(req('/mcp',{jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'request_status',arguments:{id:first}}},owner),e)).json();
 const result=JSON.parse(r.result.content[0].text);assert.equal(result.delivery_state,'SEND_UNCERTAIN');assert.equal(result.delivery_diagnostic.message_sent,false);assert.equal(result.delivery_diagnostic.stage,'configuration');
});

test('FCM requests use edge-compatible manual redirects and never follow them',async()=>{
 for(const redirectAt of ['oauth','fcm']) {
  const e=env();const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'redirect@example.invalid',private_key:privateKey});
  const calls=[];const fetcher=async(url,init)=>{
   assert.equal(init.redirect,'manual');calls.push(url);
   const stage=url.includes('oauth2')?'oauth':'fcm';
   if(stage===redirectAt)return new Response(null,{status:302,headers:{location:'https://untrusted.invalid/collect'}});
   return new Response(JSON.stringify({access_token:'test-only-oauth-token',expires_in:3600}),{status:200});
  };
  const action=sendFCM(e,'test-only-device-token',JSON.stringify(normalize(input)),'0'.repeat(64),fetcher);
  if(redirectAt==='oauth')await assert.rejects(action,/FCM authentication failed/);
  else assert.equal((await action).state,'FCM_REJECTED');
  assert.equal(calls.length,redirectAt==='oauth'?1:2);assert.equal(calls.some(url=>url.includes('untrusted.invalid')),false);
 }
});

const deviceAuth={authorization:`Bearer ${key}`};
const health=()=>({version_code:4,version_name:'0.3.0-test',android_sdk:37,captured_ms:Date.now(),locked:true,interactive:false,idle:true,power_save:false,overlay:true,notifications:true,channel_enabled:true,clock_available:true,remote_enabled:true,battery_percent:63,uptime_ms:5000,boot_count:4,network:'wifi',timezone:'Asia/Tokyo'});
const receipt=(duplicates=0)=>({reason:duplicates?'DUPLICATE_SUPPRESSED':'CLOCK_REQUESTED',received_ms:1001,first_received_ms:1001,processed_ms:1002,priority:1,original_priority:1,duplicates,health:health()});
async function pairNew(e){const r=await createWorker().fetch(req('/api/device/register',{token:'test-only-phone-registration-token',enabled:true,health:health()},deviceAuth),e);assert.equal(r.status,200);}
async function acknowledge(e,id=first,state='REQUESTED_UNVERIFIED',detail=receipt()){const r=await createWorker().fetch(req('/api/device/ack',{id,state,receipt:detail},deviceAuth),e);assert.equal(r.status,200);}
test('health and receipt data are allowlisted and bounded',()=>{
 const h=cleanHealth({...health(),token:'must-not-leak',contacts:['private'],ssid:'private'});assert.equal('token' in h,false);assert.equal('contacts' in h,false);assert.equal('ssid' in h,false);
 const r=cleanReceipt({...receipt(),payload:'must-not-leak'});assert.equal('payload' in r,false);
 assert.throws(()=>cleanHealth({...health(),battery_percent:1000}));assert.throws(()=>cleanReceipt({...receipt(),duplicates:-1}));assert.throws(()=>cleanReceipt({...receipt(),reason:'RINGING'}));
});
test('probe requires an updated phone and owner; old timer remains supported',async()=>{
 const e=env();await pair(e);const probe={...input,kind:'probe'};
 await assert.rejects(submit(probe,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'})),/A probe needs the relay owner and a registered phone/);
 await e.DB.prepare('UPDATE devices SET health_json=? WHERE id=?').bind('{}','phone').run();
 await assert.rejects(submit(probe,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'})),/A probe needs the relay owner and a registered phone/);
 assert.equal((await submit(input,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}))).delivery_state,'FCM_ACCEPTED');
 await pairNew(e);await assert.rejects(submit({...probe,id:second},'muse',e,async()=>({state:'FCM_ACCEPTED'})),/owner/);
});
test('silent probe carries no clock operation and reports receipt details',async()=>{
 const e=env();await pairNew(e);let wire;
 const c=await submit({...input,kind:'probe'},'owner:owner-1',e,async(_e,_t,p)=>{wire=JSON.parse(p);return {state:'FCM_ACCEPTED'};});
 assert.equal(wire.kind,'probe');assert.equal(wire.timer_seconds,0);assert.equal(wire.alarm_ms,0);assert.equal(wire.expires_ms-wire.issued_ms,120000);
 await acknowledge(e,c.id,'PROBE_RECEIVED',{...receipt(),reason:'PROBE_RECEIVED'});
 const state=await(await createWorker().fetch(req('/api/status',null,owner),e)).json();assert.equal(state.test_build_ready,true);assert.equal(state.health.locked,true);assert.equal(state.recent_commands[0].device_state,'PROBE_RECEIVED');assert.equal(state.recent_commands[0].receipt.health.version_code,4);assert.equal(state.clock_registration_confirmed,false);
});
test('repeated test delivery reuses the signed payload once, including concurrent retries',async()=>{
 const e=env();await pairNew(e);let original;
 await submit({...input,kind:'probe'},'owner:owner-1',e,async(_e,_t,p)=>{original=p;return {state:'FCM_ACCEPTED'};});await acknowledge(e,first,'PROBE_RECEIVED',{...receipt(),reason:'PROBE_RECEIVED'});
 let sends=0;const transport=async(_e,_t,p,sig)=>{sends++;assert.equal(p,original);assert.equal(sig,createHmac('sha256',Buffer.from(key,'hex')).update(p).digest('hex'));return {state:'FCM_ACCEPTED'};};
 await Promise.all([replayTest(first,'owner:owner-1',e,transport),replayTest(first,'owner:owner-1',e,transport)]);assert.equal(sends,1);
 const c=await replayTest(first,'owner:owner-1',e,transport);assert.equal(c.replay_attempts,1);assert.equal(c.replay_delivery_state,'FCM_ACCEPTED');assert.equal(sends,1);
 await assert.rejects(replayTest(first,'muse',e,transport),/Owner/);
});

test('updated phones can receive a silent probe after a long idle period; call deadlines remain short',async()=>{
 const e=env();await pairNew(e);
 await e.DB.prepare('UPDATE devices SET health_json=? WHERE id=?').bind(JSON.stringify({...health(),version_code:7,version_name:'0.3.3-test'}),'phone').run();
 let wire;
 const result=await submit({...input,kind:'probe'},'owner:owner-1',e,async(_e,_t,p)=>{wire=JSON.parse(p);return {state:'FCM_ACCEPTED'};});
 assert.equal(wire.expires_ms-wire.issued_ms,21600000);assert.equal(wire.timer_seconds,0);assert.equal(wire.alarm_ms,0);
 assert.equal(Date.parse(result.expires_at)-Date.parse(result.created_at),21600000);
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
 e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'slow-probe@example.invalid',private_key:privateKey});
 let message;
 await sendFCM(e,'test-token',JSON.stringify(wire),'0'.repeat(64),async(url,init)=>{
  if(!url.includes('oauth2'))message=JSON.parse(init.body).message;
  return new Response(JSON.stringify(url.includes('oauth2')?{access_token:'test-only',expires_in:3600}:{}),{status:200});
 });
 assert.equal(message.android.restricted_package_name,'jp.izumo.aiping');assert.equal(message.android.priority,'NORMAL');assert.ok(parseInt(message.android.ttl)>21590);assert.ok(parseInt(message.android.ttl)<=21600);assert.equal('notification' in message,false);
 const timer=await submit({...input,id:second},'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));
 assert.equal(Date.parse(timer.expires_at)-Date.parse(timer.created_at),120000);
});

test('an app update cannot renew or resend a previously accepted probe',async()=>{
 const e=env();await pairNew(e);let sends=0;
 const transport=async()=>{sends++;return {state:'FCM_ACCEPTED'};};
 const old=await submit({...input,kind:'probe'},'owner:owner-1',e,transport);
 await e.DB.prepare('UPDATE devices SET health_json=? WHERE id=?').bind(JSON.stringify({...health(),version_code:7}),'phone').run();
 const retried=await submit({...input,kind:'probe'},'owner:owner-1',e,transport);
 assert.equal(retried.expires_at,old.expires_at);assert.equal(sends,1);
});
test('duplicate receipt remains authoritative if an older acknowledgement arrives later',async()=>{
 const e=env();await pairNew(e);await submit(input,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));
 const earlier=receipt(),later=receipt(1);later.health.captured_ms=earlier.health.captured_ms+100;later.health.network='cellular';
 await acknowledge(e,first,'REQUESTED_UNVERIFIED',later);await acknowledge(e,first,'REQUESTED_UNVERIFIED',earlier);
 const r=await(await createWorker().fetch(req('/api/status',null,owner),e)).json();assert.equal(r.recent_commands[0].receipt.duplicates,1);assert.equal(r.health.network,'cellular');
});
test('replay refuses unacknowledged, old-client and expired commands',async()=>{
 const e=env();await pairNew(e);await submit({...input,kind:'probe'},'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));let sends=0;const transport=async()=>{sends++;return {state:'FCM_ACCEPTED'};};
 await assert.rejects(replayTest(first,'owner:owner-1',e,transport),/Wait for the phone receipt/);
 await acknowledge(e,first,'PROBE_RECEIVED',{...receipt(),reason:'PROBE_RECEIVED',health:{}});await assert.rejects(replayTest(first,'owner:owner-1',e,transport),/Wait for the phone receipt/);
 await acknowledge(e,first,'PROBE_RECEIVED',{...receipt(),reason:'PROBE_RECEIVED'});await e.DB.prepare('UPDATE commands SET expires_ms=? WHERE id=?').bind(Date.now()-1,first).run();await assert.rejects(replayTest(first,'owner:owner-1',e,transport),/expired/);assert.equal(sends,0);
});
test('a replay with an uncertain send is not sent again automatically',async()=>{
 const e=env();await pairNew(e);await submit({...input,kind:'probe'},'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));await acknowledge(e,first,'PROBE_RECEIVED',{...receipt(),reason:'PROBE_RECEIVED'});let sends=0;
 const transport=async()=>{sends++;throw Error('timeout');};assert.equal((await replayTest(first,'owner:owner-1',e,transport)).replay_delivery_state,'SEND_UNCERTAIN');await replayTest(first,'owner:owner-1',e,transport);assert.equal(sends,1);
});
test('pause and reboot health reports update the registered phone and deny stale service credentials',async()=>{
 const e=env();await pairNew(e);const w=createWorker();
 assert.equal((await w.fetch(req('/api/device/health',{enabled:false,health:{...health(),remote_enabled:false},reason:'BOOT_COMPLETED'},deviceAuth),e)).status,200);
 await assert.rejects(submit(input,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'})),/not connected/);
 const state=await(await w.fetch(req('/api/status',null,owner),e)).json();assert.equal(state.phone_enabled,false);assert.equal(state.health_reason,'BOOT_COMPLETED');
 e.MUSE_API_KEY='e'.repeat(64);const denied=await w.fetch(req('/api/status',null,{authorization:`Bearer ${e.MUSE_API_KEY}`}),e);assert.equal(denied.status,401);
});
test('silent probe is normal-priority data-only FCM',async()=>{
 const e=env();const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'probe@example.invalid',private_key:privateKey});
 let message;const fetcher=async(url,init)=>{if(!url.includes('oauth2'))message=JSON.parse(init.body).message;return new Response(JSON.stringify(url.includes('oauth2')?{access_token:'test-only-token',expires_in:3600}:{}),{status:200});};
 await sendFCM(e,'test-only-device-token',JSON.stringify(normalize({...input,kind:'probe'})),'0'.repeat(64),fetcher);assert.equal(message.android.priority,'NORMAL');assert.equal('notification' in message,false);
});
test('additive database migration preserves existing phone and command records',()=>{
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../drizzle/0000_petite_zarda.sql',import.meta.url),'utf8'));
 db.prepare('INSERT INTO devices VALUES (?,?,?,?)').run('phone','previous-token',123,1);
 db.prepare('INSERT INTO commands (id,caller,request_hash,payload,created_ms,expires_ms,delivery_state,device_state,device_received_ms) VALUES (?,?,?,?,?,?,?,?,?)').run(first,'owner','hash','{}',1,2,'FCM_ACCEPTED','REQUESTED_UNVERIFIED',3);
 db.exec(readFileSync(new URL('../drizzle/0001_diagnostics.sql',import.meta.url),'utf8'));
 assert.equal(db.prepare('SELECT fcm_token FROM devices').get().fcm_token,'previous-token');assert.equal(db.prepare('SELECT replay_count FROM commands').get().replay_count,0);assert.equal(db.prepare('SELECT device_state FROM commands').get().device_state,'REQUESTED_UNVERIFIED');
});

test('diagnostic replay cannot resend an alarm or timer',async()=>{
 const e=env();await pairNew(e);await submit(input,'owner:owner-1',e,async()=>({state:'FCM_ACCEPTED'}));await acknowledge(e);let sent=false;
 await assert.rejects(replayTest(first,'owner:owner-1',e,async()=>{sent=true;return {state:'FCM_ACCEPTED'};}),/Only silent probes/);assert.equal(sent,false);
});


test('one-site setup pairs the phone and native MCP dispatches directly to FCM',async()=>{
 const e=env();let sends=0;
 const w=createWorker(async(actualEnv,token,payload,signature)=>{
  sends++;assert.equal(actualEnv,e);assert.equal(token,'new-phone-token-for-single-site');
  assert.equal(JSON.parse(payload).label,'判断をお願いします (AI ping)');
  assert.equal(signature,createHmac('sha256',Buffer.from(key,'hex')).update(payload).digest('hex'));
  return {state:'FCM_ACCEPTED'};
 });
 const setup=await(await w.fetch(req('/api/setup',{},owner),e)).json();
 assert.equal(setup.base_url,'https://bridge.example');assert.equal(setup.device_key,key);
 assert.equal(setup.android_package,'jp.izumo.aiping');assert.equal(setup.device,'phone');
 assert.equal(setup.site_access_token,'test-gate-for-private-relay');assert.equal(setup.firebase.project_id,'test-project');
 assert.equal(JSON.stringify(setup).includes('private_key'),false);
 const registration=await w.fetch(req('/api/device/register',{token:'new-phone-token-for-single-site',enabled:true,health:health()},{authorization:'Bearer '+setup.device_key}),e);
 assert.equal(registration.status,200);
 const message={jsonrpc:'2.0',id:12,method:'tools/call',params:{name:'ping',arguments:{...input,label:'判断をお願いします (AI ping)'}}};
 const result=await(await w.fetch(req('/mcp',message,owner),e)).json();
 assert.equal(JSON.parse(result.result.content[0].text).delivery_state,'FCM_ACCEPTED');
 await w.fetch(req('/mcp',message,owner),e);assert.equal(sends,1);
 await acknowledge(e,first,'REQUESTED_UNVERIFIED',receipt());
 const read=await(await w.fetch(req('/mcp',{jsonrpc:'2.0',id:13,method:'tools/call',params:{name:'request_status',arguments:{id:first}}},owner),e)).json();
 assert.equal(JSON.parse(read.result.content[0].text).device_state,'REQUESTED_UNVERIFIED');
});
test('obsolete proxy endpoint and credentials cannot call or export setup',async()=>{
 const e=env();e.AI_PING_PLUGIN_KEY='b'.repeat(64);e.BRIDGE_PLUGIN_KEY=e.AI_PING_PLUGIN_KEY;
 const w=createWorker();const call={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'connection_status',arguments:{}}};
 for(const path of ['/mcp','/api/plugin-rpc','/api/setup'])assert.equal((await w.fetch(req(path,call,{authorization:'Bearer '+e.AI_PING_PLUGIN_KEY}),e)).status,401);
 assert.equal((await w.fetch(req('/api/plugin-rpc',call,owner),e)).status,404);
 assert.equal((await w.fetch(req('/api/setup',{},deviceAuth),e)).status,401);
});

test('setup exports only the four mobile Firebase options and a usable gateway credential',async()=>{
 const e=env();const worker=createWorker();
 e.FIREBASE_OPTIONS=JSON.stringify({...JSON.parse(e.FIREBASE_OPTIONS),private_key:'test-only',client_email:'test@example.invalid'});
 const request=()=>worker.fetch(req('/api/setup',{},owner),e);
 const r=await request();assert.equal(r.status,200);
 assert.deepEqual(Object.keys((await r.json()).firebase).sort(),['api_key','application_id','project_id','sender_id']);
 e.SITE_ACCESS_TOKEN='short';assert.equal((await request()).status,503);
});

test('server build carries the same hosting settings and ordered migrations',()=>{
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  const same=name=>assert.equal(read('dist/server/'+name),read(name),name);
  same('.openai/hosting.json');
  same('drizzle/meta/_journal.json');
  const journal=JSON.parse(read('drizzle/meta/_journal.json'));
  assert.deepEqual(journal.entries.map(e=>e.tag),['0000_petite_zarda','0001_diagnostics']);
  for(const entry of journal.entries) same('drizzle/'+entry.tag+'.sql');
});

test('only an owner MCP check before pairing runs FCM validation, without delivery',async t=>{
  const e=env(), w=createWorker();
  const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  e.FCM_SERVICE_ACCOUNT=JSON.stringify({project_id:'test-project',client_email:'check@example.invalid',private_key:privateKey});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push({url,init});
    return new Response(JSON.stringify(url.includes('oauth2')?{access_token:'test-only-token',expires_in:3600}:{}));
  });
  const query={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'connection_status',arguments:{}}};
  const check=async()=>JSON.parse((await(await w.fetch(req('/mcp',query,owner),e)).json()).result.content[0].text);
  assert.equal((await w.fetch(req('/mcp',query),e)).status,401);
  assert.equal((await w.fetch(req('/api/status',null,owner),e)).status,200);
  assert.equal(calls.length,0);
  const s=await check();
  assert.deepEqual(s.setup_check,{ok:true,stage:'fcm_validation',http_status:200,message_sent:false,android_package:'jp.izumo.aiping',device:'phone'});
  assert.equal(calls.length,2);
  const payload=JSON.parse(calls[1].init.body);
  assert.equal(payload.validate_only,true);
  assert.equal('token' in payload.message,false);
  assert.equal(s.recent_commands.length,0);
  assert.equal(JSON.stringify(s).includes('test-only-token'),false);
  await pair(e);
  assert.equal((await check()).setup_check,undefined);
  assert.equal(calls.length,2);
});
