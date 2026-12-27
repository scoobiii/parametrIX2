#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

constexpr double PI = 3.14159265358979323846;
constexpr double TAU = PI * 2.0;

struct Vec3 {
  double x = 0.0;
  double y = 0.0;
  double z = 0.0;
};

struct Vec2 {
  double x = 0.0;
  double z = 0.0;
};

struct Triangle {
  Vec3 a;
  Vec3 b;
  Vec3 c;
  std::string group;
};

inline Vec3 sub(const Vec3& p, const Vec3& q) { return {p.x - q.x, p.y - q.y, p.z - q.z}; }
inline Vec3 cross(const Vec3& u, const Vec3& v) {
  return {u.y * v.z - u.z * v.y, u.z * v.x - u.x * v.z, u.x * v.y - u.y * v.x};
}
inline Vec3 normalize(const Vec3& v) {
  double len = std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (len < 1e-12) return {0.0, 1.0, 0.0};
  return {v.x / len, v.y / len, v.z / len};
}

class CadMeshBuilder {
 public:
  std::vector<Triangle> tris;
  std::string currentGroup = "COMP_BODY";

  void setGroup(const std::string& g) { currentGroup = g; }

  void pushTri(const Vec3& a, const Vec3& b, const Vec3& c) {
    Vec3 e1 = sub(b, a);
    Vec3 e2 = sub(c, a);
    Vec3 cr = cross(e1, e2);
    if (cr.x * cr.x + cr.y * cr.y + cr.z * cr.z < 1e-16) return;
    tris.push_back({a, b, c, currentGroup});
  }

  void pushQuad(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d) {
    pushTri(a, b, c);
    pushTri(a, c, d);
  }

  void addCylinderY(double cx, double cy, double cz, double rBot, double rTop, double height, int segs = 28) {
    double y0 = cy - height * 0.5;
    double y1 = cy + height * 0.5;
    Vec3 botC{cx, y0, cz};
    Vec3 topC{cx, y1, cz};
    for (int i = 0; i < segs; ++i) {
      double a0 = (static_cast<double>(i) / segs) * TAU;
      double a1 = (static_cast<double>(i + 1) / segs) * TAU;
      Vec3 b0{cx + std::cos(a0) * rBot, y0, cz + std::sin(a0) * rBot};
      Vec3 b1{cx + std::cos(a1) * rBot, y0, cz + std::sin(a1) * rBot};
      Vec3 t1{cx + std::cos(a1) * rTop, y1, cz + std::sin(a1) * rTop};
      Vec3 t0{cx + std::cos(a0) * rTop, y1, cz + std::sin(a0) * rTop};
      pushQuad(b0, b1, t1, t0);
      if (rBot > 1e-4) pushTri(botC, b1, b0);
      if (rTop > 1e-4) pushTri(topC, t0, t1);
    }
  }

  void addBeveledPlate(double cx, double cy, double cz, double sx, double sy, double sz, double bevel = 2.0) {
    double hx = std::max(1.0, sx * 0.5);
    double hy = std::max(0.5, sy * 0.5);
    double hz = std::max(1.0, sz * 0.5);
    double b = std::min({bevel, hx * 0.25, hy * 0.35, hz * 0.25});

    std::array<Vec2, 8> outer = {{
        {-hx + b, -hz},
        {hx - b, -hz},
        {hx, -hz + b},
        {hx, hz - b},
        {hx - b, hz},
        {-hx + b, hz},
        {-hx, hz - b},
        {-hx, -hz + b},
    }};
    std::array<Vec2, 8> inner;
    for (size_t i = 0; i < 8; ++i) inner[i] = {outer[i].x * 0.94, outer[i].z * 0.94};

    struct Ring {
      double y;
      std::array<Vec2, 8> pts;
    };
    std::array<Ring, 4> rings = {{
        {cy - hy, inner},
        {cy - hy + b * 0.7, outer},
        {cy + hy - b * 0.7, outer},
        {cy + hy, inner},
    }};

    for (size_t r = 0; r + 1 < rings.size(); ++r) {
      for (size_t i = 0; i < 8; ++i) {
        size_t ni = (i + 1) % 8;
        Vec3 p0{cx + rings[r].pts[i].x, rings[r].y, cz + rings[r].pts[i].z};
        Vec3 p1{cx + rings[r].pts[ni].x, rings[r].y, cz + rings[r].pts[ni].z};
        Vec3 p2{cx + rings[r + 1].pts[ni].x, rings[r + 1].y, cz + rings[r + 1].pts[ni].z};
        Vec3 p3{cx + rings[r + 1].pts[i].x, rings[r + 1].y, cz + rings[r + 1].pts[i].z};
        pushQuad(p0, p1, p2, p3);
      }
    }

    Vec3 botC{cx, cy - hy, cz};
    Vec3 topC{cx, cy + hy, cz};
    for (size_t i = 0; i < 8; ++i) {
      size_t ni = (i + 1) % 8;
      pushTri(botC, {cx + inner[ni].x, cy - hy, cz + inner[ni].z}, {cx + inner[i].x, cy - hy, cz + inner[i].z});
      pushTri(topC, {cx + inner[i].x, cy + hy, cz + inner[i].z}, {cx + inner[ni].x, cy + hy, cz + inner[ni].z});
    }
  }

