// name: Comic
// author: Radon
// slider: Lines | 0 | 3 | 1.5
// slider: Colors | 3 | 12 | 6

// Ink lines and flat colors. Change it, give it a name of its own above and
// import it.
//
// The launcher calls effect() for every point of the picture, before the
// menus and names are drawn on it. uv goes from 0,0 (top left) to 1,1.
//   Color(uv)    the picture, 0 to 1
//   Depth(uv)    how far away it is in studs, SKY where there is nothing
//   Normal(uv)   which way the surface faces
//   Slider(0)    your sliders, in the order above
//   PIXEL        the size of one pixel in uv
//   TIME         seconds
// In full fog and in the dark, Depth and Normal are the same everywhere.

float3 effect(float2 uv) {
  float3 color = Color(uv);
  float away = Depth(uv);
  if (away < SKY) {
    float3 facing = Normal(uv);
    float2 sides[4] = { float2(1, 0), float2(-1, 0), float2(0, 1), float2(0, -1) };
    float ink = 0;
    for (int i = 0; i < 4; i++) {
      float2 beside = uv + sides[i] * PIXEL * Slider(0);
      float jump = saturate(abs(Depth(beside) - away) / away * 12 - 0.5);
      float turn = 1 - saturate(dot(facing, Normal(beside)) * 1.6);
      ink = max(ink, max(jump, turn));
    }
    color *= 1 - 0.85 * ink;
  }
  float light = max(color.r, max(color.g, color.b)) + 0.001;
  return color / light * floor(light * Slider(1) + 0.5) / Slider(1);
}
