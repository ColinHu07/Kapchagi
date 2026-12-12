// CLIP ViT-B/32 only. Rebuild with Zig 0.13:
// zig cc -target wasm32-freestanding -msimd128 -O3 -fno-unroll-loops -nostdlib \
//   -Wl,--no-entry,--export=__heap_base,--import-memory,--strip-all \
//   scripts/clip-kernel.c -o public/ai/clip-kernel-v1.wasm
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name)))
typedef unsigned char Byte;
// The host provides the same 3072*768 byte scratch area to both calls.
__attribute__((import_module("env"), import_name("exp"))) float exponential(float);

// Reorder once in place. Each inner step reads eight inputs and four columns.
EXPORT(pack) void pack(Byte *packed, Byte *w, int k, int n, int transposed) {
    int pos = 0;
    for (int col = 0; col < n; col += 4)
        for (int i = 0; i < k; i += 8)
            for (int c = col; c < col + 4; ++c)
                for (int j = i; j < i + 8; ++j)
                    packed[pos++] = w[transposed ? c * k + j : j * n + c];
    for (int i = 0; i < pos; ++i) w[i] = packed[i];
}

static inline int sum4(v128_t v) {
    v = wasm_i32x4_add(v, wasm_i32x4_shuffle(v,v,2,3,0,1));
    return wasm_i32x4_extract_lane(v,0) + wasm_i32x4_extract_lane(v,1);
}

// ONNX DynamicQuantizeLinear + MatMulInteger + dequantization. Scratch is
// shared by every layer. Input and output allocations include four-row padding.
EXPORT(dense) void dense(short *quantized, const float *x, float *y, int m, int k, int n,
                        const Byte *w, const float *scale, const short *zero, const float *bias) {
    float lo = 0, hi = 0;
    for (int i = 0; i < m*k; ++i) {
        if (x[i] < lo) lo = x[i];
        if (x[i] > hi) hi = x[i];
    }
    float step = hi > lo ? (hi-lo)/255 : 1;
    int offset = (int)__builtin_nearbyintf(-lo/step);
    for (int i = 0; i < m*k; ++i) {
        int q = (int)__builtin_nearbyintf(x[i]/step);
        quantized[i] = q < -offset ? -offset : q > 255-offset ? 255-offset : q;
    }
    for (int col = 0; col < n; col += 4) {
        v128_t z[4];
        for (int c=0; c<4; ++c) z[c] = wasm_i16x8_splat(zero[col+c]);
        for (int row = 0; row < m; row += 4) {
            v128_t acc[4][4] = {0};
            const Byte *p = w + col*k;
            for (int i = 0; i < k; i += 8, p += 32) {
                v128_t b[4];
                #pragma clang loop unroll(full)
                for (int c=0; c<4; ++c)
                    b[c] = wasm_i16x8_sub(wasm_u16x8_load8x8(p+8*c), z[c]);
                #pragma clang loop unroll(full)
                for (int r=0; r<4; ++r) {
                    v128_t a = wasm_v128_load(quantized + (row+r)*k+i);
                    #pragma clang loop unroll(full)
                    for (int c=0; c<4; ++c)
                        acc[r][c] = wasm_i32x4_add(acc[r][c],wasm_i32x4_dot_i16x8(a,b[c]));
                }
            }
            for (int r=0; r<4 && row+r<m; ++r)
                for (int c=0; c<4; ++c)
                    y[(row+r)*n+col+c] = sum4(acc[r][c]) * (step*scale[col+c]) + (bias ? bias[col+c] : 0);
        }
    }
}

// Twelve heads, 49 image patches plus the class token.
EXPORT(attend) void attend(const float *q, const float *k, const float *v, float *out) {
    for (int pos=0; pos<50; ++pos) for (int h=0; h<768; h+=64) {
        float scores[50], top = -1e30f, total = 0;
        for (int j=0; j<50; ++j) {
            v128_t dots = wasm_f32x4_splat(0);
            for (int i=0; i<64; i+=4)
                dots = wasm_f32x4_add(dots,wasm_f32x4_mul(wasm_v128_load(q+pos*768+h+i),wasm_v128_load(k+j*768+h+i)));
            float score = (wasm_f32x4_extract_lane(dots,0)+wasm_f32x4_extract_lane(dots,1)
                        +wasm_f32x4_extract_lane(dots,2)+wasm_f32x4_extract_lane(dots,3)) * 0.125f;
            scores[j] = score;
            if (score>top) top = score;
        }
        for (int j=0; j<50; ++j) total += (scores[j] = exponential(scores[j]-top));
        for (int i=0; i<64; i+=4) {
            v128_t sum = wasm_f32x4_splat(0);
            for (int j=0; j<50; ++j)
                sum = wasm_f32x4_add(sum,wasm_f32x4_mul(wasm_v128_load(v+j*768+h+i),wasm_f32x4_splat(scores[j])));
            wasm_v128_store(out+pos*768+h+i,wasm_f32x4_mul(sum,wasm_f32x4_splat(1/total)));
        }
    }
}
