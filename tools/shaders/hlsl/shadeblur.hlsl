// The 4 x 4 pattern of shade.hlsl, evened out on the same surface.
#include "common.hlsli"
Texture2D<float2> In : register(t0);
RWTexture2D<float2> Out : register(u0);

[numthreads(8, 8, 1)] void main(int2 id : SV_DispatchThreadID) {
  // Always a whole pattern, also at the border of the picture.
  int2 last = int2(Size.xy) / 2 - 1, from = clamp(id, 2, last - 1) - id;
  float2 here = In[id];
  // On a flat surface 1 / distance grows evenly over the picture, however steep it is seen.
  float w = here.y, near = 1 / w;
  float l = near - 1 / In[max(id - int2(1, 0), 0)].y, r = 1 / In[min(id + int2(1, 0), last)].y - near;
  float u = near - 1 / In[max(id - int2(0, 1), 0)].y, d = 1 / In[min(id + int2(0, 1), last)].y - near;
  float2 grows = float2(id.x > 0 && (id.x == last.x || abs(l) < abs(r)) ? l : r, id.y > 0 && (id.y == last.y || abs(u) < abs(d)) ? u : d);
  float sum = 0, total = 0;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    int2 o = from + int2(x, y);
    float2 a = In[id + o];
    float k = saturate(1 - abs(1 / a.y - near - dot(grows, o)) * w / (0.03 + 0.1 / w)) + 1e-4;
    sum += a.x * k;
    total += k;
  }
  Out[id] = float2(saturate(sum / total), here.y);
}
