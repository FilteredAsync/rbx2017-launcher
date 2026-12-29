// The stand-in's shaders (standin.cpp): a floor, a box and a ball, traced over
// the whole picture, with the same depth the client writes (near / distance).
cbuffer Game : register(b0) {
  row_major float4x4 View;
  float4 Right, Up, Back, Camera, Ambient, Lamp0, Lamp0Dir, Lamp1, Fog, FogColor, Rest[10];
};

#if defined(VS)
void main(uint i : SV_VertexID, out float4 p : SV_Position, out float2 at : AT) {
  p = float4(i == 2 ? 3 : -1, i == 1 ? 3 : -1, 0.5, 1);
  at = p.xy;
}
#elif defined(SKY)
// Never seen: that something is drawn with it says "the solid things are done".
float4 main(float4 p : SV_Position) : SV_Target { return float4(0.4, 0.7, 0.99, 1); }
#else
float map(float3 p) {
  float3 q = abs(p - float3(-3, 2, 0)) - 2;
  float box = length(max(q, 0)) + min(max(q.x, max(q.y, q.z)), 0);
  float ball = length(p - float3(3, 2, 1)) - 2;
  return min(p.y, min(box, ball));
}
void main(float4 s : SV_Position, float2 at : AT, out float4 color : SV_Target, out float depth : SV_Depth) {
  float3 to = normalize(Right.xyz * at.x * 1.25 + Up.xyz * at.y * 0.7 - Back.xyz);
  float3 p = Camera.xyz;
  float t = 0;
  [loop] for (int i = 0; i < 160; i++) {
    float h = map(p + to * t);
    if (h < 0.002 * t || t > 200) break;
    t += h;
  }
  if (t > 200) { color = float4(0.4, 0.7, 1, 1); depth = 0; return; }
  p += to * t;
  float2 e = float2(0.01, 0);
  float3 n = normalize(float3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
  float3 paint = p.y < 0.05 ? 0.6 : p.x < 0 ? float3(0.9, 0.2, 0.1) : float3(0.2, 0.4, 0.9);
  float away = dot(p - Camera.xyz, -Back.xyz);
  color = float4(lerp(FogColor.rgb, paint * (Ambient.rgb + Lamp0.rgb * saturate(-dot(n, Lamp0Dir.xyz))), saturate((Fog.z - away) * Fog.w)), 1);
  depth = 0.1 / away;
}
#endif
