// Fixed-shape ViT-B/32 inference for this exact pinned ONNX export. We never
// compile the ONNX operator library or allocate an inference graph per photo.
import { VISUAL_MODEL, VISUAL_REVISION } from './visual-model';

export const weightsUrl = `https://huggingface.co/${VISUAL_MODEL}/resolve/${VISUAL_REVISION}/onnx/vision_model_quantized.onnx`;
const digest = '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299';
const weightBytes = 89117001;
const width = 768, patches = 49, tokens = patches + 1, expanded = 3072;
const pages = 96 * 16; // 96 MiB for the weights, scratch, and every activation.
type Kernel = {
  __heap_base: WebAssembly.Global;
  pack(tmp: number, w: number, k: number, n: number, transpose: number): void;
  dense(tmp: number, x: number, y: number, m: number, k: number, n: number, w: number, scale: number, zero: number, bias: number): void;
  attend(q: number, k: number, v: number, output: number): void;
};

async function loadWeights(bytes: Uint8Array<ArrayBuffer>, progress: (percent: number) => void) {
  let cache: Cache | undefined;
  try { cache = await caches.open('transformers-cache'); } catch { /* Private browsing. */ }
  const cached = await cache?.match(weightsUrl).catch(() => undefined);
  const response = cached ?? await fetch(weightsUrl, { credentials: 'omit' });
  if (!response.ok || !response.body) throw new Error('Could not download the photo model.');
  const reader = response.body.getReader();
  let offset = 0, last = -1;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes.set(value, offset);
      offset += value.byteLength;
      const percent = Math.floor(offset * 100 / bytes.length);
      if (percent !== last) progress(last = percent);
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (offset !== bytes.length || Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') !== digest)
      throw new Error('Incomplete photo model. Try again.');
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (cached) await cache?.delete(weightsUrl).catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  // Cache the verified, unmodified file before rearranging the weights in place.
  if (!cached && cache) await cache.put(weightsUrl, new Response(bytes)).catch(() => undefined);
}

// Read just the initializers from the hash-verified file. All large weights are
// views into the model. Only small scales, zero points and biases need alignment.
function initializers(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const decoder = new TextDecoder();
  const tensors = new Map<string, Uint8Array | Float32Array | Int16Array>();
  let pos = 0;
  function integer() {
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = bytes[pos++];
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
    throw new Error('Invalid photo model.');
  }
  function fields(end: number, read: (field: number, stop: number) => void) {
    while (pos < end) {
      const key = integer(), wire = key & 7;
      if (wire === 0) { integer(); continue; }
      const length = wire === 2 ? integer() : wire === 5 ? 4 : 8;
      const stop = pos + length;
      read(key >>> 3, stop);
      pos = stop;
    }
  }
  fields(bytes.length, (field, end) => {
    if (field !== 7) return; // ModelProto.graph
    fields(end, (field, end) => {
      if (field !== 5) return; // GraphProto.initializer
      let name = '', data: Uint8Array | Float32Array | Int16Array | undefined;
      fields(end, (field, stop) => {
        if (field === 8) name = decoder.decode(bytes.subarray(pos, stop));
        if (field === 9) data = bytes.subarray(pos, stop);
        if (field === 4) {
          const scales = new Float32Array((stop - pos) / 4);
          for (let j = 0; pos < stop; pos += 4) scales[j++] = view.getFloat32(pos, true);
          data = scales;
        }
        if (field === 5) {
          const zeros = [];
          while (pos < stop) zeros.push(integer());
          data = Int16Array.from(zeros);
        }
      });
      if (name && data) tensors.set(name, data);
    });
  });
  return (name: string) => {
    const value = tensors.get(name);
    if (!value) throw new Error('Unexpected photo model tensor ' + name);
    return value;
  };
}

function layerNorm(input: Float32Array, output: Float32Array, weight: Float32Array, bias: Float32Array, count: number) {
  for (let row = 0; row < count; row++) {
    const offset = row * width;
    let mean = 0, variance = 0;
    for (let i = 0; i < width; i++) mean += input[offset + i];
    mean /= width;
    for (let i = 0; i < width; i++) variance += (input[offset + i] - mean) ** 2;
    const inv = 1 / Math.sqrt(variance / width + 1e-5);
    for (let i = 0; i < width; i++) output[offset + i] = (input[offset + i] - mean) * inv * weight[i] + bias[i];
  }
}

export async function createClipEncoder(progress: (percent: number) => void) {
  const response = await fetch('/ai/clip-kernel-v1.wasm');
  if (!response.ok) throw new Error('Refresh the page to load the photo model.');
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages });
  const compiled = await WebAssembly.compile(await response.arrayBuffer());
  const instance = new WebAssembly.Instance(compiled, { env: { memory, exp: Math.exp } });
  const kernel = instance.exports as unknown as Kernel;
  let next = Number(kernel.__heap_base.value);
  function reserve(size: number) {
    const address = next;
    next += Math.ceil(size / 16) * 16;
    if (next > memory.buffer.byteLength) throw new Error('Photo model exceeded its memory budget.');
    return address;
  }
  const tmp = reserve(expanded * width);
  const bytes = new Uint8Array(memory.buffer, reserve(weightBytes), weightBytes);
  await loadWeights(bytes, progress);
  const tensor = initializers(bytes);
  function floats(length: number) { return new Float32Array(memory.buffer, reserve(length * 4), length); }
  function parameter(name: string, count = width) {
    const raw = tensor('vision_model.' + name);
    if (!(raw instanceof Uint8Array) || raw.byteLength !== count * 4) throw new Error('Unexpected photo model parameter.');
    const result = floats(count);
    new Uint8Array(memory.buffer, result.byteOffset, raw.byteLength).set(raw);
    return result;
  }
  function linear(name: string, k: number, n: number, biasName?: string, transpose = false) {
    const w = tensor(name + '_quantized');
    const scales = tensor(name + '_scale'), zeros = tensor(name + '_zero_point');
    const scale = floats(n), zero = new Int16Array(memory.buffer, reserve(n * 2), n);
    const bias = biasName ? parameter(biasName + '.bias', n) : undefined;
    if (w.length !== k*n || scales.length !== zeros.length || scales.length !== (transpose ? 1 : n))
      throw new Error('Unexpected photo model dimensions.');
    if (transpose) { scale.fill(scales[0]); zero.fill(zeros[0]); }
    else { scale.set(scales); zero.set(zeros); }
    kernel.pack(tmp, w.byteOffset, k, n, Number(transpose));
    return (x: Float32Array, y: Float32Array, rows = tokens) =>
      kernel.dense(tmp, x.byteOffset, y.byteOffset, rows, k, n, w.byteOffset, scale.byteOffset, zero.byteOffset, bias?.byteOffset ?? 0);
  }
  function norm(name: string) {
    const weight = parameter(name + '.weight'), bias = parameter(name + '.bias');
    return (x: Float32Array, y: Float32Array, count = tokens) => layerNorm(x, y, weight, bias, count);
  }
  const cls = parameter('embeddings.class_embedding');
  const pos = 'vision_model.embeddings.position_embedding.weight';
  const positions = tensor(pos + '_quantized');
  const posScale = tensor(pos + '_scale')[0], posZero = tensor(pos + '_zero_point')[0];
  const embed = linear('vision_model.embeddings.patch_embedding.weight', expanded, width, undefined, true);
  const pre = norm('pre_layrnorm'), post = norm('post_layernorm');
  // Tensor IDs belong to the pinned export. A different export requires a new
  // checksum, this mapping, and a comparison against the reference encoder.
  const layers = Array.from({ length: 12 }, (_, index) => {
    const prefix = 'encoder.layers.' + index + '.';
    const matrix = (id: number, key: string, k = width, n = width) =>
      linear('onnx::MatMul_' + (1595 + index * 22 + id), k, n, prefix + key);
    return {
      norm1: norm(prefix + 'layer_norm1'), norm2: norm(prefix + 'layer_norm2'),
      q: matrix(0, 'self_attn.q_proj'), k: matrix(1, 'self_attn.k_proj'), v: matrix(8, 'self_attn.v_proj'),
      out: matrix(19, 'self_attn.out_proj'), fc1: matrix(20, 'mlp.fc1', width, expanded),
      fc2: matrix(21, 'mlp.fc2', expanded, width),
    };
  });
  const project = linear('onnx::MatMul_1859', width, 512);
  const hidden = floats(tokens * width), normalized = floats(hidden.length);
  const q = floats(hidden.length), k = floats(hidden.length), v = floats(hidden.length);
  const wide = floats(tokens * expanded), output = floats(512);
  const patchOutput = hidden.subarray(width);
  return (pixels: Uint8ClampedArray, w: number, h: number) => {
    preparePatches(pixels, w, h, wide);
    hidden.set(cls);
    embed(wide, patchOutput, patches);
    for (let i = 0; i < hidden.length; i++) hidden[i] += (positions[i] - posZero) * posScale;
    pre(hidden, hidden);
    for (const layer of layers) {
      layer.norm1(hidden, normalized);
      layer.q(normalized, q); layer.k(normalized, k); layer.v(normalized, v);
      kernel.attend(q.byteOffset, k.byteOffset, v.byteOffset, normalized.byteOffset);
      layer.out(normalized, q);
      for (let i = 0; i < hidden.length; i++) hidden[i] += q[i];
      layer.norm2(hidden, normalized);
      layer.fc1(normalized, wide);
      for (let i = 0; i < wide.length; i++) wide[i] /= 1 + Math.exp(-1.702 * wide[i]);
      layer.fc2(wide, normalized);
      for (let i = 0; i < hidden.length; i++) hidden[i] += normalized[i];
    }
    post(hidden, normalized, 1);
    project(normalized, output, 1);
    return output;
  };
}

