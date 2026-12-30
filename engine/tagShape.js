// ---------------------------------------------------------------------------
// Tag shape from artwork
// ---------------------------------------------------------------------------
// The coster uploads the artwork as a picture (JPG, PNG or SVG). traceArtwork finds the
// tag's outline in it: the biggest solid blob once thin lines (dimension arrows, text
// outside the tag) are dropped. The outline is stretched to the tag length x width typed
// in the form, which the artwork always states.
//
// Coordinates: a shape's own frame is u along the tag length, v along the tag width,
// both 0..1. On a piece, a along the piece length (L), b along the piece width (W).
// A placed tag is turned by rot (0, 90, 180, 270), inside a box that is L x W for
// 0/180 and W x L for 90/270:
//   0:   (a, b) = (u, v)        90:  (a, b) = (1 - v, u)
//   180: (a, b) = (1-u, 1-v)    270: (a, b) = (v, 1 - u)
// ---------------------------------------------------------------------------

function shapeRotPoint(u, v, rot) {
  switch (((rot % 360) + 360) % 360) {
    case 90: return [1 - v, u];
    case 180: return [1 - u, 1 - v];
    case 270: return [v, 1 - u];
    default: return [u, v];
  }
}

// ---- Image helpers (binary masks: Uint8Array, 1 = tag) ----

// Max (dilate) or min (erode) over a (2r+1) square, done as two 1-D passes.
function maskMorph(src, w, h, r, dilate) {
  if (r <= 0) return src.slice();
  var tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  var want = dilate ? 1 : 0;
  for (var y = 0; y < h; y++) {
    var row = y * w, run = 0, last = -1e9;
    // Distance to the nearest 'want' pixel along the row, both directions.
    var dist = new Int32Array(w);
    for (var x = 0; x < w; x++) { if (src[row + x] === want) last = x; dist[x] = x - last; }
    last = 1e9;
    for (var x2 = w - 1; x2 >= 0; x2--) { if (src[row + x2] === want) last = x2; var d = last - x2; if (d < dist[x2]) dist[x2] = d; }
    for (var x3 = 0; x3 < w; x3++) tmp[row + x3] = (dist[x3] <= r) ? want : 1 - want;
  }
  for (var x4 = 0; x4 < w; x4++) {
    var lastY = -1e9, distY = new Int32Array(h);
    for (var y2 = 0; y2 < h; y2++) { if (tmp[y2 * w + x4] === want) lastY = y2; distY[y2] = y2 - lastY; }
    lastY = 1e9;
    for (var y3 = h - 1; y3 >= 0; y3--) { if (tmp[y3 * w + x4] === want) lastY = y3; var dy = lastY - y3; if (dy < distY[y3]) distY[y3] = dy; }
    for (var y4 = 0; y4 < h; y4++) out[y4 * w + x4] = (distY[y4] <= r) ? want : 1 - want;
  }
  return out;
}

// Fill every background pocket inside a shape. A pocket counts as outside, and stays
// empty, when it touches the picture's edge or spans nearly all of it: the inside of
// a border frame drawn around the whole artwork sheet.
function maskFillHoles(src, w, h) {
  var out = new Uint8Array(w * h), seen = new Uint8Array(w * h), stack = [], region = [];
  for (var i = 0; i < w * h; i++) out[i] = src[i];
  for (var s0 = 0; s0 < w * h; s0++) {
    if (src[s0] || seen[s0]) continue;
    region.length = 0; seen[s0] = 1; stack.push(s0);
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (stack.length) {
      var k = stack.pop(); region.push(k);
      var cx = k % w, cy = (k - cx) / w;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      if (cx > 0 && !src[k - 1] && !seen[k - 1]) { seen[k - 1] = 1; stack.push(k - 1); }
      if (cx < w - 1 && !src[k + 1] && !seen[k + 1]) { seen[k + 1] = 1; stack.push(k + 1); }
      if (cy > 0 && !src[k - w] && !seen[k - w]) { seen[k - w] = 1; stack.push(k - w); }
      if (cy < h - 1 && !src[k + w] && !seen[k + w]) { seen[k + w] = 1; stack.push(k + w); }
    }
    var touchesEdge = x0 === 0 || y0 === 0 || x1 === w - 1 || y1 === h - 1;
    var spansSheet = (x1 - x0 + 1) >= w * 0.85 && (y1 - y0 + 1) >= h * 0.85;
    if (!touchesEdge && !spansSheet) for (var r = 0; r < region.length; r++) out[region[r]] = 1;
  }
  return out;
}

