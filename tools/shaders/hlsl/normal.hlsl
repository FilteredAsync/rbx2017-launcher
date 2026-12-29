// Which way surfaces face, out of the depth. Of the two neighbours on each axis
// the one on the same surface counts: where the depth goes on in a straight line.
#include "common.hlsli"
Texture2D<float> Depth : register(t0);
RWTexture2D<float4> Out : register(u0);

static const int2 LAST = int2(Size.xy) - 1;
float depthAt(int2 p) { return Depth[clamp(p, 0, LAST)]; }
float3 at(int2 p) {
  p = clamp(p, 0, LAST);
  return worldAt((p + 0.5) * Size.zw, Depth[p]);
}
float bend(float w, float near, float next) { return abs(1 / w - (2 / near - 1 / next)); }

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  float w = Depth[id];
  if (w >= SKY) { Out[id] = float4(0.5, 1, 0.5, 0); return; }
  int2 x = int2(1, 0), y = int2(0, 1);
  float3 p = at(id);
  bool left = id.x > 0 && (id.x == LAST.x || bend(w, depthAt(id - x), depthAt(id - x * 2)) < bend(w, depthAt(id + x), depthAt(id + x * 2)));
  bool above = id.y > 0 && (id.y == LAST.y || bend(w, depthAt(id - y), depthAt(id - y * 2)) < bend(w, depthAt(id + y), depthAt(id + y * 2)));
  float3 across = left ? p - at(id - x) : at(id + x) - p, down = above ? p - at(id - y) : at(id + y) - p;
  Out[id] = float4(normalize(cross(down, across)) * 0.5 + 0.5, 1);
}
