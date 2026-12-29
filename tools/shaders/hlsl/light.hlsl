// The picture in new light. The game has already multiplied its colors by its
// own light; how much that was is known (see lightAt), so the picture is
// multiplied by the new light divided by the old one.
#include "common.hlsli"
Texture2D<float4> Picture : register(t0);
Texture2D<float> Depth : register(t1);
Texture2D<float4> Normal : register(t2);
Texture2D<float2> Shade : register(t3);
Texture3D<float4> Light : register(t4);
Texture2D<float2> Shadow : register(t5);
Texture2D<float2> Mask : register(t6);
Texture2D<float4> Below : register(t7); // the picture before the water came
RWTexture2D<float4> Out : register(u0);
RWTexture2D<float4> OutChange : register(u1); // for signs, which come later (sign.hlsl)

float ripple(float2 p, float t) {
  float2 a = p + float2(sin(p.y * 1.7 + t), cos(p.x * 1.3 - t * 0.8)) * 0.6, b = p * 1.7 + float2(cos(p.y * 1.1 - t * 1.3), sin(p.x * 1.9 + t * 0.7)) * 0.5;
  return pow(saturate(1 - abs(sin(a.x) * cos(a.y))), 3) * pow(saturate(1 - abs(sin(b.x + 1) * cos(b.y))), 3);
}

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float3 c = Picture[id].rgb;
  float w = Depth[id];
  Out[id] = float4(c, 1);
  OutChange[id] = 1;
  if (w >= SKY) return;
  float2 mask = Mask[id];
  if (mask.x > 0.7 && mask.x < 0.9) return; // neon
  float2 uv = (id + 0.5) * Size.zw;
  float3 p = worldAt(uv, w), n = normalize(Normal[id].xyz * 2 - 1);
  float4 l = lightAt(Light, p + n * 6);
  float facing = -dot(n, SunDirection.xyz), clear = fogAt(w);
  float3 around = Ambient.rgb + l.rgb, sun = (max(facing, 0) * Sun.rgb + max(-facing, 0) * BackLight.rgb) * l.a;

  // Shade is half size: only from pixels on the same surface.
  int2 half_ = int2(id / 2), last = int2(Size.xy) / 2 - 1, odd = int2(id & 1);
  float open = 0, total = 0;
  [unroll] for (int i = 0; i < 4; i++) {
    float2 a = Shade[clamp(half_ + int2(i & 1 ? odd.x : 0, i & 2 ? odd.y : 0), 0, last)];
    float k = 1 / (0.002 + abs(a.y - w) / w);
    open += a.x * k;
    total += k;
  }
  open /= total;

  // Ray tracing gives back in color what it takes here (bounce.hlsl).
  float3 newAround = around * (Q == 4 ? lerp(1, open * 0.8 + 0.2 * open * open, 0.95) * 0.92 : lerp(1, open, Q == 1 ? 0.85 : 0.95)), newSun = sun;
  float least = 0;
#if Q >= 2
  float2 shadow = Shadow[id];
  bool water = mask.x > 0.93;
  if (facing > 0 || water) {
    // The game's light knows the sun only in steps of four studs. Where the real
    // shadows count, its soft edge becomes theirs; inside, dark stays dark.
    // A little further towards the sun counts too: its light is too coarse right
    // under a tree, but in a room it is dark there as well.
    float3 up = p + n * 2 - SunDirection.xyz * 9;
    float reaches = max(l.a, max(lightAt(Light, up).a, lightAt(Light, up - SunDirection.xyz * 5).a));
    float gets = lerp(l.a, saturate(reaches * 2.6 - 0.05) * shadow.x, shadow.y);
    newSun = max(facing, 0) * Sun.rgb * gets * (Q == 2 ? float3(1.04, 1, 0.95) : float3(1.06, 1.01, 0.94));
    newAround *= lerp(float3(1, 1, 1), (Q == 2 ? float3(0.95, 0.99, 1.06) : float3(0.88, 0.96, 1.08)), shadow.y * (1 - shadow.x) * l.a);
    least = 0.36 * open; // the sky is never quite dark, also where a game has no light of its own in shade
  }
#endif
  float3 change = clamp((newAround + newSun) / max(around + sun, 0.02), least, 2.2);
#if Q >= 2
  if (water) {
    float dim = lerp(0.62, 1, lerp(1, shadow.x, shadow.y));
    float t = Lens.w, deep = mask.y * 64;
    float3 top = c * dim;
    if (n.y > 0.5 && Camera.y > p.y) {
      // Shallow water: the ground shows through, bent, with the sun's lines on it.
      float2 bend = float2(sin(p.x * 1.1 + p.z * 0.6 + t * 1.6), cos(p.z * 1.3 - p.x * 0.5 + t * 1.3)) * saturate(deep * 0.25) * 0.012 / max(1, w * 0.06);
      float2 q = uv + bend;
      if (Mask.SampleLevel(Point, q, 0).x < 0.93) q = uv; else deep = Mask.SampleLevel(Point, q, 0).y * 64;
      float3 ground = Below.SampleLevel(Linear, q, 0).rgb;
      float lines = ripple(p.xz * 0.55, t * 1.1) * saturate(deep * 0.6) * exp(-deep * 0.3) * l.a * dim;
      ground *= dim * (0.92 + lines * 0.8);
      float3 through = exp(-deep * float3(0.42, 0.24, 0.19));
      c = ground * through + top * (1 - through);
      // A thin bright line where it ends.
      float edge = saturate(1 - deep / (0.55 + 0.3 * sin(t * 1.4 + p.x * 0.7 + p.z * 0.9)));
      c = lerp(c, max(c, min((around + Sun.rgb * l.a * dim) * 0.6, 0.85)), edge * 0.35 * saturate(1 - w / 160));
    } else c = top;
    Out[id] = float4(lerp(Picture[id].rgb, c, clear), 1);
    return;
  }
#endif
  float3 fog = FogColor.rgb * (1 - clear);
  Out[id] = float4(fog + max(c - fog, 0) * change + min(c - fog, 0), 1);
  OutChange[id] = float4(lerp(float3(1, 1, 1), change * (Q == 4 ? 1.06 : 1), clear), 1);
}