// Keep one 4-connected blob: the one under pick ({x, y} in pixels, or the nearest one
// to it), else the biggest.
function maskLargestBlob(src, w, h, pick) {
  var label = new Int32Array(w * h), best = 0, bestSize = 0, next = 0, stack = [], sizes = [];
  for (var s = 0; s < w * h; s++) {
    if (!src[s] || label[s]) continue;
    next++; var size = 0; label[s] = next; stack.push(s);
    while (stack.length) {
      var k = stack.pop(); size++;
      var x = k % w, y = (k - x) / w;
      if (x > 0 && src[k - 1] && !label[k - 1]) { label[k - 1] = next; stack.push(k - 1); }
      if (x < w - 1 && src[k + 1] && !label[k + 1]) { label[k + 1] = next; stack.push(k + 1); }
      if (y > 0 && src[k - w] && !label[k - w]) { label[k - w] = next; stack.push(k - w); }
      if (y < h - 1 && src[k + w] && !label[k + w]) { label[k + w] = next; stack.push(k + w); }
    }
    sizes.push(size);
    if (size > bestSize) { bestSize = size; best = next; }
  }
  // Blobs at least a third the size of the biggest: likely separate tags on an artwork sheet.
  var biggest = bestSize, tagLike = sizes.filter(function(z) { return z >= biggest / 3; }).length;
  if (pick) {
    var px = Math.max(0, Math.min(w - 1, Math.round(pick.x))), py = Math.max(0, Math.min(h - 1, Math.round(pick.y)));
    var near = 0, nearD = Infinity;
    for (var q = 0; q < w * h; q++) {
      if (!label[q]) continue;
      var qx = q % w, qy = (q - qx) / w, dd = (qx - px) * (qx - px) + (qy - py) * (qy - py);
      if (dd < nearD) { nearD = dd; near = label[q]; if (dd === 0) break; }
    }
    if (near) {
      best = near; bestSize = 0;
      for (var z = 0; z < w * h; z++) if (label[z] === best) bestSize++;
    }
  }
  var out = new Uint8Array(w * h);
  for (var i = 0; i < w * h; i++) out[i] = label[i] === best && best > 0 ? 1 : 0;
  return { mask: out, size: bestSize, tagLike: tagLike };
}

// The parts of src connected to seed (seed is inside src, or nearly).
function maskRegrow(src, seed, w, h) {
  var out = new Uint8Array(w * h), stack = [];
  for (var i = 0; i < w * h; i++) if (seed[i]) { out[i] = 1; stack.push(i); }
  while (stack.length) {
    var k = stack.pop(), x = k % w;
    var nb = [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w];
    for (var j = 0; j < 4; j++) { var q = nb[j]; if (q >= 0 && q < w * h && src[q] && !out[q]) { out[q] = 1; stack.push(q); } }
  }
  return out;
}

// Outer outline of a filled blob (Moore neighbour tracing), as pixel-corner points.
function maskOutline(mask, w, h) {
  var start = -1;
  for (var i = 0; i < w * h; i++) if (mask[i]) { start = i; break; }
  if (start < 0) return [];
  function at(x, y) { return x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1; }
  var dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  var sx = start % w, sy = (start - sx) / w;
  var pts = [[sx, sy]], x = sx, y = sy, back = 4, guard = 0;
  while (guard++ < w * h * 4) {
    var found = false;
    for (var k = 1; k <= 8; k++) {
      var d = (back + k) % 8, nx = x + dirs[d][0], ny = y + dirs[d][1];
      if (at(nx, ny)) { x = nx; y = ny; back = (d + 4) % 8; found = true; break; }
    }
    if (!found || (x === sx && y === sy)) break;
    pts.push([x, y]);
  }
  return pts;
}

