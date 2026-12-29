// The sun's light in the air, quarter size: along each view ray, where the
// shadow pictures and the game's coarse light let it through.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
Texture3D<float4> Light : register(t1);
Texture2DArray<float> Map : register(t2);
Texture2D<float> Sunny : register(t3);
RWTexture2D<float4> Out : register(u0);
#if Q >= 3
#define STEPS 32
#else
#define STEPS 16
#endif

float sunAt(float3 p) {
  for (uint i = 0; i < 3; i++) {
    if (SunInfo[i].w <= 0) continue;
    float3 q = toSun(i, p);
    if (max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.49) {
      float gap = (q.z - Map.SampleLevel(Point, float3(q.xy, i), 0)) * SunInfo[i].y;
      return gap > 0 && gap < 110 ? 0 : 1; // see shadow.hlsl
    }
  }
  return 1;
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  uint2 pixel = min(id * 4 + 1, uint2(Size.xy) - 1);
  float w = Depth[pixel];
  float3 way = worldAt((pixel + 0.5) * Size.zw, min(w, 260)) - Camera.xyz;
  float far = length(way), c = dot(way / far, -SunDirection.xyz), g = 0.76;
  // Mostly around the sun, a little everywhere.
  float toward = 0.30 * (1 - g * g) / pow(1 + g * g - 2 * g * c, 1.5) + (w >= SKY ? 0 : 0.015), start = bayer(id);
  float3 sum = 0;
  for (int i = 0; i < STEPS; i++) {
    float t = (i + start) / STEPS;
    t *= lerp(0.35, 1, t); // closer steps near the camera
    float3 p = Camera.xyz + way * t;
    float4 l = lightAt(Light, p);
    float wide = lerp(0.35, 1, (i + start) / STEPS) + (i + start) / STEPS * 0.65;
    sum += wide * exp(-t * far * 0.005) * (saturate(l.a * 1.6) * sunAt(p) * toward * Sun.rgb * float3(1.12, 1, 0.82) + l.rgb * (w >= SKY ? 0 : 0.7));
  }
  sum *= Sunny[uint2(0, 0)]; // no shadows, no beams between them
  Out[id] = float4(sum * far / STEPS * (w >= SKY ? 0.0009 : 0.0017) * (Q == 2 ? 0.6 : 1.35), w);
}
