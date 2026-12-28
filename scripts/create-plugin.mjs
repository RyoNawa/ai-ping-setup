#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export function connectionManifest(id, origin) {
  if (!/^plugin_asdk_app_[A-Za-z0-9_]+$/.test(id || '')) throw Error('Use the plugin_asdk_app ID returned for your own MCP connection.');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '') || url.port) throw Error('Use your relay HTTPS origin without credentials, path or query.');
  return {
    manifest: {
      name:'ai-ping', version:'1.0.0-preview.1',
      description:'Let your AI get your attention through your Android Clock app.',
      author:{name:'AI ping'}, apps:'./.app.json',
      interface:{displayName:'AI ping',developerName:'AI ping',category:'Productivity',
        shortDescription:'A short timer or a scheduled alarm when a decision needs you.',
        longDescription:'Use your own private relay to request timers and alarms from Google Clock. Configure and test the Android app before use.',
        websiteURL:url.origin,composerIcon:'./assets/icon.png',logo:'./assets/icon.png'}
    },
    apps:{apps:{'ai-ping':{id:id.slice('plugin_'.length)}}}
  };
}

function main() {
  const [id, origin, output, ...extra] = process.argv.slice(2);
  if (!output || extra.length) throw Error('Usage: node scripts/create-plugin.mjs <plugin_asdk_app_ID> <https://your-relay> <new-output-directory>');
  const config=connectionManifest(id,origin),target=path.resolve(output);
  if (fs.existsSync(target)) throw Error('Output already exists; use a new directory.');
  const root=fileURLToPath(new URL('../',import.meta.url));
  fs.mkdirSync(path.join(target,'.codex-plugin'),{recursive:true});
  fs.mkdirSync(path.join(target,'assets'));
  fs.writeFileSync(path.join(target,'.codex-plugin/plugin.json'),JSON.stringify(config.manifest,null,2)+'\n');
  fs.writeFileSync(path.join(target,'.app.json'),JSON.stringify(config.apps,null,2)+'\n');
  fs.copyFileSync(path.join(root,'assets/icon.png'),path.join(target,'assets/icon.png'));
  fs.writeFileSync(path.join(target,'README.md'),'# AI ping\n\nThis plugin uses your registered MCP connection. Set up the Android app, verify a silent receipt, then confirm one audible test with the phone owner. A dispatch receipt is not proof of ringing.\n');
  console.log(JSON.stringify({directory:target,contains_credentials:false}));
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {main();} catch(e) {console.error(e.message);process.exitCode=1;}
}
