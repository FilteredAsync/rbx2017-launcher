// The way a thing went since the last frame, in pixels (src/moves.cpp).
cbuffer Moves : register(b1) {
  row_major float4x4 ToLast;
  float4 Size;
  float4 Shake;
};
#ifdef VS
void main(float4 now : NOW, float4 before : BEFORE, out float4 place : SV_Position, out float4 a : TEXCOORD0, out float4 b : TEXCOORD1) { place = a = now; b = before; }
#else
float2 main(float4 place : SV_Position, float4 a : TEXCOORD0, float4 b : TEXCOORD1) : SV_Target {
  return b.w > 1e-4 ? clamp((b.xy / b.w - a.xy / a.w + Shake.xy) * Size.xy * float2(0.5, -0.5), -10000, 10000) : 0;
}
#endif
