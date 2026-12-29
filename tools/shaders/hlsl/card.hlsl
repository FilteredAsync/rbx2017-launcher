// A small picture on top of the game's (src/toast.cpp), as large as the viewport.
#ifdef VS
void main(uint i : SV_VertexID, out float4 p : SV_Position, out float2 uv : TEXCOORD0) {
  uv = float2(i == 2 ? 2 : 0, i == 1 ? 2 : 0);
  p = float4(uv * float2(2, -2) + float2(-1, 1), 0, 1);
}
#else
Texture2D<float4> Picture : register(t0);
float4 main(float4 p : SV_Position, float2 uv : TEXCOORD0) : SV_Target {
  uint2 size;
  Picture.GetDimensions(size.x, size.y);
  return Picture.Load(int3(uv * size, 0));
}
#endif
