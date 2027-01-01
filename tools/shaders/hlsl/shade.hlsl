// Shade in corners and under things, half size: for a few directions around
// each point, how much of the sky above its surface the depth leaves open
// ("ground truth ambient occlusion", Jimenez and others, 2016).
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture2D<float> Half : register(t2); // half.hlsl
RWTexture2D<float2> Out : register(u0); // open, distance
#if Q >= 3
#define SLICES 3
#define STEPS 6
#define RADIUS 7.0
#elif Q == 1
#define SLICES 1
#define STEPS 5
#define RADIUS 4.0
#else
#define SLICES 2
#define STEPS 4
#define RADIUS 5.0
#endif

// 16 numbers for 4 x 4 pixels, spread evenly in every row and every column of
// it too: on narrow things not all of the pattern is there to be evened out.
static const uint TWICE[4] = { 0, 2, 3, 1 }, THRICE[4] = { 0, 3, 1, 2 };
float2 spread(uint2 p) {
  p &= 3;
  return (float2((p.x ^ p.y) * 4 + (p.x ^ TWICE[p.y]), (p.x ^ THRICE[p.y]) * 4 + (p.x ^ p.y)) + 0.5) / 16;
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  uint2 pixel = min(id * 2, uint2(Size.xy) - 1);
  float w = Depth[pixel];
  if (w >= SKY || w > 400) { Out[id] = float2(1, w); return; }
  float2 uv = (pixel + 0.5) * Size.zw;
  float3 p = worldAt(uv, w), n = normalize(Normal[pixel].xyz * 2 - 1), eye = normalize(Camera.xyz - p);
  p += n * w * 0.001;
  const int2 last = int2(Size.xy) / 2 - 1;
  float reach = min(RADIUS / (w * Lens.z) * 0.5, 0.16), open = 0, all_ = 0;
  float2 pattern = spread(id);
  for (int s = 0; s < SLICES; s++) {
    float angle = (s + pattern.x) * PI / SLICES;
    float2 way = float2(cos(angle), sin(angle));
    float3 ahead = Right.xyz * way.x + Up.xyz * way.y, side = ahead - dot(ahead, eye) * eye, axis = normalize(cross(side, eye));
    float3 flat = n - axis * dot(n, axis);
    float size = length(flat), c = saturate(dot(flat, eye) / max(size, 1e-4)), tilt = sign(dot(side, flat)) * acos(c);
    float2 step = float2(way.x * Size.y / Size.x, -way.y) * reach, low = cos(tilt + float2(PI / 2, -PI / 2)), high = low;
    for (int j = 0; j < STEPS; j++) {
      float t = (j + pattern.y) / STEPS;
      t = t * t + 2.5 * Size.w / reach / STEPS;
      for (int k = 0; k < 2; k++) {
        float2 q = k ? uv - step * t : uv + step * t;
        if (any(q < 0) || any(q > 1)) continue;
        int2 at = min(int2(q * Size.xy * 0.5), last);
        q = (at * 2 + 0.5) * Size.zw;
        float there = Half[at];
        if (there >= SKY) continue;
        float3 d = worldAt(q, there) - p;
        float far = length(d), up = dot(d / far, eye), counts = saturate(1.4 - far / RADIUS * 1.4);
        if (k) high.y = max(high.y, lerp(low.y, up, counts));
        else high.x = max(high.x, lerp(low.x, up, counts));
      }
    }
    float a = tilt + clamp(-acos(clamp(high.y, -1, 1)) - tilt, -PI / 2, PI / 2), b = tilt + clamp(acos(clamp(high.x, -1, 1)) - tilt, -PI / 2, PI / 2);
    open += size * ((c + 2 * a * sin(tilt) - cos(2 * a - tilt)) + (c + 2 * b * sin(tilt) - cos(2 * b - tilt))) * 0.25;
    all_ += size * (c + tilt * sin(tilt)); // the same with nothing in the way
  }
  // Of what these directions could give, so that a flat face is even whichever they are.
  Out[id] = float2(lerp(open / max(all_, 0.01), 1, saturate(w / 200 - 1)), w);
}
