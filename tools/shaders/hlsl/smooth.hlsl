// bounce.hlsl's light, evened out over the same surface. Three times, wider
// each time (WIDE).
#include "common.hlsli"
Texture2D<float4> In : register(t0);
Texture2D<float> HalfDepth : register(t1);
Texture2D<float4> Normal : register(t2);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  uint2 size;
  In.GetDimensions(size.x, size.y);
  int2 last = int2(size) - 1, lastFull = int2(Size.xy) - 1;
  float4 here = In[id];
  float w = HalfDepth[id];
  if (w >= SKY) { Out[id] = here; return; }
  float3 n = Normal[min(id * 2, lastFull)].xyz * 2 - 1, p = worldAt((id * 2 + 0.5) * Size.zw, w), sum = 0;
  float total = 0;
  [unroll] for (int y = -2; y <= 2; y++) [unroll] for (int x = -2; x <= 2; x++) {
    int2 q = clamp(id + int2(x, y) * WIDE, 0, last);
    float3 m = Normal[min(q * 2, lastFull)].xyz * 2 - 1, away = worldAt((q * 2 + 0.5) * Size.zw, HalfDepth[q]) - p;
    float k = (3 - abs(x)) * (3 - abs(y)) * pow(saturate(dot(n, m)), 8) * exp(-abs(dot(away, n)) / (0.05 + 0.006 * w));
    sum += In[q].rgb * k;
    total += k;
  }
  Out[id] = float4(total > 0 ? sum / total : here.rgb, here.a);
}
