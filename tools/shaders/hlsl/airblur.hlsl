#include "common.hlsli"
Texture2D<float4> In : register(t0);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  int2 last = int2(Size.xy) / 4 - 1;
  float4 here = In[id];
  float3 sum = 0;
  float total = 0;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    float4 a = In[clamp(id + int2(x, y), 0, last)];
    float k = saturate(1 - abs(a.w - here.w) / (0.1 * here.w + 0.5)) + 1e-4;
    sum += a.rgb * k;
    total += k;
  }
  Out[id] = float4(sum / total, here.w);
}
