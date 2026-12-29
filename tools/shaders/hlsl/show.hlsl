// Test builds only: one of the pictures in between, on the screen.
#include "common.hlsli"
Texture2D<float4> In : register(t0);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float4 c = In.SampleLevel(Point, (id + 0.5) * Size.zw, 0);
  Out[id] = float4(saturate(c.rgb), 1);
}
