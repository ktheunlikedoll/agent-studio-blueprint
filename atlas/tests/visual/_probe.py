"""Shared DOM probes for the canvas (used by capture.py and test_canvas_text.py). Stdlib-only helpers.

route_header_clearance(page, frame_w, frame_h) measures every rendered route header block (the union of its five
line spans, in FLOW coordinates) against every other drawn thing: other header blocks, station labels, bar labels,
station ticks, lanes and arms. It reports the minimum clearance (px) and the nearest obstacle per header, and
whether each block sits inside the frame. Clearance 0 or less means a collision. Measured, not asserted from
geometry: arms and lanes are sampled every 2px.
"""

HEADER_CLEARANCE_JS = r"""(frame) => {
  const host = document.querySelector('.react-flow');
  const hostRect = host.getBoundingClientRect();
  const vp = document.querySelector('.react-flow__viewport');
  const m = new DOMMatrixReadOnly(getComputedStyle(vp).transform);
  const toFlow = (sx, sy) => [(sx - hostRect.left - m.e) / m.a, (sy - hostRect.top - m.f) / m.a];
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    const a = toFlow(r.left, r.top), b = toFlow(r.right, r.bottom);
    return {x0: a[0], y0: a[1], x1: b[0], y1: b[1]};
  };
  const unionOf = (els) => {
    const rs = els.map(rectOf).filter(r => r.x1 > r.x0);
    return {x0: Math.min(...rs.map(r => r.x0)), y0: Math.min(...rs.map(r => r.y0)),
            x1: Math.max(...rs.map(r => r.x1)), y1: Math.max(...rs.map(r => r.y1))};
  };
  const pointRect = (px, py, R) => {
    const dx = Math.max(R.x0 - px, 0, px - R.x1), dy = Math.max(R.y0 - py, 0, py - R.y1);
    return Math.hypot(dx, dy);
  };
  const rectRect = (A, B) => {
    const dx = Math.max(A.x0 - B.x1, 0, B.x0 - A.x1), dy = Math.max(A.y0 - B.y1, 0, B.y0 - A.y1);
    return Math.hypot(dx, dy);
  };
  const segRect = (ax, ay, bx, by, R) => {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / 2));
    let best = Infinity;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      best = Math.min(best, pointRect(ax + (bx - ax) * t, ay + (by - ay) * t, R));
    }
    return best;
  };
  const parsePath = (d) => {
    const pts = [];
    for (const m2 of (d || '').matchAll(/([ML])\s+(-?[\d.]+)\s+(-?[\d.]+)/g)) pts.push([+m2[2], +m2[3]]);
    return pts;
  };

  // Route header blocks: the five line spans of each button.
  const headers = [...document.querySelectorAll('.react-flow button[aria-expanded]')].map(btn => {
    const spans = [...btn.querySelectorAll(':scope > span')];
    return {id: btn.id.replace('canvas-route-', ''), rect: unionOf(spans), lines: spans.map(rectOf)};
  });

  // Obstacles, each {kind, id, rect} or {kind, id, seg:[ax,ay,bx,by]}.
  const obstacles = [];
  for (const h of headers) obstacles.push({kind: 'route-header', id: h.id, rect: h.rect});
  for (const el of document.querySelectorAll('[data-label]')) {
    const id = el.dataset.label;
    const kind = el.dataset.side ? 'station-label' : 'bar-label';
    const rs = [el, ...el.querySelectorAll('span')].filter(e => e.getBoundingClientRect().width > 0).map(rectOf);
    if (!rs.length) continue;
    obstacles.push({kind, id, rect: {x0: Math.min(...rs.map(r => r.x0)), y0: Math.min(...rs.map(r => r.y0)),
                                      x1: Math.max(...rs.map(r => r.x1)), y1: Math.max(...rs.map(r => r.y1))}});
  }
  for (const el of document.querySelectorAll('[aria-roledescription="station"] svg')) {
    const station = el.closest('[aria-roledescription="station"]');
    obstacles.push({kind: 'tick', id: station.id, rect: rectOf(el)});
  }
  for (const g of document.querySelectorAll('.react-flow__edge-arm')) {
    const pts = parsePath(g.querySelector('path').getAttribute('d'));
    for (let i = 0; i < pts.length - 1; i++) obstacles.push({kind: 'arm', id: g.dataset.id, seg: [...pts[i], ...pts[i + 1]]});
  }
  for (const g of document.querySelectorAll('.react-flow__edge-lane')) {
    const pts = parsePath(g.querySelector('path').getAttribute('d'));
    for (let i = 0; i < pts.length - 1; i++) obstacles.push({kind: 'lane', id: g.dataset.id, seg: [...pts[i], ...pts[i + 1]]});
  }
  for (const el of document.querySelectorAll('.react-flow__node[data-id^="bar:"] path.canvas-line')) {
    const wrap = el.closest('.react-flow__node');
    const t = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(wrap.style.transform);
    const ox = +t[1], oy = +t[2];
    const bpts = (el.getAttribute('d') || '').match(/([ML])\s+(-?[\d.]+)\s+(-?[\d.]+)/g) || [];
    for (let i = 0; i < bpts.length - 1; i++) {
      const a = bpts[i].trim().split(/\s+/), b = bpts[i + 1].trim().split(/\s+/);
      obstacles.push({kind: 'bar', id: wrap.dataset.id, seg: [ox + +a[1], oy + +a[2], ox + +b[1], oy + +b[2]]});
    }
  }

  const perRoute = headers.map(h => {
    let best = {d: Infinity, kind: null, id: null};
    let bestOther = {d: Infinity, kind: null, id: null};
    for (const o of obstacles) {
      if (o.kind === 'route-header' && o.id === h.id) continue;
      const d = o.seg ? segRect(o.seg[0], o.seg[1], o.seg[2], o.seg[3], h.rect) : rectRect(h.rect, o.rect);
      if (d < best.d) best = {d, kind: o.kind, id: o.id};
      // Everything except the other header blocks: lanes, arms, ticks, station and bar labels, bar segments.
      if (o.kind !== 'route-header' && d < bestOther.d) bestOther = {d, kind: o.kind, id: o.id};
    }
    const f = frame;
    const inside = h.rect.x0 >= 0 && h.rect.y0 >= 0 && h.rect.x1 <= f.w && h.rect.y1 <= f.h;
    return {route: h.id, x0: h.rect.x0, y0: h.rect.y0, x1: h.rect.x1, y1: h.rect.y1,
            height: h.rect.y1 - h.rect.y0, width: h.rect.x1 - h.rect.x0, lineCount: h.lines.length,
            lineTops: h.lines.map(l => l.y0), minClearance: best.d, nearest: best.kind, nearestId: best.id,
            minClearanceNonHeader: bestOther.d, nearestNonHeader: bestOther.kind, nearestNonHeaderId: bestOther.id, inside};
  });
  // Pairwise header clearance (two headers must not touch).
  let headerGap = Infinity;
  for (let i = 0; i < headers.length; i++) for (let j = i + 1; j < headers.length; j++) headerGap = Math.min(headerGap, rectRect(headers[i].rect, headers[j].rect));
  return {perRoute, minClearance: Math.min(...perRoute.map(r => r.minClearance)),
          minClearanceNonHeader: Math.min(...perRoute.map(r => r.minClearanceNonHeader)), headerGap,
          allInside: perRoute.every(r => r.inside), obstacleCount: obstacles.length};
}"""


