import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { randomSecret, seal, GOOGLE_SCOPE } from '../app/lib/google-photos-core.ts';

test('picker requests run in the deployed Worker runtime and never forward credentials on redirects', async t => {
  const config = JSON.parse(await readFile('dist/server/wrangler.json','utf8'));
  const key = randomSecret();
  const files = await readdir('dist/server', { recursive:true });
  const modules = ['index.js', ...files.filter(file=>file.endsWith('.js') && file!=='index.js')].map(file=>({type:'ESModule',path:'dist/server/'+file}));
  let redirect = false, requests = 0;
  const mf = new Miniflare({
    modules,
    compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags,
    d1Databases:['DB'], r2Buckets:['MEDIA'],
    bindings:{GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-secret',GOOGLE_TOKEN_ENCRYPTION_KEY:key,GOOGLE_REDIRECT_URI:'https://kapchagi.test/api/google-photos/callback'},
    serviceBindings:{ASSETS:()=>new Response(null,{status:404})},
    outboundService:async request => {
      requests++;
      assert.equal(request.url,'https://photospicker.googleapis.com/v1/sessions');
      assert.equal(request.headers.get('authorization'),'Bearer test-access-token');
      if (redirect) return new Response(null,{status:302,headers:{location:'https://unexpected.test/steal'}});
      return Response.json({id:'google-session',pickerUri:'https://photos.google.com/picker/test',expireTime:new Date(Date.now()+3600000).toISOString()});
    },
  });
  t.after(()=>mf.dispose());
  const db = await mf.getD1Database('DB');
  const migration = await readFile('drizzle/0001_boring_silver_surfer.sql','utf8');
  for (const statement of migration.split('--> statement-breakpoint')) await db.prepare(statement).run();
  const encrypted = await seal({access_token:'test-access-token',expiresAt:Date.now()+3600000,scope:GOOGLE_SCOPE},key,'alice','tokens');
  await db.prepare('INSERT INTO google_connections (user_id, version, encrypted_tokens, updated_at) VALUES (?, ?, ?, ?)').bind('alice','version',encrypted,Date.now()).run();
  const create = () => mf.dispatchFetch('https://kapchagi.test/api/google-photos/sessions',{method:'POST',headers:{origin:'https://kapchagi.test','oai-authenticated-user-id':'alice'}});
  const response = await create();
  assert.equal(response.status,200,await response.clone().text());
  assert.equal((await response.json()).pickerUri,'https://photos.google.com/picker/test');
  redirect = true;
  assert.equal((await create()).status,502);
  assert.equal(requests,2,'A redirect must not send the bearer token to another host');
});