// Ramer-Douglas-Peucker on a closed outline.
function simplifyOutline(pts, eps) {
  if (pts.length < 4) return pts;
  function rdp(a, b, out) {
    var ax = pts[a][0], ay = pts[a][1], bx = pts[b][0], by = pts[b][1];
    var dx = bx - ax, dy = by - ay, len = Math.sqrt(dx * dx + dy * dy) || 1, far = -1, farD = 0;
    for (var i = a + 1; i < b; i++) {
      var d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (len === 1 && dx === 0 && dy === 0) d = Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
      if (d > farD) { farD = d; far = i; }
    }
    if (far >= 0 && farD > eps) { rdp(a, far, out); rdp(far, b, out); }
    else out.push(pts[b]);
  }
  var mid = Math.floor(pts.length / 2), out = [pts[0]];
  rdp(0, mid, out);
  pts.push(pts[0]);
  rdp(mid, pts.length - 1, out);
  pts.pop();
  out.pop();
  return out;
}

// Trace the tag outline from a loaded <img>. Returns a shape or { error }.
//   sensitivity 1..100: how different from the background a pixel must be to count as tag.
//   pick: optional {x, y} (0..1 of the picture): trace the tag under that point.
// The cleaned-up tag mask of the whole picture, shared by traceArtwork and traceAllTags.
function artworkMask(img, sensitivity) {
  var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0)) return { error: "The picture could not be read." };
  var scale = Math.min(1, 1600 / Math.max(iw, ih)); // thin die lines vanish when shrunk more
  var w = Math.max(8, Math.round(iw * scale)), h = Math.max(8, Math.round(ih * scale));
  var pad = 4, W = w + 2 * pad, H = h + 2 * pad;
  var cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  var ctx = cv.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, pad, pad, w, h);
  var data = ctx.getImageData(0, 0, W, H).data;

  // Background colour: the median colour around the picture's edge. A pixel is tag
  // when any channel differs enough from it, so pale tags on white still show.
  // Rings a little inside the edge too, so a border line drawn on the edge is not
  // taken for the background.
  var edgeIdx = [];
  [0, Math.round(Math.min(w, h) * 0.015), Math.round(Math.min(w, h) * 0.03)].forEach(function(inset) {
    var l = pad + inset, t = pad + inset, r = W - pad - 1 - inset, b = H - pad - 1 - inset;
    for (var x = l; x <= r; x++) edgeIdx.push(t * W + x, b * W + x);
    for (var y = t; y <= b; y++) edgeIdx.push(y * W + l, y * W + r);
  });
  function median(ch) {
    var v = edgeIdx.map(function(k) { return data[k * 4 + ch]; }).sort(function(p, q) { return p - q; });
    return v[Math.floor(v.length / 2)];
  }
  var bgR = median(0), bgG = median(1), bgB = median(2);
  var thr = 10 + (100 - (sensitivity == null ? 75 : sensitivity));

  var fg = new Uint8Array(W * H);
  for (var j = 0; j < W * H; j++) {
    var d = Math.max(Math.abs(data[j * 4] - bgR), Math.abs(data[j * 4 + 1] - bgG), Math.abs(data[j * 4 + 2] - bgB));
    fg[j] = d > thr ? 1 : 0;
  }

  // Close small breaks in the die line, fill the inside, then drop thin lines
  // (dimension arrows, leader lines) and keep the biggest blob: the tag.
  var side = Math.max(w, h);
  // Kept small so a caption printed near a tag does not join onto it.
  var closeR = Math.max(1, Math.round(side * 0.0015));
  var openR = Math.max(1, Math.round(side * 0.008));
  var m = maskMorph(fg, W, H, closeR, true);
  m = maskMorph(m, W, H, closeR, false);
  m = maskFillHoles(m, W, H);
  var filled = m;
  m = maskMorph(m, W, H, openR, false);
  m = maskMorph(m, W, H, openR, true);
  // The cleanup above also erases narrow parts of a tag (a thin strip beside a slot).
  // Put back what a lighter cleanup keeps, where it joins the tag: strings and
  // dimension lines are thinner still and stay out.
  var fineR = Math.max(1, Math.round(side * 0.0035));
  var fine = maskMorph(maskMorph(filled, W, H, fineR, false), W, H, fineR, true);
  m = maskRegrow(fine, m, W, H);
  return { m: m, W: W, H: H, w: w, h: h, pad: pad };
}