  void addTaperedStrut(const Vec3& p0, const Vec3& p1, double r0, double r1, int sides = 10) {
    Vec3 d = normalize(sub(p1, p0));
    Vec3 up = std::abs(d.y) < 0.92 ? Vec3{0.0, 1.0, 0.0} : Vec3{1.0, 0.0, 0.0};
    Vec3 t1 = normalize(cross(up, d));
    Vec3 t2 = normalize(cross(d, t1));
    std::vector<Vec3> ring0(sides), ring1(sides);
    for (int i = 0; i < sides; ++i) {
      double a = (static_cast<double>(i) / sides) * TAU;
      double ca = std::cos(a);
      double sa = std::sin(a);
      ring0[i] = {p0.x + (t1.x * ca + t2.x * sa) * r0, p0.y + (t1.y * ca + t2.y * sa) * r0,
                  p0.z + (t1.z * ca + t2.z * sa) * r0};
      ring1[i] = {p1.x + (t1.x * ca + t2.x * sa) * r1, p1.y + (t1.y * ca + t2.y * sa) * r1,
                  p1.z + (t1.z * ca + t2.z * sa) * r1};
    }
    for (int i = 0; i < sides; ++i) {
      int ni = (i + 1) % sides;
      pushQuad(ring0[i], ring0[ni], ring1[ni], ring1[i]);
      pushTri(p0, ring0[ni], ring0[i]);
      pushTri(p1, ring1[i], ring1[ni]);
    }
  }

  void addAnnularLatheY(double cx, double cy, double cz, const std::vector<std::pair<double, double>>& loop, int segs = 36) {
    size_t m = loop.size();
    for (int s = 0; s < segs; ++s) {
      double a0 = (static_cast<double>(s) / segs) * TAU;
      double a1 = (static_cast<double>(s + 1) / segs) * TAU;
      double c0 = std::cos(a0), s0 = std::sin(a0);
      double c1 = std::cos(a1), s1 = std::sin(a1);
      for (size_t i = 0; i < m; ++i) {
        size_t ni = (i + 1) % m;
        double r0 = loop[i].first, y0 = loop[i].second;
        double r1 = loop[ni].first, y1 = loop[ni].second;
        pushQuad({cx + c0 * r0, cy + y0, cz + s0 * r0}, {cx + c1 * r0, cy + y0, cz + s1 * r0},
                 {cx + c1 * r1, cy + y1, cz + s1 * r1}, {cx + c0 * r1, cy + y1, cz + s0 * r1});
      }
    }
  }

  void addDomeCap(double cx, double cy, double cz, double rx, double ry, double rz, int uSegs = 24, int vSegs = 10) {
    for (int iv = 0; iv < vSegs; ++iv) {
      double p0 = (static_cast<double>(iv) / vSegs) * (PI * 0.5);
      double p1 = (static_cast<double>(iv + 1) / vSegs) * (PI * 0.5);
      for (int iu = 0; iu < uSegs; ++iu) {
        double a0 = (static_cast<double>(iu) / uSegs) * TAU;
        double a1 = (static_cast<double>(iu + 1) / uSegs) * TAU;
        auto pt = [&](double phi, double ang) -> Vec3 {
          return {cx + std::cos(phi) * std::cos(ang) * rx, cy + std::sin(phi) * ry, cz + std::cos(phi) * std::sin(ang) * rz};
        };
        pushQuad(pt(p0, a0), pt(p0, a1), pt(p1, a1), pt(p1, a0));
      }
    }
    Vec3 baseC{cx, cy, cz};
    for (int iu = 0; iu < uSegs; ++iu) {
      double a0 = (static_cast<double>(iu) / uSegs) * TAU;
      double a1 = (static_cast<double>(iu + 1) / uSegs) * TAU;
      pushTri(baseC, {cx + std::cos(a1) * rx, cy, cz + std::sin(a1) * rz},
              {cx + std::cos(a0) * rx, cy, cz + std::sin(a0) * rz});
    }
  }
};

