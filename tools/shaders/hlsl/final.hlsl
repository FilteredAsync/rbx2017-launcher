// Everything together, and the colors.
#include "common.hlsli"
Texture2D<float4> Picture : register(t0); // as the game drew it
Texture2D<float4> Lit : register(t1);     // light.hlsl
Texture2D<float> Depth : register(t2);
Texture2D<float4> Normal : register(t3);
Texture2D<float4> Glow : register(t4);
Texture2D<float2> Mask : register(t5);
Texture2D<float4> Air : register(t6);
Texture2D<float4> Mirror : register(t7);
Texture2D<float4> Bounce : register(t8);
Texture2D<float> HalfDepth : register(t9);
Texture3D<float4> Light : register(t10);
RWTexture2D<float4> Out : register(u0);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float4 was = Picture[id];
  float3 c = Lit[id].rgb;
  float w = Depth[id];
  float2 uv = (id + 0.5) * Size.zw;
#if Q >= 2
  if (w < SKY) {
    float clear = fogAt(w), mark = Mask[id].x;
#if Q == 4
    if (mark < 0.7) {
      int2 half_ = int2(id / 2), last = int2(Size.xy) / 2 - 1, odd = int2(id & 1);
      float3 more = 0;
      float total = 0;
      [unroll] for (int i = 0; i < 4; i++) {
        int2 q = clamp(half_ + int2(i & 1 ? odd.x : 0, i & 2 ? odd.y : 0), 0, last);
        float k = 1 / (0.002 + abs(HalfDepth[q] - w) / w);
        more += Bounce[q].rgb * k;
        total += k;
      }
      more /= total;
      // The surface's own color: the picture without the game's light.
      float3 n = normalize(Normal[id].xyz * 2 - 1);
      float4 l = lightAt(Light, worldAt(uv, w) + n * 6);
      float facing = -dot(n, SunDirection.xyz);
      float3 light = Ambient.rgb + l.rgb + (max(facing, 0) * Sun.rgb + max(-facing, 0) * BackLight.rgb) * l.a;
      float3 own = min(max(was.rgb - FogColor.rgb * (1 - clear), 0) / max(light, 0.06), 1);
      c += own * more * clear * 2.2 * (1 - 0.75 * saturate(max(c.r, max(c.g, c.b)))); // most in the shade
    }
#endif
#if Q == 2
    float4 mirror = Mirror.SampleLevel(Linear, uv, 0);
#else
    // Half size too: from pixels of the same surface.
    float4 mirror = 0;
    if (mark > 0.05 && (mark < 0.7 || mark > 0.93)) {
      float2 q = uv * Size.xy / 2 - 0.5;
      int2 corner = int2(floor(q)), end = int2(Size.xy) / 2 - 1;
      float2 part = q - corner;
      float3 n = Normal[id].xyz * 2 - 1, p = worldAt(uv, w);
      float sum = 1e-5;
      [unroll] for (int i = 0; i < 4; i++) {
        int2 o = int2(i & 1, i >> 1), at = clamp(corner + o, 0, end);
        float3 away = worldAt((at * 2 + 0.5) * Size.zw, Depth[at * 2]) - p;
        float k = ((o.x ? part.x : 1 - part.x) * (o.y ? part.y : 1 - part.y) + 0.01) * exp(-abs(dot(away, n)) / (0.03 + 0.003 * w)) * (dot(n, Normal[at * 2].xyz * 2 - 1) > 0.9 ? 1 : 0.001);
        float4 m = Mirror[at];
        mirror += float4(m.rgb * m.a, m.a) * k;
        sum += k;
      }
      mirror = float4(mirror.rgb / max(mirror.a, 1e-5), mirror.a / sum);
    }
#endif
    c = lerp(c, mirror.rgb, mirror.a * clear);
  }
  {
    // The light in the air is quarter size: from pixels at the same distance.
    float2 q = uv * Size.xy / 4 - 0.5;
    int2 corner = int2(floor(q)), last = int2(Size.xy) / 4 - 1;
    float2 part = q - corner;
    float3 sum = 0;
    float total = 0;
    [unroll] for (int i = 0; i < 4; i++) {
      int2 o = int2(i & 1, i >> 1);
      float4 a = Air[clamp(corner + o, 0, last)];
      float k = (o.x ? part.x : 1 - part.x) * (o.y ? part.y : 1 - part.y) / (0.02 + abs(a.w - w) / w) + 1e-5;
      sum += a.rgb * k;
      total += k;
    }
    c += sum / total * (1 - saturate(c));
  }
#endif
  c += Glow.SampleLevel(Linear, uv, 0).rgb * (Q == 1 ? 0.2 : 0.3) * (1 - saturate(c) * 0.7);
  c = saturate(c);
  // The sky keeps its own colors but for our light in it.
  float3 sky = c;
  // More contrast, but not in the dark: a night is dark enough.
  c = lerp(c, c * c * (3 - 2 * c), (Q == 1 ? 0.12 : Q == 2 ? 0.17 : 0.24) * smoothstep(0.08, 0.45, dot(c, float3(0.299, 0.587, 0.114))));
  c = lerp(dot(c, float3(0.299, 0.587, 0.114)), c, Q == 1 ? 1.04 : Q == 2 ? 1.08 : 1.14);
  if (w >= SKY) c = sky;
  // Many games let everything bright glow, far more than we do: nothing gets
  // brighter than it was where it would be white (then the whole sky glows).
  float most = max(c.r, max(c.g, c.b)), before = max(was.r, max(was.g, was.b)), limit = max(before, 0.86);
  c *= min(1, limit / max(most, 0.01));
  c += (scatter(id) - 0.5) / 255; // no bands
  Out[id] = float4(lerp(was.rgb, saturate(c), Misc.w), was.a);
}