function traceArtwork(img, sensitivity, pick) {
  var a = artworkMask(img, sensitivity);
  if (a.error) return a;
  var blob = maskLargestBlob(a.m, a.W, a.H, pick ? { x: a.pad + pick.x * a.w, y: a.pad + pick.y * a.h } : null);
  if (blob.size < a.W * a.H * 0.004) return { error: "No tag outline found there. Tap inside a tag, or change the sensitivity." };
  return blobShape(blob.mask, a, pick || null, blob.tagLike);
}

// Every tag-sized shape in the picture (front, back, mock-up...), largest first.
function traceAllTags(img, sensitivity) {
  var a = artworkMask(img, sensitivity);
  if (a.error) return [];
  var W = a.W, H = a.H, src = a.m;
  var label = new Int32Array(W * H), next = 0, stack = [], blobs = [];
  for (var s0 = 0; s0 < W * H; s0++) {
    if (!src[s0] || label[s0]) continue;
    next++; var size = 0; label[s0] = next; stack.push(s0);
    while (stack.length) {
      var k = stack.pop(); size++;
      var x = k % W, y = (k - x) / W;
      if (x > 0 && src[k - 1] && !label[k - 1]) { label[k - 1] = next; stack.push(k - 1); }
      if (x < W - 1 && src[k + 1] && !label[k + 1]) { label[k + 1] = next; stack.push(k + 1); }
      if (y > 0 && src[k - W] && !label[k - W]) { label[k - W] = next; stack.push(k - W); }
      if (y < H - 1 && src[k + W] && !label[k + W]) { label[k + W] = next; stack.push(k + W); }
    }
    blobs.push({ id: next, size: size });
  }
  if (!blobs.length) return [];
  var biggest = Math.max.apply(null, blobs.map(function(b) { return b.size; }));
  // Small tags (a round neck tag beside a big swing tag) count too; text and
  // logos on the background are thinner and much smaller.
  var keep = blobs.filter(function(b) { return b.size >= biggest / 12 && b.size >= W * H * 0.004; })
    .sort(function(p, q) { return q.size - p.size; }).slice(0, 12);
  return keep.map(function(b) {
    var mask = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) if (label[i] === b.id) mask[i] = 1;
    var r = blobShape(mask, a, null, keep.length);
    r.pick = { x: r.inImage.x + r.inImage.w / 2, y: r.inImage.y + r.inImage.h / 2 };
    return r;
  });
}