// Center-crop and bilinearly resample RGBA directly into normalized 32px patches.
function preparePatches(pixels: Uint8ClampedArray, w: number, h: number, dest: Float32Array) {
  const side = Math.min(w,h), scale = side / 224;
  const mean = [0.48145466, 0.4578275, 0.40821073], std = [0.26862954, 0.26130258, 0.27577711];
  for (let y = 0; y < 224; y++) {
    const sy = Math.max(0, (h-side)/2 + (y+0.5)*scale - 0.5);
    const y0 = Math.floor(sy), y1 = Math.min(h-1, y0+1), fy = sy-y0;
    for (let x = 0; x < 224; x++) {
      const sx = Math.max(0, (w-side)/2 + (x+0.5)*scale - 0.5);
      const x0 = Math.floor(sx), x1 = Math.min(w-1, x0+1), fx = sx-x0;
      const offset = ((y>>5)*7+(x>>5))*expanded + (y%32)*32 + x%32;
      for (let c = 0; c < 3; c++) {
        const a = pixels[(y0*w+x0)*4+c]*(1-fx) + pixels[(y0*w+x1)*4+c]*fx;
        const b = pixels[(y1*w+x0)*4+c]*(1-fx) + pixels[(y1*w+x1)*4+c]*fx;
        dest[offset+c*1024] = ((a*(1-fy)+b*fy)/255 - mean[c]) / std[c];
      }
    }
  }
}
