// Light that comes off lit and glowing surfaces (half size): two rays from each
// point per frame, evened out over the last frames and then over neighbours.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture2D<float4> Lit : register(t2);
Texture2D<float2> Mask : register(t3);
Texture2D<float4> Old : register(t4);
Texture2D<float> OldDepth : register(t5);
RWTexture2D<float4> Out : register(u0); // light, for how many frames
RWTexture2D<float> OutDepth : register(u1);
#define RAYS 2
#define STEPS 16
#define REACH 48.0

float random(float2 p) {
  float3 q = frac(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return frac((q.x + q.y) * q.z);
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  uint2 pixel = min(id * 2, uint2(Size.xy) - 1);
  float w = Depth[pixel];
  OutDepth[id] = w;
  if (w >= SKY) { Out[id] = 0; return; }
  float2 uv = (pixel + 0.5) * Size.zw;
  float3 here = worldAt(uv, w), n = normalize(Normal[pixel].xyz * 2 - 1), p = here + n * (0.03 + w * 0.0025), sum = 0;
  float3 x = normalize(abs(n.y) < 0.9 ? cross(n, float3(0, 1, 0)) : cross(n, float3(1, 0, 0))), y = cross(n, x);
  float frame = Misc.x % 64;
  for (int r = 0; r < RAYS; r++) {
    float2 u = frac(float2(scatter(id + 5.588238 * frame), random(id + 0.37 * frame)) + r * float2(0.5, 0.618));
    float turn = u.y * 2 * PI, out_ = sqrt(u.x);
    float3 way = x * cos(turn) * out_ + y * sin(turn) * out_ + n * sqrt(1 - u.x);
    float4 a = mul(View, float4(p, 1)), b = mul(View, float4(p + way * REACH, 1));
    if (b.w < 0.3) b = lerp(a, b, (a.w - 0.3) / (a.w - b.w));
    float2 from = toUv(a), to = toUv(b);
    float near = 1 / a.w, far = 1 / b.w, last = a.w, start = random(id + r * 17.3 + frame), ends = insideUntil(from, to);
    for (int i = 0; i < STEPS; i++) {
      float t = (i + 0.2 + 0.8 * start) / STEPS;
      t *= t * ends;
      float2 q = lerp(from, to, t);
      float ray = 1 / lerp(near, far, t), there = Depth.SampleLevel(Point, q, 0), over = ray - there;
      if (over > 0.01 + ray * 0.002 && over < max(1.0, abs(ray - last) * 1.5 + 0.8)) {
        // Only the side that faces us shines on us; what glows does it to all sides.
        float m = Mask.SampleLevel(Point, q, 0).x;
        bool glows = m > 0.7 && m < 0.9;
        if (glows || dot(Normal.SampleLevel(Point, q, 0).xyz * 2 - 1, way) < 0.1) sum += min(Lit.SampleLevel(Linear, q, 0).rgb, 1.5) * (glows ? 3.2 : 1);
        break;
      }
      last = ray;
    }
  }
  float3 now = sum / RAYS, old = now;
  float frames = 0;
  float4 was = mul(LastView, float4(here, 1));
  if (Misc.y > 0 && was.w > 0) {
    float2 q = toUv(was);
    if (all(q > 0) && all(q < 1) && abs(OldDepth.SampleLevel(Point, q, 0) - was.w) < 0.04 * was.w + 0.05) {
      float4 o = Old.SampleLevel(Linear, q, 0);
      old = o.rgb;
      frames = o.a;
    }
  }
  frames = min(frames + 1, 24);
  Out[id] = float4(lerp(old, now, 1 / frames), frames);
}
