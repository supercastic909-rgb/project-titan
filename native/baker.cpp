// PROJECT TITAN light baker. A small, dependency-free path tracer for the static world.
// Produces: lightmap (irradiance/pi without direct sun), dominant light direction, sun visibility at 2x resolution,
// ambient-cube probes for moving objects, and prefiltered octahedral reflection probes.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>
using std::vector;
typedef uint32_t u32;
struct V {
  float x, y, z;
  V() : x(0), y(0), z(0) {}
  V(float a, float b, float c) : x(a), y(b), z(c) {}
  explicit V(const float* p) : x(p[0]), y(p[1]), z(p[2]) {}
  float operator[](int i) const { return (&x)[i]; }
};
static inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static inline V operator*(V a, float k) { return {a.x * k, a.y * k, a.z * k}; }
static inline V operator*(V a, V b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
static inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static inline float len(V a) { return std::sqrt(dot(a, a)); }
static inline V norm(V a) {
  float l = len(a);
  return l > 0 ? a * (1 / l) : V(0, 1, 0);
}
static inline V vmin(V a, V b) { return {std::min(a.x, b.x), std::min(a.y, b.y), std::min(a.z, b.z)}; }
static inline V vmax(V a, V b) { return {std::max(a.x, b.x), std::max(a.y, b.y), std::max(a.z, b.z)}; }
static inline float lum(V a) { return a.x * 0.2126f + a.y * 0.7152f + a.z * 0.0722f; }
struct Rng {
  u32 s;
  explicit Rng(u32 k) : s(k * 747796405u + 2891336453u) { next(); }
  u32 next() {
    s = s * 747796405u + 2891336453u;
    u32 w = ((s >> ((s >> 28) + 4)) ^ s) * 277803737u;
    return (w >> 22) ^ w;
  }
  float f() { return (next() >> 8) * (1.f / 16777216.f); }
};
static void basis(V n, V& a, V& b) {
  float s = n.z >= 0 ? 1.f : -1.f, k = -1 / (s + n.z), q = n.x * n.y * k;
  a = V(1 + s * n.x * n.x * k, s * q, -s * n.x);
  b = V(q, s + n.y * n.y * k, -n.y);
}

struct Face {
  int nv, draw, glow, x, y, w, h;
  float a0, b0, W, H;
  V T, B, N, alb;
  float em;
  vector<V> p, sn;
  int cx, cy, cw, ch;
};  // c*: coarse radiosity grid
struct Solid {
  V lo, hi;
  vector<float> pl;
};
struct Lamp {
  V p;
  float r;
  V c, d;
  float cone;
};
static vector<Face> F;
static vector<Solid> S;
static vector<Lamp> L;
static vector<V> P;
static int SIZE, GX, GY, GZ;
static float QUAL;
static V SUN, SUNC, ZEN, HOR, GND, GLOW;
static float SUNR, BX, BZ, STEP;
static vector<float> YS;

// ---- BVH -----------------------------------------------------------------------------------------
struct Tri {
  V a, e1, e2;
  int f;
};
struct Node {
  V lo, hi;
  int l, n;
};
static vector<Tri> T;
static vector<Node> N;
static void build() {
  struct R {
    V lo, hi, c;
    int i;
  };
  vector<R> r;
  vector<Tri> src;
  for (size_t f = 0; f < F.size(); f++) {
    if (F[f].glow) continue;
    for (int j = 2; j < F[f].nv; j++) {
      V a = F[f].p[0], b = F[f].p[j - 1], c = F[f].p[j];
      if (len(cross(b - a, c - a)) < 1e-9f) continue;
      Tri t{a, b - a, c - a, (int)f};
      V lo = vmin(a, vmin(b, c)), hi = vmax(a, vmax(b, c));
      r.push_back({lo, hi, (lo + hi) * 0.5f, (int)src.size()});
      src.push_back(t);
    }
  }
  N.reserve(r.size() * 2);
  struct J {
    int node, b, e;
  };
  vector<J> st;
  N.push_back({});
  st.push_back({0, 0, (int)r.size()});
  while (!st.empty()) {
    J j = st.back();
    st.pop_back();
    V lo(1e9, 1e9, 1e9), hi(-1e9, -1e9, -1e9), cl = lo, ch = hi;
    for (int i = j.b; i < j.e; i++) {
      lo = vmin(lo, r[i].lo);
      hi = vmax(hi, r[i].hi);
      cl = vmin(cl, r[i].c);
      ch = vmax(ch, r[i].c);
    }
    N[j.node].lo = lo;
    N[j.node].hi = hi;
    int n = j.e - j.b;
    int bestA = -1, bestB = 0;
    float best = 1e30f;
    const int K = 16;
    auto area = [](V a, V b) {
      V d = b - a;
      return d.x * d.y + d.y * d.z + d.z * d.x;
    };
    if (n > 3)
      for (int a = 0; a < 3; a++) {
        float w = ch[a] - cl[a];
        if (w < 1e-6f) continue;
        V bl[K], bh[K];
        int c[K] = {};
        for (int k = 0; k < K; k++) {
          bl[k] = V(1e9, 1e9, 1e9);
          bh[k] = V(-1e9, -1e9, -1e9);
        }
        for (int i = j.b; i < j.e; i++) {
          int k = std::min(K - 1, (int)((r[i].c[a] - cl[a]) / w * K));
          c[k]++;
          bl[k] = vmin(bl[k], r[i].lo);
          bh[k] = vmax(bh[k], r[i].hi);
        }
        float ra[K];
        V l = V(1e9, 1e9, 1e9), h = V(-1e9, -1e9, -1e9);
        int m = 0;
        for (int k = K - 1; k > 0; k--) {
          l = vmin(l, bl[k]);
          h = vmax(h, bh[k]);
          m += c[k];
          ra[k] = m ? area(l, h) * m : 0;
        }
        l = V(1e9, 1e9, 1e9);
        h = V(-1e9, -1e9, -1e9);
        m = 0;
        for (int k = 0; k < K - 1; k++) {
          l = vmin(l, bl[k]);
          h = vmax(h, bh[k]);
          m += c[k];
          if (!m || m == n) continue;
          float cost = area(l, h) * m + ra[k + 1];
          if (cost < best) {
            best = cost;
            bestA = a;
            bestB = k;
          }
        }
      }
    if (bestA < 0 || (n <= 4 && best >= area(lo, hi) * n)) {
      N[j.node].l = j.b;
      N[j.node].n = n;
      continue;
    }
    float w = ch[bestA] - cl[bestA];
    auto mid = std::partition(r.begin() + j.b, r.begin() + j.e,
                              [&](const R& q) { return std::min(K - 1, (int)((q.c[bestA] - cl[bestA]) / w * K)) <= bestB; });
    int m = (int)(mid - r.begin()), c = (int)N.size();
    N.push_back({});
    N.push_back({});
    N[j.node].l = c;
    N[j.node].n = 0;
    st.push_back({c, j.b, m});
    st.push_back({c + 1, m, j.e});
  }
  for (auto& q : r) T.push_back(src[q.i]);
}
static bool trace(V o, V d, float maxT, bool any, float& ht, int& hf) {
  V id(1 / (std::fabs(d.x) > 1e-9f ? d.x : 1e-9f), 1 / (std::fabs(d.y) > 1e-9f ? d.y : 1e-9f),
       1 / (std::fabs(d.z) > 1e-9f ? d.z : 1e-9f));
  int st[64], sp = 0;
  st[sp++] = 0;
  float best = maxT;
  hf = -1;
  auto box = [&](const Node& n) {
    float a = (n.lo.x - o.x) * id.x, b = (n.hi.x - o.x) * id.x, c = (n.lo.y - o.y) * id.y, e = (n.hi.y - o.y) * id.y,
          f = (n.lo.z - o.z) * id.z, g = (n.hi.z - o.z) * id.z;
    float t0 = std::max(std::max(std::min(a, b), std::min(c, e)), std::max(std::min(f, g), 0.f)),
          t1 = std::min(std::min(std::max(a, b), std::max(c, e)), std::min(std::max(f, g), best));
    return t0 <= t1 ? t0 : 1e30f;
  };
  while (sp) {
    const Node& n = N[st[--sp]];
    if (n.n) {
      for (int i = n.l; i < n.l + n.n; i++) {
        const Tri& t = T[i];
        V p = cross(d, t.e2);
        float det = dot(t.e1, p);
        if (std::fabs(det) < 1e-12f) continue;
        float inv = 1 / det;
        V s = o - t.a;
        float u = dot(s, p) * inv;
        if (u < -1e-5f || u > 1.00001f) continue;
        V q = cross(s, t.e1);
        float v = dot(d, q) * inv;
        if (v < -1e-5f || u + v > 1.00001f) continue;
        float h = dot(t.e2, q) * inv;
        if (h > 1e-4f && h < best) {
          best = h;
          hf = t.f;
          if (any) return true;
        }
      }
      continue;
    }
    float a = box(N[n.l]), b = box(N[n.l + 1]);
    int l = n.l, r = n.l + 1;
    if (a > b) {
      std::swap(a, b);
      std::swap(l, r);
    }
    if (b < 1e29f) st[sp++] = r;
    if (a < 1e29f) st[sp++] = l;
  }
  ht = best;
  return hf >= 0;
}
// Point-in-solid with a coarse grid: called for every texel sample.
static vector<vector<int>> SG;
static int SX, SZ;
static float SX0, SZ0;
static void solidGrid() {
  float x1 = -1e9, z1 = -1e9;
  SX0 = SZ0 = 1e9;
  for (auto& s : S) {
    SX0 = std::min(SX0, s.lo.x);
    SZ0 = std::min(SZ0, s.lo.z);
    x1 = std::max(x1, s.hi.x);
    z1 = std::max(z1, s.hi.z);
  }
  SX = std::max(1, (int)std::ceil((x1 - SX0) / 2));
  SZ = std::max(1, (int)std::ceil((z1 - SZ0) / 2));
  SG.assign(SX * SZ, {});
  for (size_t i = 0; i < S.size(); i++)
    for (int z = std::max(0, (int)((S[i].lo.z - SZ0) / 2)); z <= std::min(SZ - 1, (int)((S[i].hi.z - SZ0) / 2)); z++)
      for (int x = std::max(0, (int)((S[i].lo.x - SX0) / 2)); x <= std::min(SX - 1, (int)((S[i].hi.x - SX0) / 2)); x++)
        SG[z * SX + x].push_back(i);
}
static bool inSolid(V p) {
  int gx = (int)std::floor((p.x - SX0) / 2), gz = (int)std::floor((p.z - SZ0) / 2);
  if (gx < 0 || gz < 0 || gx >= SX || gz >= SZ) return false;
  for (int k : SG[gz * SX + gx]) {
    const Solid& s = S[k];
    if (p.x <= s.lo.x || p.x >= s.hi.x || p.y <= s.lo.y || p.y >= s.hi.y || p.z <= s.lo.z || p.z >= s.hi.z) continue;
    bool in = true;
    for (size_t i = 0; i < s.pl.size(); i += 4)
      if (s.pl[i] * p.x + s.pl[i + 1] * p.y + s.pl[i + 2] * p.z > s.pl[i + 3] - 0.0008f) {
        in = false;
        break;
      }
    if (in) return true;
  }
  return false;
}

// Must match the sky shader in the client (src/client/render/shaders.ts).
static V sky(V d) {
  float y = d.y;
  V c;
  if (y >= 0) {
    float k = std::pow(1 - y, 3.2f);
    c = ZEN * (1 - k) + HOR * k;
  } else {
    float k = std::min(1.f, -y * 5);
    c = HOR * (1 - k) + GND * k;
  }
  float s = std::max(0.f, dot(d, SUN));
  return c + GLOW * (0.30f * std::pow(s, 6.f) + 0.55f * std::pow(s, 48.f));
}

// ---- Coarse radiosity: radiance leaving every face, used wherever a gather ray lands --------------
static vector<V> CB;
static const float CELL = 0.45f;
static V faceAt(const Face& f, float a, float b) {
  float d = dot(f.N, f.p[0]);
  return f.T * a + f.B * b + f.N * d;
}
static V bounce(int fi, V p) {
  const Face& f = F[fi];
  int x = std::clamp((int)((dot(p, f.T) - f.a0) / f.W * f.cw), 0, f.cw - 1),
      y = std::clamp((int)((dot(p, f.B) - f.b0) / f.H * f.ch), 0, f.ch - 1);
  return CB[f.cy + y * f.cw + x];
}
static float sunVis(V p, Rng& r, int n) {
  V a, b;
  basis(SUN, a, b);
  float s = 0, t;
  int h;
  for (int i = 0; i < n; i++) {
    float q = SUNR * std::sqrt((i + r.f()) / n), w = 6.2831853f * r.f();
    V d = norm(SUN + a * (q * std::cos(w)) + b * (q * std::sin(w)));
    s += trace(p, d, 300, true, t, h) ? 0 : 1;
  }
  return s / n;
}
static V lamps(V p, V n, Rng& r, int k, V* dir) {
  V s;
  for (auto& l : L) {
    V to = l.p - p;
    float dc = len(to);
    if (dc > 40 || dot(to, n) < -l.r) continue;
    V acc;
    for (int i = 0; i < k; i++) {
      float z = 1 - 2 * r.f(), w = 6.2831853f * r.f(), q = std::sqrt(std::max(0.f, 1 - z * z));
      V e = l.p + V(q * std::cos(w), z, q * std::sin(w)) * l.r - p;
      float d2 = std::max(dot(e, e), 0.03f), d = std::sqrt(d2);
      e = e * (1 / d);
      float c = dot(e, n);
      if (c <= 0) continue;
      float cone = 1;
      if (l.cone > -1.5f) {
        float g = -dot(e, l.d);
        cone = std::clamp((g - l.cone) / (1 - l.cone) * 2.2f, 0.f, 1.f);
        if (cone <= 0) continue;
      }
      float t;
      int h;
      if (trace(p, e, d - 0.02f, true, t, h)) continue;
      V v = l.c * (c * cone / (d2 * 12.566f));
      acc = acc + v;
      if (dir) *dir = *dir + e * (lum(v) / k);
    }
    s = s + acc * (1.f / k);
  }
  return s;
}
template <class Fn>
static void parallel(int n, Fn fn, const char* what) {
  auto t0 = std::chrono::steady_clock::now();
  std::atomic<int> i{0};
  int k = std::max(1u, std::thread::hardware_concurrency());
  vector<std::thread> th;
  for (int t = 0; t < k; t++)
    th.emplace_back([&] {
      for (;;) {
        int a = i.fetch_add(8);
        if (a >= n) return;
        for (int j = a; j < std::min(n, a + 8); j++) fn(j);
      }
    });
  for (auto& t : th) t.join();
  printf("  %-22s %.1f s\n", what, std::chrono::duration<float>(std::chrono::steady_clock::now() - t0).count());
  fflush(stdout);
}
/** Stratified cosine-weighted gather. Returns average incoming radiance; dir gets the luminance-weighted direction. */
static V gather(V p, V n, Rng& r, int m, V* dir) {
  V a, b, s;
  basis(n, a, b);
  float jx = r.f(), jy = r.f();
  for (int i = 0; i < m; i++) {
    float u = (i + 0.5f) / m + jx;
    u -= (int)u;
    float w = i * 0.7548776662f + jy;
    w -= (int)w;
    float q = std::sqrt(u), c = std::sqrt(1 - u), g = 6.2831853f * w;
    V d = a * (q * std::cos(g)) + b * (q * std::sin(g)) + n * c;
    float t;
    int h;
    V v;
    if (trace(p, d, 400, false, t, h)) {
      if (dot(F[h].N, d) < 0) v = bounce(h, p + d * t);
    } else
      v = sky(d);
    s = s + v;
    if (dir) *dir = *dir + d * (lum(v) / m);
  }
  return s * (1.f / m);
}

static void rd(FILE* f, void* p, size_t n) {
  if (fread(p, 1, n, f) != n) {
    fprintf(stderr, "short read\n");
    exit(1);
  }
}
static int ri(FILE* f) {
  int v;
  rd(f, &v, 4);
  return v;
}
static float rf(FILE* f) {
  float v;
  rd(f, &v, 4);
  return v;
}
static V rv(FILE* f) {
  float v[3];
  rd(f, v, 12);
  return V(v);
}
static void save(const std::string& p, const void* d, size_t n) {
  FILE* f = fopen(p.c_str(), "wb");
  fwrite(d, 1, n, f);
  fclose(f);
}

/** Vertex ambient occlusion for models: baker ao <in> <out>. */
static int modelAO(const char* in, const char* out) {
  FILE* f = fopen(in, "rb");
  if (!f) return 1;
  int nt = ri(f), nv = ri(f);
  float R = rf(f);
  for (int i = 0; i < nt; i++) {
    Face q{};
    q.nv = 3;
    for (int j = 0; j < 3; j++) q.p.push_back(rv(f));
    F.push_back(q);
  }
  vector<V> p(nv), n(nv);
  for (auto& v : p) v = rv(f);
  for (auto& v : n) v = rv(f);
  fclose(f);
  build();
  vector<float> o(nv);
  parallel(
      nv,
      [&](int i) {
        Rng r(i * 31 + 7);
        V a, b;
        basis(n[i], a, b);
        float s = 0;
        const int m = 96;
        for (int k = 0; k < m; k++) {
          float u = (k + r.f()) / m, w = 6.2831853f * r.f(), q = std::sqrt(u);
          V d = a * (q * std::cos(w)) + b * (q * std::sin(w)) + n[i] * std::sqrt(1 - u);
          float t;
          int h;
          if (trace(p[i] + n[i] * (R * 0.012f), d, R, false, t, h)) s += 1 - std::pow(t / R, 0.6f);
        }
        o[i] = 1 - s / m;
      },
      "ao");
  save(out, o.data(), o.size() * 4);
  return 0;
}

int main(int argc, char** argv) {
  if (argc == 4 && !strcmp(argv[1], "ao")) return modelAO(argv[2], argv[3]);
  if (argc < 3) return 1;
  FILE* f = fopen(argv[1], "rb");
  if (!f) return 1;
  std::string out = argv[2];
  if (ri(f) != 0x4b414254 || ri(f) != 3) {
    fprintf(stderr, "bad scene\n");
    return 1;
  }
  SIZE = ri(f);
  int nf = ri(f), ns = ri(f), nl = ri(f), np = ri(f);
  GX = ri(f);
  GY = ri(f);
  GZ = ri(f);
  QUAL = rf(f);
  SUN = rv(f);
  SUNC = rv(f);
  SUNR = rf(f);
  ZEN = rv(f);
  HOR = rv(f);
  GND = rv(f);
  GLOW = rv(f);
  BX = rf(f);
  BZ = rf(f);
  STEP = rf(f);
  for (int i = 0; i < GY; i++) YS.push_back(rf(f));
  int cells = 0;
  for (int i = 0; i < nf; i++) {
    Face q{};
    q.nv = ri(f);
    q.draw = ri(f);
    q.glow = ri(f);
    q.x = ri(f);
    q.y = ri(f);
    q.w = ri(f);
    q.h = ri(f);
    q.a0 = rf(f);
    q.b0 = rf(f);
    q.W = rf(f);
    q.H = rf(f);
    q.T = rv(f);
    q.B = rv(f);
    q.N = rv(f);
    q.alb = rv(f);
    q.em = rf(f);
    for (int j = 0; j < q.nv; j++) {
      q.p.push_back(rv(f));
      q.sn.push_back(rv(f));
    }
    q.cw = std::clamp((int)std::ceil(q.W / CELL), 1, 200);
    q.ch = std::clamp((int)std::ceil(q.H / CELL), 1, 200);
    q.cy = cells;
    cells += q.cw * q.ch;
    F.push_back(q);
  }
  for (int i = 0; i < ns; i++) {
    int n = ri(f);
    Solid s;
    s.lo = rv(f);
    s.hi = rv(f);
    s.pl.resize(n * 4);
    rd(f, s.pl.data(), n * 16);
    S.push_back(s);
  }
  for (int i = 0; i < nl; i++) {
    Lamp l;
    l.p = rv(f);
    l.r = rf(f);
    l.c = rv(f);
    l.d = norm(rv(f));
    l.cone = rf(f);
    L.push_back(l);
  }
  for (int i = 0; i < np; i++) P.push_back(rv(f));
  fclose(f);
  solidGrid();
  build();
  printf("  %zu triangles, %zu nodes, %d radiosity cells\n", T.size(), N.size(), cells);

  // Direct light and bounces on the coarse grid.
  CB.assign(cells, V());
  vector<V> D(cells), next(cells);
  vector<uint8_t> ok(cells);
  parallel(
      nf,
      [&](int i) {
        Face& q = F[i];
        Rng r(i * 7919 + 13);
        for (int y = 0; y < q.ch; y++)
          for (int x = 0; x < q.cw; x++) {
            V acc;
            int n = 0;
            for (int s = 0; s < 6; s++) {
              V p = faceAt(q, q.a0 + q.W * (x + r.f()) / q.cw, q.b0 + q.H * (y + r.f()) / q.ch) + q.N * 0.012f;
              if (inSolid(p)) continue;
              n++;
              float c = dot(q.N, SUN);
              if (c > 0) acc = acc + SUNC * (c * sunVis(p, r, 1));
              acc = acc + lamps(p, q.N, r, 1, nullptr);
            }
            int k = q.cy + y * q.cw + x;
            ok[k] = n > 0;
            D[k] = n ? acc * (1.f / n) : V();
            CB[k] = D[k] * q.alb;
          }
      },
      "direct");
  const int bounces = 5;
  for (int b = 0; b < bounces; b++) {
    parallel(
        nf,
        [&](int i) {
          Face& q = F[i];
          Rng r(i * 104729 + b * 31 + 7);
          for (int y = 0; y < q.ch; y++)
            for (int x = 0; x < q.cw; x++) {
              int k = q.cy + y * q.cw + x;
              if (!ok[k]) {
                next[k] = V();
                continue;
              }
              V p;
              for (int s = 0; s < 6; s++) {
                p = faceAt(q, q.a0 + q.W * (x + (s ? r.f() : 0.5f)) / q.cw, q.b0 + q.H * (y + (s ? r.f() : 0.5f)) / q.ch) +
                    q.N * 0.012f;
                if (!inSolid(p)) break;
              }
              next[k] = (D[k] + gather(p, q.N, r, (int)(48 * QUAL) + 16, nullptr)) * q.alb;
            }
        },
        "bounce");
    CB.swap(next);
  }

  // Final gather per lightmap texel.
  const int M2 = SIZE * 2;
  vector<float> lm((size_t)SIZE * SIZE * 3), dr((size_t)SIZE * SIZE * 3), sun((size_t)M2 * M2);
  vector<uint8_t> val((size_t)SIZE * SIZE), sval((size_t)M2 * M2);
  auto normalAt = [&](const Face& q, float a, float b) {  // interpolate smooth normals over the fan triangle that holds the point
    V best = q.N;
    float bd = 1e9;
    V p = faceAt(q, a, b);
    for (int j = 2; j < q.nv; j++) {
      V A = q.p[0], e1 = q.p[j - 1] - A, e2 = q.p[j] - A, w = p - A;
      float d11 = dot(e1, e1), d12 = dot(e1, e2), d22 = dot(e2, e2), dw1 = dot(w, e1), dw2 = dot(w, e2),
            den = d11 * d22 - d12 * d12;
      if (std::fabs(den) < 1e-12f) continue;
      float v = (d22 * dw1 - d12 * dw2) / den, u = (d11 * dw2 - d12 * dw1) / den,
            o = std::max(0.f, -v) + std::max(0.f, -u) + std::max(0.f, u + v - 1);
      if (o < bd) {
        bd = o;
        v = std::clamp(v, 0.f, 1.f);
        u = std::clamp(u, 0.f, 1.f);
        best = norm(q.sn[0] * std::max(0.f, 1 - u - v) + q.sn[j - 1] * v + q.sn[j] * u);
        if (o == 0) break;
      }
    }
    return best;
  };
  auto clampTo = [&](const Face& q, float& a, float& b) {  // keep samples of non-rectangular faces on the face
    if (q.nv == 4) return;
    float px[24], py[24];
    int n = std::min(q.nv, 24);
    float s = 0;
    for (int i = 0; i < n; i++) {
      px[i] = dot(q.p[i], q.T);
      py[i] = dot(q.p[i], q.B);
    }
    for (int i = 0; i < n; i++) {
      int j = (i + 1) % n;
      s += px[i] * py[j] - px[j] * py[i];
    }
    bool in = true;
    float bd = 1e9, ba = a, bb = b;
    for (int i = 0; i < n; i++) {
      int j = (i + 1) % n;
      float ex = px[j] - px[i], ey = py[j] - py[i], wx = a - px[i], wy = b - py[i];
      if ((ex * wy - ey * wx) * s < 0) in = false;
      float t = std::clamp((wx * ex + wy * ey) / (ex * ex + ey * ey + 1e-12f), 0.f, 1.f), dx = px[i] + ex * t - a,
            dy = py[i] + ey * t - b;
      if (dx * dx + dy * dy < bd) {
        bd = dx * dx + dy * dy;
        ba = px[i] + ex * t;
        bb = py[i] + ey * t;
      }
    }
    if (!in) {
      a = ba;
      b = bb;
    }
  };
  struct Row {
    int f, y;
  };
  vector<Row> rows;
  for (int i = 0; i < nf; i++)
    if (F[i].draw)
      for (int y = 0; y < F[i].h; y++) rows.push_back({i, y});
  const int NS = std::max(16, (int)(224 * QUAL));
  parallel((int)rows.size(),
           [&](int k) {
             const Face& q = F[rows[k].f];
             int y = rows[k].y;
             Rng r(rows[k].f * 15485863 + y * 32452843 + 5);
             float sa = q.W / (q.w - 1), sb = q.H / (q.h - 1);
             for (int x = 0; x < q.w; x++) {
               V acc, dir;
               int n = 0;
               float wt = 0;
               const int G = 4;
               for (int g = 0; g < G; g++) {
                 float a = std::clamp(q.a0 + sa * (x + (g ? (r.f() - 0.5f) : 0.f)), q.a0 + 0.002f, q.a0 + q.W - 0.002f),
                       b = std::clamp(q.b0 + sb * (y + (g ? (r.f() - 0.5f) : 0.f)), q.b0 + 0.002f, q.b0 + q.H - 0.002f);
                 clampTo(q, a, b);
                 V nn = normalAt(q, a, b), p = faceAt(q, a, b) + q.N * 0.006f;
                 if (inSolid(p)) continue;
                 n++;
                 V d;
                 V l = gather(p, nn, r, NS / G, &d) + lamps(p, nn, r, 3, &d);
                 acc = acc + l;
                 dir = dir + d;
                 wt += lum(l);
               }
               size_t o = (size_t)(q.y + y) * SIZE + q.x + x;
               if (n) {
                 acc = acc * (1.f / n);
                 if (wt > 0) dir = dir * (1 / wt);
                 val[o] = 1;
                 for (int c = 0; c < 3; c++) {
                   lm[o * 3 + c] = acc[c];
                   dr[o * 3 + c] = dir[c];
                 }
               }
             }
           },
           "final gather");
  // Sun visibility at twice the resolution. Same UVs, so texel centres are offset by a quarter texel.
  struct Row2 {
    int f, y;
  };
  vector<Row2> rw;
  for (int i = 0; i < nf; i++)
    if (F[i].draw && (dot(F[i].N, SUN) > -0.45f))
      for (int y = 0; y < F[i].h * 2; y++) rw.push_back({i, y});
  parallel((int)rw.size(),
           [&](int k) {
             const Face& q = F[rw[k].f];
             int y = rw[k].y;
             Rng r(rw[k].f * 49979687 + y * 67867967 + 3);
             float sa = q.W / (q.w - 1), sb = q.H / (q.h - 1);
             bool curved = dot(q.sn[0], q.N) < 0.9999f;
             if (!curved && dot(q.N, SUN) <= 0.001f) return;
             for (int x = 0; x < q.w * 2; x++) {
               float s = 0;
               int n = 0;
               const int G = 12;
               for (int g = 0; g < G; g++) {
                 float u = (x + r.f()) / 2 - 0.5f, v = (y + r.f()) / 2 - 0.5f,
                       a = std::clamp(q.a0 + sa * u, q.a0 + 0.002f, q.a0 + q.W - 0.002f),
                       b = std::clamp(q.b0 + sb * v, q.b0 + 0.002f, q.b0 + q.H - 0.002f);
                 clampTo(q, a, b);
                 V p = faceAt(q, a, b) + (curved ? normalAt(q, a, b) * 0.05f : q.N * 0.006f);
                 if (inSolid(p)) continue;
                 n++;
                 s += dot(q.N, SUN) > 0 ? sunVis(p, r, 1) : 0;
                 if (g == 5 && (s == 0 || s == n)) break;
               }
               size_t o = (size_t)(q.y * 2 + y) * M2 + q.x * 2 + x;
               if (n) {
                 sun[o] = s / n;
                 sval[o] = 1;
               }
             }
           },
           "sun visibility");

  // Light edge-preserving blur inside each chart, then fill invalid texels and padding from neighbours.
  parallel(
      nf,
      [&](int i) {
        const Face& q = F[i];
        if (!q.draw || q.w < 4 || q.h < 4) return;
        vector<V> c(q.w * q.h), d(q.w * q.h);
        for (int y = 0; y < q.h; y++)
          for (int x = 0; x < q.w; x++) {
            size_t o = (size_t)(q.y + y) * SIZE + q.x + x;
            if (!val[o]) continue;
            V m(&lm[o * 3]), s, sd;
            float lc = lum(m) + 0.03f, w = 0;
            for (int j = -2; j <= 2; j++)
              for (int k = -2; k <= 2; k++) {
                int X = x + k, Y = y + j;
                if (X < 0 || Y < 0 || X >= q.w || Y >= q.h) continue;
                size_t e = (size_t)(q.y + Y) * SIZE + q.x + X;
                if (!val[e]) continue;
                V v(&lm[e * 3]);
                float dl = (lum(v) + 0.03f - lc) / (lc * 0.10f), g = std::exp(-(j * j + k * k) / 3.4f - dl * dl);
                s = s + v * g;
                sd = sd + V(&dr[e * 3]) * g;
                w += g;
              }
            c[y * q.w + x] = s * (1 / w);
            d[y * q.w + x] = sd * (1 / w);
          }
        for (int y = 0; y < q.h; y++)
          for (int x = 0; x < q.w; x++) {
            size_t o = (size_t)(q.y + y) * SIZE + q.x + x;
            if (!val[o]) continue;
            for (int k = 0; k < 3; k++) {
              lm[o * 3 + k] = c[y * q.w + x][k];
              dr[o * 3 + k] = d[y * q.w + x][k];
            }
          }
      },
      "denoise");
  auto fill = [&](vector<uint8_t>& ok, int W, int ch, vector<float>* bufs[], int nb, int scale) {
    parallel(
        nf,
        [&](int i) {
          const Face& q = F[i];
          if (!q.draw) return;
          int x0 = (q.x - 2) * scale, y0 = (q.y - 2) * scale, w = (q.w + 4) * scale, h = (q.h + 4) * scale;
          vector<int> todo, now;
          for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
              if (!ok[(size_t)(y0 + y) * W + x0 + x]) todo.push_back(y * w + x);
          if ((int)todo.size() == w * h) return;
          for (int it = 0; it < w + h && !todo.empty(); it++) {
            now.clear();
            vector<int> left;
            vector<float> vals;
            for (int t : todo) {
              int x = t % w, y = t / w, n = 0;
              float s[8] = {};
              for (int j = -1; j <= 1; j++)
                for (int k = -1; k <= 1; k++) {
                  int X = x + k, Y = y + j;
                  if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
                  size_t e = (size_t)(y0 + Y) * W + x0 + X;
                  if (!ok[e]) continue;
                  n++;
                  for (int b = 0; b < nb; b++)
                    for (int c = 0; c < ch; c++) s[b * ch + c] += (*bufs[b])[e * ch + c];
                }
              if (n) {
                now.push_back(t);
                for (int c = 0; c < nb * ch; c++) vals.push_back(s[c] / n);
              } else
                left.push_back(t);
            }
            for (size_t t = 0; t < now.size(); t++) {
              size_t e = (size_t)(y0 + now[t] / w) * W + x0 + now[t] % w;
              ok[e] = 1;
              for (int b = 0; b < nb; b++)
                for (int c = 0; c < ch; c++) (*bufs[b])[e * ch + c] = vals[t * nb * ch + b * ch + c];
            }
            todo.swap(left);
          }
        },
        "fill");
  };
  vector<float>* b1[] = {&lm, &dr};
  fill(val, SIZE, 3, b1, 2, 1);
  vector<float>* b2[] = {&sun};
  fill(sval, M2, 1, b2, 1, 2);
  save(out + ".lm", lm.data(), lm.size() * 4);
  save(out + ".dir", dr.data(), dr.size() * 4);
  save(out + ".sun", sun.data(), sun.size() * 4);

  // Ambient cubes for moving objects: light arriving at +x -x +y -y +z -z facing surfaces, without direct sun.
  const V ax[6] = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}};
  vector<float> pr((size_t)GX * GY * GZ * 6 * 3);
  vector<uint8_t> pv(GX * GY * GZ);
  parallel(
      GX * GY * GZ,
      [&](int i) {
        int x = i % GX, y = i / GX % GY, z = i / GX / GY;
        V p(BX + x * STEP, YS[y], BZ + z * STEP);
        Rng r(i * 7 + 1);
        bool bad = inSolid(p);
        if (bad)
          for (int t = 0; t < 24 && bad; t++) {
            V q = p + V((r.f() - 0.5f) * STEP * 0.95f, (r.f() - 0.5f) * 0.5f, (r.f() - 0.5f) * STEP * 0.95f);
            if (!inSolid(q)) {
              p = q;
              bad = false;
            }
          }
        if (bad) return;
        pv[i] = 1;
        for (int a = 0; a < 6; a++) {
          V l = gather(p, ax[a], r, (int)(160 * QUAL) + 32, nullptr) + lamps(p, ax[a], r, 6, nullptr);
          for (int c = 0; c < 3; c++) pr[(i * 6 + a) * 3 + c] = l[c];
        }
      },
      "ambient probes");
  for (int it = 0; it < 60; it++) {
    bool any = false;
    vector<uint8_t> nv = pv;
    for (int i = 0; i < GX * GY * GZ; i++)
      if (!pv[i]) {
        int x = i % GX, y = i / GX % GY, z = i / GX / GY, n = 0;
        float s[18] = {};
        for (int d = 0; d < 6; d++) {
          int X = x + (d == 0) - (d == 1), Y = y + (d == 2) - (d == 3), Z = z + (d == 4) - (d == 5);
          if (X < 0 || Y < 0 || Z < 0 || X >= GX || Y >= GY || Z >= GZ) continue;
          int e = Z * GX * GY + Y * GX + X;
          if (!pv[e]) continue;
          n++;
          for (int c = 0; c < 18; c++) s[c] += pr[e * 18 + c];
        }
        if (n) {
          for (int c = 0; c < 18; c++) pr[i * 18 + c] = s[c] / n;
          nv[i] = 1;
          any = true;
        }
      }
    pv = nv;
    if (!any) break;
  }
  save(out + ".probes", pr.data(), pr.size() * 4);

  // Reflection probes: octahedral map, then five rougher levels filtered from it. Row layout: 128 | 64 | 32 | 16 | 8 | 4.
  const int R = 128, LV = 6;
  vector<float> rp((size_t)np * R * 256 * 3);
  auto oct = [](float u, float v) {
    u = u * 2 - 1;
    v = v * 2 - 1;
    V d(u, 1 - std::fabs(u) - std::fabs(v), v);
    if (d.y < 0) {
      float x = (1 - std::fabs(d.z)) * (d.x >= 0 ? 1 : -1), z = (1 - std::fabs(d.x)) * (d.z >= 0 ? 1 : -1);
      d.x = x;
      d.z = z;
    }
    return norm(d);
  };
  parallel(
      np * R,
      [&](int k) {
        int p = k / R, y = k % R;
        Rng r(k * 11 + 9);
        for (int x = 0; x < R; x++) {
          V s;
          const int m = 12;
          for (int i = 0; i < m; i++) {
            V d = oct((x + r.f()) / R, (y + r.f()) / R);
            float t;
            int h;
            V v;
            if (trace(P[p], d, 400, false, t, h))
              v = bounce(h, P[p] + d * t);
            else
              v = sky(d);
            s = s + v;
          }
          for (auto& l : L) {
            V d = oct((x + 0.5f) / R, (y + 0.5f) / R), to = l.p - P[p];
            float b = dot(to, d);
            if (b > 0) {
              float q = dot(to, to) - b * b, rr = std::max(l.r, 0.12f);
              if (q < rr * rr * 1.3f) {
                float t;
                int h;
                if (!trace(P[p], d, b - rr, true, t, h))
                  s = s +
                      l.c * (m / (12.566f * 3.1416f * rr * rr)) * std::clamp((rr * rr * 1.3f - q) / (rr * rr * 0.3f), 0.f, 1.f);
              }
            }
          }
          s = s * (1.f / m);
          for (int c = 0; c < 3; c++) rp[(((size_t)p * R + y) * 256 + x) * 3 + c] = std::min(s[c], 60.f);
        }
      },
      "reflection probes");
  parallel(
      np,
      [&](int p) {
        int ox = R;
        for (int l = 1; l < LV; l++) {
          int w = R >> l;
          float rough = l / float(LV - 1), al = rough * rough;
          Rng r(p * 97 + l);
          for (int y = 0; y < w; y++)
            for (int x = 0; x < w; x++) {
              V n = oct((x + 0.5f) / w, (y + 0.5f) / w), a, b, s;
              basis(n, a, b);
              float tw = 0;
              const int m = 256;
              for (int i = 0; i < m; i++) {
                float u = (i + r.f()) / m, g = 6.2831853f * (i * 0.61803399f), ct = std::sqrt((1 - u) / (1 + (al * al - 1) * u)),
                      st = std::sqrt(1 - ct * ct);
                V h = a * (st * std::cos(g)) + b * (st * std::sin(g)) + n * ct;
                V d = h * (2 * dot(n, h)) - n;
                float nl = dot(n, d);
                if (nl <= 0) continue;
                float q = std::fabs(d.x) + std::fabs(d.y) + std::fabs(d.z), U = d.x / q, W = d.z / q;
                if (d.y < 0) {
                  float X = (1 - std::fabs(W)) * (U >= 0 ? 1 : -1), Z = (1 - std::fabs(U)) * (W >= 0 ? 1 : -1);
                  U = X;
                  W = Z;
                }
                int X = std::clamp((int)((U * 0.5f + 0.5f) * R), 0, R - 1),
                    Y = std::clamp((int)((W * 0.5f + 0.5f) * R), 0, R - 1);
                V c(&rp[(((size_t)p * R + Y) * 256 + X) * 3]);
                float k = nl / (1 + lum(c) * 0.12f);
                s = s + c * k;
                tw += k;
              }
              s = s * (1 / std::max(tw, 1e-4f));
              for (int c = 0; c < 3; c++) rp[(((size_t)p * R + y) * 256 + ox + x) * 3 + c] = s[c];
            }
          ox += w;
        }
      },
      "prefilter");
  save(out + ".refl", rp.data(), rp.size() * 4);
  return 0;
}
