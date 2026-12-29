// Smooth edges when the game draws without them itself (after FXAA, Lottes 2009).
#include "common.hlsli"
Texture2D<float4> In : register(t0);
RWTexture2D<float4> Out : register(u0);

static const float3 EYE = float3(0.299, 0.587, 0.114);
float light(float2 uv) { return dot(In.SampleLevel(Linear, uv, 0).rgb, EYE); }

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float2 uv = (id + 0.5) * Size.zw, x = float2(Size.z, 0), y = float2(0, Size.w);
  float4 c = In[id];
  float m = dot(c.rgb, EYE), n = light(uv - y), s = light(uv + y), e = light(uv + x), w = light(uv - x);
  float high = max(m, max(max(n, s), max(e, w))), low = min(m, min(min(n, s), min(e, w)));
  if (high - low < max(0.045, high * 0.11)) { Out[id] = c; return; }
  float nw = light(uv - x - y), ne = light(uv + x - y), sw = light(uv - x + y), se = light(uv + x + y);
  float2 way = float2(sw + se - nw - ne, nw + sw - ne - se);
  way = clamp(way / (min(abs(way.x), abs(way.y)) + max((nw + ne + sw + se) / 32, 1.0 / 128)), -8, 8) * Size.zw;
  float3 a = 0.5 * (In.SampleLevel(Linear, uv - way / 6, 0).rgb + In.SampleLevel(Linear, uv + way / 6, 0).rgb);
  float3 b = a * 0.5 + 0.25 * (In.SampleLevel(Linear, uv - way * 0.5, 0).rgb + In.SampleLevel(Linear, uv + way * 0.5, 0).rgb);
  float mean = dot(b, EYE);
  Out[id] = float4(mean < low || mean > high ? a : b, c.a);
}
