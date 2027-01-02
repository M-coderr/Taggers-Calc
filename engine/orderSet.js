// ---------------------------------------------------------------------------
// Order set: an order of 2-3 tag pieces, every piece in the same quantity.
// Pieces on the same paper with the same printing can share one combo die;
// otherwise each piece is its own job. Back sides are not pieces.
// ---------------------------------------------------------------------------

// Group the traced tags of an artwork into pieces. Tags with the same outline and
// size are one piece (front and back). Returns
// [{ shape, sizeLabel, members, word, selected }], biggest first.
function findOrderPieces(tags, sizeLabels, imgW, imgH) {
  var words = (sizeLabels && sizeLabels.words) || [];
  tags.forEach(function(t) { t.word = typeof wordForTag === "function" ? wordForTag(words, t.inImage) : null; });
  // A mock-up ("Final look") is never grouped with the real piece it shows.
  var groups = [];
  tags.forEach(function(t) {
    var g = t.word === "mock" ? null : groups.find(function(gr) { return gr.word !== "mock" && sameTagOutline(gr.members[0], t); });
    if (g) g.members.push(t); else groups.push({ members: [t], word: t.word === "mock" ? "mock" : null });
  });
  // Same outline, but each with its own size written under it: separate pieces
  // (e.g. a khaki and a black round tag), not a front and its back.
  var labels = sizeLabels || [];
  function gap(m, l) {
    var b = m.inImage, x0 = b.x * imgW, y0 = b.y * imgH, x1 = x0 + b.w * imgW, y1 = y0 + b.h * imgH;
    var lx0 = l.box.x * imgW, ly0 = l.box.y * imgH, lx1 = lx0 + l.box.w * imgW, ly1 = ly0 + l.box.h * imgH;
    var dx = Math.max(0, x0 - lx1, lx0 - x1), dy = Math.max(0, y0 - ly1, ly0 - y1);
    return Math.sqrt(dx * dx + dy * dy) / Math.max(b.w * imgW, b.h * imgH);
  }
  function ownsLabel(m) {
    return labels.some(function(l) {
      if (gap(m, l) > 0.3) return false;
      var lc = l.box.x + l.box.w / 2;
      // The label is this tag's: no other tag is closer, and it sits under or over it.
      return lc > m.inImage.x - m.inImage.w * 0.2 && lc < m.inImage.x + m.inImage.w * 1.2
        && tags.every(function(t) { return t === m || gap(t, l) >= gap(m, l); });
    });
  }
  groups = groups.reduce(function(out, g) {
    if (g.word === "mock" || g.members.length < 2) return out.concat([g]);
    var own = g.members.filter(function(m) { return m.word !== "back" && ownsLabel(m); });
    if (own.length < 2) return out.concat([g]);
    var rest = g.members.filter(function(m) { return own.indexOf(m) < 0; });
    return out.concat(own.map(function(m, i) { return { members: i === 0 ? [m].concat(rest) : [m], word: null, split: true }; }));
  }, []);
  groups.forEach(function(g) {
    // Show the front: a member not marked as the back side.
    g.shape = g.members.find(function(m) { return m.word !== "back"; }) || g.members[0];
    var best = null;
    g.members.forEach(function(m) {
      var s = typeof pickSizeForTag === "function" ? pickSizeForTag(sizeLabels || [], m.inImage, imgW, imgH) : null;
      if (s && (!best || s.score < best.score)) best = s;
    });
    g.sizeLabel = best;
    if (g.word !== "mock" && g.members.every(function(m) { return m.word === "back"; })) g.word = "back";
    g.area = g.shape.inImage.w * g.shape.inImage.h;
    g.selected = g.word !== "back" && g.word !== "mock";
  });
  // A mock-up of a piece: the tag shown with its string (dori), sometimes with
  // another piece on it. Without the thin string it is the size of a real piece.
  groups.forEach(function(g) {
    if (!g.selected) return;
    var t = withoutString(g.shape);
    if (!t.hadString) return;
    var match = groups.some(function(o) {
      if (o === g || !o.selected) return false;
      var ob = o.shape.inImage;
      return Math.abs(t.w - ob.w) / ob.w < 0.12 && Math.abs(t.h - ob.h) / ob.h < 0.12;
    });
    if (match) g.selected = false;
  });
  // Much bigger than every other shape, with no size of its own: a mock-up.
  groups.forEach(function(g) {
    var others = groups.filter(function(o) { return o !== g; });
    if (groups.length > 2 && !g.sizeLabel && others.every(function(o) { return g.area > o.area * 2.2; })) g.selected = false;
  });
  return groups.sort(function(p, q) { return q.area - p.area; });
}

// Cost one piece alone on its paper. Returns { candidates, candidate, cost }.
// A tag whose outline mostly follows its box (a notch or slot cut in) can share a
// cut line with its neighbour; a round or a curved tag keeps a gap all round.
function straightEdged(shape) {
  return !shape || shape.isRect || (shape.fill || 0) >= 0.9;
}

