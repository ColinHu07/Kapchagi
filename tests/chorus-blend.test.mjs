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
    src.fill(0.8, rate*40, rate*174);
    src.fill(-0.2 * sign, rate*174);
    return src;
  });
  const { buffer, grid, duration } = arrangeChorus(channels,rate,finalChorus);
  assert.equal(duration,71.275);
  assert.equal(grid.offset + grid.lift * grid.period,38.025);
  const wav = new DataView(buffer);
  assert.equal(wav.getUint32(40,true),rate*duration*4);
  const sample = (i,c=0) => wav.getInt16(44+4*i+2*c,true)/32767;
  assert.ok(sample(36*rate)>0.2);
  assert.ok(sample(40*rate)<-0.09);
  for(let i=37*rate;i<40*rate;i++){
    assert.ok(Math.abs(sample(i) - sample(i-1)) < 0.001);
    assert.equal(sample(i)+sample(i,1),0);
  }
  assert.ok(sample(69*rate)<-0.09);
  assert.equal(sample(rate*duration-1),0);
  assert.throws(()=>arrangeChorus(channels,rate,{...finalChorus,end:230}));
});