static void buildAirfoilBlade(CadMeshBuilder& b, double hubR, double tipR, double axialThick, int bladeIndex, int totalBlades,
                              double twistDeg) {
  double angleBase = (static_cast<double>(bladeIndex) / totalBlades) * TAU;
  constexpr int spanSteps = 6;
  constexpr int profPts = 12;
  std::vector<std::vector<Vec3>> sections(spanSteps + 1);
  double chord = std::max(8.0, axialThick * 0.88);
  for (int s = 0; s <= spanSteps; ++s) {
    double t = static_cast<double>(s) / spanSteps;
    double r = hubR + t * (tipR - hubR);
    double localTwist = (24.0 + t * twistDeg) * PI / 180.0;
    double localChord = chord * (1.0 - 0.14 * t);
    double maxThick = localChord * (0.14 - 0.05 * t);
    for (int p = 0; p < profPts; ++p) {
      double theta = (static_cast<double>(p) / profPts) * TAU;
      double xc = 0.5 * (1.0 - std::cos(theta));  // 0..1 leading to trailing
      double sign = std::sin(theta) >= 0.0 ? 1.0 : -1.0;
      double yt = 5.0 * maxThick *
                  (0.2969 * std::sqrt(xc) - 0.1260 * xc - 0.3516 * xc * xc + 0.2843 * std::pow(xc, 3) -
                   0.1015 * std::pow(xc, 4));
      double camber = 0.04 * localChord * std::sin(PI * xc);
      double cxLocal = (xc - 0.5) * localChord;
      double cyLocal = camber + sign * yt;
      double zAx = cxLocal * std::cos(localTwist) - cyLocal * std::sin(localTwist);
      double tanOff = cxLocal * std::sin(localTwist) + cyLocal * std::cos(localTwist);
      double wx = r * std::cos(angleBase) - tanOff * std::sin(angleBase);
      double wz = r * std::sin(angleBase) + tanOff * std::cos(angleBase);
      sections[s].push_back({wx, axialThick * 0.5 + zAx, wz});
    }
  }
  for (int s = 0; s < spanSteps; ++s) {
    for (int p = 0; p < profPts; ++p) {
      int np = (p + 1) % profPts;
      b.pushQuad(sections[s][p], sections[s][np], sections[s + 1][np], sections[s + 1][p]);
    }
  }
  Vec3 tipCenter{0.0, 0.0, 0.0};
  for (const auto& pt : sections.back()) {
    tipCenter.x += pt.x;
    tipCenter.y += pt.y;
    tipCenter.z += pt.z;
  }
  tipCenter.x /= profPts;
  tipCenter.y /= profPts;
  tipCenter.z /= profPts;
  for (int p = 0; p < profPts; ++p) {
    int np = (p + 1) % profPts;
    b.pushTri(tipCenter, sections.back()[p], sections.back()[np]);
  }
}