// Crop one blob of the picture mask into a traced tag.
function blobShape(blobMask, a, pick, tagLike) {
  var W = a.W, H = a.H, w = a.w, h = a.h, pad = a.pad;
  var m = maskFillHoles(blobMask, W, H);

  // Crop to the tag.
  var x0 = W, y0 = H, x1 = -1, y1 = -1, area = 0;
  for (var yy = 0; yy < H; yy++) for (var xx = 0; xx < W; xx++) {
    if (m[yy * W + xx]) { area++; if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  }
  var mw = x1 - x0 + 1, mh = y1 - y0 + 1;
  var mask = new Uint8Array(mw * mh);
  for (var cy = 0; cy < mh; cy++) for (var cx = 0; cx < mw; cx++) mask[cy * mw + cx] = m[(cy + y0) * W + cx + x0];

  var outline = simplifyOutline(maskOutline(mask, mw, mh), 0.8);
  // Pixel centres -> 0..1 of the tag's box.
  var pts = outline.map(function(p) { return [(p[0] + 0.5) / mw, (p[1] + 0.5) / mh]; });
  var fill = area / (mw * mh);
  return {
    mask: mask, mw: mw, mh: mh, pts: pts,
    fill: fill,
    // Rounded corners and a string hole still count as a rectangle.
    isRect: fill > 0.985,
    pick: pick || null,
    // How many tag-sized shapes the picture holds (front, back, mock-up...).
    tagCount: tagLike,
    // Where the tag sits in the uploaded picture (0..1), to draw the outline over it.
    inImage: { x: (x0 - pad) / w, y: (y0 - pad) / h, w: mw / w, h: mh / h },
  };
}

// Turn the traced shape so its long side follows the longer of tag length / width.
// Returns { mask, mw, mh, pts, turned } with mw along the tag length.
function orientShape(shape, tagL, tagW) {
  if (!shape) return null;
  var key = tagL + "x" + tagW;
  if (shape._oriented && shape._oriented.key === key) return shape._oriented.val;
  var imgLong = shape.mw >= shape.mh, tagLong = tagL >= tagW;
  var near = Math.abs(shape.mw - shape.mh) / Math.max(shape.mw, shape.mh) < 0.04 || Math.abs(tagL - tagW) / Math.max(tagL, tagW) < 0.04;
  var val;
  if (near || imgLong === tagLong) {
    val = { mask: shape.mask, mw: shape.mw, mh: shape.mh, pts: shape.pts, turned: false };
  } else {
    // Turn 90 deg clockwise: new x = (h-1-y), new y = x.
    var w = shape.mw, h = shape.mh, out = new Uint8Array(w * h);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) out[x * h + (h - 1 - y)] = shape.mask[y * w + x];
    val = { mask: out, mw: h, mh: w, pts: shape.pts.map(function(p) { return [1 - p[1], p[0]]; }), turned: true };
  }
  try { Object.defineProperty(shape, "_oriented", { value: { key: key, val: val }, writable: true, configurable: true, enumerable: false }); } catch (e) {}
  return val;
}

// SVG path for a shaped tag drawn in a box on screen.
//   pts: oriented outline (0..1), rot: turn on the piece, transpose: the drawing shows
//   the piece's L axis going down instead of across.
function shapePathD(pts, x, y, w, h, rot, transpose) {
  var d = "";
  for (var i = 0; i < pts.length; i++) {
    var ab = shapeRotPoint(pts[i][0], pts[i][1], rot || 0);
    var px = transpose ? ab[1] : ab[0], py = transpose ? ab[0] : ab[1];
    d += (i ? "L" : "M") + (x + px * w).toFixed(2) + " " + (y + py * h).toFixed(2);
  }
  return d + "Z";
}

// ---------------------------------------------------------------------------
// Nesting
// ---------------------------------------------------------------------------
// Builds lattices of tags in rows, with every other tag or every other row turned
// 180 deg so the shapes fit into each other. Collision checks use each turned shape
// grown by the cutting overlap, so two tags are always 2 x overlap apart, as with
// rectangles. Lattices are built once per job; nestCountInPiece then counts how
// many tags of each lattice fit inside a piece's usable area.

function resampleMask(o, pw, ph) {
  var out = new Uint8Array(pw * ph);
  for (var y = 0; y < ph; y++) {
    var sy = Math.min(o.mh - 1, Math.floor((y + 0.5) * o.mh / ph));
    for (var x = 0; x < pw; x++) {
      var sx = Math.min(o.mw - 1, Math.floor((x + 0.5) * o.mw / pw));
      out[y * pw + x] = o.mask[sy * o.mw + sx];
    }
  }
  return out;
}

// Mask of the tag turned by rot, in a box (a across, b down). Optionally transposed
// (a down, b across), for lattices whose rows run along the piece width.
function turnMask(base, bw, bh, rot, transpose) {
  var turned = (rot % 180) !== 0;
  var aw = turned ? bh : bw, ah = turned ? bw : bh;
  var w = transpose ? ah : aw, h = transpose ? aw : ah;
  var out = new Uint8Array(w * h);
  for (var v = 0; v < bh; v++) for (var u = 0; u < bw; u++) {
    if (!base[v * bw + u]) continue;
    var ab = shapeRotPoint((u + 0.5) / bw, (v + 0.5) / bh, rot);
    var a = Math.min(aw - 1, Math.floor(ab[0] * aw)), b = Math.min(ah - 1, Math.floor(ab[1] * ah));
    if (transpose) out[a * w + b] = 1; else out[b * w + a] = 1;
  }
  return { mask: out, w: w, h: h };
}

