import test from 'node:test';
import assert from 'node:assert/strict';
import { failFlow, flowKey, preparePicker, readFlow, startFlow } from '../app/lib/google-picker-flow.ts';

const id = '15e54029-7119-4a46-86bc-b92f895b41d0';
function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key,value) => values.set(key,value), removeItem: key => values.delete(key) };
}

test('Google tab signs in and opens its picker without an active opener', async () => {
  const storage = memoryStorage();
  startFlow(storage, id);
  let connected = false, sessions = 0;
  const session = { id:'selection', pickerUri:'https://photos.google.com/picker/test/autoclose', expireTime:new Date(Date.now()+3600000).toISOString() };
  const request = async (path, init) => {
    if (path.endsWith('/status')) return { configured:true, connected };
    assert.equal(init.method,'POST'); sessions++; return session;
  };
  assert.equal(await preparePicker(id, storage, request), '/api/google-photos/connect?flow='+id);
  assert.equal(sessions,0);
  connected = true; // Callback returns into this same Google tab.
  assert.equal(await preparePicker(id, storage, request), session.pickerUri);
  // A suspended phone tab can discover the selection after it becomes active.
  assert.deepEqual(readFlow(storage,id).session,session);
  assert.equal(await preparePicker(id, storage, request), session.pickerUri);
  assert.equal(sessions,1,'Opening the fallback link must reuse the selection');
});

test('cancelled sign-in, expired handles, disabled storage and invalid flows are recoverable', async () => {
  const storage = memoryStorage();
  failFlow(storage,id,'Google sign-in was cancelled.');
  assert.equal(readFlow(storage,id).state,'error');
  storage.setItem(flowKey(id),JSON.stringify({state:'waiting',createdAt:Date.now()-3600001}));
  assert.equal(readFlow(storage,id),null);
  assert.equal(storage.getItem(flowKey(id)),null);
  assert.throws(()=>startFlow({setItem(){throw new Error('blocked');}},id),/Allow website storage/);
  assert.throws(()=>flowKey('https://evil.test'),/Open Google Photos from your scrapbook/);
  await assert.rejects(preparePicker(id,storage,async()=>({configured:false})),/setup is not finished/);
});
