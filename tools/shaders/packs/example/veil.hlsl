// How much mist there is up to what a point shows: more low above the ground
// and far away. A quarter of the size, evened out over a few frames.
[numthreads(8, 8, 1)] void main(uint2 id : SV_DispatchThreadID) {
  float2 uv = (id * 4 + 2) * Size.zw;
  float w = min(Depth.SampleLevel(Point, uv, 0), 600);
  float height = max(worldAt(uv, w).y, 0) * 0.5 + max(Camera.y, 0) * 0.5;
  float now = (1 - exp(-w / 260)) * exp(-height / 45);
  Out[id] = lerp(now, VeilLast[id], HISTORY * 0.8);
}
