// What water and shiny parts mirror, out of the picture itself: along the
// mirrored view ray until the depth is in front of it. Where the ray leaves the
// picture, shiny parts get the sky's color of that height (skyline.hlsl), so
// their shine does not end with the picture. Half size.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture2D<float4> Picture : register(t2);
Texture2D<float2> Mask : register(t3);
#if Q >= 3
Texture2D<float4> Skyline : register(t4);
Texture3D<float4> Light : register(t5);
RWTexture2D<float> OutWide : register(u1); // how soft it gets (mirrorblur.hlsl), in half pixels / 32
#endif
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
  uint2 pixel = min(id * 2, uint2(Size.xy) - 1); // half size
  Out[id] = 0;
#if Q >= 3
  OutWide[id] = 0;
#endif
  float mark = Mask[pixel].x, w = Depth[pixel];
  bool water = mark > 0.93;
  if (mark < 0.05 || w >= SKY || (!water && (Q == 2 || mark > 0.7))) return;
  float2 uv = (pixel + 0.5) * Size.zw;
  float3 p = worldAt(uv, w), n = normalize(Normal[pixel].xyz * 2 - 1), look = normalize(p - Camera.xyz);
  float straight = mark > 0.5 ? 0.42 : mark > 0.32 ? 0.17 : mark > 0.18 ? 0.11 : Q == 4 ? 0.04 : 0.02;
  if (water) {
    if (n.y > 0.6) {
      float e = 0.2, h = wave(p.xz, Lens.w), calm = 26 + w * 0.15;
      n = normalize(float3(h - wave(p.xz + float2(e, 0), Lens.w), e * calm, h - wave(p.xz + float2(0, e), Lens.w)));
    }
    straight = 0.06;
  }
  float3 way = reflect(look, n);
  if (water && Camera.y > p.y) way.y = max(way.y, 0.03);
  float much = straight + (mark < 0.18 ? (Q == 4 ? 0.34 : 0.26) : 1 - straight) * pow(1 - saturate(dot(-look, n)), 5);
  if (much < 0.02) return;
  float3 at = p;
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
  float2 q = from + go * hit, edge = saturate(min(q, 1 - q) * (Q == 2 ? 12 : 8));
  float fade = hit < 0 ? 0 : edge.x * edge.y * saturate(2 - 1.8 * hit / max(ends, 1e-3));
#if Q >= 3
  if (!water) {
    // Back towards the camera there is only the back of things, which is not in the picture.
    fade *= saturate(1.5 - 2 * dot(way, -look));
    float3 there = worldAt(q, Depth.SampleLevel(Point, q, 0));
    if (hit >= 0 && dot(Normal.SampleLevel(Point, q, 0).xyz * 2 - 1, way) > 0.2) fade = 0;
    float3 color = fade > 0 ? min(Picture.SampleLevel(Linear, q, 0).rgb, 2) : 0;
    // The game puts a sky of its own into the parts that mirror best.
    float4 sky = Skyline.SampleLevel(Linear, float2(max(way.y, 0) * 15 / 16 + 0.5 / 16, 0.5), 0);
    float open = (lightAt(Light, at + n * 4 + way * 6).a + lightAt(Light, at + n * 4 + way * 24).a) * 0.5;
    sky.rgb *= min(daylight() / max(sky.a, 0.01), 2);
    float above = mark > 0.5 || sky.a <= 0 ? 0 : saturate(open * 1.3) * saturate(1 + way.y * 4);
    float share = fade + (1 - fade) * above;
    if (share <= 0) return;
    Out[id] = float4((color * fade + sky.rgb * (1 - fade) * above) / share, saturate(much * 1.25 * share));
    float rough = mark > 0.5 ? 0 : mark > 0.32 ? 0.1 : mark > 0.18 ? 0.12 : 0.34, away = lerp(200, length(there - at), fade);
    OutWide[id] = min(rough * away / (away + w) * Size.y * 0.035, 31) / 32;
    return;
  }
#endif
  if (fade <= 0) return;
  Out[id] = float4(min(Picture.SampleLevel(Linear, q, 0).rgb, 2), saturate(much * fade * (water ? 1.6 : 1.25)));
}
