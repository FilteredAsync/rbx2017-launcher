// What glows: neon, and the brightest spots of the picture. Quarter size.
#include "common.hlsli"
Texture2D<float4> Lit : register(t0);
Texture2D<float2> Mask : register(t1);
Texture2D<float> Depth : register(t2);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float2 uv = (id * 4 + 2) * Size.zw;
  float3 sum = 0;
  float total = 0;
  [unroll] for (int i = 0; i < 4; i++) {
    float2 q = uv + float2(i & 1 ? 1 : -1, i & 2 ? 1 : -1) * Size.zw;
    float3 c = Lit.SampleLevel(Linear, q, 0).rgb;
    float bright = max(c.r, max(c.g, c.b)), k = saturate((bright - 0.9) * 10) * 0.2, m = Mask.SampleLevel(Point, q, 0).x;
    if (m > 0.7 && m < 0.9) k = Q == 1 ? 0.8 : 1.3;
    else if (Depth.SampleLevel(Point, q, 0) >= SKY) k = 0;
    else if (m > 0.05 && m < 0.7) k *= 0.25; // the sun on something smooth is bright enough
    float even = 1 / (1 + bright); // one very bright pixel does not flicker
    sum += c * k * even;
    total += even;
  }
  Out[id] = float4(sum / total, 1);
}
