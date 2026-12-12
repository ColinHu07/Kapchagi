import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { makeThumbnail } from '../app/lib/media-store.ts';

const code = await readFile(new URL('../public/ai/clip-kernel-v1.wasm', import.meta.url));
const compiled = new WebAssembly.Module(code);

test('small SIMD kernel reuses scratch and matches scalar quantized projections', () => {
  assert.ok(code.byteLength < 16384);
  const memory = new WebAssembly.Memory({ initial: 32, maximum: 32 });
  const { pack, dense, __heap_base } = new WebAssembly.Instance(compiled, { env: { memory, exp: Math.exp } }).exports;
  const tmp = __heap_base.value;
  const rows = 5, inputs = 16, columns = 8;
  const x = Float32Array.from({ length: rows * inputs }, (_, i) => i === 0 ? -100 : i === 1 ? 155 : i-40);
  const weights = Uint8Array.from({ length: inputs * columns }, (_, i) => i*41 % 256);
  const scales = Float32Array.from({ length: columns }, (_, i) => (i+1)/128);
  const zeros = Int16Array.from({ length: columns }, (_, i) => 108 + i*7);
  const bias = Float32Array.from({ length: columns }, (_, i) => i/16);
  const expected = Float32Array.from({ length: rows * columns }, (_, i) => {
    const row = Math.floor(i/columns), column = i%columns;
    let dot = 0;
    for (let k=0; k<inputs; k++) dot += x[row*inputs+k] * (weights[k*columns+column]-zeros[column]);
    return dot * scales[column] + bias[column];
  });
  for (const transpose of [0,1]) {
    const input = transpose ? weights.map((_,i) => weights[(i%inputs)*columns+Math.floor(i/inputs)]) : weights;
    const data = [x,input,scales,zeros,bias].map((values,i) => {
      const offset = tmp + (i+1)*1024;
      new values.constructor(memory.buffer,offset,values.length).set(values);
      return offset;
    });
    const [a,w,s,z,b] = data;
    pack(tmp,w,inputs,columns,transpose);
    const out = new Float32Array(memory.buffer,tmp+6144,expected.length+1);
    for (let run=0; run<3; run++) {
      out.fill(-1);
      dense(tmp,a,out.byteOffset,rows,inputs,columns,w,s,z,b);
      assert.deepEqual(out.subarray(0,-1),expected);
      assert.equal(out.at(-1),-1);
    }
  }
});

test('attention normalizes over all 50 tokens without leaking values between heads', () => {
  const memory = new WebAssembly.Memory({initial:32,maximum:32});
  const { attend, __heap_base } = new WebAssembly.Instance(compiled,{env:{memory,exp:Math.exp}}).exports;
  const len = 50*768;
  const [q,k,v,out] = [0,1,2,3].map(i=>new Float32Array(memory.buffer,__heap_base.value+i*len*4,len));
  for (let i=0; i<len; i++) v[i] = Math.floor(i/768) + i%768;
  attend(q.byteOffset,k.byteOffset,v.byteOffset,out.byteOffset);
  for (let i=0; i<len; i++) assert.equal(out[i],24.5+i%768);
});

test('only one decoder at a time, with cancellation and resource cleanup',async t => {
  const names = ['HTMLVideoElement','Image','document','createImageBitmap'];
  const old = names.map(name=>Object.getOwnPropertyDescriptor(globalThis,name));
  t.after(()=>names.forEach((name,i)=>old[i] ? Object.defineProperty(globalThis,name,old[i]) : delete globalThis[name]));
  globalThis.HTMLVideoElement = class {};
  globalThis.Image = class { removeAttribute() {} };
  const canvases = [];
  globalThis.document = { createElement() {
    const canvas = { getContext:()=>({drawImage(){}}), toBlob:fn=>fn(new Blob(['thumbnail'])) };
    canvases.push(canvas);
    return canvas;
  }};
  let active=0, high=0, closed=0;
  globalThis.createImageBitmap = async (_,options)=>{
    high=Math.max(high,++active);
    await new Promise(resolve=>setTimeout(resolve,1));
    assert.equal(options.resizeWidth,320);
    return {width:320,height:240,close(){active--;closed++;}};
  };
  const normal=new AbortController(), cancelled=new AbortController();
  const submit=signal=>makeThumbnail(new Blob(['file']),'image',signal,{width:4000,height:3000});
  const jobs=[submit(normal.signal),submit(cancelled.signal),submit(normal.signal)];
  cancelled.abort();
  const results=await Promise.allSettled(jobs);
  assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected','fulfilled']);
  assert.equal(results[1].reason.name,'AbortError');
  assert.equal(results[0].value.width,4000);
  assert.equal(high,1);
  assert.equal(closed,2);
  assert.ok(canvases.every(canvas=>canvas.width===0 && canvas.height===0));
});