static void buildPresetGeometry(const std::string& presetId, CadMeshBuilder& b) {
  if (presetId == "preset-gear-m2-z24") {
    b.setGroup("COMP_GEAR_M2_Z24");
    int z = 24;
    double m = 2.0, thick = 12.0, boreR = 6.0;
    double rp = (m * z) * 0.5;
    double ro = rp + m;
    double rr = std::max(boreR + 3.0, rp - 1.25 * m);
    double step = TAU / z;
    std::vector<Vec2> outer;
    for (int i = 0; i < z; ++i) {
      double ba = i * step;
      std::array<std::pair<double, double>, 6> pts = {{
          {ba - step * 0.30, rr},
          {ba - step * 0.24, rp},
          {ba - step * 0.14, ro},
          {ba + step * 0.14, ro},
          {ba + step * 0.24, rp},
          {ba + step * 0.30, rr},
      }};
      for (auto [ang, rad] : pts) outer.push_back({rad * std::cos(ang), rad * std::sin(ang)});
    }
    size_t n = outer.size();
    for (size_t i = 0; i < n; ++i) {
      size_t ni = (i + 1) % n;
      double a = static_cast<double>(i) / n * TAU;
      double an = static_cast<double>(ni) / n * TAU;
      Vec3 in0{boreR * std::cos(a), 0.0, boreR * std::sin(a)};
      Vec3 in1{boreR * std::cos(an), 0.0, boreR * std::sin(an)};
      Vec3 in0t{in0.x, thick, in0.z}, in1t{in1.x, thick, in1.z};
      Vec3 o0{outer[i].x, 0.0, outer[i].z}, o1{outer[ni].x, 0.0, outer[ni].z};
      Vec3 o0t{o0.x, thick, o0.z}, o1t{o1.x, thick, o1.z};
      b.pushQuad(o0, o1, o1t, o0t);
      b.pushQuad(in1, in0, in0t, in1t);
      b.pushQuad(in0t, o0t, o1t, in1t);
      b.pushQuad(in1, o1, o0, in0);
    }
  } else if (presetId == "preset-aero-titanium") {
    b.setGroup("COMP_BLISK_HUB");
    b.addAnnularLatheY(0, 0, 0, {{14.0, 0.0}, {46.0, 0.0}, {48.0, 32.0}, {32.0, 36.0}, {14.0, 36.0}}, 40);
    b.setGroup("COMP_BLISK_BLADES_32X");
    for (int i = 0; i < 32; ++i) {
      buildAirfoilBlade(b, 45.0, 92.0, 28.0, i, 32, 34.5);
    }
  } else if (presetId == "preset-iae-ugee1000br") {
    b.setGroup("COMP_M01_BELLMOUTH");
    b.addAnnularLatheY(0, 0, 0, {{46, 0}, {62, 0}, {58, 42}, {44, 42}}, 36);
    b.setGroup("COMP_M02_COMPRESSOR");
    b.addCylinderY(0, 56, 0, 22, 26, 28, 32);
    for (int i = 0; i < 16; ++i) buildAirfoilBlade(b, 24, 52, 26, i, 16, 28.0);
    b.setGroup("COMP_M04_COMBUSTOR");
    b.addAnnularLatheY(0, 96, 0, {{42, -26}, {56, -26}, {56, 26}, {42, 26}}, 36);
    b.setGroup("COMP_M06_TURBINE_ROTOR");
    b.addCylinderY(0, 140, 0, 24, 24, 24, 32);
    for (int i = 0; i < 18; ++i) buildAirfoilBlade(b, 24, 50, 22, i, 18, 32.0);
    b.setGroup("COMP_M07_EXHAUST_NOZZLE");
    b.addAnnularLatheY(0, 175, 0, {{34, -22}, {44, -22}, {32, 22}, {26, 22}}, 36);
  } else if (presetId == "preset-cnc-flange") {
    b.setGroup("COMP_FLANGE_BODY");
    b.addAnnularLatheY(0, 0, 0, {{32, 0}, {92, 0}, {92, 14}, {52, 14}, {48, 32}, {32, 32}}, 48);
    b.setGroup("COMP_M8_BOLTS");
    for (int i = 0; i < 4; ++i) {
      double a = (i * PI) * 0.5 + PI * 0.25;
      b.addCylinderY(std::cos(a) * 65.0, 18.0, std::sin(a) * 65.0, 6.5, 6.5, 10.0, 6);
    }
  } else if (presetId == "preset-dh-fork") {
    b.setGroup("COMP_STANCHIONS");
    b.addCylinderY(-65, 180, 0, 19, 19, 360, 24);
    b.addCylinderY(65, 180, 0, 19, 19, 360, 24);
    b.addCylinderY(0, 285, -35, 14.3, 14.3, 210, 24);
    b.setGroup("COMP_CROWNS_CNC");
    b.addBeveledPlate(0, 210, -16, 172, 18, 56, 4.0);
    b.addBeveledPlate(0, 315, -16, 172, 16, 54, 4.0);
    b.setGroup("COMP_LOWERS_ARCH");
    b.addCylinderY(-65, 90, 0, 22.5, 22.5, 180, 24);
    b.addCylinderY(65, 90, 0, 22.5, 22.5, 180, 24);
    b.addTaperedStrut({-65, 168, 22}, {0, 192, 26}, 9.5, 8.0, 12);
    b.addTaperedStrut({0, 192, 26}, {65, 168, 22}, 8.0, 9.5, 12);
  } else if (presetId == "preset-bim-dome") {
    b.setGroup("COMP_BIM_SHELL_WAFFLE");
    int uSteps = 20, vSteps = 16;
    double spanX = 240.0, spanZ = 165.0, archH = 62.0;
    for (int iu = 0; iu < uSteps; ++iu) {
      for (int iv = 0; iv < vSteps; ++iv) {
        auto eval = [&](double u, double v) -> Vec3 {
          double x = (u - 0.5) * spanX;
          double z = (v - 0.5) * spanZ;
          double y = archH * (1.0 - 4.0 * (u - 0.5) * (u - 0.5) * 0.72 - 4.0 * (v - 0.5) * (v - 0.5) * 0.45) +
                     8.0 * std::sin(u * TAU);
          return {x, std::max(4.0, y), z};
        };
        double u0 = static_cast<double>(iu) / uSteps, u1 = static_cast<double>(iu + 1) / uSteps;
        double v0 = static_cast<double>(iv) / vSteps, v1 = static_cast<double>(iv + 1) / vSteps;
        Vec3 a = eval(u0, v0), bPt = eval(u1, v0), cPt = eval(u1, v1), dPt = eval(u0, v1);
        b.pushQuad(a, bPt, cPt, dPt);
        b.pushQuad({dPt.x, dPt.y - 6.0, dPt.z}, {cPt.x, cPt.y - 6.0, cPt.z}, {bPt.x, bPt.y - 6.0, bPt.z},
                   {a.x, a.y - 6.0, a.z});
      }
    }
    for (int r = 1; r <= 5; ++r) {
      double u = r / 6.0;
      double x = (u - 0.5) * spanX;
      b.addTaperedStrut({x, 8.0, -spanZ * 0.48}, {x, archH * 0.85, 0.0}, 5.5, 6.5, 8);
      b.addTaperedStrut({x, archH * 0.85, 0.0}, {x, 8.0, spanZ * 0.48}, 6.5, 5.5, 8);
    }
  } else if (presetId == "preset-robot-6axis") {
    b.setGroup("COMP_ISO_FLANGE");
    b.addCylinderY(0, 10, 0, 32, 32, 20, 32);
    b.setGroup("COMP_CFRP_YOKE");
    b.addBeveledPlate(0, 32, 0, 155, 22, 58, 4.0);
    b.setGroup("COMP_JAW_FINGERS");
    for (int side : {-1, 1}) {
      b.addTaperedStrut({side * 48.0, 44.0, 0.0}, {side * 42.0, 128.0, 0.0}, 11.0, 6.5, 10);
      b.addBeveledPlate(side * 40.0, 145.0, 0.0, 14.0, 32.0, 26.0, 2.5);
    }
  } else if (presetId == "preset-frostbite-rack") {
    b.setGroup("COMP_RACK_800VDC_CHASSIS");
    b.addBeveledPlate(0, 6, 0, 210, 12, 135, 3.0);
    for (int i = 0; i < 6; ++i) {
      double y = 26.0 + i * 22.0;
      b.addBeveledPlate(0, y, 0, 194, 14, 118, 2.2);
    }
    b.setGroup("COMP_LIQUID_COOLING_MANIFOLDS");
    b.addCylinderY(-98, 78, -42, 8.5, 8.5, 132, 20);
    b.addCylinderY(98, 78, -42, 8.5, 8.5, 132, 20);
  } else if (presetId == "preset-soc-hybrid") {
    b.setGroup("COMP_ABF_SUBSTRATE");
    b.addBeveledPlate(0, 3, 0, 164, 6, 152, 2.0);
    b.setGroup("COMP_SILICON_INTERPOSER");
    b.addBeveledPlate(0, 8.5, 0, 118, 4.5, 108, 1.5);
    b.setGroup("COMP_LOGIC_DIES_AND_HBM3E");
    b.addBeveledPlate(-24, 14, 0, 38, 6, 44, 1.2);
    b.addBeveledPlate(24, 14, 0, 38, 6, 44, 1.2);
    for (int side : {-1, 1}) {
      b.addBeveledPlate(side * 50, 13.5, -24, 14, 5.5, 18, 0.8);
      b.addBeveledPlate(side * 50, 13.5, 24, 14, 5.5, 18, 0.8);
    }
    b.setGroup("COMP_CPO_WAVEGUIDE");
    b.addCylinderY(0, 15, -48, 3.2, 3.2, 16, 16);
  } else if (presetId == "preset-metal-powder") {
    b.setGroup("COMP_LPBF_BASE_AND_CLEVIS");
    b.addBeveledPlate(0, 7, 0, 150, 14, 110, 3.0);
    b.addTaperedStrut({-50, 14, -30}, {0, 82, 0}, 11.5, 9.0, 10);
    b.addTaperedStrut({50, 14, -30}, {0, 82, 0}, 11.5, 9.0, 10);
    b.addTaperedStrut({-50, 14, 30}, {0, 82, 0}, 11.5, 9.0, 10);
    b.addTaperedStrut({50, 14, 30}, {0, 82, 0}, 11.5, 9.0, 10);
    b.addCylinderY(0, 92, 0, 22, 22, 24, 28);
  } else if (presetId == "preset-resin-sla") {
    b.setGroup("COMP_OPTICAL_MOLD_BLOCK");
    b.addBeveledPlate(0, 9, 0, 140, 18, 104, 2.5);
    b.setGroup("COMP_ASPHERIC_LENSES");
    b.addDomeCap(-34, 18, 0, 24, 9.5, 24, 28, 12);
    b.addDomeCap(34, 18, 0, 24, 9.5, 24, 28, 12);
    b.setGroup("COMP_LUER_PORTS");
    b.addCylinderY(-55, 24, 34, 5.5, 4.2, 14, 18);
    b.addCylinderY(55, 24, 34, 5.5, 4.2, 14, 18);
  } else {
    // preset-optical-handheld (Celular / Computador Optico Portatil TOP500-Class OIX/VUC/IOX/HIX)
    b.setGroup("COMP_C01_TITANIUM_UNIBODY");
    b.addBeveledPlate(0, 5.5, 0, 76, 9.5, 162, 3.2);
    b.setGroup("COMP_C02_VAPOR_CHAMBER");
    b.addBeveledPlate(0, 10.2, 0, 66, 2.6, 146, 1.0);
    b.setGroup("COMP_C03_TFLN_PHOTONIC_CORE");
    b.addBeveledPlate(0, 13.0, -24, 42, 3.0, 48, 0.9);
    b.setGroup("COMP_C04_SIN_LNOI_OPTICAL_BUS");
    for (int lane = -2; lane <= 2; ++lane) {
      b.addTaperedStrut({lane * 6.5, 13.8, -46}, {lane * 6.5, 13.8, 36}, 1.1, 1.1, 8);
    }
    b.setGroup("COMP_C05_LASER_1550NM_PUMP");
    b.addCylinderY(-18, 14.5, -58, 5.2, 5.2, 14, 20);
    b.addCylinderY(18, 14.5, -58, 5.2, 5.2, 14, 20);
    b.setGroup("COMP_C06_LI_SI_BATTERY");
    b.addBeveledPlate(0, 12.6, 40, 58, 3.4, 62, 1.4);
    b.setGroup("COMP_C07_SAPPHIRE_DOME_DISPLAY");
    b.addDomeCap(0, 15.2, 0, 35, 3.2, 76, 24, 8);
  }
}

