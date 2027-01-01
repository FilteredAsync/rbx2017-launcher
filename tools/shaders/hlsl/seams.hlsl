// A pixel at the edge of something shows two surfaces or more, but the passes
// lit it as one: that leaves thin dark or bright lines. The game's samples know
// what is in it. Each gets here what the passes did to its own surface next to it.
#include "common.hlsli"
Texture2DMS<float4> Samples : register(t0);
Texture2DMS<float> Depths : register(t1);
Texture2D<float4> Before : register(t2); // the samples' mean, as the game drew it
Texture2D<float4> After : register(t3);  // our picture
Texture2D<float> Depth : register(t4);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  float4 now = After[id];
  Out[id] = now;
  // One surface: a sample is what they all are. Most pixels end here.
  if (all(abs(Samples.Load(id, 0).rgb - Before[id].rgb) < 0.004)) return;
  uint width, height, count;
  Samples.GetDimensions(width, height, count);
  count = min(count, 8);
  float3 color[8], low = 1, high = 0;
  [loop] for (uint i = 0; i < count; i++) {
    color[i] = Samples.Load(id, i).rgb;
    low = min(low, color[i]);
    high = max(high, color[i]);
  }
  if (all(high - low < 0.02)) return;
  int2 last = int2(Size.xy) - 1;
  float3 sum = 0;
  [loop] for (uint s = 0; s < count; s++) {
    float d = Depths.Load(id, s), w = d <= 0 ? SKY : min(distanceOf(d), max(Fog.z, 50)), least = 1e9;
    int2 best = id;
    [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++) {
      int2 q = clamp(id + int2(x, y), 0, last);
      float3 other = abs(Before[q].rgb - color[s]);
      float far = min(abs(w / Depth[q] - 1) * 6, 3) + dot(other, 1) + (abs(x) + abs(y)) * 0.01;
      if (far < least) { least = far; best = q; }
    }
    float3 was = Before[best].rgb, is = After[best].rgb;
    sum += is + (color[s] - was) * min(is / max(was, 0.004), 3);
  }
  Out[id] = float4(saturate(sum / count), now.a);
}
