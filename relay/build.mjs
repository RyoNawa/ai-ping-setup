import fs from 'node:fs';
const manifest=JSON.parse(fs.readFileSync('.openai/hosting.json','utf8'));
const config=JSON.parse(fs.readFileSync('bridge.config.json','utf8'));
if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(config.device_id||'') || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(config.android_package||'')) throw Error('Invalid bridge configuration');
const icon=fs.readFileSync('assets/icon.png');
let source=fs.readFileSync('worker.template.mjs','utf8');
source=source.replace('__DEVICE_ID__',JSON.stringify(config.device_id)).replace('__ANDROID_PACKAGE__',JSON.stringify(config.android_package));
source=source.replace('__ICON_BASE64__',JSON.stringify(icon.toString('base64'))).replace('__TOOL_DEFINITIONS__',fs.readFileSync('tools.json','utf8').trim()).replace('__PAGE_HTML__',JSON.stringify(fs.readFileSync('index.html','utf8')));
fs.rmSync('dist',{recursive:true,force:true});
fs.mkdirSync('dist/server',{recursive:true});
// Sites packages the server build separately from the source checkout.
// Copy only the hosting manifest and the reviewed Drizzle migration files.
fs.mkdirSync('dist/server/.openai',{recursive:true});
fs.copyFileSync('.openai/hosting.json','dist/server/.openai/hosting.json');
fs.mkdirSync('dist/server/drizzle/meta',{recursive:true});
for (const file of ['0000_petite_zarda.sql','0001_diagnostics.sql',
                    'meta/_journal.json','meta/0000_snapshot.json','meta/0001_snapshot.json']) {
  fs.copyFileSync('drizzle/'+file,'dist/server/drizzle/'+file);
}
fs.writeFileSync('dist/server/index.js',source);
const module=await import('./dist/server/index.js?check='+Date.now());
if(typeof module.default?.fetch!=='function') throw Error('Worker fetch is missing');
console.log('AI ping Worker built.');