// Grow by r pixels (round pen) and take per-row and per-column extents.
function shapeProfile(m, r) {
  var W = m.w + 2 * r, H = m.h + 2 * r;
  var rowL = new Int32Array(H).fill(1e9), rowR = new Int32Array(H).fill(-1e9);
  var colT = new Int32Array(W).fill(1e9), colB = new Int32Array(W).fill(-1e9);
  var disk = [];
  for (var dy = -r; dy <= r; dy++) disk.push([dy, Math.floor(Math.sqrt(r * r - dy * dy))]);
  for (var y = 0; y < m.h; y++) {
    var first = -1, last = -1;
    for (var x = 0; x < m.w; x++) if (m.mask[y * m.w + x]) { if (first < 0) first = x; last = x; }
    if (first < 0) continue;
    for (var k = 0; k < disk.length; k++) {
      var Y = y + r + disk[k][0], hw = disk[k][1];
      if (first + r - hw < rowL[Y]) rowL[Y] = first + r - hw;
      if (last + r + hw > rowR[Y]) rowR[Y] = last + r + hw;
    }
  }
  for (var x2 = 0; x2 < m.w; x2++) {
    var top = -1, bot = -1;
    for (var y2 = 0; y2 < m.h; y2++) if (m.mask[y2 * m.w + x2]) { if (top < 0) top = y2; bot = y2; }
    if (top < 0) continue;
    for (var k2 = 0; k2 < disk.length; k2++) {
      var X = x2 + r + disk[k2][0], hh = disk[k2][1];
      if (top + r - hh < colT[X]) colT[X] = top + r - hh;
      if (bot + r + hh > colB[X]) colB[X] = bot + r + hh;
    }
  }
  return { W: W, H: H, w: m.w, h: m.h, r: r, rowL: rowL, rowR: rowR, colT: colT, colB: colB };
}

// Smallest step to the right so that shape q sits clear of shape p (same top).
function sideGap(p, q) {
  var g = 1;
  for (var y = 0; y < p.H; y++) {
    if (p.rowR[y] < -1e8 || q.rowL[y] > 1e8) continue;
    var need = p.rowR[y] - q.rowL[y] + 1;
    if (need > g) g = need;
  }
  return g;
}

// Column extents of a row repeating every P pixels: top[X], bot[X] for X in 0..P-1.
function rowColumns(row, profs) {
  var P = row.P, top = new Int32Array(P).fill(1e9), bot = new Int32Array(P).fill(-1e9);
  row.items.forEach(function(it) {
    var pr = profs[it.o];
    for (var c = 0; c < pr.W; c++) {
      if (pr.colB[c] < -1e8) continue;
      var X = (((it.off + c) % P) + P) % P;
      if (pr.colT[c] < top[X]) top[X] = pr.colT[c];
      if (pr.colB[c] > bot[X]) bot[X] = pr.colB[c];
    }
  });
  return { top: top, bot: bot };
}

// Smallest drop from row A to row B (B moved right by s) so they do not touch.
function dropGap(colsA, colsB, P, s) {
  var g = -1e9;
  for (var X = 0; X < P; X++) {
    if (colsA.bot[X] < -1e8) continue;
    var XB = (((X - s) % P) + P) % P;
    if (colsB.top[XB] > 1e8) continue;
    var need = colsA.bot[X] - colsB.top[XB] + 1;
    if (need > g) g = need;
  }
  return g;
}

