// A small 3D painter that needs no graphics card: triangles with a picture or
// a color, lit at their corners, on a see-through ground. Made for one
// character at a time (the avatar page, the pictures of players).
#pragma once
#include "ui/raster.h"

namespace solid {
struct Vec { float x = 0, y = 0, z = 0; };
inline Vec operator+(Vec a, Vec b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline Vec operator-(Vec a, Vec b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline Vec operator*(Vec a, float k) { return {a.x * k, a.y * k, a.z * k}; }
inline float dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec cross(Vec a, Vec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline Vec unit(Vec a) { float l = std::sqrt(dot(a, a)); return l > 0 ? a * (1 / l) : a; }

struct Mat { // a turn and a move: rows
  float r[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; Vec p;
  Vec turn(Vec v) const { return {r[0] * v.x + r[1] * v.y + r[2] * v.z, r[3] * v.x + r[4] * v.y + r[5] * v.z, r[6] * v.x + r[7] * v.y + r[8] * v.z}; }
  Vec of(Vec v) const { return turn(v) + p; }
  Mat operator*(const Mat& o) const; // o first
  Mat inverse() const;
  static Mat move(Vec v) { Mat m; m.p = v; return m; }
  static Mat aroundX(float a);
  static Mat aroundY(float a);
};

// A picture on a body: the first row is the top one, colors not multiplied.
struct Texture { struct Level { int w, h; vector<u32> px; }; vector<Level> levels; bool clear = false; };
using TextureRef = std::shared_ptr<Texture>;
TextureRef texture(const Bitmap& b, int most = 1024); // larger ones are made smaller

struct Mesh { vector<Vec> at, normal; vector<float> uv; vector<u32> index; }; // v counts from the bottom; without index: every three
using MeshRef = std::shared_ptr<Mesh>;
void normalsOf(Mesh& m); // from its triangles

struct Solid {
  MeshRef mesh; Mat place; TextureRef map;
  float color[3] = {1, 1, 1};  // as light, not as a screen's numbers
  bool blend = false, keepsDepth = true;
  float least = 0;             // less cover than this is none
  int order = 0;               // of the ones that blend
};
struct Eye { Mat view; float x0, x1, y0, y1; }; // what of the view shows, as tangents of its angles
Eye look(Vec from, Vec at, float middleX, float middleY, float halfW, float halfH);
// Multiplied pixels; fine: soft edges, four times the work.
void paint(const vector<const Solid*>& all, const Mat& turned, const Eye& eye, Bitmap& out, bool fine);

// Flat layers into a picture (pixels, y upward), for clothes on a body.
struct Flat { MeshRef mesh; TextureRef map; float color[3] = {1, 1, 1}; };
TextureRef layers(const vector<Flat>& all, int w, int h);
float light(int screen); // of a screen's number 0..255
}
