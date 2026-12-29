// For pictures and writing on parts (SurfaceGuis). The game draws them after
// us, so they get their light here: the game's, times what light.hlsl did to
// the surface they are on. A name in the air has no surface and stays as it is.
cbuffer Frame : register(b0) {
  float4 before[8];
  float4 Ambient, Sun, SunDirection, BackLight, Fog, FogColor, LightBorder, LightMap[4];
};
cbuffer Sign : register(b1) { float4 Params; float4 Facing; }; // y: letters only, z: how much light counts
Texture2D<float4> Picture : register(t0);
Texture3D<float4> Light : register(t1);
Texture2D<float4> Change : register(t100);
Texture2D<float> Depth : register(t101);
SamplerState PictureSampler : register(s0);
SamplerState LightSampler : register(s1);

float4 main(float4 at : SV_Position, float2 uv : TEXCOORD0, float clear : TEXCOORD2, float4 color : COLOR0, float3 sun : COLOR1, float3 place : TEXCOORD1) : SV_Target {
  float4 c = Picture.Sample(PictureSampler, uv);
  if (Params.y > 0.5) c = float4(1, 1, 1, c.r);
  c *= color;
  bool outside = any(abs(place - LightMap[2].xyz) >= LightMap[3].xyz);
  float4 l = outside ? LightBorder : Light.Sample(LightSampler, place.yzx);
  c.rgb *= lerp(float3(1, 1, 1), Ambient.rgb + l.rgb + sun * l.a, Params.z);
  int3 pixel = int3(at.xy, 0);
  float there = Depth.Load(pixel), here = at.w;
  if (abs(there - here) < 0.6 + here * 0.004) c.rgb *= Change.Load(pixel).rgb;
  return float4(lerp(FogColor.rgb, c.rgb, saturate(clear)), c.a);
}
