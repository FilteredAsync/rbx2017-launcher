// Evens out the few samples of soft edges, only on the same surface.
#include "common.hlsli"
Texture2D<float2> In : register(t0);
Texture2D<float> Depth : register(t1);
Texture2D<float4> Normal : register(t2);
RWTexture2D<float2> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  int2 last = int2(Size.xy) - 1;
  float w = Depth[id], total = 0;
  float2 sum = 0;
  float3 n = Normal[id].xyz * 2 - 1, p = worldAt((id + 0.5) * Size.zw, w);
  [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++) {
    int2 q = clamp(id + int2(x, y), 0, last);
    float3 away = worldAt((q + 0.5) * Size.zw, Depth[q]) - p;
    float k = abs(dot(away, n)) < 0.05 + w * 0.002 ? 1 : 0;
    if (!x && !y) k = 1;
    float2 a = In[q];
    sum += float2(a.x * (a.y + 0.001), a.y) * k; // what does not count has no say
    total += k;
  }
  Out[id] = float2(sum.x / (sum.y + 0.001 * total), sum.y / total);
}