// Build every lattice for the shape. Returns a plan reused for every piece size.
//   o: oriented shape, tagL/tagW in inches, overlapIn: cutting overlap per side, maxSpan:
//   the longest usable length to plan for (inches).
function planShapeNesting(o, tagL, tagW, overlapIn, maxSpan) {
  var res = Math.max(20, Math.min(200, 160 / Math.max(tagL, tagW)));
  var bw = Math.max(4, Math.round(tagL * res)), bh = Math.max(4, Math.round(tagW * res));
  var base = resampleMask(o, bw, bh);
  var r = Math.max(0, Math.round((overlapIn || 0) * res));
  var maxPx = Math.ceil(maxSpan * res) + 1;
  var lattices = [];

  [false, true].forEach(function(transpose) {
    [[0, 180], [90, 270]].forEach(function(pair) {
      var profs = {};
      pair.forEach(function(rot) { profs[rot] = shapeProfile(turnMask(base, bw, bh, rot, transpose), r); });
      var A = pair[0], B = pair[1];
      var pA = sideGap(profs[A], profs[A]), pB = sideGap(profs[B], profs[B]);
      var p = Math.max(pA, pB);
      var a = sideGap(profs[A], profs[B]), b = sideGap(profs[B], profs[A]);
      var Palt = Math.max(a + b, p);
      var rowTypes = {
        up: { P: p, items: [{ off: 0, o: A }] },
        down: { P: p, items: [{ off: 0, o: B }] },
        alt: { P: Palt, items: [{ off: 0, o: A }, { off: a, o: B }] },
      };
      var cols = {};
      Object.keys(rowTypes).forEach(function(k) { cols[k] = rowColumns(rowTypes[k], profs); });

      var patterns = [
        { name: "straight", types: ["up"] },
        { name: "flip rows", types: ["up", "down"] },
        { name: "flip in row", types: ["alt"] },
      ];
      patterns.forEach(function(pat) {
        var P = rowTypes[pat.types[0]].P;
        var shifts = {};
        for (var k = 0; k < 16; k++) shifts[Math.round(k * P / 16)] = true;
        Object.keys(shifts).forEach(function(sKey) {
          var s = Number(sKey);
          [true, false].forEach(function(cumulative) {
            if (!cumulative && s === 0) return;
            if (pat.name === "straight" && s === 0 && !cumulative) return;
            var rows = [];
            var hgt = profs[A].H;
            for (var j = 0; j < 400; j++) {
              var type = pat.types[j % pat.types.length];
              var shift = cumulative ? (j * s) % P : (j % 2) * s;
              var y = 0;
              if (j > 0) {
                y = -1e9;
                for (var i = j - 1; i >= 0; i--) {
                  if (rows[i].y + hgt < rows[j - 1].y - hgt) break;
                  var g = dropGap(cols[rows[i].type], cols[type], P, shift - rows[i].shift);
                  if (g > -1e8 && rows[i].y + g > y) y = rows[i].y + g;
                }
                if (y < rows[j - 1].y + 1) y = rows[j - 1].y + 1;
              }
              rows.push({ type: type, shift: shift, y: y });
              if (y > maxPx) break;
            }
            lattices.push({
              name: pat.name, transpose: transpose, pair: pair, P: P, rows: rows,
              rowItems: rowTypes, profs: profs,
            });
          });
        });
      });
    });
  });

  // Several shifts give the same lattice; drop exact repeats to save counting time.
  var seen = {}, uniq = [];
  lattices.forEach(function(L) {
    var key = (L.transpose ? "T" : "N") + L.pair[0] + "|" + L.P + "|" + L.rows.slice(0, 6).map(function(rw) { return rw.type + rw.shift + ":" + rw.y; }).join(",");
    if (seen[key]) return;
    seen[key] = true; uniq.push(L);
  });
  return { res: res, r: r, bw: bw, bh: bh, lattices: uniq, tagL: tagL, tagW: tagW };
}

// Count tags of one lattice inside a usable area uA x uB inches (A along piece L).
// Returns { count, place } where place lists rows when wantPlaces.
function nestCountLattice(plan, L, uA, uB, wantPlaces) {
  var res = plan.res, r = plan.r;
  // Lattice x runs along the piece L axis unless transposed.
  var Wu = Math.floor((L.transpose ? uB : uA) * res + 1e-6);
  var Hu = Math.floor((L.transpose ? uA : uB) * res + 1e-6);
  var anyProf = L.profs[L.pair[0]];
  var w = anyProf.w, h = anyProf.h;
  if (w > Wu || h > Hu) return { count: 0 };
  var best = { count: 0 };
  var x0s = {};
  for (var k = 0; k < 8; k++) x0s[Math.round(k * L.P / 8)] = true;
  Object.keys(x0s).forEach(function(x0Key) {
    var X0 = Number(x0Key), count = 0, rowsOut = wantPlaces ? [] : null;
    for (var j = 0; j < L.rows.length; j++) {
      var row = L.rows[j];
      var top = row.y; // tag (not grown) top = row.y - r + r
      if (top + h > Hu) break;
      var rt = L.rowItems[row.type];
      rt.items.forEach(function(it) {
        // Tag left edge positions: X0 + shift + off + k*P (grown box starts r to the left).
        var start = X0 + row.shift + it.off;
        start = ((start % rt.P) + rt.P) % rt.P;
        if (start + w > Wu) return;
        var n = Math.floor((Wu - w - start) / rt.P) + 1;
        count += n;
        if (rowsOut) rowsOut.push({ x: start, y: top, n: n, P: rt.P, o: it.o });
      });
    }
    if (count > best.count) best = { count: count, rows: rowsOut, X0: X0 };
  });
  return best;
}

