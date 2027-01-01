// The small world onto the whole window (scale.cpp). Along the edge of a part
// the picture is smoothed, across it the change from one side to the other is
// made steeper; everywhere else fine patterns get a little crisper. All of that
// is decided by the green of the 4x4 pixels around, and flat places skip it.
Texture2D<float4> Small : register(t0);
SamplerState Linear : register(s0);

static const float SIDE = 0.6;   // how far away the two sides are looked at, in small pixels
static const float ALONG = 0.5;  // and how far along the edge
static const float STEEP = 1.7;

float4 main(float4 p : SV_Position, float2 uv : TEXCOORD0) : SV_Target {
  float2 size;
  Small.GetDimensions(size.x, size.y);
  float2 at = uv * size - 0.5, f = frac(at), mid = (floor(at) + 1) / size;
  float4 plain = Small.SampleLevel(Linear, uv, 0);
  float4 four = Small.GatherGreen(Linear, mid);
  float low = min(min(four.x, four.y), min(four.z, four.w)), high = max(max(four.x, four.y), max(four.z, four.w));
  [branch] if (high - low < 0.02) return plain;

  float4 a = Small.GatherGreen(Linear, mid, int2(-1, -1)), b = Small.GatherGreen(Linear, mid, int2(1, -1));
  float4 c = Small.GatherGreen(Linear, mid, int2(-1, 1)), d = Small.GatherGreen(Linear, mid, int2(1, 1));
  // Of the four in the middle, by how near they are: the ones next to them.
  float4 near = float4((1 - f.x) * (1 - f.y), f.x * (1 - f.y), (1 - f.x) * f.y, f.x * f.y);
  float4 left = float4(a.x, a.y, c.w, c.z), right = float4(b.x, b.y, d.w, d.z);
  float4 up = float4(a.z, b.w, a.y, b.x), down = float4(c.z, d.w, c.y, d.x);
  float2 slope = float2(dot(right - left, near), dot(down - up, near));
  float steep = length(slope) + 1e-6;
  float4 least = min(min(left, right), min(up, down)), most = max(max(left, right), max(up, down));
  float range = max(max(most.x, most.y), max(most.z, most.w)) - min(min(least.x, least.y), min(least.z, least.w));
  // Not on lines so thin that both sides of them are here.
  float edge = smoothstep(0.06, 0.2, steep) * smoothstep(0.5, 0.9, steep / (range + 1e-4));

  float here = dot(float4(a.y, b.x, c.z, d.w), near), around = dot(left + right + up + down, near) / 4;
  float3 color = plain.rgb + clamp(here * 2 - around, low, high) - here;
  [branch] if (edge > 0) {
    float2 across = slope / steep / size, along = float2(-slope.y, slope.x) / steep / size * ALONG;
    float3 one = Small.SampleLevel(Linear, uv - across * SIDE, 0).rgb, step = Small.SampleLevel(Linear, uv + across * SIDE, 0).rgb - one;
    float3 between = (Small.SampleLevel(Linear, uv - along, 0).rgb + Small.SampleLevel(Linear, uv + along, 0).rgb) / 2;
    float part = dot(between - one, step) / (dot(step, step) + 1e-5);
    color = lerp(color, one + step * saturate((part - 0.5) * STEEP + 0.5), edge);
  }
  return float4(saturate(color), plain.a);
}