// A piece's own quantity (e.g. 4,000 rounds in an order of 10,000), or the order's.
function pieceQty(p, base) { return p.qty > 0 ? p.qty : base.orderQty; }
function pieceBase(p, base) {
  if (!(p.qty > 0) || p.qty === base.orderQty) return base;
  return Object.assign({}, base, { orderQty: p.qty, productionQty: p.qty + Math.floor(p.qty / 5000) * 200 });
}

// A piece's own advanced options: { feedOffset, feedHand, pieces }, each optional.
// pieces is the exact number of pieces to cut a sheet into; 0 leaves it to Coster.
function pieceGeo(p, geo) {
  var a = p.adv || {};
  return Object.assign({}, geo, { feedOffset: a.feedOffset || geo.feedOffset, feedHand: a.feedHand || geo.feedHand, pieces: a.pieces || 0 });
}
function noFitText(p, paper, base, geo) {
  var g = pieceGeo(p, geo);
  if (!p.adv) return p.name + " does not fit on " + paper.label;
  var feed = (Object.assign({}, base, p.print || {}).printMethod === "offset" ? g.feedOffset : g.feedHand).join(" × ") + '"';
  return p.name + " has no layout on " + paper.label + (g.pieces ? " with " + g.pieces + (g.pieces === 1 ? " piece" : " pieces") + " a sheet" : "") + " within the " + feed + " machine limit. Change its advanced layout options";
}

function costOrderPieceAlone(piece, paper, base, geo) {
  base = pieceBase(piece, base);
  geo = pieceGeo(piece, geo);
  var params = Object.assign({}, base, piece.print || {}, {
    onlyPiecesPerSheet: geo.pieces,
    sheetRate: paper.rate,
    tagShape: piece.shape && !piece.shape.isRect ? piece.shape : null,
    flashCut: false,
  });
  var fOff = params.printMethod === "offset" ? geo.feedOffset : [0, 0];
  var fHand = params.printMethod === "hand" ? geo.feedHand : [0, 0];
  var cands = generateAllLayouts(paper.l, paper.w, piece.l, piece.w, geo.overlapIn, geo.marginIn, params.productionQty, fOff, fHand, params);
  if (!cands || !cands.length) return null;
  var c = cands[0];
  var cost = computeCosts(Object.assign({}, c, { autoPiecesPerSheet: c.totalPieces, isRotated: c.optimization ? c.optimization.isTagRotated : false }), params);
  return { candidates: cands, candidate: c, cost: cost, params: params };
}

// Cost pieces together on one combo die. Rectangles only: shaped tags are not
// nested on combo dies yet.
function costOrderPiecesCombo(pieces, paper, base, geo) {
  var print = pieces[0].print || {};
  geo = pieceGeo(pieces[0], geo); // the same for every piece of the group
  var params = Object.assign({}, base, print, { sheetRate: paper.rate, tagShape: null, flashCut: false });
  // Cavities are sized to the quantity to print: the order plus wastage (200 per 5,000), as for a single job.
  var list = pieces.map(function(p, i) { var q = pieceQty(p, base); return { id: "s" + i, name: p.name, l: p.l, w: p.w, qty: q + Math.floor(q / 5000) * 200, crease: !!p.crease, shape: p.shape && !p.shape.isRect ? p.shape : null, noShare: !straightEdged(p.shape) }; });
  var fOff = params.printMethod === "offset" ? geo.feedOffset : [0, 0];
  var fHand = params.printMethod === "hand" ? geo.feedHand : [0, 0];
  // Tags of the same piece may share cut lines in small groups (2 or a 2 x 2 block), never
  // long runs: punched sheets are separated and packed by hand. A round or curved piece
  // keeps a gap all round. With and without common cut are tried; the cheaper is kept.
  var best = null;
  [false, true].forEach(function(shared) {
    var cands = generateMultiTagLayouts(paper.l, paper.w, list, geo.overlapIn, geo.marginIn, fOff, fHand, {
      removeSameTagBleed: shared, pairCut: true, overridePieces: geo.pieces > 0, manualPiecesPerSheet: geo.pieces, costParams: params,
    });
    if (!cands || !cands.length) return;
    var cost = computeMultiTagCosts(cands[0], list, Object.assign({}, params, { removeSameTagBleed: shared }));
    if (cost && cost.sellingPrice > 0 && (!best || cost.sellingPrice < best.cost.sellingPrice))
      best = { candidates: cands, candidate: cands[0], cost: cost, list: list, params: Object.assign({}, params, { removeSameTagBleed: shared }), shared: shared };
  });
  return best;
}

