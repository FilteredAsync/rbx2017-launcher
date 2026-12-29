#include "common.hlsli"
Texture2D<float4> In : register(t0);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  uint2 size;
  Out.GetDimensions(size.x, size.y);
  float2 pixel = 1.0 / size, uv = (id + 0.5) * pixel;
  float4 sum = In.SampleLevel(Linear, uv, 0) * 4;
  [unroll] for (int i = 0; i < 4; i++) sum += In.SampleLevel(Linear, uv + float2(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5) * pixel, 0);
  Out[id] = sum / 8;
}
