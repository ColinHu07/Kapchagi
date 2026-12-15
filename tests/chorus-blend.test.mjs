import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeChorus, cueForRecording, finalChorus } from '../app/lib/chorus-blend.ts';

test('a song with the same filename or byte count cannot accidentally get the preset', async () => {
  const file = new File([new Uint8Array(3646602)], 'Olivia Rodrigo - stupid song (Official Music Video).mp3');
  assert.equal(await cueForRecording(file), undefined);
  assert.equal(await cueForRecording(new Blob(['unrelated'])), undefined);
});

test('a stereo blend keeps the verse and late chorus, avoids hard cuts and fades after the vocal', () => {
  const rate = 8000;
  const channels = [1,-1].map(sign => {
    const src = new Float32Array(rate * 210).fill(0.15 * sign);
    src.fill(0.8, rate*41, rate*171);
    src.fill(-0.2 * sign, rate*171);
    return src;
  });
  const { buffer, grid, duration } = arrangeChorus(channels,rate,finalChorus);
  assert.equal(duration,73.15);
  assert.equal(grid.offset + grid.lift * grid.period,39.9);
  const wav = new DataView(buffer);
  assert.equal(wav.getUint32(40,true),rate*duration*4);
  const sample = (i,c=0) => wav.getInt16(44+4*i+2*c,true)/32767;
  assert.ok(sample(36*rate)>0.2);
  assert.ok(sample(45*rate)<-0.09);
  for(let i=36*rate;i<41*rate;i++){
    assert.ok(Math.abs(sample(i) - sample(i-1)) < 0.001);
    assert.equal(sample(i)+sample(i,1),0);
  }
  assert.ok(sample(69*rate)<-0.09);
  assert.equal(sample(rate*duration-1),0);
  assert.throws(()=>arrangeChorus(channels,rate,{...finalChorus,end:230}));
});

test('trim the quiet lead-in once across both channels and shift the beat grid with it', () => {
  const rate = 8000;
  const left = new Float32Array(rate*210), right = new Float32Array(left.length);
  right.fill(0.1,2.36*rate,2.5*rate);
  left.fill(0.2,2.4*rate,2.5*rate);
  const { buffer, grid, duration } = arrangeChorus([left,right],rate,finalChorus);
  const wav = new DataView(buffer);
  const at = (ms,c) => wav.getInt16(44+4*ms*8+2*c,true);
  assert.equal(at(15,1),0);
  assert.ok(at(16,1)>0);
  assert.equal(at(55,0),0);
  assert.ok(at(56,0)>0);
  assert.equal(grid.lift,80);
  assert.ok(Math.abs(grid.offset+grid.lift*grid.period-37.556)<1e-6);
  assert.equal(duration,70.806);
});

test('a mono instrumental is already fading in a bar before the vocal', () => {
  const src = new Float32Array(8000*210);
  src.fill(0.2,171*8000);
  const { buffer } = arrangeChorus([src],8000,finalChorus);
  const at = t => new DataView(buffer).getInt16(44+2*Math.round(t*8000),true);
  assert.equal(at(36),0);
  assert.ok(at(38)>0 && at(38)<at(40) && at(40)<at(48));
});

test('the full music-video preset is a continuous 3:29 with aligned markers and the complete vocal', async () => {
  const { fullRecording } = await import('../app/lib/chorus-blend.ts');
  const rate = 8000;
  const src = new Float32Array(rate*217);
  for (let i=2.36*rate;i<src.length;i++) src[i]=0.4*Math.cos(i/193);
  const {buffer,duration,grid}=fullRecording([src],rate,finalChorus);
  const out=new DataView(buffer);
  assert.equal(duration,209);
  assert.equal(out.byteLength,44+2*209*rate);
  assert.equal(grid.lift,151);
  assert.ok(Math.abs(grid.offset+369*grid.period-(175.4-2.344))<1e-6);
  for(let i=0;i<206*rate;i+=419) {
    assert.ok(Math.abs(out.getInt16(44+2*i,true)-src[i+18752]*32767*0.97)<1);
  }
  assert.equal(out.getInt16(out.byteLength-2,true),0);
  assert.throws(()=>fullRecording([src.slice(0,60*rate)],rate,finalChorus));
});

test('recap keeps the original through verse two and crossfades to the last vocal with a natural release', async () => {
  const {fullRecording}=await import('../app/lib/chorus-blend.ts');
  const rate=8000;
  const src=new Float32Array(217*rate).fill(0.2);
  src.fill(0,0,2.36*rate);
  src.fill(-0.4,175*rate);
  const {buffer,duration,grid}=fullRecording([src],rate,finalChorus,true);
  assert.equal(duration,134);
  assert.equal(grid.lift,151);
  assert.ok(grid.accents.at(-1)*grid.period+grid.offset>131);
  const wav=new DataView(buffer);
  const sample=i=>wav.getInt16(44+2*i,true)/32767;
  assert.ok(sample(16*8)>0.19);
  assert.ok(sample(112*rate)>0.19);
  assert.ok(sample(132*rate)<-0.38);
  for(let i=112*rate;i<134*rate;i++)assert.ok(Math.abs(sample(i)-sample(i-1))<0.001);
  assert.equal(sample(134*rate-1),0);
  assert.throws(()=>fullRecording([src.slice(0,200*rate)],rate,finalChorus,true));
});