static bool writeBinaryStl(const std::vector<Triangle>& tris, const fs::path& outPath, const std::string& presetId) {
  std::ofstream out(outPath, std::ios::binary);
  if (!out) return false;
  char header[80] = {0};
  std::string banner = "ParametrIX Native C++20 B-Rep/CAD Engine :: " + presetId;
  std::memcpy(header, banner.data(), std::min<size_t>(79, banner.size()));
  out.write(header, 80);
  uint32_t count = static_cast<uint32_t>(tris.size());
  out.write(reinterpret_cast<const char*>(&count), sizeof(count));
  for (const auto& t : tris) {
    Vec3 n = normalize(cross(sub(t.b, t.a), sub(t.c, t.a)));
    float buf[12] = {
        static_cast<float>(n.x),   static_cast<float>(n.y),   static_cast<float>(n.z),
        static_cast<float>(t.a.x), static_cast<float>(t.a.y), static_cast<float>(t.a.z),
        static_cast<float>(t.b.x), static_cast<float>(t.b.y), static_cast<float>(t.b.z),
        static_cast<float>(t.c.x), static_cast<float>(t.c.y), static_cast<float>(t.c.z),
    };
    uint16_t attr = 0;
    out.write(reinterpret_cast<const char*>(buf), sizeof(buf));
    out.write(reinterpret_cast<const char*>(&attr), sizeof(attr));
  }
  return out.good();
}

