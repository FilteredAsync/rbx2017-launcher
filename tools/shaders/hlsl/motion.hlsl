// For DLSS: the game's depth, and where every point of the picture was in the
// frame before, in pixels from where it is now (moves.cpp).
cbuffer Moves : register(b1) {
  row_major float4x4 ToLast; // this frame's screen to the last one's
  float4 Size;               // width, height and 1 / both
  float4 Shake;              // how far the game drew to the side, on the screen (-1..1)
};
#ifdef SAMPLES
Texture2DMS<float> Depth : register(t0);
Texture2DMS<float2> Moved : register(t1); // what moves by itself
#define LOAD(t) t.Load(id, 0)
#else
Texture2D<float> Depth : register(t0);
Texture2D<float2> Moved : register(t1);
#define LOAD(t) t.Load(int3(id, 0))
#endif
RWTexture2D<float> OutDepth : register(u0);
RWTexture2D<float2> OutMotion : register(u1);

[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float d = LOAD(Depth);
  float2 moved = LOAD(Moved), here = (id + 0.5) * Size.zw * float2(2, -2) + float2(-1, 1) - Shake.xy;
  float4 last = mul(ToLast, float4(here, d, 1));
  float2 motion = last.w > 1e-6 ? (last.xy / last.w - here) * Size.xy * float2(0.5, -0.5) : 0;
  OutDepth[id] = d;
  OutMotion[id] = moved.x > 20000 ? motion : moved;
}
