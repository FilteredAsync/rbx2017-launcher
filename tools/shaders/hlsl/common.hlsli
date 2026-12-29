// What every pass can use. passes.cpp fills the block; its first part is the
// game's own, as the 2017 client has it.
cbuffer Frame : register(b0) {
  row_major float4x4 View;     // world to screen
  float4 Right, Up, Back, Camera;
  float4 Ambient;
  float4 Sun, SunDirection;    // its light goes along it
  float4 BackLight;            // what faces away from the sun gets this instead
  float4 Fog, FogColor;        // z: its end, w: 1 / its length
  float4 LightBorder, LightMap[4];
  float4 Fade, Outline, Blob[3];
  row_major float4x4 LastView;
  float4 Size;                 // width, height and 1 / both
  float4 Lens;                 // see distanceOf, half the view's width and height at distance 1, seconds
  float4 Misc;                 // frame number, 1: LastView is good, 1: there is water, strength
  float4 Far;                  // x: see distanceOf
  float4 ToSun[9];             // for each shadow picture: the world to its u, v and depth
  float4 SunInfo[3];           // one pixel in studs, all its depth in studs, half its size in studs, 1: there is one
};
SamplerState Linear : register(s0);
SamplerState Point : register(s1);
SamplerState Wrap : register(s2);
SamplerComparisonState Compare : register(s3);

static const float SKY = 60000, PI = 3.14159265;

float distanceOf(float depth) { return Lens.x / (depth - Far.x); } // the game keeps 1 near and 0 far away
float3 worldAt(float2 uv, float w) {
  float2 n = uv * float2(2, -2) + float2(-1, 1);
  return Camera.xyz + w * (n.x * Lens.y * Right.xyz + n.y * Lens.z * Up.xyz - Back.xyz);
}
float2 middle(float2 uv) { return (floor(uv * Size.xy) + 0.5) * Size.zw; } // of the pixel there
float2 toUv(float4 clip) { return clip.xy / clip.w * float2(0.5, -0.5) + 0.5; }

// Two patterns without visible clumps, to spread few samples over neighbours.
float scatter(float2 p) { return frac(52.9829189 * frac(dot(p, float2(0.06711056, 0.00583715)))); }
float bayer(uint2 p) {
  static const float m[16] = { 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 };
  return (m[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16;
}

// How bright the day is, to carry the sky's color over to another hour (skyline.hlsl).
float daylight() { return dot(Ambient.rgb + Sun.rgb * saturate(-SunDirection.y + 0.2), float3(0.299, 0.587, 0.114)) + 0.02; }

float fogAt(float w) { return saturate((Fog.z - w) * Fog.w); } // 1: none

// The game's coarse light around the camera: rgb lamps, a: how much sun gets there.
float4 lightAt(Texture3D<float4> light, float3 p) {
  float3 d = p.yxz * LightMap[0].xyz + LightMap[1].xyz;
  float outside = any(abs(d - LightMap[2].xyz) >= LightMap[3].xyz) ? 1 : 0;
  return lerp(light.SampleLevel(Wrap, d.yzx, 0), LightBorder, outside);
}

// How far along a to b the picture ends (1: not before b).
float insideUntil(float2 a, float2 b) {
  float2 d = b - a, t = (d > 0 ? 1 - a : -a) / (abs(d) < 1e-5 ? 1e-5 : d);
  return saturate(min(t.x, t.y));
}

// The shadow picture's place for a point: u, v and depth.
float3 toSun(uint i, float3 p) {
  float4 q = float4(p, 1);
  return float3(dot(ToSun[i * 3], q), dot(ToSun[i * 3 + 1], q), dot(ToSun[i * 3 + 2], q));
}