// Best nesting of the plan in a usable area. Returns null when nothing fits.
function nestBestInPiece(plan, uA, uB) {
  var best = null;
  for (var i = 0; i < plan.lattices.length; i++) {
    var L = plan.lattices[i];
    var c = nestCountLattice(plan, L, uA, uB, false);
    if (c.count > 0 && (!best || c.count > best.count)) best = { count: c.count, lattice: L };
  }
  if (!best) return null;
  var full = nestCountLattice(plan, best.lattice, uA, uB, true);
  return { count: full.count, lattice: best.lattice, rows: full.rows };
}

// Turn a nesting result into layout blocks the preview can draw. Offsets are inches
// from the usable area's corner: yOffset along piece L, xOffset along piece W.
function nestBlocks(plan, nest, overlapIn) {
  var L = nest.lattice, res = plan.res;
  return nest.rows.map(function(rw) {
    var turned = (rw.o % 180) !== 0;
    var boxL = turned ? plan.tagW : plan.tagL, boxW = turned ? plan.tagL : plan.tagW;
    var along = rw.x / res, across = rw.y / res, pitch = rw.P / res;
    var b = {
      nest: true, shapeRot: rw.o,
      dir: turned ? "H" : "V",
      tagL: boxL, tagW: boxW,
      cutL: boxL + 2 * overlapIn, cutW: boxW + 2 * overlapIn,
      isRotated: turned,
      count: rw.n,
    };
    if (!L.transpose) {
      b.rows = rw.n; b.cols = 1; b.yOffset = along; b.xOffset = across; b.pitchL = pitch; b.pitchW = 0;
    } else {
      b.rows = 1; b.cols = rw.n; b.xOffset = along; b.yOffset = across; b.pitchW = pitch; b.pitchL = 0;
    }
    return b;
  });
}

function nestDescription(lattice) {
  if (lattice.name === "flip rows") return "every other row turned 180°";
  if (lattice.name === "flip in row") return "every other tag turned 180°";
  return "staggered rows";
}


// Do two traced tags have the same outline and size? A back side matches its
// front, sometimes mirrored. Compared on a small grid of the filled masks.
function sameTagOutline(a, b) {
  var ra = a.inImage.w / a.inImage.h, rb = b.inImage.w / b.inImage.h;
  var areaA = a.inImage.w * a.inImage.h, areaB = b.inImage.w * b.inImage.h;
  if (Math.abs(ra - rb) / ra > 0.06 || Math.abs(areaA - areaB) / Math.max(areaA, areaB) > 0.1) return false;
  var N = 40;
  function grid(o) {
    var g = new Uint8Array(N * N);
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++)
      g[y * N + x] = o.mask[Math.min(o.mh - 1, Math.floor((y + 0.5) / N * o.mh)) * o.mw + Math.min(o.mw - 1, Math.floor((x + 0.5) / N * o.mw))];
    return g;
  }
  var ga = grid(a), gb = grid(b);
  function iou(flip) {
    var both = 0, any = 0;
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var p = ga[y * N + x], q = gb[y * N + (flip ? N - 1 - x : x)];
      if (p && q) both++; if (p || q) any++;
    }
    return any ? both / any : 0;
  }
  return Math.max(iou(false), iou(true)) > 0.93;
}
