// The mist and a warm light over the finished picture.
[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float2 uv = (id + 0.5) * Size.zw;
  float4 now = Now[id];
  float3 c = now.rgb, mist = lerp(FogColor.rgb, float3(1, 0.93, 0.82), 0.5) * saturate(daylight() * 1.2);
  c = lerp(c, mist, Veil.SampleLevel(Linear, uv, 0) * Mist * (Depth[id] < SKY ? 1 : 0.5));
  c *= lerp(float3(1, 1, 1), float3(1.08, 1, 0.88), Warmth);
  Out[id] = float4(lerp(now.rgb, saturate(c), Misc.w), now.a); // Misc.w: the launcher's Strength
}
