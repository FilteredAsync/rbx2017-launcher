// The depth only knows flat faces, also on a round arm: here the way they face
// goes over from one to the next, as the game's own light does it.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  float w = Depth[id], wide = min(0.4 / (w * Lens.z) * Size.y * 0.5, 14);
  Out[id] = Normal[id];
  if (w >= SKY || wide < 1.5) return;
  int2 last = int2(Size.xy) - 1;
  float3 n = Normal[id].xyz * 2 - 1, p = worldAt((id + 0.5) * Size.zw, w), sum = n;
  // Nothing to do in the middle of a flat face, which is most of the picture.
  float same = 1;
  [unroll] for (int j = 0; j < 4; j++) {
    int2 far = int2(j & 1 ? wide : -wide, j & 2 ? wide : -wide);
    same = min(same, dot(n, Normal[clamp(id + far, 0, last)].xyz * 2 - 1));
  }
  if (same > 0.998) return;
  [unroll] for (int i = 0; i < 12; i++) {
    float r = sqrt((i + 0.5) / 12) * wide, t = i * 2.39996323;
    int2 q = clamp(id + int2(round(float2(cos(t), sin(t)) * r)), 0, last);
    float3 m = Normal[q].xyz * 2 - 1, away = worldAt((q + 0.5) * Size.zw, Depth[q]) - p;
    sum += m * saturate((dot(n, m) - 0.7) * 5) * saturate(2 - 5 * abs(dot(away, n)));
  }
  Out[id] = float4(normalize(sum) * 0.5 + 0.5, 1);
}
