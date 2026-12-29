#include "common.hlsli"
Texture2D<float4> In : register(t0);
Texture2D<float4> Smaller : register(t1);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  uint2 size, small;
  Out.GetDimensions(size.x, size.y);
  Smaller.GetDimensions(small.x, small.y);
  float2 uv = (id + 0.5) / size, pixel = 1.0 / small;
  float4 sum = 0;
  [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++)
    sum += Smaller.SampleLevel(Linear, uv + float2(x, y) * pixel, 0) * (2 - abs(x)) * (2 - abs(y));
  Out[id] = In.SampleLevel(Linear, uv, 0) + sum / 16;
}
