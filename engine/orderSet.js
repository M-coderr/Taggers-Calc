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
  // A mock-up of a piece: the piece with its string (dori) or another piece on it.
  // Same width as the piece, but taller (or the same height and wider), and sitting
  // farther from the size label they share.
  groups.forEach(function(g) {
    if (!g.selected) return;
    var gb = g.shape.inImage;
    var rival = groups.find(function(o) {
      if (o === g || !o.selected || o.word) return false;
      var ob = o.shape.inImage;
      var sameW = Math.abs(gb.w - ob.w) / ob.w < 0.08, sameH = Math.abs(gb.h - ob.h) / ob.h < 0.08;
      var bigger = (sameW && gb.h > ob.h * 1.08) || (sameH && gb.w > ob.w * 1.08);
      var shared = g.sizeLabel && o.sizeLabel && o.sizeLabel.text === g.sizeLabel.text && o.sizeLabel.a === g.sizeLabel.a && o.sizeLabel.b === g.sizeLabel.b;
      var closer = !g.sizeLabel || (shared && o.sizeLabel.score < g.sizeLabel.score);
      return bigger && closer;
    });
    if (rival) g.selected = false;
  });
  // Much bigger than every other shape, with no size of its own: a mock-up.
  groups.forEach(function(g) {
    var others = groups.filter(function(o) { return o !== g; });
    if (groups.length > 2 && !g.sizeLabel && others.every(function(o) { return g.area > o.area * 2.2; })) g.selected = false;
  });
  return groups.sort(function(p, q) { return q.area - p.area; });
}

// Cost one piece alone on its paper. Returns { candidates, candidate, cost }.
function costOrderPieceAlone(piece, paper, base, geo) {
  var params = Object.assign({}, base, piece.print || {}, {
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
  var params = Object.assign({}, base, print, { sheetRate: paper.rate, tagShape: null, flashCut: false });
  var list = pieces.map(function(p, i) { return { id: "s" + i, name: p.name, l: p.l, w: p.w, qty: base.orderQty, crease: false }; });
  var fOff = params.printMethod === "offset" ? geo.feedOffset : [0, 0];
  var fHand = params.printMethod === "hand" ? geo.feedHand : [0, 0];
  var cands = generateMultiTagLayouts(paper.l, paper.w, list, geo.overlapIn, geo.marginIn, fOff, fHand, {
    removeSameTagBleed: false, overridePieces: false, manualPiecesPerSheet: 1, costParams: params,
  });
  if (!cands || !cands.length) return null;
  var cost = computeMultiTagCosts(cands[0], list, Object.assign({}, params, { removeSameTagBleed: false }));
  return { candidates: cands, candidate: cands[0], cost: cost, list: list, params: params };
}

// The whole set. pieces: [{ name, l, w, shape, paperKey, print }], papers: key -> { l, w, rate, label }.
// base: costing inputs shared by every job (orderQty, productionQty, margin, finishing...).
// geo: { overlapIn, marginIn, feedOffset, feedHand }.
// Returns { jobs, total, perSet, qty, errors }.
function costOrderSet(pieces, papers, base, geo) {
  var groups = [], errors = [];
  pieces.forEach(function(p, i) {
    p.index = i;
    var key = p.paperKey + "|" + JSON.stringify(p.print || {});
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
      if (g.pieces.some(function(p) { return p.shape && !p.shape.isRect; })) comboNote = "shaped pieces get their own die";
      else { try { combo = costOrderPiecesCombo(g.pieces, paper, gBase, geo); } catch (e) { combo = null; } }
    }
    if (combo && combo.cost && combo.cost.sellingPrice > 0 && combo.cost.sellingPrice <= aloneTotal) {
      jobs.push({ kind: "combo", paper: paper, paperKey: g.paperKey, pieces: g.pieces, result: combo,
        note: aloneOk ? "One shared die is cheaper than separate dies." : "One shared die.", altPrice: aloneOk ? aloneTotal : null });
    } else {
      alone.forEach(function(a) {
        if (!a.r) { errors.push(a.piece.name + " does not fit on " + paper.label); return; }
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
