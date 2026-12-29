// Some games have no shadows (Lighting.GlobalShadows is off): then there is sun
// everywhere in the game's coarse light, also in the ground. Such a game gets
// none from us either. A few places of that light each frame tell; one number.
#include "common.hlsli"
Texture3D<float4> Light : register(t0);
RWTexture2D<float> Out : register(u0); // 1: this game has shadows

[numthreads(1, 1, 1)] void main() {
  float3 at = frac(Misc.x * 0.754877666);
  bool dark = false;
  for (int i = 0; i < 384; i++) {
    at = frac(at + float3(0.8191725134, 0.6710436067, 0.5497004779));
    if (Light.SampleLevel(Wrap, at, 0).a < 0.6) dark = true;
  }
  float was = Out[uint2(0, 0)];
  Out[uint2(0, 0)] = saturate(dark ? was + 0.06 : was - 0.004);
}
