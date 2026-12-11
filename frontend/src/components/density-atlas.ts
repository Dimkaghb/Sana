// Geometry is built once per visible population. Only camera projection and
// painting are repeated during orbit. UMAP is the plane, not a metric of risk.
type Point = { x: number; y: number };
type Vertex = Point & { h: number };
type Face = {
  ids: number[];
  x: number;
  y: number;
  ink: string;
  lines: [Vertex, Vertex, number][];
};
export type Atlas = { verts: Vertex[]; faces: Face[] };
export type Camera = { yaw: number; tilt: number };
export const home: Camera = { yaw: -0.68, tilt: 0.58 };
const N = 52,
  relief = 0.76;
const stops = [
  [215, 231, 221],
  [173, 209, 189],
  [116, 179, 147],
  [65, 145, 107],
  [29, 112, 79],
];
const clamp = (n: number, l: number, h: number) => Math.min(h, Math.max(l, n));
function tint(h: number, light: number) {
  const p = clamp(h, 0, 1) * (stops.length - 1),
    i = Math.min(stops.length - 2, Math.floor(p));
  return `rgb(${stops[i].map((v, c) => clamp(Math.round((v + (stops[i + 1][c] - v) * (p - i)) * light), 0, 255)).join(",")})`;
}
function cut(a: Vertex, b: Vertex, h: number): Vertex {
  const k = (h - a.h) / (b.h - a.h);
  return { x: a.x + k * (b.x - a.x), y: a.y + k * (b.y - a.y), h };
}
export function buildAtlas(points: Point[], domain: Point[]): Atlas | null {
  if (!points.length || !domain.length) return null;
  const xs = domain.map((p) => p.x),
    ys = domain.map((p) => p.y),
    xl = Math.min(...xs),
    xr = Math.max(...xs),
    yb = Math.min(...ys),
    yt = Math.max(...ys);
  const span = (Math.max(xr - xl, yt - yb) || 1) * 1.4;
  const samples = points.map((p) => ({
    x: ((p.x - (xl + xr) / 2) * 2) / span,
    y: ((p.y - (yb + yt) / 2) * 2) / span,
  }));
  const verts = Array.from({ length: (N + 1) ** 2 }, (_, i) => {
    const x = (2 * (i % (N + 1))) / N - 1,
      y = (2 * Math.floor(i / (N + 1))) / N - 1;
    return {
      x,
      y,
      h: samples.reduce(
        (sum, p) =>
          sum + Math.exp(-((x - p.x) ** 2 + (y - p.y) ** 2) / (2 * 0.115 ** 2)),
        0,
      ),
    };
  });
  const peak = verts.reduce((best, v) => (v.h > best.h ? v : best));
  const max = peak.h;
  verts.forEach((v) => {
    v.h /= max;
  });
  const faces: Face[] = [];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * (N + 1) + x,
        ids = [i, i + 1, i + N + 2, i + N + 1],
        [a, b, c, d] = ids.map((j) => verts[j]);
      const h = (a.h + b.h + c.h + d.h) / 4,
        nx = (-(b.h + c.h - a.h - d.h) * N * relief) / 4,
        ny = (-(c.h + d.h - a.h - b.h) * N * relief) / 4;
      const light =
        0.89 + (0.16 * (-nx * 0.45 - ny * 0.34 + 0.82)) / Math.hypot(nx, ny, 1);
      const face: Face = {
        ids,
        x: (a.x + c.x) / 2,
        y: (a.y + c.y) / 2,
        ink: tint(h, light),
        lines: [],
      };
      // Intersect triangles with true constant-height planes, avoiding ambiguous saddle cells.
      for (const tri of [
        [a, b, c],
        [a, c, d],
      ]) {
        const heights = tri.map((v) => v.h);
        for (
          let k = Math.max(1, Math.ceil(Math.min(...heights) * 10));
          k <= Math.min(9, Math.floor(Math.max(...heights) * 10));
          k++
        ) {
          const level = k / 10,
            hits: Vertex[] = [];
          tri.forEach((v, j) => {
            const w = tri[(j + 1) % 3];
            if (v.h < level !== w.h < level) hits.push(cut(v, w, level));
          });
          if (hits.length === 2) face.lines.push([hits[0], hits[1], k]);
        }
      }
      faces.push(face);
    }
  return { verts, faces };
}

export function paintAtlas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  atlas: Atlas,
  cam: Camera,
  contours: boolean,
) {
  const c = Math.cos(cam.yaw),
    s = Math.sin(cam.yaw),
    t = Math.sin(cam.tilt),
    u = Math.cos(cam.tilt);
  const scale = Math.min(
    (width - 48) / (2.1 * (Math.abs(c) + Math.abs(s))),
    (height - 55) / (2 * t * (Math.abs(c) + Math.abs(s)) + relief * u * 0.72),
  );
  const project = (x: number, y: number, h = 0): Point => ({
    x: width / 2 + scale * (x * c - y * s),
    y: height * 0.52 + scale * ((x * s + y * c) * t - h * relief * u + 0.17),
  });
  function poly(p: Point[]) {
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    for (const v of p.slice(1)) ctx.lineTo(v.x, v.y);
    ctx.closePath();
  }
  function line(a: Point, b: Point) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = "round";
  const projected = atlas.verts.map((v) => project(v.x, v.y, v.h));
  const order = [...atlas.faces].sort(
    (a, b) => (a.x - b.x) * s + (a.y - b.y) * c,
  );
  for (const f of order) {
    poly(f.ids.map((i) => projected[i]));
    ctx.fillStyle = f.ink;
    ctx.fill();
    ctx.strokeStyle = f.ink;
    ctx.lineWidth = 0.68;
    ctx.stroke();
    if (contours)
      for (const [a, b, k] of f.lines) {
        ctx.strokeStyle =
          k === 5 ? "rgba(242,253,245,.7)" : "rgba(242,253,245,.4)";
        ctx.lineWidth = k === 5 ? 1 : 0.65;
        line(project(a.x, a.y, a.h), project(b.x, b.y, b.h));
      }
  }
}
