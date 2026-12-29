// The game's depth as a distance in studs, and the mask of what shines: 1 water,
// 0.8 neon, below that how well it mirrors (mark.hlsl).
#include "common.hlsli"
#ifdef SAMPLES
Texture2DMS<float> Depth : register(t0);
Texture2DMS<float> Under : register(t1); // the same before the water came
Texture2DMS<float> Marks : register(t2);
#define LOAD(t) t.Load(id, 0)
#else
Texture2D<float> Depth : register(t0);
Texture2D<float> Under : register(t1);
Texture2D<float> Marks : register(t2);
#define LOAD(t) t.Load(int3(id, 0))
#endif
Texture2D<float4> Picture : register(t3);
RWTexture2D<float> OutDepth : register(u0);
RWTexture2D<float2> OutMask : register(u1); // and how deep the water is there, in studs / 64

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float d = LOAD(Depth), under = LOAD(Under), mark = LOAD(Marks);
  // Never much more than the fog lets through. For players' effects hide.hlsl goes further.
  float far = max(Fog.z, 50), w = d <= 0 ? SKY : min(distanceOf(d), far);
  float deep = 0;
  if (Misc.z > 0 && d > under) {
    mark = 1;
    deep = under <= 0 ? 1 : saturate((min(distanceOf(under), far) - w) / 64);
  } else if (w < SKY && Picture[id].a < 0.5) mark = 0.8; // the game leaves this in the alpha of what glows
  OutDepth[id] = w;
  OutMask[id] = float2(mark, deep);
}
