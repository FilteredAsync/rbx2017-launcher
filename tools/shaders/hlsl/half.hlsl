// The depth at half size, for passes that look far around: much less to read.
Texture2D<float> Depth : register(t0);
RWTexture2D<float> Out : register(u0);
[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) { Out[id] = Depth[id * 2]; }