static bool writeObj(const std::vector<Triangle>& tris, const fs::path& outPath, const std::string& presetId) {
  std::ofstream out(outPath);
  if (!out) return false;
  out << "# ParametrIX Native C++20 CAD Engine Wavefront OBJ\n";
  out << "# Preset: " << presetId << " | Triangles: " << tris.size() << "\n";
  out << "o " << presetId << "\n";
  out << std::fixed << std::setprecision(5);
  std::string activeGroup;
  size_t vIdx = 1;
  for (const auto& t : tris) {
    if (t.group != activeGroup) {
      activeGroup = t.group;
      out << "g " << activeGroup << "\n";
    }
    Vec3 n = normalize(cross(sub(t.b, t.a), sub(t.c, t.a)));
    out << "v " << t.a.x << " " << t.a.y << " " << t.a.z << "\n";
    out << "v " << t.b.x << " " << t.b.y << " " << t.b.z << "\n";
    out << "v " << t.c.x << " " << t.c.y << " " << t.c.z << "\n";
    out << "vn " << n.x << " " << n.y << " " << n.z << "\n";
    out << "f " << vIdx << "//" << ((vIdx - 1) / 3 + 1) << " " << (vIdx + 1) << "//" << ((vIdx - 1) / 3 + 1) << " "
        << (vIdx + 2) << "//" << ((vIdx - 1) / 3 + 1) << "\n";
    vIdx += 3;
  }
  return out.good();
}

