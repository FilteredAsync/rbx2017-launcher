// The sun's shadows out of sun.cpp's pictures. From High on their edges get
// softer the further away the thing is that throws them.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture2D<float4> Normal : register(t1);
Texture3D<float4> Light : register(t2);
Texture2DArray<float> Map : register(t3);
Texture2D<float> Sunny : register(t4);
RWTexture2D<float2> Out : register(u0); // sun, how much this counts

static const float2 TEXEL = 1.0 / 2048;

// How much sun, and how many studs away the thing in its way is.
float2 soft(uint i, float3 q, float turn) {
  float studs = SunInfo[i].y;
#if Q >= 3
  float wide = min(2.2 / (SunInfo[i].z * 2), 0.03), before = 0, count = 0;
  [unroll] for (int a = 0; a < 10; a++) {
    float r = sqrt((a + 0.5) / 10), t = a * 2.39996323 + turn;
    float z = Map.SampleLevel(Point, float3(q.xy + float2(cos(t), sin(t)) * r * wide, i), 0);
    if (z < q.z - 0.02 / studs) { before += z; count++; }
  }
  if (!count) return float2(1, 0);
  float gap = (q.z - before / count) * studs;
  float edge = clamp(gap * 0.03 / (SunInfo[i].z * 2), TEXEL.x * 1.3, wide), sum = 0;
  [unroll] for (int b = 0; b < 20; b++) {
    float r = sqrt((b + 0.5) / 20), t = b * 2.39996323 + turn;
    sum += Map.SampleCmpLevelZero(Compare, float3(q.xy + float2(cos(t), sin(t)) * r * edge, i), q.z);
  }
  return float2(sum / 20, gap);
#else
  float sum = 0, first = 1;
  [unroll] for (int y = -1; y <= 1; y++) [unroll] for (int x = -1; x <= 1; x++)
    sum += Map.SampleCmpLevelZero(Compare, float3(q.xy + float2(x, y) * TEXEL * 1.25, i), q.z) * (2 - abs(x)) * (2 - abs(y));
  if (sum > 15.99) return float2(1, 0);
  [unroll] for (int v = -1; v <= 1; v += 2) [unroll] for (int u = -1; u <= 1; u += 2) {
    float4 z = Map.GatherRed(Point, float3(q.xy + float2(u, v) * TEXEL, i));
    first = min(first, min(min(z.x, z.y), min(z.z, z.w)));
  }
  return float2(sum / 16, max(q.z - first, 0) * studs);
#endif
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float w = Depth[id];
  Out[id] = float2(1, 0);
  if (w >= SKY) return;
  float3 n = normalize(Normal[id].xyz * 2 - 1), p = worldAt((id + 0.5) * Size.zw, w);
  float facing = -dot(n, SunDirection.xyz);
  if (facing <= 0 || Sunny[uint2(0, 0)] <= 0) return;
  // No sun in here anyway.
  float coarse = lightAt(Light, p + n * 6).a;
  if (coarse < 0.02) return;
  float turn = scatter(id) * 2 * PI, sum = 0, gap = 0, left = 1;
  [loop] for (uint i = 0; i < 3 && left > 0; i++) {
    if (SunInfo[i].w <= 0) continue;
    float3 q = toSun(i, p + n * (SunInfo[i].x * (1 + 1.5 * (1 - facing)) + w * 0.0006));
    float out_ = max(abs(q.x - 0.5), abs(q.y - 0.5));
    if (out_ > 0.49) continue;
    // The last bit of each picture goes over into the next.
    float mine = left * saturate((0.485 - out_) * 14);
    float2 sun = soft(i, float3(q.xy, q.z - (SunInfo[i].x + 0.01) / SunInfo[i].y), turn);
    sum += sun.x * mine;
    gap = max(gap, sun.y);
    left -= mine;
    if (mine > 0.999) break;
  }
  if (left >= 1) return;
  float sun = sum / (1 - left), counts = (1 - left) * Sunny[uint2(0, 0)];
  // Clouds and skies made of one huge shape throw no shadow in the game. Where
  // its light knows nothing of what is far up in the sun, that is not in it.
  if (sun < 1) counts *= max(saturate((110 - gap) / 40), saturate(2 - 2.2 * coarse));
  Out[id] = float2(sun, counts);
}
