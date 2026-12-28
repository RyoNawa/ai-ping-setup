const DEVICE = __DEVICE_ID__;
const PACKAGE = __ANDROID_PACKAGE__;
const encoder = new TextEncoder();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const secretOK = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const bytes = hex => Uint8Array.from(hex.match(/../g), b => parseInt(b, 16));
const hex = data => Array.from(new Uint8Array(data), x => x.toString(16).padStart(2, '0')).join('');
const b64url = data => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const fail = (message, status = 400) => { throw Object.assign(new Error(message), {status}); };
export async function sign(command, key) {
  const k = await crypto.subtle.importKey('raw', bytes(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, encoder.encode(command)));
}
async function hash(text) { return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text))); }
async function equal(a, b) { return typeof a === 'string' && typeof b === 'string' && await hash(a) === await hash(b); }
export function normalize(input, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Invalid command');
  if (Object.keys(input).some(k => !['id','kind','label','alarm_at'].includes(k))) fail('Unknown command field');
  if (!ID.test(input.id || '')) fail('id must be a UUID v4; reuse it when retrying');
  if (!['alarm','timer','probe'].includes(input.kind)) fail('kind must be alarm, timer or probe');
  if (typeof input.label !== 'string' || !input.label.trim() || input.label.length > 80 || /[\x00-\x1f\x7f]/.test(input.label)) fail('label must be 1–80 characters without controls');
  let at = 0;
  if (input.kind === 'alarm') {
    if (typeof input.alarm_at !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(input.alarm_at)) fail('alarm_at requires an explicit timezone');
    at = Date.parse(input.alarm_at);
    if (!Number.isSafeInteger(at) || at % 60000 !== 0 || at <= now + 10000 || at > now + 24*3600000) fail('alarm_at must be a whole minute within the next 24 hours');
  } else if (input.alarm_at !== undefined) fail('only alarm accepts alarm_at');
  return {v:1, id:input.id.toLowerCase(), device:DEVICE, kind:input.kind, label:input.label.trim(), issued_ms:now,
    expires_ms:input.kind === 'alarm' ? Math.min(now + 300000, at - 5000) : now + 120000, alarm_ms:at, timer_seconds:input.kind === 'timer' ? 5 : 0};
}
function response(data, status = 200) {
  return new Response(JSON.stringify(data), {status, headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
}
async function body(request) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) fail('JSON required', 415);
  const text = await request.text();
  if (text.length > 16384) fail('Request too large', 413);
  try { return JSON.parse(text); } catch { fail('Invalid JSON'); }
}
function identity(request) { return request.headers.get('oai-authenticated-user-id'); }
function checkOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) fail('Origin denied', 403);
}
async function actor(request, env) {
  const user = identity(request);
  if (user) { checkOrigin(request); return `owner:${user}`; }
  fail('Authentication required', 401);
}
function owner(request) { if (!identity(request)) fail('Owner sign-in required', 401); checkOrigin(request); }
async function device(request, env) {
  if (!secretOK(env.DEVICE_KEY) || !await equal(request.headers.get('authorization'), `Bearer ${env.DEVICE_KEY}`)) fail('Device authentication required', 401);
}
function gatewayReady(env) { return typeof env.SITE_ACCESS_TOKEN==='string' && /^[!-~]{16,8192}$/.test(env.SITE_ACCESS_TOKEN); }
function configured(env) { return !!(env.DB && secretOK(env.DEVICE_KEY) && env.FIREBASE_OPTIONS && env.FCM_SERVICE_ACCOUNT); }
function firebaseOptions(env) {
  let o;
  try { o = JSON.parse(env.FIREBASE_OPTIONS || '{}'); } catch { fail('Firebase configuration incomplete', 503); }
  if (!o.project_id || !o.application_id || !o.api_key || !o.sender_id) fail('Firebase configuration incomplete',503);
  // Treat server configuration as private, even if extra fields were pasted by mistake.
  const {project_id,application_id,api_key,sender_id}=o;
  return {project_id,application_id,api_key,sender_id};
}
let cachedOAuth;
async function oauth(env, fetcher, stage = () => {}) {
  stage('configuration');
  let account;
  try { account = JSON.parse(env.FCM_SERVICE_ACCOUNT); } catch { fail('FCM configuration incomplete',503); }
  const project = firebaseOptions(env).project_id;
  if (account.project_id !== project || !account.client_email || !account.private_key) fail('FCM project mismatch',503);
  const cacheKey = await hash(account.client_email + account.private_key);
  const now = Math.floor(Date.now()/1000);
  if (cachedOAuth?.key === cacheKey && cachedOAuth.until > now + 60) return cachedOAuth.token;
  const head = b64url(encoder.encode(JSON.stringify({alg:'RS256',typ:'JWT'})));
  const claims = b64url(encoder.encode(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600})));
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g,'')), x => x.charCodeAt(0));
  stage('import_signing_key');
  const k = await crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  stage('signing');
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',k,encoder.encode(`${head}.${claims}`)));
  stage('oauth_request');
  const r = await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:`${head}.${claims}.${sig}`}),signal:AbortSignal.timeout(8000),redirect:'manual'});
  if (!r.ok) {
    const details = await r.json().catch(() => ({}));
    throw Object.assign(new Error('FCM authentication failed'), {status:502, providerStatus:r.status, providerCode: /^[a-z_]{1,60}$/.test(details.error || '') ? details.error : 'unknown'});
  }
  const result = await r.json();
  if (!result.access_token) fail('FCM authentication failed',502);
  cachedOAuth = {key:cacheKey,token:result.access_token,until:now+Math.min(3600,Number(result.expires_in)||3600)};
  return result.access_token;
}
export async function sendFCM(env, token, command, signature, fetcher = fetch) {
  const data = JSON.parse(command);
  const ttl = Math.floor((data.expires_ms-Date.now())/1000);
  if (ttl <= 0) fail('Command expired before dispatch',410);
  const bearer = await oauth(env,fetcher);
  const project = firebaseOptions(env).project_id;
  const r = await fetcher(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project)}/messages:send`,{
    method:'POST',headers:{authorization:`Bearer ${bearer}`,'content-type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(8000),
    body:JSON.stringify({message:{token,android:{priority:data.kind==='probe'?'NORMAL':'HIGH',ttl:`${ttl}s`,restricted_package_name:PACKAGE},data:{command,signature}}})
  });
  if (!r.ok) return {state:'FCM_REJECTED',http_status:r.status};
  return {state:'FCM_ACCEPTED'};
}
function diagnosticError(e) {
  const names = ['Error','TypeError','DataError','NotSupportedError','InvalidAccessError','TimeoutError','AbortError','OperationError','SyntaxError'];
  const messages = ['FCM configuration incomplete','FCM project mismatch','FCM authentication failed','Firebase configuration incomplete'];
  const reason = messages.includes(e.message) ? e.message : /illegal invocation/i.test(e.message || '') ? 'Illegal invocation' : 'Runtime failure';
  const detail = /fetch|AbortSignal|URLSearchParams|Headers|Request|network|redirect|signal/i.test(e.message || '') ? String(e.message).replace(/Bearer\s+\S+/gi,'Bearer [redacted]').replace(/[A-Za-z0-9_-]{30,}/g,'[redacted]').replace(/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+/g,'[redacted]').slice(0,240) : undefined;
  return {error_type:names.includes(e.name) ? e.name : 'Error',reason,...(detail ? {runtime_detail:detail} : {}),...(e.providerStatus ? {http_status:e.providerStatus,provider_code:e.providerCode} : {})};
}
export async function diagnoseFCM(env, fetcher = fetch) {
  let stage = 'configuration';
  try {
    const bearer = await oauth(env,fetcher,value => { stage=value; });
    const project=firebaseOptions(env).project_id;
    stage='fcm_validation';
    const r=await fetcher(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(project)}/messages:send`,{
      method:'POST',headers:{authorization:`Bearer ${bearer}`,'content-type':'application/json'},redirect:'manual',signal:AbortSignal.timeout(8000),
      body:JSON.stringify({validate_only:true,message:{topic:'aiping-setup-validation-only',android:{priority:'HIGH',ttl:'120s',restricted_package_name:PACKAGE},data:{setup_check:'true'}}})
    });
    return {ok:r.ok,stage,http_status:r.status,message_sent:false};
  } catch(e) { return {ok:false,stage,...diagnosticError(e),message_sent:false}; }
}
const reasons = new Set(['CLOCK_REQUESTED','PROBE_RECEIVED','REMOTE_DISABLED','OVERLAY_MISSING','NOTIFICATIONS_DISABLED','CHANNEL_BLOCKED','CLOCK_MISSING','CLOCK_SECURITY_DENIED','INVALID_ALARM_TIME','DISPATCH_UNCERTAIN','EXPIRED','DUPLICATE_SUPPRESSED']);
function object(value) { return value && typeof value==='object' && !Array.isArray(value); }
export function cleanHealth(value) {
  if(value===undefined||value===null)return null;
  if(!object(value))fail('Invalid health report');
  const out={};
  const integers={captured_ms:[0,Number.MAX_SAFE_INTEGER],version_code:[1,10000],android_sdk:[26,100],battery_percent:[-1,100],uptime_ms:[0,Number.MAX_SAFE_INTEGER],boot_count:[-1,1000000]};
  for(const [key,[min,max]] of Object.entries(integers))if(value[key]!==undefined){if(!Number.isSafeInteger(value[key])||value[key]<min||value[key]>max)fail('Invalid health report');out[key]=value[key];}
  for(const key of ['locked','interactive','idle','power_save','overlay','notifications','channel_enabled','clock_available','remote_enabled'])if(value[key]!==undefined){if(typeof value[key]!=='boolean')fail('Invalid health report');out[key]=value[key];}
  if(value.version_name!==undefined){if(typeof value.version_name!=='string'||!/^[0-9a-z.-]{1,40}$/i.test(value.version_name))fail('Invalid app version');out.version_name=value.version_name;}
  if(value.network!==undefined){if(!['none','wifi','cellular','ethernet','vpn','other'].includes(value.network))fail('Invalid network type');out.network=value.network;}
  if(value.timezone!==undefined){if(typeof value.timezone!=='string'||!/^[A-Za-z0-9_+/:.-]{1,60}$/.test(value.timezone))fail('Invalid timezone');out.timezone=value.timezone;}
  return out;
}
export function cleanReceipt(value) {
  if(value===undefined||value===null)return null;
  if(!object(value)||!reasons.has(value.reason))fail('Invalid device receipt');
  const out={reason:value.reason};
  for(const key of ['received_ms','processed_ms','first_received_ms']){if(!Number.isSafeInteger(value[key])||value[key]<0)fail('Invalid receipt timestamp');out[key]=value[key];}
  for(const key of ['priority','original_priority']){if(!Number.isInteger(value[key])||value[key]<0||value[key]>2)fail('Invalid message priority');out[key]=value[key];}
  if(!Number.isInteger(value.duplicates)||value.duplicates<0||value.duplicates>1000)fail('Invalid duplicate count');out.duplicates=value.duplicates;
  out.health=cleanHealth(value.health);
  return out;
}
function publicCommand(row,details=true) {
  if (!row) fail('Command not found',404);
  const c=JSON.parse(row.payload);
  return {id:row.id,kind:c.kind,label:c.label,alarm_at:c.alarm_ms?new Date(c.alarm_ms).toISOString():null,
    created_at:new Date(row.created_ms).toISOString(),expires_at:new Date(row.expires_ms).toISOString(),
    delivery_state:row.delivery_state,device_state:row.device_state || 'NOT_ACKNOWLEDGED',
    acknowledged_at:row.device_received_ms?new Date(row.device_received_ms).toISOString():null,
    replay_attempts:row.replay_count||0,replay_delivery_state:row.replay_state||null,
    ...(details?{receipt:row.receipt_json?JSON.parse(row.receipt_json):null}:{}),
    expired:row.expires_ms<=Date.now(),clock_registration_confirmed:false};
}
export async function submit(input, caller, env, transport=sendFCM) {
  if (!configured(env)) fail('Bridge setup is incomplete',503);
  // First check identity and payload on retries, even after their original time has passed.
  if (!ID.test(input?.id || '')) fail('Invalid command id');
  const id=input.id.toLowerCase();
  const fingerprint=await hash(JSON.stringify({kind:input.kind,label:input.label,alarm_at:input.alarm_at ?? null}));
  const existing=await env.DB.prepare('SELECT * FROM commands WHERE id = ?').bind(id).first();
  if(existing) {
    if(existing.request_hash!==fingerprint || existing.caller!==caller) fail('Command id already used for another request',409);
    return publicCommand(existing,caller.startsWith('owner:'));
  }
  const command=normalize(input);
  const phone=await env.DB.prepare('SELECT * FROM devices WHERE id = ? AND enabled = 1').bind(DEVICE).first();
  if (!phone) fail('Phone not connected',409);
  if(command.kind==='probe'&&(!caller.startsWith('owner:')||!phone.health_json||!(JSON.parse(phone.health_json).version_code>=4)))fail('A probe needs the relay owner and a registered phone',409);
  // Version 7 accepts a longer validity window for silent background delivery.
  // Older apps reject it, so keep their original two-minute signed payload.
  if(command.kind==='probe'&&JSON.parse(phone.health_json).version_code>=7)command.expires_ms=command.issued_ms+6*3600000;
  const payload=JSON.stringify(command);
  const row=await env.DB.prepare("INSERT INTO commands (id, caller, request_hash, payload, created_ms, expires_ms, delivery_state) VALUES (?, ?, ?, ?, ?, ?, 'CLOUD_ACCEPTED') ON CONFLICT(id) DO NOTHING RETURNING *").bind(id,caller,fingerprint,payload,command.issued_ms,command.expires_ms).first();
  if(!row) return submit(input,caller,env,transport);
  let state;
  try { state=(await transport(env,phone.fcm_token,payload,await sign(payload,env.DEVICE_KEY))).state; }
  catch { state='SEND_UNCERTAIN'; }
  await env.DB.prepare('UPDATE commands SET delivery_state = ? WHERE id = ?').bind(state,id).run();
  return publicCommand(await env.DB.prepare('SELECT * FROM commands WHERE id = ?').bind(id).first(),caller.startsWith('owner:'));
}
export async function replayTest(id,caller,env,transport=sendFCM) {
  if(!caller.startsWith('owner:'))fail('Owner required',403);
  if(!ID.test(id||''))fail('Invalid command id');
  const row=await env.DB.prepare('SELECT * FROM commands WHERE id = ?').bind(id).first();
  if(!row)fail('Command not found',404);
  if(JSON.parse(row.payload).kind!=='probe')fail('Only silent probes can be repeated for testing',409);
  if(row.replay_count)return publicCommand(row);
  if(row.expires_ms<=Date.now()+5000)fail('Test command expired',410);
  const receipt=row.receipt_json?JSON.parse(row.receipt_json):null;
  if(!['REQUESTED_UNVERIFIED','PROBE_RECEIVED'].includes(row.device_state)||!receipt||!(receipt.health?.version_code>=4))fail('Wait for the phone receipt before repeating',409);
  const phone=await env.DB.prepare('SELECT * FROM devices WHERE id = ? AND enabled = 1').bind(DEVICE).first();
  if(!phone)fail('Phone not connected',409);
  const reserved=await env.DB.prepare("UPDATE commands SET replay_count=1,replay_state='CLOUD_ACCEPTED' WHERE id=? AND replay_count=0 RETURNING *").bind(id).first();
  if(!reserved)return publicCommand(await env.DB.prepare('SELECT * FROM commands WHERE id=?').bind(id).first());
  let state;try{state=(await transport(env,phone.fcm_token,row.payload,await sign(row.payload,env.DEVICE_KEY))).state;}catch{state='SEND_UNCERTAIN';}
  await env.DB.prepare('UPDATE commands SET replay_state=? WHERE id=?').bind(state,id).run();
  return publicCommand(await env.DB.prepare('SELECT * FROM commands WHERE id=?').bind(id).first());
}
async function status(env,caller) {
  if(!env.DB) return {configured:false,phone_connected:false};
  const phone=await env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(DEVICE).first();
  const result={configured:configured(env),phone_connected:!!phone,phone_enabled:!!phone?.enabled,last_contact:phone?new Date(phone.last_seen_ms).toISOString():null,
    setup_export_available:!!(configured(env)&&gatewayReady(env)),clock_registration_confirmed:false};
  if(caller?.startsWith('owner:')){
    result.health=phone?.health_json?JSON.parse(phone.health_json):null;result.health_reason=phone?.health_reason||null;
    result.test_build_ready=!!(result.health?.version_code>=4);
    const rows=await env.DB.prepare('SELECT * FROM commands ORDER BY created_ms DESC LIMIT 12').bind().all();
    result.recent_commands=rows.results.map(row=>publicCommand(row));
  }
  return result;
}
const tools = __TOOL_DEFINITIONS__;
const ICON_BASE64 = __ICON_BASE64__;
const INFO = {name:'ai-ping',title:'AI ping',version:'0.4.1',description:'Let your AI get your attention through your Android Clock app.',icons:[{src:'data:image/png;base64,'+ICON_BASE64,mimeType:'image/png',sizes:['216x216']}]};
async function rpc(r,env,caller,transport) {
  if(r.method==='notifications/initialized') return new Response(null,{status:204});
  let result;
  if(r.method==='server/discover') result={supportedVersions:['2026-07-28'],capabilities:{tools:{}},_meta:{'io.modelcontextprotocol/serverInfo':INFO}};
  else if(r.method==='initialize') result={protocolVersion:['2025-03-26','2025-11-25','2026-07-28'].includes(r.params?.protocolVersion)?r.params.protocolVersion:'2026-07-28',capabilities:{tools:{}},serverInfo:INFO,instructions:'Use AI ping only for calls the user has authorized. Prepare the question first. Keep the reason in the user preferred language and normally append (AI ping). Clock dispatch is not proof of ringing.'};
  else if(r.method==='tools/list') result={tools};
  else if(r.method==='tools/call') {
    try {
      let out;
      if(r.params?.name==='connection_status') {
        out=await status(env,caller);
        // Validate only on an explicit pre-pairing owner check, never on page refresh.
        if(caller.startsWith('owner:') && !out.phone_connected && out.setup_export_available) {
          const {ok,stage,http_status,message_sent}=await diagnoseFCM(env);
          out.setup_check={ok,stage,http_status,message_sent,android_package:PACKAGE,device:DEVICE};
        }
      }
      else if(r.params?.name==='ping') out=await submit(r.params.arguments,caller,env,transport);
      else if(r.params?.name==='probe_phone') out=await submit({id:r.params.arguments?.id,kind:'probe',label:'Connection check'},caller,env,transport);
      else if(r.params?.name==='repeat_probe') out=await replayTest(r.params.arguments?.id,caller,env,transport);
      else if(r.params?.name==='request_status') {
        const row=await env.DB.prepare('SELECT * FROM commands WHERE id = ?').bind(r.params.arguments?.id).first();

        out=publicCommand(row,caller.startsWith('owner:'));
        if(caller.startsWith('owner:')&&out.delivery_state==='SEND_UNCERTAIN') out.delivery_diagnostic=await diagnoseFCM(env);
      } else fail('Unknown tool');
      result={content:[{type:'text',text:JSON.stringify(out)}]};
    } catch(e) {result={isError:true,content:[{type:'text',text:e.status?e.message:'Bridge operation failed'}]};}
  } else return response({jsonrpc:'2.0',id:r.id??null,error:{code:-32601,message:'Method not found'}});
  return response({jsonrpc:'2.0',id:r.id??null,result});
}
const PAGE = __PAGE_HTML__;
export function createWorker(transport=sendFCM) { return {async fetch(request,env) {
  try {
    const path=new URL(request.url).pathname;
    if(path==='/icon.png'&&request.method==='GET') {owner(request);return new Response(Uint8Array.from(atob(ICON_BASE64),c=>c.charCodeAt(0)),{headers:{'content-type':'image/png','cache-control':'private, max-age=86400','x-content-type-options':'nosniff'}});}
    if(path==='/'&&request.method==='GET') {owner(request);return new Response(PAGE,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"}});}
    if(path==='/api/device/register'&&request.method==='POST') {
      await device(request,env); const b=await body(request);
      if(typeof b.token!=='string'||b.token.length<20||b.token.length>4096||typeof b.enabled!=='boolean') fail('Invalid registration');
      const health=cleanHealth(b.health);
      await env.DB.prepare('INSERT INTO devices (id,fcm_token,last_seen_ms,enabled,health_json) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET fcm_token=excluded.fcm_token,last_seen_ms=excluded.last_seen_ms,enabled=excluded.enabled,health_json=excluded.health_json').bind(DEVICE,b.token,Date.now(),b.enabled?1:0,health?JSON.stringify(health):null).run();
      return response({state:'DEVICE_REGISTERED'});
    }
    if(path==='/api/device/health'&&request.method==='POST') {
      await device(request,env);const b=await body(request);const health=cleanHealth(b.health);
      if(!health||typeof b.enabled!=='boolean'||!['APP_OPENED','BOOT_COMPLETED','APP_UPDATED','MANUAL'].includes(b.reason))fail('Invalid health report');
      const result=await env.DB.prepare('UPDATE devices SET health_json=?,health_reason=?,enabled=?,last_seen_ms=? WHERE id=?').bind(JSON.stringify(health),b.reason,b.enabled?1:0,Date.now(),DEVICE).run();
      if(!result.meta?.changes)fail('Device not registered',404);return response({state:'HEALTH_STORED'});
    }
    if(path==='/api/device/ack'&&request.method==='POST') {
      await device(request,env);const b=await body(request);
      if(!ID.test(b.id||'')||!['REQUESTED_UNVERIFIED','REJECTED','EXPIRED','DISPATCH_UNCERTAIN','PROBE_RECEIVED'].includes(b.state)) fail('Invalid acknowledgement');
      const receipt=cleanReceipt(b.receipt);const row=await env.DB.prepare('SELECT * FROM commands WHERE id=?').bind(b.id).first();
      if(!row||(row.device_state&&row.device_state!==b.state))fail('Unknown command or conflicting acknowledgement',409);
      if(b.state==='PROBE_RECEIVED'&&JSON.parse(row.payload).kind!=='probe')fail('Wrong receipt kind',409);
      const json=receipt?JSON.stringify(receipt):null;
      const stored=await env.DB.prepare("UPDATE commands SET device_state=?,device_received_ms=COALESCE(device_received_ms,?),receipt_json=CASE WHEN ? IS NOT NULL AND COALESCE(json_extract(receipt_json,'$.duplicates'),-1)<=? THEN ? ELSE receipt_json END WHERE id=? AND (device_state IS NULL OR device_state=?)").bind(b.state,Date.now(),json,receipt?.duplicates??-1,json,b.id,b.state).run();
      if(!stored.meta?.changes)fail('Conflicting acknowledgement',409);
      const health=receipt?.health?JSON.stringify(receipt.health):null;
      await env.DB.prepare("UPDATE devices SET last_seen_ms=?,health_json=CASE WHEN ? IS NOT NULL AND COALESCE(json_extract(health_json,'$.captured_ms'),0)<=? THEN ? ELSE health_json END WHERE id=?").bind(Date.now(),health,receipt?.health?.captured_ms??0,health,DEVICE).run();
      return response({state:'ACK_STORED'});
    }
    const who=await actor(request,env);
    if(path==='/mcp'&&request.method==='POST') return rpc(await body(request),env,who,transport);
    if(path==='/api/status'&&request.method==='GET') return response(await status(env,who));
    if(path==='/api/diagnostics/fcm'&&request.method==='POST') {
      owner(request); await body(request);
      return response(await diagnoseFCM(env));
    }
    if(path==='/api/setup'&&request.method==='POST') {
      owner(request); await body(request);
      if(!configured(env)||!gatewayReady(env)) fail('Connection setup is incomplete',503);
      return response({v:1,base_url:new URL(request.url).origin,device:DEVICE,android_package:PACKAGE,device_key:env.DEVICE_KEY,site_access_token:env.SITE_ACCESS_TOKEN,firebase:firebaseOptions(env)});
    }
    if(path==='/api/tests/replay'&&request.method==='POST') {owner(request);const b=await body(request);return response(await replayTest(b.id,who,env,transport));}
    if(path==='/api/commands'&&request.method==='POST') return response(await submit(await body(request),who,env,transport),202);
    if(path.startsWith('/api/commands/')&&request.method==='GET') {
      const row=await env.DB.prepare('SELECT * FROM commands WHERE id = ?').bind(path.slice('/api/commands/'.length)).first();

      return response(publicCommand(row,who.startsWith('owner:')));
    }
    return response({error:'Not found'},404);
  }catch(e){return response({error:e.status?e.message:'Bridge operation failed'},e.status||500);}
}};}
export default createWorker();
