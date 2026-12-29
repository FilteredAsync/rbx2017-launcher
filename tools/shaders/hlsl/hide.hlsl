// What a player's effect gets to know about a point. Where the game shows
// nothing but its fog or the dark, everything has the same distance and
// direction, the sky too: no effect can bring out what is there.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture2D<float4> Picture : register(t2); // as the game drew it
RWTexture2D<float> OutDepth : register(u0);
RWTexture2D<float4> OutNormal : register(u1);

// Dark is what is black all around: lines at its edge are then in the dark as
// well, and not around every black eye.
static const int2 AROUND[5] = { int2(0, 0), int2(4, 0), int2(-4, 0), int2(0, 4), int2(0, -4) };

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  float w = Depth[id], light = 0;
  [unroll] for (int i = 0; i < 5; i++) {
    float3 c = Picture[clamp(id + AROUND[i], 0, int2(Size.xy) - 1)].rgb;
    light = max(light, max(c.r, max(c.g, c.b)));
  }
  bool fog = w < SKY ? fogAt(w) <= 0 : all(abs(Picture[id].rgb - FogColor.rgb) < 2.0 / 255);
  bool hidden = fog || light < 1.5 / 255;
  OutDepth[id] = hidden ? clamp(Fog.z, 1, SKY) : w;
  OutNormal[id] = hidden ? float4(0.5, 1, 0.5, 0) : Normal[id];
}