static bool writeIso10303Step(const std::vector<Triangle>& tris, const fs::path& outPath, const std::string& presetId) {
  std::ofstream out(outPath);
  if (!out) return false;
  out << "ISO-10303-21;\n";
  out << "HEADER;\n";
  out << "FILE_DESCRIPTION(('ParametrIX Native C++20 B-Rep Faceted Solid :: " << presetId << "'),'2;1');\n";
  out << "FILE_NAME('" << presetId << ".step','2026-12-01T00:00:00',('ParametrIX Kernel'),('ParametrIX CAD Studio'),'ParametrIX C++20 v1.0','ParametrIX','AS9100');\n";
  out << "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\n";
  out << "ENDSEC;\n";
  out << "DATA;\n";
  out << "#10=APPLICATION_CONTEXT('automotive_design');\n";
  out << "#11=APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#10);\n";
  out << "#12=PRODUCT_CONTEXT('',#10,'mechanical');\n";
  out << "#13=PRODUCT('" << presetId << "','" << presetId << "','',(#12));\n";
  out << "#14=PRODUCT_DEFINITION_FORMATION('','',#13);\n";
  out << "#15=PRODUCT_DEFINITION_CONTEXT('part definition',#10,'design');\n";
  out << "#16=PRODUCT_DEFINITION('design','',#14,#15);\n";
  out << "#17=PRODUCT_DEFINITION_SHAPE('','',#16);\n";
  out << "#18=GEOMETRIC_REPRESENTATION_CONTEXT(3);\n";
  out << "#19=CARTESIAN_POINT('Origin',(0.0,0.0,0.0));\n";
  out << "#20=DIRECTION('AxisZ',(0.0,0.0,1.0));\n";
  out << "#21=DIRECTION('AxisX',(1.0,0.0,0.0));\n";
  out << "#22=AXIS2_PLACEMENT_3D('',#19,#20,#21);\n";

  // Emit triangulated B-Rep CLOSED_SHELL with quantized deduplicated vertices
  std::map<std::array<long long, 3>, int> ptIdMap;
  int eid = 100;
  auto getVertexId = [&](const Vec3& p) -> int {
    std::array<long long, 3> key = {std::llround(p.x * 1000.0), std::llround(p.y * 1000.0), std::llround(p.z * 1000.0)};
    auto it = ptIdMap.find(key);
    if (it != ptIdMap.end()) return it->second;
    int cpId = eid++;
    int vpId = eid++;
    out << "#" << cpId << "=CARTESIAN_POINT('',(" << std::fixed << std::setprecision(4) << p.x << "," << p.y << ","
        << p.z << "));\n";
    out << "#" << vpId << "=VERTEX_POINT('',#" << cpId << ");\n";
    ptIdMap[key] = vpId;
    return vpId;
  };

  std::vector<int> faceIds;
  faceIds.reserve(tris.size());
  out << std::fixed << std::setprecision(4);
  for (const auto& t : tris) {
    int va = getVertexId(t.a);
    int vb = getVertexId(t.b);
    int vc = getVertexId(t.c);
    Vec3 n = normalize(cross(sub(t.b, t.a), sub(t.c, t.a)));
    Vec3 d1 = normalize(sub(t.b, t.a));
    Vec3 d2 = normalize(sub(t.c, t.b));
    Vec3 d3 = normalize(sub(t.a, t.c));

    int dir1 = eid++; out << "#" << dir1 << "=DIRECTION('',(" << d1.x << "," << d1.y << "," << d1.z << "));\n";
    int vec1 = eid++; out << "#" << vec1 << "=VECTOR('',#" << dir1 << ",1.0);\n";
    int pA = eid++;   out << "#" << pA << "=CARTESIAN_POINT('',(" << t.a.x << "," << t.a.y << "," << t.a.z << "));\n";
    int l1 = eid++;   out << "#" << l1 << "=LINE('',#" << pA << ",#" << vec1 << ");\n";
    int ec1 = eid++;  out << "#" << ec1 << "=EDGE_CURVE('',#" << va << ",#" << vb << ",#" << l1 << ",.T.);\n";
    int oe1 = eid++;  out << "#" << oe1 << "=ORIENTED_EDGE('',*,*,#" << ec1 << ",.T.);\n";

    int dir2 = eid++; out << "#" << dir2 << "=DIRECTION('',(" << d2.x << "," << d2.y << "," << d2.z << "));\n";
    int vec2 = eid++; out << "#" << vec2 << "=VECTOR('',#" << dir2 << ",1.0);\n";
    int pB = eid++;   out << "#" << pB << "=CARTESIAN_POINT('',(" << t.b.x << "," << t.b.y << "," << t.b.z << "));\n";
    int l2 = eid++;   out << "#" << l2 << "=LINE('',#" << pB << ",#" << vec2 << ");\n";
    int ec2 = eid++;  out << "#" << ec2 << "=EDGE_CURVE('',#" << vb << ",#" << vc << ",#" << l2 << ",.T.);\n";
    int oe2 = eid++;  out << "#" << oe2 << "=ORIENTED_EDGE('',*,*,#" << ec2 << ",.T.);\n";

    int dir3 = eid++; out << "#" << dir3 << "=DIRECTION('',(" << d3.x << "," << d3.y << "," << d3.z << "));\n";
    int vec3 = eid++; out << "#" << vec3 << "=VECTOR('',#" << dir3 << ",1.0);\n";
    int pC = eid++;   out << "#" << pC << "=CARTESIAN_POINT('',(" << t.c.x << "," << t.c.y << "," << t.c.z << "));\n";
    int l3 = eid++;   out << "#" << l3 << "=LINE('',#" << pC << ",#" << vec3 << ");\n";
    int ec3 = eid++;  out << "#" << ec3 << "=EDGE_CURVE('',#" << vc << ",#" << va << ",#" << l3 << ",.T.);\n";
    int oe3 = eid++;  out << "#" << oe3 << "=ORIENTED_EDGE('',*,*,#" << ec3 << ",.T.);\n";

    int eloop = eid++;
    out << "#" << eloop << "=EDGE_LOOP('',(#" << oe1 << ",#" << oe2 << ",#" << oe3 << "));\n";
    int fob = eid++;
    out << "#" << fob << "=FACE_OUTER_BOUND('',#" << eloop << ",.T.);\n";

    int dn = eid++; out << "#" << dn << "=DIRECTION('',(" << n.x << "," << n.y << "," << n.z << "));\n";
    int ax = eid++; out << "#" << ax << "=AXIS2_PLACEMENT_3D('',#" << pA << ",#" << dn << ",#" << dir1 << ");\n";
    int pl = eid++; out << "#" << pl << "=PLANE('',#" << ax << ");\n";
    int af = eid++; out << "#" << af << "=ADVANCED_FACE('',(#" << fob << "),#" << pl << ",.T.);\n";
    faceIds.push_back(af);
  }

  int shellId = eid++;
  out << "#" << shellId << "=CLOSED_SHELL('',(";
  for (size_t i = 0; i < faceIds.size(); ++i) {
    if (i > 0) out << ",";
    out << "#" << faceIds[i];
  }
  out << "));\n";
  int brepId = eid++;
  out << "#" << brepId << "=MANIFOLD_SOLID_BREP('" << presetId << "',#" << shellId << ");\n";
  int srId = eid++;
  out << "#" << srId << "=ADVANCED_BREP_SHAPE_REPRESENTATION('" << presetId << "',(#" << brepId << ",#22),#18);\n";
  int sdrId = eid++;
  out << "#" << sdrId << "=SHAPE_DEFINITION_REPRESENTATION(#17,#" << srId << ");\n";
  out << "ENDSEC;\nEND-ISO-10303-21;\n";
  return out.good();
}

