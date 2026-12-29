// The sky's color by height, for what mirrors sky that is not in the picture
// (mirror.hlsl): 16 steps from the horizon to right above. Each frame adds what
// sky there is in the picture; the rest stays as it was last seen.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Picture : register(t1);
Texture2D<float4> Old : register(t2); // a: how bright the day was then (daylight), 0: no sky seen yet
RWTexture2D<float4> Out : register(u0);

float older(float4 sky) { return sky.a <= 0 ? 9 : abs(log(daylight() / sky.a)); }

[numthreads(8, 1, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float4 old = Old[id], sum = 0;
  float2 off = frac(Misc.x * float2(0.7548777, 0.5698403));
  for (uint i = 0; i < 24 * 14; i++) {
    float2 uv = (uint2(i % 24, i / 24) + off) / float2(24, 14);
    if (Depth.SampleLevel(Point, uv, 0) < SKY) continue;
    float up = normalize(worldAt(uv, 1) - Camera.xyz).y * 16 - id.x;
    if (up >= 0 && up < 1) sum += float4(Picture.SampleLevel(Point, uv, 0).rgb, 1);
  }
  if (sum.a > 0) {
    float3 now = sum.rgb / sum.a;
    Out[id] = float4(old.a > 0 ? lerp(old.rgb * daylight() / old.a, now, 0.08) : now, daylight());
    return;
  }
  // Not in the picture and never was: like the nearest one.
  [loop] for (int d = 1; d < 16 && old.a <= 0; d++) {
    old = Old[uint2(max((int)id.x - d, 0), 0)];
    if (old.a <= 0) old = Old[uint2(min(id.x + d, 15), 0)];
  }
  // Seen when the day was brighter or darker: its color is not right any more, so
  // it takes on that of the one next to it that was seen later.
  float4 down = Old[uint2(max((int)id.x - 1, 0), 0)], up = Old[uint2(min(id.x + 1, 15), 0)], fresh = older(down) < older(up) ? down : up;
  if (older(fresh) < older(old)) old = lerp(old, fresh, 0.15 * saturate(older(old) * 2));
  Out[id] = old;
}