// The whole set. pieces: [{ name, l, w, shape, paperKey, print }], papers: key -> { l, w, rate, label }.
// base: costing inputs shared by every job (orderQty, productionQty, margin, finishing...).
// geo: { overlapIn, marginIn, feedOffset, feedHand }.
// Returns { jobs, total, perSet, qty, errors }.
function costOrderSet(pieces, papers, base, geo) {
  var groups = [], errors = [];
  pieces.forEach(function(p, i) {
    p.index = i;
    var key = p.paperKey + "|" + JSON.stringify(p.print || {}) + "|" + JSON.stringify(p.adv || {});
    var g = groups.find(function(x) { return x.key === key; });
    if (g) g.pieces.push(p); else groups.push({ key: key, paperKey: p.paperKey, pieces: [p] });
  });
  var jobs = [];
  // Transport is charged once for the order: on the first group's first job.
  var noTransport = Object.assign({}, base, { transport: 0 });
  groups.forEach(function(g, gi) {
    var gBase = gi === 0 ? base : noTransport;
    var paper = papers[g.paperKey];
    if (!paper || !(paper.l > 0 && paper.w > 0)) { errors.push("No paper chosen for " + g.pieces.map(function(p) { return p.name; }).join(", ")); return; }
    var alone = g.pieces.map(function(p, pi) { return { piece: p, r: costOrderPieceAlone(p, paper, pi === 0 ? gBase : noTransport, geo) }; });
    var aloneOk = alone.every(function(a) { return a.r; });
    var aloneTotal = aloneOk ? alone.reduce(function(s, a) { return s + a.r.cost.sellingPrice; }, 0) : Infinity;
    var combo = null, comboNote = "";
    if (g.pieces.length > 1) {
      try { combo = costOrderPiecesCombo(g.pieces, paper, gBase, geo); } catch (e) { combo = null; }
    }
    if (combo && combo.cost && combo.cost.sellingPrice > 0 && combo.cost.sellingPrice <= aloneTotal) {
      jobs.push({ kind: "combo", paper: paper, paperKey: g.paperKey, pieces: g.pieces, result: combo,
        note: aloneOk ? "One shared die is cheaper than separate dies." : "One shared die.", altPrice: aloneOk ? aloneTotal : null });
    } else {
      alone.forEach(function(a) {
        if (!a.r) { errors.push(noFitText(a.piece, paper, gBase, geo)); return; }
        jobs.push({ kind: "single", paper: paper, paperKey: g.paperKey, pieces: [a.piece], result: a.r,
          note: g.pieces.length > 1 ? (combo ? "Separate dies are cheaper than one shared die." : (comboNote ? "Shaped pieces get their own die." : "")) : "",
          altPrice: combo && g.pieces.length > 1 ? combo.cost.sellingPrice : null });
      });
    }
  });
  var total = jobs.reduce(function(s, j) { return s + (j.result.cost.sellingPrice || 0); }, 0);
  var qty = base.orderQty || 0;
  return { jobs: jobs, total: total, perSet: qty > 0 ? total / qty : 0, qty: qty, errors: errors };
}

// Cost and price of one tag of each piece, in the order's sequence: [{ name, qty, cost, price }].
// A shared die's cost is split by the area each piece takes on it. Divided by the tags
// ordered (not the spares made), so with equal quantities the prices add up to the set price.
function orderSetPieceCosts(res) {
  var out = [];
  ((res && res.jobs) || []).forEach(function(j) {
    var cost = j.result.cost;
    j.pieces.forEach(function(p, i) {
      var qty = p.qty > 0 ? p.qty : res.qty;
      var it = j.kind === "combo" ? (cost.itemizedTags || []).find(function(t) { return t.tagIndex === i; }) : { allocatedCost: cost.subtotal, allocatedPrice: cost.sellingPrice };
      if (it && qty > 0) out.push({ index: p.index, name: p.name, qty: qty, cost: it.allocatedCost / qty, price: it.allocatedPrice / qty });
    });
  });
  return out.sort(function(a, b) { return a.index - b.index; });
}

// The tag's box in the picture with thin parts at its ends (a string) cut off.
function withoutString(tag) {
  var m = tag.mask, w = tag.mw, h = tag.mh, rows = [], cols = [], i, x, y;
  for (y = 0; y < h; y++) { var r = 0; for (x = 0; x < w; x++) r += m[y * w + x]; rows.push(r); }
  for (x = 0; x < w; x++) { var c = 0; for (y = 0; y < h; y++) c += m[y * w + x]; cols.push(c); }
  function span(list) {
    var max = Math.max.apply(null, list), lo = 0, hi = list.length - 1;
    while (lo < hi && list[lo] < max * 0.2) lo++;
    while (hi > lo && list[hi] < max * 0.2) hi--;
    return [lo, hi + 1];
  }
  var ry = span(rows), rx = span(cols);
  var b = tag.inImage;
  var tw = b.w * (rx[1] - rx[0]) / w, th = b.h * (ry[1] - ry[0]) / h;
  return { w: tw, h: th, hadString: th < b.h * 0.94 || tw < b.w * 0.94 };
}
