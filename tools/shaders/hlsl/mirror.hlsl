// What water and shiny parts mirror, out of the picture itself: along the
// mirrored view ray until the depth is in front of it.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture2D<float4> Picture : register(t2);
Texture2D<float2> Mask : register(t3);
RWTexture2D<float4> Out : register(u0); // color, how much of it
#if Q == 4
#define STEPS 56
#elif Q == 3
#define STEPS 40
#else
#define STEPS 24
#endif

float wave(float2 p, float t) {
  return sin(p.x * 0.9 + t * 1.3) * 0.5 + sin(p.y * 1.3 - t * 1.1 + p.x * 0.4) * 0.35 + sin((p.x + p.y) * 2.3 + t * 2.1) * 0.15;
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
#if Q == 2
  uint2 pixel = min(id * 2, uint2(Size.xy) - 1);
#else
  uint2 pixel = id;
#endif
  Out[id] = 0;
  float mark = Mask[pixel].x, w = Depth[pixel];
  bool water = mark > 0.93;
  if (mark < 0.05 || w >= SKY || (!water && (Q == 2 || mark > 0.7))) return;
  float2 uv = (pixel + 0.5) * Size.zw;
  float3 p = worldAt(uv, w), n = normalize(Normal[pixel].xyz * 2 - 1), look = normalize(p - Camera.xyz);
  float straight = mark > 0.5 ? 0.42 : mark > 0.32 ? 0.17 : mark > 0.18 ? 0.11 : Q == 4 ? 0.08 : 0.02;
  if (water) {
    if (n.y > 0.6) {
      float e = 0.2, h = wave(p.xz, Lens.w), calm = 26 + w * 0.15;
      n = normalize(float3(h - wave(p.xz + float2(e, 0), Lens.w), e * calm, h - wave(p.xz + float2(0, e), Lens.w)));
    }
    straight = 0.06;
  }
  float3 way = reflect(look, n);
  if (water && Camera.y > p.y) way.y = max(way.y, 0.03);
  float much = straight + (mark < 0.18 ? (Q == 4 ? 0.65 : 0.3) : 1 - straight) * pow(1 - saturate(dot(-look, n)), 5);
  if (much < 0.02) return;
  p += n * (0.03 + w * 0.002);
  float4 a = mul(View, float4(p, 1)), b = mul(View, float4(p + way * 180, 1));
  if (b.w < 0.3) b = lerp(a, b, (a.w - 0.3) / (a.w - b.w));
  float2 from = toUv(a), go = toUv(b) - from;
  float ends = insideUntil(from, from + go), near = 1 / a.w, far = 1 / b.w, start = scatter(id), last = a.w, before = 0, hit = -1;
  for (int i = 0; i < STEPS; i++) {
    float t = (i + 0.3 + 0.7 * start) / STEPS;
    t = lerp(t, t * t, 0.4) * ends;
    float ray = 1 / lerp(near, far, t), there = Depth.SampleLevel(Point, from + go * t, 0), over = ray - there;
    if (over > 0 && over < max(1.5, abs(ray - last) * 2 + 0.5) && there < SKY && !(water && Mask.SampleLevel(Point, from + go * t, 0).x > 0.93)) {
      float low = before, high = t;
      [unroll] for (int j = 0; j < 5; j++) {
        float middle = (low + high) * 0.5;
        if (1 / lerp(near, far, middle) > Depth.SampleLevel(Point, from + go * middle, 0)) high = middle;
        else low = middle;
      }
      hit = high;
      break;
    }
    last = ray;
    before = t;
  }
  if (hit < 0) return;
  float2 q = from + go * hit, edge = saturate(min(q, 1 - q) * 12);
  float fade = edge.x * edge.y * saturate(2 - 1.8 * hit / max(ends, 1e-3));
  Out[id] = float4(min(Picture.SampleLevel(Linear, q, 0).rgb, 2), saturate(much * fade * (water ? 1.6 : 1.25)));
}