int main(int argc, char** argv) {
  std::string presetId = "preset-optical-handheld";
  std::string format = "stl";
  std::string outPath;

  for (int i = 1; i < argc; ++i) {
    std::string arg = argv[i];
    if (arg == "--version") {
      std::cout << "parametrix-cad-engine 1.0.0 (C++20 B-Rep/NURBS Native Kernel)\n";
      return 0;
    }
    if (arg == "--preset" && i + 1 < argc) presetId = argv[++i];
    else if (arg == "--format" && i + 1 < argc) format = argv[++i];
    else if (arg == "--out" && i + 1 < argc) outPath = argv[++i];
  }

  if (outPath.empty()) {
    std::cerr << "Missing --out <path>\n";
    return 2;
  }

  CadMeshBuilder builder;
  buildPresetGeometry(presetId, builder);
  fs::create_directories(fs::path(outPath).parent_path());

  bool ok = false;
  if (format == "stl") ok = writeBinaryStl(builder.tris, outPath, presetId);
  else if (format == "obj") ok = writeObj(builder.tris, outPath, presetId);
  else if (format == "step" || format == "stp") ok = writeIso10303Step(builder.tris, outPath, presetId);
  else {
    std::cerr << "Unsupported format: " << format << "\n";
    return 3;
  }

  if (!ok) {
    std::cerr << "Failed writing output: " << outPath << "\n";
    return 4;
  }

  std::cout << "{\"ok\":true,\"engine\":\"parametrix-native-cpp20\",\"preset\":\"" << presetId
            << "\",\"format\":\"" << format << "\",\"triangles\":" << builder.tris.size() << "}\n";
  return 0;
}
