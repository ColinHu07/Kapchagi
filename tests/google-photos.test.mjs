import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { seal, unseal, randomSecret, GOOGLE_SCOPE, googleItemEligible, validateMediaUrl } from '../app/lib/google-photos-core.ts';

const origin = 'https://kapchagi.test';
const key = randomSecret();
const photo = { id: 'photo-1', type: 'PHOTO', createTime: '2026-07-01T00:00:00Z', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/test-photo', filename: 'IMG_1234.jpg', mediaFileMetadata: { width: 4000, height: 3000, cameraMake: 'Apple', cameraModel: 'iPhone' } } };

test('camera and date filters use Google capture metadata', () => {
  assert.equal(googleItemEligible(photo), true);
  assert.equal(googleItemEligible({ ...photo, createTime: '2025-12-31T23:59:59Z' }), false);
  assert.equal(googleItemEligible({ ...photo, createTime: '2026-01-01T00:00:00Z' }), true);
  assert.equal(googleItemEligible({ ...photo, mediaFile: { ...photo.mediaFile, filename: 'Screenshot 2026.png' } }), false);
  assert.equal(googleItemEligible({ ...photo, mediaFile: { ...photo.mediaFile, mediaFileMetadata: {} } }), true);
  assert.equal(googleItemEligible({ ...photo, createTime: 'bad' }), false);
  assert.equal(googleItemEligible({ ...photo, type: 'VIDEO', mediaFile: { ...photo.mediaFile, mediaFileMetadata: { videoMetadata: { processingStatus: 'PROCESSING' } } } }), false);
  for (const url of ['http://lh3.googleusercontent.com/a','https://googleusercontent.com.evil.test/a','https://evil.test/a','https://user:pass@lh3.googleusercontent.com/a']) assert.throws(() => validateMediaUrl(url));
});

test('encrypted credentials are bound to their user and purpose', async () => {
  const ciphertext = await seal({ token: 'test-secret' }, key, 'alice', 'tokens', 60);
  assert.ok(!ciphertext.includes('test-secret'));
  assert.equal((await unseal(ciphertext, key, 'alice', 'tokens')).token, 'test-secret');
  await assert.rejects(unseal(ciphertext, key, 'bob', 'tokens'));
  await assert.rejects(unseal(ciphertext, key, 'alice', 'media'));
  await assert.rejects(unseal(ciphertext.slice(0,-10) + 'tampered00', key, 'alice', 'tokens'));
});

test('built Google integration isolates users and completes the picker flow', async t => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(await readFile(new URL('../drizzle/0001_boring_silver_surfer.sql', import.meta.url), 'utf8'));
  const adapter = { prepare(query) { const statement = sql.prepare(query); let args = []; return { bind(...values) { args=values;return this; }, async first() { return statement.get(...args) || null; }, async all() { return { results: statement.all(...args) }; }, async run() { const result=statement.run(...args); return { success:true,meta:{changes:Number(result.changes)} }; } }; }, async batch(statements) { return Promise.all(statements.map(s=>s.run())); } };
  const env = { DB: adapter, ASSETS: { fetch: async()=>new Response(null,{status:404}) }, GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-client-secret',GOOGLE_TOKEN_ENCRYPTION_KEY:key,GOOGLE_REDIRECT_URI:origin+'/api/google-photos/callback' };
  globalThis.kapchagiTestEnv=env;
  const hooks=registerHooks({resolve(specifier,context,nextResolve){
    if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env=globalThis.kapchagiTestEnv;',shortCircuit:true};
    return nextResolve(specifier,context);
  }});
  t.after(()=>{hooks.deregister();delete globalThis.kapchagiTestEnv;});
  let refreshes=0, apiCalls=0, revoked=false, refreshError;
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async (input, init={}) => {
    const req=new Request(input,init); const url=new URL(req.url);apiCalls++;
    if(url.href==='https://oauth2.googleapis.com/token') {
      const body=new URLSearchParams(await req.text());
      assert.equal(body.get('client_secret'),'test-client-secret');
      if(body.get('grant_type')==='refresh_token') {
        refreshes++;
        if(refreshError) return Response.json({error:refreshError},{status:refreshError==='invalid_grant'?400:503});
      }
      else { assert.ok(body.get('code_verifier'));assert.equal(body.get('redirect_uri'),env.GOOGLE_REDIRECT_URI); }
      return Response.json({access_token:'test-access-token',refresh_token:'test-refresh-token',expires_in:3600,scope:GOOGLE_SCOPE});
    }
    if(url.href==='https://oauth2.googleapis.com/revoke') {revoked=true;return new Response('');}
    if(url.hostname==='cdn.googlevideo.com') {
      assert.equal(req.headers.get('authorization'),null);
      return new Response('clip',{headers:{'content-type':'application/octet-stream'}});
    }
    if(url.pathname.endsWith('=dv')) return Response.redirect('https://cdn.googlevideo.com/signed',302);
    assert.match(req.headers.get('authorization'),/^Bearer test-access-token$/);
    if(url.pathname==='/v1/sessions' && req.method==='POST') return Response.json({id:'google-session',pickerUri:'https://photos.google.com/picker/test',expireTime:new Date(Date.now()+3600000).toISOString(),pollingConfig:{pollInterval:'5s',timeoutIn:'600s'}});
    if(url.pathname==='/v1/sessions/google-session') return req.method==='DELETE'?new Response(null,{status:204}):Response.json({mediaItemsSet:true});
    if(url.pathname==='/v1/mediaItems') {
      assert.equal(url.searchParams.get('sessionId'),'google-session');
      return Response.json(url.searchParams.has('pageToken')?{mediaItems:[{...photo,id:'photo-2',createTime:'2026-12-08T19:00:00Z',mediaFile:{...photo.mediaFile,mediaFileMetadata:{}}}]}:{mediaItems:[photo,{...photo,id:'old',createTime:'2025-01-01T00:00:00Z'},{...photo,id:'screen',mediaFile:{...photo.mediaFile,filename:'screenshot.png'}}],nextPageToken:'next-page'});
    }
    if(url.hostname==='lh3.googleusercontent.com') return new Response(new Uint8Array([255,216,255,217]),{headers:{'content-type':'image/jpeg'}});
    throw new Error('Unexpected network request '+url.origin+url.pathname);
  };
  t.after(()=>{globalThis.fetch=originalFetch;sql.close();});
  const {default:worker}=await import('../dist/server/index.js');
  const request=(path,{user='alice',method='GET',headers={}}={})=>worker.fetch(new Request(origin+path,{method,headers:{...(user?{'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'}:{}),...(method==='GET'?{}:{origin}),...headers}}),env,{waitUntil(){},passThroughOnException(){}});
  assert.equal((await request('/api/google-photos/status',{user:null})).status,401);
  assert.deepEqual(await(await request('/api/google-photos/status')).json(),{configured:true,connected:false});
  const flow='15e54029-7119-4a46-86bc-b92f895b41d0';
  const start=await request('/api/google-photos/connect?flow='+flow);assert.equal(start.status,302);
  const authorization=new URL(start.headers.get('location'));assert.equal(authorization.origin,'https://accounts.google.com');assert.equal(authorization.searchParams.get('scope'),GOOGLE_SCOPE);assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
  const cookie=start.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Lax/);
  const state=authorization.searchParams.get('state');
  assert.equal((await unseal(cookie.split(';')[0].split('=')[1],key,'alice','oauth')).state,state);
  const bad=await request('/api/google-photos/callback?code=test-code&state=wrong',{headers:{cookie:cookie.split(';')[0]}});assert.ok(bad.headers.get('location').endsWith('/google-photos?flow='+flow+'&google=error'));
  assert.equal(apiCalls,0);
  const callback=await request('/api/google-photos/callback?code=test-code&state='+state,{headers:{cookie:cookie.split(';')[0]}});assert.equal(apiCalls,1,'OAuth should reach token exchange');assert.ok(callback.headers.get('location').endsWith('/google-photos?flow='+flow+'&google=connected'), 'Expected successful callback; connection rows: '+sql.prepare('SELECT count(*) AS n FROM google_connections').get().n);
  const stored=sql.prepare('SELECT * FROM google_connections').get();assert.ok(!stored.encrypted_tokens.includes('test-access-token'));
  assert.deepEqual(await(await request('/api/google-photos/status')).json(),{configured:true,connected:true});
  assert.equal((await request('/api/google-photos/sessions',{method:'POST',headers:{origin:'https://evil.test'}})).status,403);
  const sessionResponse=await request('/api/google-photos/sessions',{method:'POST'});assert.equal(sessionResponse.status,200);const session=await sessionResponse.json();assert.equal(session.pickerUri,'https://photos.google.com/picker/test');
  const count=apiCalls;assert.equal((await request('/api/google-photos/sessions/'+session.id,{user:'bob'})).status,404);assert.equal(apiCalls,count);
  assert.equal((await(await request('/api/google-photos/sessions/'+session.id)).json()).mediaItemsSet,true);
  const page=await(await request('/api/google-photos/sessions/'+session.id+'/media')).json();assert.equal(page.items.length,1);assert.equal(page.skipped,2);assert.equal(page.nextPageToken,'next-page');assert.ok(!JSON.stringify(page).includes('googleusercontent.com'));
  const next=await(await request('/api/google-photos/sessions/'+session.id+'/media?pageToken=next-page')).json();assert.equal(next.items[0].id,'photo-2');assert.equal(next.items[0].captureTime,'2026-12-08T19:00:00.000Z');assert.equal(next.skipped,0);
  const clipTicket=await seal({sessionId:session.id,url:photo.mediaFile.baseUrl,kind:'VIDEO'},key,'alice','media',3600);
  const clipPath='/api/google-photos/content?ticket='+clipTicket;
  assert.equal((await request(clipPath)).headers.get('content-type'),'video/mp4');
  assert.equal((await request(clipPath+'&fallback=1')).headers.get('content-type'),'image/jpeg');
  assert.notEqual((await request(page.items[0].contentUrl,{user:'bob'})).status,200);
  const media=await request(page.items[0].contentUrl);assert.equal(media.status,200);assert.equal(media.headers.get('cache-control'),'private, no-store');assert.equal((await media.arrayBuffer()).byteLength,4);
  const expired=await seal({access_token:'expired',refresh_token:'test-refresh-token',expiresAt:0,scope:GOOGLE_SCOPE},key,'alice','tokens');sql.prepare('UPDATE google_connections SET encrypted_tokens=? WHERE user_id=?').run(expired,'alice');
  refreshError='temporarily_unavailable';
  const busy=await request('/api/google-photos/sessions',{method:'POST'});
  assert.equal(busy.status,502);
  assert.equal((await busy.json()).error,'google_unavailable');
  assert.equal((await(await request('/api/google-photos/status')).json()).connected,true);
  refreshError=undefined;
  assert.equal((await request('/api/google-photos/sessions/'+session.id)).status,200);assert.equal(refreshes,2);
  await request('/api/google-photos/sessions/'+session.id,{method:'DELETE'});assert.equal((await request(page.items[0].contentUrl)).status,404);
  await request('/api/google-photos/disconnect',{method:'POST'});assert.equal(revoked,true);assert.deepEqual(await(await request('/api/google-photos/status')).json(),{configured:true,connected:false});
  sql.prepare('INSERT INTO google_connections (user_id, version, encrypted_tokens, updated_at) VALUES (?, ?, ?, ?)').run('alice','expired',expired,Date.now());
  refreshError='invalid_grant';
  const stale=await request('/api/google-photos/sessions',{method:'POST'});
  assert.equal(stale.status,401);
  assert.equal((await stale.json()).error,'google_reconnect');
  assert.equal((await(await request('/api/google-photos/status')).json()).connected,false);
});