def route_header_clearance(page, frame_w: float, frame_h: float) -> dict:
    return page.evaluate(HEADER_CLEARANCE_JS, {"w": frame_w, "h": frame_h})


STATION_PITCH_JS = r"""(routes) => {
  // Station-to-station x deltas along each route, and lane-to-lane y deltas, in FLOW px (screen delta / zoom).
  // A station's centre is its focus group's box centre (the group is the node box). routes: station ids per lane,
  // in tick-x order (from the payload). Measured on the DOM, not from the payload.
  const vp = document.querySelector('.react-flow__viewport');
  const m = new DOMMatrixReadOnly(getComputedStyle(vp).transform);
  const c = (id) => { const r = document.getElementById('canvas-station-' + id).getBoundingClientRect();
    return [(r.left + r.width / 2 - m.e) / m.a, (r.top + r.height / 2 - m.f) / m.a]; };
  const dxs = [], dys = [], firsts = [];
  for (const ids of routes) {
    if (!ids.length) continue;
    const pts = ids.map(c);
    firsts.push(pts[0]);
    for (let i = 1; i < pts.length; i++) dxs.push(+(pts[i][0] - pts[i - 1][0]).toFixed(2));
  }
  for (let i = 1; i < firsts.length; i++) dys.push(+(firsts[i][1] - firsts[i - 1][1]).toFixed(2));
  const uniq = (a) => [...new Set(a)].sort((p, q) => p - q);
  return { station_dx_flow_px: uniq(dxs), station_dx_pairs: dxs.length, lane_dy_flow_px: uniq(dys), lane_dy_pairs: dys.length,
           zoom: +m.a.toFixed(5) };
}"""


def station_pitch(page, routes: list) -> dict:
    """Measured pitch (confirm cycle 2026-12-01): `routes` is a list of station-id lists, one per lane, tick-x order."""
    return page.evaluate(STATION_PITCH_JS, routes)
