// Only polished things mirror sharply: elsewhere the picture in them (mirror.hlsl)
// gets softer the further away the mirrored thing is. Twice, the second time
// (AGAIN) half as wide.
#include "common.hlsli"
Texture2D<float4> In : register(t0);
Texture2D<float> Wide : register(t1);   // in half pixels / 32
Texture2D<float> Depth : register(t2);
Texture2D<float4> Normal : register(t3);
RWTexture2D<float4> Out : register(u0);
#ifdef AGAIN
#define TAPS 6
#else
#define TAPS 9
#endif

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  float4 here = In[id];
  float wide = Wide[id] * 32, turn = scatter(id) * 2 * PI;
  Out[id] = here;
  if (wide < 0.6) return;
#ifdef AGAIN
  wide *= 0.5;
  turn += 1.2;
#endif
  int2 last = int2(Size.xy) / 2 - 1;
  float w = Depth[id * 2];
  float3 n = Normal[id * 2].xyz * 2 - 1, p = worldAt((id * 2 + 0.5) * Size.zw, w);
  float4 sum = float4(here.rgb * here.a, here.a);
  float total = 1;
  [unroll] for (int i = 0; i < TAPS; i++) {
    float r = sqrt((i + 0.5) / TAPS) * wide, t = turn + i * 2.39996323;
    int2 q = clamp(id + int2(round(float2(cos(t), sin(t)) * r)), 0, last);
    float3 away = worldAt((q * 2 + 0.5) * Size.zw, Depth[q * 2]) - p;
    // The same surface, and one that is soft itself.
    float k = (dot(n, Normal[q * 2].xyz * 2 - 1) > 0.95 && Wide[q] > 0 ? 1 : 0) * exp(-abs(dot(away, n)) / (0.05 + 0.004 * w));
    float4 c = In[q];
    sum += float4(c.rgb * c.a, c.a) * k;
    total += k;
  }
  Out[id] = float4(sum.rgb / max(sum.a, 1e-4), sum.a / total);
}
