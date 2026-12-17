import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import net from 'node:net';

const ORIGIN = 'https://restroom.example.test';
const KEY = 'a'.repeat(64);
const OWNER = 'b'.repeat(64);
async function run(t, enabled) {
  const dir = await mkdtemp(join(tmpdir(), 'restroom-test-'));
  const reserved = net.createServer();
  reserved.listen(0, '127.0.0.1');
  await once(reserved, 'listening');
  const { port } = reserved.address();
  await new Promise(resolve => reserved.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, MODERATOR_ORIGIN: ORIGIN, MODERATOR_KEY: enabled ? KEY : '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => { if (child.exitCode === null) { child.kill(); await once(child, 'exit'); } await rm(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + port;
  let ready = false;
  for (let i=0;i<60;i++) {
    try { if ((await fetch(base + '/api/health')).ok) { ready=true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(ready, 'local server started');
  const call = (path, method='GET', body, headers={}) => fetch(base+path,{
    method, headers: body && !(body instanceof FormData) ? {'Content-Type':'application/json',...headers} : headers,
    body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
  });
  return {call, dir};
}

test('map works without moderation configured', async(t) => {
  const {call} = await run(t, false);
  assert.match(await (await call('/')).text(), /Restroom Pinpoint/);
  assert.deepEqual(await (await call('/api/spots')).json(), []);
  assert.deepEqual(await (await call('/api/moderation/session')).json(), {enabled:false,active:false});
  assert.equal((await call('/api/moderation/session','POST',{key:KEY},{Origin:ORIGIN})).status,404);
});

test('owner can publish, remove and restore with attribution; legacy ownership remains', async(t) => {
  const {call,dir} = await run(t,true);
  const known = () => ({Origin:ORIGIN});
  const spot = (title,ownerToken) => ({lat:52.5,lng:13.4,title,ownerToken});
  const body = new FormData();
  for (const [k,v] of Object.entries(spot('Legacy place',OWNER))) body.append(k,v);
  body.append('photos',new Blob(['test bytes'],{type:'image/png'}),'fixture.png');
  const legacyResponse = await call('/api/spots','POST',body);
  assert.equal(legacyResponse.status,201);
  const legacy = await legacyResponse.json();
  assert.equal((await call(legacy.photos[0])).status,200);
  assert.equal((await call('/api/spots/'+legacy.id,'PUT',{...spot('Updated by browser',OWNER), keepPhotos: legacy.photos})).status,200);
  assert.equal((await call('/api/moderation/spots/'+legacy.id,'DELETE',undefined,known())).status,401);

  const login = await call('/api/moderation/session','POST',{key:KEY},known());
  assert.equal(login.status,204);
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie,/__Host-restroom-moderator=.*HttpOnly.*Secure.*SameSite=Strict/);
  const auth = {...known(),Cookie:cookie.split(';')[0]};
  assert.deepEqual(await (await call('/api/moderation/session','GET',undefined,auth)).json(),{enabled:true,active:true});
  assert.equal((await call('/api/moderation/spots/'+legacy.id,'DELETE',undefined,{Cookie:auth.Cookie})).status,403);

  const created = await call('/api/moderation/spots','POST',spot('Staff place'),auth);
  assert.equal(created.status,201);
  const staff = await created.json();
  assert.equal(staff.createdByModerator,true);
  assert.equal(staff.ownerHash,undefined);
  assert.equal((await call('/api/moderation/spots/'+legacy.id,'DELETE',undefined,auth)).status,204);
  assert.equal((await call(legacy.photos[0])).status,404);
  assert.deepEqual((await (await call('/api/spots')).json()).map(p=>p.id),[staff.id]);
  assert.equal((await call('/api/spots/'+legacy.id,'PUT',spot('Hidden place',OWNER))).status,404);
  assert.equal((await call('/api/moderation/spots/'+legacy.id+'/restore','POST',undefined,auth)).status,204);
  assert.equal((await call(legacy.photos[0])).status,200);
  assert.equal((await call('/api/spots/'+legacy.id,'PUT',{...spot('Legacy still owns it',OWNER), keepPhotos: legacy.photos})).status,200);
  const saved = JSON.parse(await readFile(join(dir,'spots.json'),'utf8'));
  assert.deepEqual(saved.moderationLog.map(x=>[x.actor,x.action]), [['site-owner','add'],['site-owner','remove'],['site-owner','restore']]);
  assert.equal((await call('/api/moderation/session','DELETE',undefined,auth)).status,204);
  assert.equal((await call('/api/moderation/spots/'+legacy.id,'DELETE',undefined,auth)).status,401);
});
