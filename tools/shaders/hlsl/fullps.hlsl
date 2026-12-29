Texture2D<float4> Picture : register(t0);
float4 main(float4 p : SV_Position) : SV_Target { return Picture.Load(int3(p.xy, 0)); }
