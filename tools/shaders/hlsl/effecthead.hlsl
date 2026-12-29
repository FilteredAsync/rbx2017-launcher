// Goes in front of a player's effect (src/effects.cpp).
cbuffer RadonFacts : register(b0) { float4 _size, _facts; };
cbuffer RadonSliders : register(b1) { float4 _sliders[2]; };
SamplerState _linear : register(s0);
SamplerState _point : register(s1);
Texture2D<float4> _color : register(t0);
Texture2D<float> _depth : register(t1);
Texture2D<float4> _normal : register(t2);
RWTexture2D<float4> _out : register(u0);

#define PIXEL _size.zw                 // one pixel in uv
#define TIME _facts.x                  // seconds
#define SKY 60000                      // Depth where there is only sky
float3 Color(float2 uv) { return _color.SampleLevel(_linear, uv, 0).rgb; }
float Depth(float2 uv) { return _depth.SampleLevel(_point, uv, 0); } // in studs
float3 Normal(float2 uv) { return normalize(_normal.SampleLevel(_point, uv, 0).xyz * 2 - 1); } // which way the surface faces
float Slider(uint i) { return _sliders[(i >> 2) & 1][i & 3]; }

float3 effect(float2 uv);
[numthreads(8, 8, 1)] void RadonMain(uint2 id : SV_DispatchThreadID) {
  float2 uv = (id + 0.5) * _size.zw;
  _out[id] = float4(saturate(effect(uv)), _color[id].a); // what is not a number becomes 0
}
