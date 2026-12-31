/**
 * Taggers Calc - Multi-Tag Die Engine (v2.4)
 * Supports multiple tag sizes and quantities on a single die (Gang / Combo Die).
 * The app automatically determines the optimal cavity (UP) ratio from the tags' quantities
 * (e.g. 3 tags of 5k + 1 tag of 10k -> 1 UP : 1 UP : 1 UP : 2 UP ratio).
 * It explores layout formations (vertical stack, horizontal stack, 2-column gang split),
 * calculates required sheets & machine pulls so all tags fulfill their orders with minimum waste,
 * and allocates costs and selling prices strictly proportional to physical die surface area.
 */

var MULTI_TAG_PALETTE = [
  { cut: "#1976d2", fill: "rgba(25, 118, 210, 0.09)", text: "#1565c0", badge: "#1976d2", name: "Tag 1", prefix: "A" },
  { cut: "#2e7d32", fill: "rgba(46, 125, 50, 0.09)", text: "#1b5e20", badge: "#2e7d32", name: "Tag 2", prefix: "B" },
  { cut: "#d35400", fill: "rgba(211, 84, 0, 0.09)", text: "#b93e00", badge: "#d35400", name: "Tag 3", prefix: "C" },
  { cut: "#7b1fa2", fill: "rgba(123, 31, 162, 0.09)", text: "#4a148c", badge: "#7b1fa2", name: "Tag 4", prefix: "D" },
  { cut: "#00796b", fill: "rgba(0, 121, 107, 0.09)", text: "#004d40", badge: "#00796b", name: "Tag 5", prefix: "E" },
  { cut: "#c2185b", fill: "rgba(194, 24, 91, 0.09)", text: "#880e4f", badge: "#c2185b", name: "Tag 6", prefix: "F" }
];

function getMultiTagColor(index) {
  return MULTI_TAG_PALETTE[index % MULTI_TAG_PALETTE.length];
}

function gcd(a, b) {
  while (b) { var t = b; b = a % b; a = t; }
  return a;
}

function _computeSlabsLocal(qty, base, grace) {
  if (typeof computeSlabs === "function") return computeSlabs(qty, base, grace);
  if (base === undefined) base = 1000;
  if (grace === undefined) grace = 200;
  if (qty <= 0) return 0;
  return Math.max(1, Math.ceil((qty - grace) / base));
}

function _pieceTierLocal(pieceL, pieceW) {
  if (typeof pieceTier === "function") return pieceTier(pieceL, pieceW);
  function fitsBox(a, b, boxA, boxB) { return (a <= boxA && b <= boxB) || (a <= boxB && b <= boxA); }
  if (fitsBox(pieceL, pieceW, 9, 12)) return { tier: "small", label: 'Up to 9" x 12"', dieCost: 1200, runRate: 500 };
  if (fitsBox(pieceL, pieceW, 14, 20)) return { tier: "medium", label: 'Up to 14" x 20"', dieCost: 1600, runRate: 500 };
  return { tier: "large", label: 'Bigger than 14" x 20"', dieCost: 2800, runRate: 750 };
}

var _DEFAULT_RATES = {
  printing: { offsetBase: 2000, offsetSlabIncrement: 350 },
  lamination: { ratePerSqIn: 0.004 }
};

/**
 * Automatically determine the integer UP ratio from each tag's entered quantity.
 * e.g. [5000, 5000, 5000, 10000] -> [1, 1, 1, 2]
 */
function calculateTagUpRatio(tagsList) {
  if (!tagsList || tagsList.length === 0) return [];
  var valid = tagsList.filter(function(t) {
    return t && Number(t.l) > 0 && Number(t.w) > 0;
  });
  if (valid.length === 0) return [];

  var rawQtys = valid.map(function(t) {
    return Math.max(1, Math.round(Number(t.qty) || 5000));
  });

  // 1. Try exact GCD on raw quantities
  var rawGcd = rawQtys[0];
  for (var i = 1; i < rawQtys.length; i++) {
    rawGcd = gcd(rawGcd, rawQtys[i]);
  }
  var exactUps = rawQtys.map(function(q) { return Math.round(q / rawGcd); });
  var exactSum = exactUps.reduce(function(a, b) { return a + b; }, 0);
  var exactMax = Math.max.apply(null, exactUps);

  if (exactSum <= 28 && exactMax <= 16) {
    return valid.map(function(t, idx) {
      return Object.assign({}, t, {
        ratioUp: exactUps[idx],
        baseSlots: exactUps[idx]
      });
    });
  }

  // 2. Try rounding to nearest steps (500, 250, 100) and checking GCD
  var roundSteps = [500, 250, 100];
  for (var s = 0; s < roundSteps.length; s++) {
    var step = roundSteps[s];
    var tooDistorted = false;
    var roundedQtys = rawQtys.map(function(q) {
      var rq = Math.max(step, Math.round(q / step) * step);
      if (Math.abs(q - rq) / q > 0.05) tooDistorted = true;
      return rq;
    });
    if (tooDistorted) continue;
    var stepGcd = roundedQtys[0];
    for (var j = 1; j < roundedQtys.length; j++) {
      stepGcd = gcd(stepGcd, roundedQtys[j]);
    }
    var stepUps = roundedQtys.map(function(q) { return Math.round(q / stepGcd); });
    var stepSum = stepUps.reduce(function(a, b) { return a + b; }, 0);
    var stepMax = Math.max.apply(null, stepUps);
    if (stepSum <= 28 && stepMax <= 16) {
      return valid.map(function(t, idx) {
        return Object.assign({}, t, {
          ratioUp: stepUps[idx],
          baseSlots: stepUps[idx]
        });
      });
    }
  }

  // 3. Fallback: Search small multiplier D in 1..4 for closest integer ratio
  var minQ = Math.min.apply(null, rawQtys);
  var floatRatios = rawQtys.map(function(q) { return q / minQ; });
  var maxRatio = Math.max.apply(null, floatRatios);
  var maxAllowedUp = 16;
  if (maxRatio > maxAllowedUp) {
    var scaleDown = maxAllowedUp / maxRatio;
    floatRatios = floatRatios.map(function(r) { return Math.max(1, Math.round(r * scaleDown)); });
  }

  var bestD = 1;
  var minErr = Infinity;

  for (var D = 1; D <= 4; D++) {
    var err = 0;
    var candUps = [];
    for (var k = 0; k < floatRatios.length; k++) {
      var target = floatRatios[k] * D;
      var r = Math.round(target);
      err += Math.abs(target - r);
      candUps.push(r);
    }
    var cSum = candUps.reduce(function(a, b) { return a + b; }, 0);
    var cMax = Math.max.apply(null, candUps);
    if (cSum <= 28 && cMax <= 16 && err < minErr) {
      minErr = err;
      bestD = D;
      if (err < 0.01) break;
    }
  }

  var finalUps = floatRatios.map(function(r) { return Math.max(1, Math.round(r * bestD)); });
  var gFinal = finalUps[0];
  for (var m = 1; m < finalUps.length; m++) {
    gFinal = gcd(gFinal, finalUps[m]);
  }
  finalUps = finalUps.map(function(u) { return Math.max(1, Math.round(u / gFinal)); });

  var sumFinal = finalUps.reduce(function(a, b) { return a + b; }, 0);
  if (sumFinal > 28 || Math.max.apply(null, finalUps) > 16) {
    var maxU = Math.max.apply(null, finalUps);
    finalUps = finalUps.map(function(u) {
      return Math.max(1, Math.min(16, Math.round((u / maxU) * 16)));
    });
  }

  return valid.map(function(t, idx) {
    return Object.assign({}, t, {
      ratioUp: finalUps[idx],
      baseSlots: finalUps[idx]
    });
  });
}

/**
 * Returns all factor pairs [rows, cols] such that rows * cols == slots.
 */
function getSlotFactorPairs(slots) {
  var s = Math.max(1, Math.round(Number(slots) || 1));
  var pairs = [];
  for (var r = 1; r <= s; r++) {
    if (s % r === 0) {
      pairs.push([r, s / r]);
    }
  }
  return pairs;
}

/**
 * Generate all valid multi-tag layouts for a given sheet and list of tags.
 * User specifies tag dimensions and quantity for each tag.
 * The engine calculates the cavity ratio, tests multipliers (1x, 2x...),
 * packs blocks onto pieces, and evaluates complete job nesting.
 */
// How untidy a die is (lower is tidier): 10 per group of one piece's tags (blocks of
// the same piece side by side, a gap apart, count as one group), plus 1 per distinct
// column and row position used.
function layoutTidiness(blocks, gutter) {
  var n = blocks.length, parent = [];
  for (var i = 0; i < n; i++) parent.push(i);
  function find(i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
  var near = (gutter || 0) + 0.02;
  for (var a = 0; a < n; a++) for (var b = a + 1; b < n; b++) {
    var A = blocks[a], B = blocks[b];
    // Same piece, or another piece of the same size and sharing, forms one grid.
    if (A.tagIndex !== B.tagIndex && !(Math.abs(A.tagL - B.tagL) < 0.01 && Math.abs(A.tagW - B.tagW) < 0.01 && !!A.sharedCut === !!B.sharedCut)) continue;
    var ax1 = A.xOffset + A.spanW, ay1 = A.yOffset + A.spanL, bx1 = B.xOffset + B.spanW, by1 = B.yOffset + B.spanL;
    var gx = Math.max(A.xOffset - bx1, B.xOffset - ax1), gy = Math.max(A.yOffset - by1, B.yOffset - ay1);
    if ((gx <= near && gy < -0.01) || (gy <= near && gx < -0.01)) parent[find(a)] = find(b);
  }
  var groups = {}, xs = {}, ys = {};
  for (var c = 0; c < n; c++) {
    groups[find(c)] = 1;
    xs[Math.round(blocks[c].xOffset * 20)] = 1;
    ys[Math.round(blocks[c].yOffset * 20)] = 1;
  }
  return Object.keys(groups).length * 10 + Object.keys(xs).length + Object.keys(ys).length;
}

function generateMultiTagLayouts(sheetL, sheetW, tagsList, overlapIn, marginIn, feedOffset, feedHand, options) {
  if (!sheetL || !sheetW || sheetL <= 0 || sheetW <= 0) return [];
  if (!tagsList || !Array.isArray(tagsList) || tagsList.length === 0) return [];

  var removeSameTagBleed = false;
  var pairCut = false;
  var costParams = null;
  var overridePieces = false;
  var manualPiecesPerSheet = 0;
  if (typeof options === "boolean") {
    removeSameTagBleed = options;
  } else if (options && typeof options === "object") {
    if (typeof options.removeSameTagBleed === "boolean") removeSameTagBleed = options.removeSameTagBleed;
    // pairCut: common cut joins at most a 2 x 2 group of tags (easier to separate and pack by hand).
    if (options.pairCut && removeSameTagBleed) { pairCut = true; removeSameTagBleed = false; }
    if (options.costParams && typeof options.costParams === "object") costParams = options.costParams;
    if (options.overridePieces) {
      overridePieces = true;
      manualPiecesPerSheet = Number(options.manualPiecesPerSheet) || 0;
    }
  }

  // Filter valid tags
  var validTags = tagsList.filter(function(t) {
    return t && Number(t.l) > 0 && Number(t.w) > 0;
  });
  if (validTags.length === 0) return [];

  // Calculate base UP ratio from entered quantities
  var tagsWithRatio = calculateTagUpRatio(validTags);
  var baseSlotsSum = tagsWithRatio.reduce(function(a, t) { return a + t.baseSlots; }, 0);
  if (baseSlotsSum < 1) return [];

  var actualOverlap = Number(overlapIn) || 0;
  var actualMargin = Number(marginIn) || 0;
  var gutter = 2 * actualOverlap;

  var candidates = [];
  var seen = {};

  var feedL = 0, feedW = 0, feedLabel = "Default";
  var isHandFeed = false;
  if (feedOffset && feedOffset[0] > 0 && feedOffset[1] > 0) {
    feedL = feedOffset[0]; feedW = feedOffset[1];
    feedLabel = "Offset feed " + feedOffset[0] + "x" + feedOffset[1];
  } else if (feedHand && feedHand[0] > 0 && feedHand[1] > 0) {
    feedL = feedHand[0]; feedW = feedHand[1];
    feedLabel = "Hand feed " + feedHand[0] + "x" + feedHand[1];
    isHandFeed = true;
  }

  var MIN_HAND_PIECE = 6;
  var MIN_HAND_PIECE_LONG = 9;
  var MIN_OFFSET_PIECE = 12;
  var MIN_OFFSET_PIECE_LONG = 18;

  function fitsFeed(pl, pw) {
    if (feedL <= 0 || feedW <= 0) return true;
    return (pl <= feedL + 0.01 && pw <= feedW + 0.01) || (pl <= feedW + 0.01 && pw <= feedL + 0.01);
  }

  function meetsMinSize(pl, pw) {
    if (feedL <= 0 && feedW <= 0) return true;
    var shortSide = Math.min(pl, pw);
    var longSide = Math.max(pl, pw);
    if (isHandFeed) {
      return shortSide >= MIN_HAND_PIECE && longSide >= MIN_HAND_PIECE_LONG;
    } else {
      return shortSide >= MIN_OFFSET_PIECE && longSide >= MIN_OFFSET_PIECE_LONG;
    }
  }

  function getUsablePiece(pl, pw) {
    if (!isHandFeed) {
      var shortSide = Math.min(pl, pw);
      var longSide = Math.max(pl, pw);
      var usableShort = Math.max(0, shortSide - 0.6);
      var usableLong = Math.max(0, longSide - 0.5);
      var uL = (pl <= pw) ? usableShort : usableLong;
      var uW = (pl <= pw) ? usableLong : usableShort;
      return { usableL: uL, usableW: uW, mL: (pl - uL) / 2, mW: (pw - uW) / 2 };
    }
    return {
      usableL: Math.max(0, pl - 2 * actualMargin),
      usableW: Math.max(0, pw - 2 * actualMargin),
      mL: actualMargin,
      mW: actualMargin
    };
  }

  function getBlockCombinations(optionsArr, idx) {
    if (idx === undefined) idx = 0;
    if (idx >= optionsArr.length) return [[]];
    var tail = getBlockCombinations(optionsArr, idx + 1);
    var res = [];
    for (var i = 0; i < optionsArr[idx].length; i++) {
      var current = optionsArr[idx][i];
      for (var j = 0; j < tail.length; j++) {
        res.push([current].concat(tail[j]));
      }
    }
    return res;
  }

  var sheetArea = sheetL * sheetW;

  function runSearchWithTags(activeTags) {
    var baseSlotsSum = activeTags.reduce(function(acc, t) { return acc + (t.baseSlots || 1); }, 0);
    if (baseSlotsSum <= 0) return;

    // Test multipliers: M = 1..maxM (keeping total cavities <= 30)
    var maxM = Math.min(10, Math.floor(30 / baseSlotsSum));
    var multipliers = [];
    for (var mVal = 1; mVal <= maxM; mVal++) {
      multipliers.push(mVal);
    }

    multipliers.forEach(function(M) {
      var totalSlotsThisM = baseSlotsSum * M;
      // The fixed-shape search multiplies every block shape of every tag together.
      // Past a few thousand mixes it gets very slow; the strip packer covers those jobs.
      var comboCount = 1;
      activeTags.forEach(function(t) { comboCount *= 2 * getSlotFactorPairs(t.baseSlots * M).length; });
      if (comboCount > 4000) return;

      // Generate block options for each tag at multiplier M
      var tagBlockOptions = activeTags.map(function(t, tIdx) {
      var slots = t.baseSlots * M;
      var tL = Number(t.l);
      var tW = Number(t.w);
      var color = getMultiTagColor(tIdx);
      var prefix = String.fromCharCode(65 + (tIdx % 26));

      var factorPairs = getSlotFactorPairs(slots);
      var blockVariations = [];

      factorPairs.forEach(function(pair) {
        var rows = pair[0];
        var cols = pair[1];
        var isShared = !!removeSameTagBleed && !t.noShare;

        // Normal orientation
        var cutL_norm = isShared ? tL : (tL + 2 * actualOverlap);
        var cutW_norm = isShared ? tW : (tW + 2 * actualOverlap);
        var spanL_norm = isShared ? (rows * tL) : (rows * tL + (rows - 1) * gutter);
        var spanW_norm = isShared ? (cols * tW) : (cols * tW + (cols - 1) * gutter);

        blockVariations.push({
          tagIndex: tIdx,
          tagName: t.name || ("Tag " + (tIdx + 1)),
          tagPrefix: prefix,
          tagColor: color,
          tagL: tL,
          tagW: tW,
          targetQty: Math.max(1, Math.round(Number(t.qty) || 5000)),
          ratioUp: t.ratioUp,
          slots: slots,
          rows: rows,
          cols: cols,
          cutL: cutL_norm,
          cutW: cutW_norm,
          isRotated: false,
          spanL: spanL_norm,
          spanW: spanW_norm,
          count: rows * cols,
          sharedCut: isShared,
          crease: !!t.crease
        });

        // Rotated 90°
        var cutL_rot = isShared ? tW : (tW + 2 * actualOverlap);
        var cutW_rot = isShared ? tL : (tL + 2 * actualOverlap);
        var spanL_rot = isShared ? (rows * tW) : (rows * tW + (rows - 1) * gutter);
        var spanW_rot = isShared ? (cols * tL) : (cols * tL + (cols - 1) * gutter);

        blockVariations.push({
          tagIndex: tIdx,
          tagName: t.name || ("Tag " + (tIdx + 1)),
          tagPrefix: prefix,
          tagColor: color,
          tagL: tW,
          tagW: tL,
          targetQty: Math.max(1, Math.round(Number(t.qty) || 5000)),
          ratioUp: t.ratioUp,
          slots: slots,
          rows: rows,
          cols: cols,
          cutL: cutL_rot,
          cutW: cutW_rot,
          isRotated: true,
          spanL: spanL_rot,
          spanW: spanW_rot,
          count: rows * cols,
          sharedCut: isShared,
          crease: !!t.crease
        });
      });

      return blockVariations;
    });

    var blockCombinations = getBlockCombinations(tagBlockOptions);

    // Test sheet subdivisions (ni across sheetW, mi down sheetL)
    for (var ni = 1; ni <= 8; ni++) {
      for (var mi = 1; mi <= 8; mi++) {
        var pW = sheetW / ni;
        var pL = sheetL / mi;
        var totalPieces = ni * mi;
        if (overridePieces && manualPiecesPerSheet > 0 && totalPieces !== manualPiecesPerSheet) continue;

        if (!fitsFeed(pL, pW) || !meetsMinSize(pL, pW)) continue;

        var uDims = getUsablePiece(pL, pW);
        var usableL = uDims.usableL;
        var usableW = uDims.usableW;

        for (var ci = 0; ci < blockCombinations.length; ci++) {
          var blocks = blockCombinations[ci];

          // Formation 1: Vertical Stack
          var totalStackL = 0;
          var maxStackW = 0;
          for (var bi = 0; bi < blocks.length; bi++) {
            if (bi > 0) totalStackL += gutter;
            totalStackL += blocks[bi].spanL;
            if (blocks[bi].spanW > maxStackW) maxStackW = blocks[bi].spanW;
          }

          if (totalStackL <= usableL + 0.001 && maxStackW <= usableW + 0.001) {
            var placedBlocksV = [];
            var currY = 0;
            for (var bIdx = 0; bIdx < blocks.length; bIdx++) {
              placedBlocksV.push(Object.assign({}, blocks[bIdx], {
                xOffset: 0,
                yOffset: currY
              }));
              currY += blocks[bIdx].spanL + gutter;
            }

            addMultiCandidate({
              multiplier: M,
              formation: "stack-v",
              formationLabel: "Vertical Stack (" + M + "x ratio)",
              pL: pL, pW: pW, ni: ni, mi: mi,
              totalPieces: totalPieces,
              blocks: placedBlocksV,
              boundL: totalStackL, boundW: maxStackW,
              totalSlotsThisM: totalSlotsThisM
            });
          }

          // Formation 2: Horizontal Stack
          var totalStackW = 0;
          var maxStackL = 0;
          for (var bi2 = 0; bi2 < blocks.length; bi2++) {
            if (bi2 > 0) totalStackW += gutter;
            totalStackW += blocks[bi2].spanW;
            if (blocks[bi2].spanL > maxStackL) maxStackL = blocks[bi2].spanL;
          }

          if (maxStackL <= usableL + 0.001 && totalStackW <= usableW + 0.001) {
            var placedBlocksH = [];
            var currX = 0;
            for (var bIdx2 = 0; bIdx2 < blocks.length; bIdx2++) {
              placedBlocksH.push(Object.assign({}, blocks[bIdx2], {
                xOffset: currX,
                yOffset: 0
              }));
              currX += blocks[bIdx2].spanW + gutter;
            }

            addMultiCandidate({
              multiplier: M,
              formation: "stack-h",
              formationLabel: "Horizontal Stack (" + M + "x ratio)",
              pL: pL, pW: pW, ni: ni, mi: mi,
              totalPieces: totalPieces,
              blocks: placedBlocksH,
              boundL: maxStackL, boundW: totalStackW,
              totalSlotsThisM: totalSlotsThisM
            });
          }

          // Formation 3: 2-Column Split (Gang Layout)
          if (blocks.length >= 2) {
            for (var splitIdx = 1; splitIdx < blocks.length; splitIdx++) {
              var leftBlocks = blocks.slice(0, splitIdx);
              var rightBlocks = blocks.slice(splitIdx);

              var leftSpanW = 0, leftSpanL = 0;
              leftBlocks.forEach(function(b, idx) {
                if (idx > 0) leftSpanL += gutter;
                leftSpanL += b.spanL;
                if (b.spanW > leftSpanW) leftSpanW = b.spanW;
              });

              var rightSpanW = 0, rightSpanL = 0;
              rightBlocks.forEach(function(b, idx) {
                if (idx > 0) rightSpanL += gutter;
                rightSpanL += b.spanL;
                if (b.spanW > rightSpanW) rightSpanW = b.spanW;
              });

              var gangColGutter = (leftSpanW > 0 && rightSpanW > 0) ? gutter : 0;
              var gangTotalW = leftSpanW + gangColGutter + rightSpanW;
              var gangMaxL = Math.max(leftSpanL, rightSpanL);

              if (gangMaxL <= usableL + 0.001 && gangTotalW <= usableW + 0.001) {
                var placedGang = [];
                var yL = 0;
                leftBlocks.forEach(function(b) {
                  placedGang.push(Object.assign({}, b, { xOffset: 0, yOffset: yL }));
                  yL += b.spanL + gutter;
                });
                var yR = 0;
                rightBlocks.forEach(function(b) {
                  placedGang.push(Object.assign({}, b, { xOffset: leftSpanW + gangColGutter, yOffset: yR }));
                  yR += b.spanL + gutter;
                });

                addMultiCandidate({
                  multiplier: M,
                  formation: "gang-col",
                  formationLabel: "2-Column Gang (" + M + "x ratio)",
                  pL: pL, pW: pW, ni: ni, mi: mi,
                  totalPieces: totalPieces,
                  blocks: placedGang,
                  boundL: gangMaxL, boundW: gangTotalW,
                  totalSlotsThisM: totalSlotsThisM
                });
              }

              // Formation 4: 2-Row Split (Top Row + Bottom Row)
              var topBlocks = leftBlocks;
              var btmBlocks = rightBlocks;
              var topSpanW = 0, topSpanL = 0;
              topBlocks.forEach(function(b, idx) {
                if (idx > 0) topSpanW += gutter;
                topSpanW += b.spanW;
                if (b.spanL > topSpanL) topSpanL = b.spanL;
              });

              var btmSpanW = 0, btmSpanL = 0;
              btmBlocks.forEach(function(b, idx) {
                if (idx > 0) btmSpanW += gutter;
                btmSpanW += b.spanW;
                if (b.spanL > btmSpanL) btmSpanL = b.spanL;
              });

              var gangRowGutter = (topSpanL > 0 && btmSpanL > 0) ? gutter : 0;
              var gangRowTotalL = topSpanL + gangRowGutter + btmSpanL;
              var gangRowMaxW = Math.max(topSpanW, btmSpanW);

              if (gangRowTotalL <= usableL + 0.001 && gangRowMaxW <= usableW + 0.001) {
                var placedGangRow = [];
                var xT = 0;
                topBlocks.forEach(function(b) {
                  placedGangRow.push(Object.assign({}, b, { xOffset: xT, yOffset: 0 }));
                  xT += b.spanW + gutter;
                });
                var xB = 0;
                btmBlocks.forEach(function(b) {
                  placedGangRow.push(Object.assign({}, b, { xOffset: xB, yOffset: topSpanL + gangRowGutter }));
                  xB += b.spanW + gutter;
                });

                addMultiCandidate({
                  multiplier: M,
                  formation: "gang-row",
                  formationLabel: "2-Row Gang (" + M + "x ratio)",
                  pL: pL, pW: pW, ni: ni, mi: mi,
                  totalPieces: totalPieces,
                  blocks: placedGangRow,
                  boundL: gangRowTotalL, boundW: gangRowMaxW,
                  totalSlotsThisM: totalSlotsThisM
                });
              }
            }
          }
        } // end ci

        // Formation 5: Compound Band Gang (Header Band + Multi-column Footer)
        if (activeTags.length >= 2) {
          runCompoundBandSearch(pL, pW, ni, mi, totalPieces, usableL, usableW, M, totalSlotsThisM);
        }
      }
    }
  });

  function runCompoundBandSearch(pL_cur, pW_cur, ni_cur, mi_cur, totalPieces_cur, maxL_box, maxW_box, mult_cur, totalSlots_cur) {
    if (activeTags.length < 2) return;

    var orientations = [
      { wLimit: maxW_box, lLimit: maxL_box, isSwapped: false },
      { wLimit: maxL_box, lLimit: maxW_box, isSwapped: true }
    ];

    orientations.forEach(function(box) {
      var boxW = box.wLimit;
      var boxL = box.lLimit;

      for (var aIdx = 0; aIdx < activeTags.length; aIdx++) {
        var tA = activeTags[aIdx];
        var slotsA = tA.baseSlots * mult_cur;

        var orientsA = [
          { w: Number(tA.w), l: Number(tA.l), isRot: false },
          { w: Number(tA.l), l: Number(tA.w), isRot: true }
        ];

        for (var oa = 0; oa < orientsA.length; oa++) {
          var oA = orientsA[oa];
          var wA = oA.w;
          var lA = oA.l;

          for (var rA = 1; rA <= slotsA; rA++) {
            if (slotsA % rA !== 0) continue;
            var numStripsA = slotsA / rA;
            var isSharedA = !!removeSameTagBleed && !tA.noShare;
            var stripH_A = isSharedA ? (rA * lA) : (rA * lA + (rA - 1) * gutter);
            var stripW_A = wA;

            for (var k2 = 1; k2 < numStripsA; k2++) {
              var k1 = numStripsA - k2;
              var colGutterA = isSharedA ? 0 : gutter;
              var b1W = k1 * stripW_A + (k1 - 1) * colGutterA;
              var b1H = stripH_A;

              if (b1W > boxW + 0.001 || b1H > boxL + 0.001) continue;

              if (activeTags.length === 3) {
                for (var cIdx = 0; cIdx < activeTags.length; cIdx++) {
                  if (cIdx === aIdx) continue;
                  var tC = activeTags[cIdx];
                  var slotsC = tC.baseSlots * mult_cur;

                  var orientsC = [
                    { w: Number(tC.w), l: Number(tC.l), isRot: false },
                    { w: Number(tC.l), l: Number(tC.w), isRot: true }
                  ];

                  for (var oc = 0; oc < orientsC.length; oc++) {
                    var oC = orientsC[oc];
                    var wC = oC.w;
                    var lC = oC.l;

                    for (var rC = 1; rC <= slotsC; rC++) {
                      if (slotsC % rC !== 0) continue;
                      var numStripsC = slotsC / rC;
                      if (numStripsC !== k2) continue;
                      if (Math.abs(wA - wC) > 0.1) continue;

                      var isSharedC = !!removeSameTagBleed && !tC.noShare;
                      var stripH_C = isSharedC ? (rC * lC) : (rC * lC + (rC - 1) * gutter);
                      var stripW_C = wC;
                      var bIdx = 3 - aIdx - cIdx;
                      var tB = activeTags[bIdx];
                      var slotsB = tB.baseSlots * mult_cur;

                      var orientsB = [
                        { w: Number(tB.w), l: Number(tB.l), isRot: false },
                        { w: Number(tB.l), l: Number(tB.w), isRot: true }
                      ];

                      for (var ob = 0; ob < orientsB.length; ob++) {
                        var oB = orientsB[ob];
                        var wB = oB.w;
                        var lB = oB.l;

                        for (var rB = 1; rB <= slotsB; rB++) {
                          if (slotsB % rB !== 0) continue;
                          var numStripsB = slotsB / rB;
                          var isSharedB = !!removeSameTagBleed && !tB.noShare;
                          var stripH_B = isSharedB ? (rB * lB) : (rB * lB + (rB - 1) * gutter);
                          var stripW_B = wB;

                          var colGutterB = isSharedB ? 0 : gutter;
                          var b2W_B = numStripsB * stripW_B + (numStripsB - 1) * colGutterB;
                          var colGutterAC = isSharedA ? 0 : gutter;
                          var b2W_comp = k2 * stripW_A + (k2 - 1) * colGutterAC;
                          var interB2Gutter = (numStripsB > 0 && k2 > 0) ? gutter : 0;
                          var b2W = b2W_B + interB2Gutter + b2W_comp;
                          var colAC_H = stripH_A + gutter + stripH_C;
                          var b2H = Math.max(stripH_B, colAC_H);

                          var totalW = Math.max(b1W, b2W);
                          var totalH = b1H + gutter + b2H;

                          if (totalW <= boxW + 0.001 && totalH <= boxL + 0.001) {
                            var placedBlocks = [];

                            function buildBlock(tIndex, tObj, oTag, rSlots, cSlots, sH, sW, uX, uY) {
                              var isSw = box.isSwapped;
                              var origIsRot = !!oTag.isRot;
                              var isRot = isSw ? !origIsRot : origIsRot;
                              var bTagL = isSw ? oTag.w : oTag.l;
                              var bTagW = isSw ? oTag.l : oTag.w;
                              var shT = !!removeSameTagBleed && !tObj.noShare;
                              var bCutL = isSw ? (shT ? oTag.w : (oTag.w + 2 * actualOverlap)) : (shT ? oTag.l : (oTag.l + 2 * actualOverlap));
                              var bCutW = isSw ? (shT ? oTag.l : (oTag.l + 2 * actualOverlap)) : (shT ? oTag.w : (oTag.w + 2 * actualOverlap));
                              var bRows = isSw ? cSlots : rSlots;
                              var bCols = isSw ? rSlots : cSlots;
                              var bSpanL = isSw ? sW : sH;
                              var bSpanW = isSw ? sH : sW;
                              var bX = isSw ? uY : uX;
                              var bY = isSw ? uX : uY;

                              return {
                                tagIndex: tIndex,
                                tagName: tObj.name || ("Tag " + (tIndex + 1)),
                                tagPrefix: String.fromCharCode(65 + (tIndex % 26)),
                                tagColor: getMultiTagColor(tIndex),
                                tagL: bTagL,
                                tagW: bTagW,
                                targetQty: Math.max(1, Math.round(Number(tObj.qty) || 5000)),
                                ratioUp: tObj.ratioUp,
                                slots: rSlots * cSlots,
                                rows: bRows,
                                cols: bCols,
                                cutL: bCutL,
                                cutW: bCutW,
                                isRotated: isRot,
                                spanL: bSpanL,
                                spanW: bSpanW,
                                xOffset: bX,
                                yOffset: bY,
                                count: rSlots * cSlots,
                                sharedCut: shT,
                                crease: !!tObj.crease
                              };
                            }

                            // Band 1: k1 strips of Tag A
                            for (var i1 = 0; i1 < k1; i1++) {
                              var x1 = i1 * (stripW_A + colGutterA);
                              placedBlocks.push(buildBlock(aIdx, tA, oA, rA, 1, stripH_A, stripW_A, x1, 0));
                            }

                            // Band 2: numStripsB strips of Tag B
                            var y_b2 = b1H + gutter;
                            for (var iB = 0; iB < numStripsB; iB++) {
                              var xB = iB * (stripW_B + colGutterB);
                              placedBlocks.push(buildBlock(bIdx, tB, oB, rB, 1, stripH_B, stripW_B, xB, y_b2));
                            }

                            // Band 2: k2 composite columns (Tag A on top of Tag C)
                            var x_comp = numStripsB > 0 ? (b2W_B + gutter) : 0;
                            for (var i2 = 0; i2 < k2; i2++) {
                              var xCol = x_comp + i2 * (stripW_A + colGutterAC);
                              placedBlocks.push(buildBlock(aIdx, tA, oA, rA, 1, stripH_A, stripW_A, xCol, y_b2));

                              var y_c = y_b2 + stripH_A + gutter;
                              placedBlocks.push(buildBlock(cIdx, tC, oC, rC, 1, stripH_C, stripW_C, xCol, y_c));
                            }

                            addMultiCandidate({
                              multiplier: mult_cur,
                              formation: "compound-band",
                              formationLabel: "Compound Gang (" + mult_cur + "x ratio)",
                              pL: pL_cur, pW: pW_cur, ni: ni_cur, mi: mi_cur,
                              totalPieces: totalPieces_cur,
                              blocks: placedBlocks,
                              boundL: box.isSwapped ? totalW : totalH,
                              boundW: box.isSwapped ? totalH : totalW,
                              totalSlotsThisM: totalSlots_cur
                            });
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });
  }

  function addMultiCandidate(cfg) {
    if (!cfg || !cfg.blocks || cfg.blocks.length === 0) return;

    // Strict boundary validation: no block may exceed usable piece
    var uL_max = cfg.pL + 0.01;
    var uW_max = cfg.pW + 0.01;
    for (var bi = 0; bi < cfg.blocks.length; bi++) {
      var bki = cfg.blocks[bi];
      if (bki.xOffset + bki.spanW > uW_max || bki.yOffset + bki.spanL > uL_max) {
        return;
      }
    }

    // Strict inter-block validation:
    // 1. No two blocks may overlap (bounding boxes cannot collide).
    // 2. Different tags must NEVER touch or share bleed margins; they must maintain at least gutter (2 * actualOverlap).
    for (var b1 = 0; b1 < cfg.blocks.length; b1++) {
      var bk1 = cfg.blocks[b1];
      var x1_min = bk1.xOffset;
      var x1_max = bk1.xOffset + bk1.spanW;
      var y1_min = bk1.yOffset;
      var y1_max = bk1.yOffset + bk1.spanL;

      for (var b2 = b1 + 1; b2 < cfg.blocks.length; b2++) {
        var bk2 = cfg.blocks[b2];
        var x2_min = bk2.xOffset;
        var x2_max = bk2.xOffset + bk2.spanW;
        var y2_min = bk2.yOffset;
        var y2_max = bk2.yOffset + bk2.spanL;

        // Collision check
        if (x1_min < x2_max - 0.005 && x1_max > x2_min + 0.005 &&
            y1_min < y2_max - 0.005 && y1_max > y2_min + 0.005) {
          return; // Collision detected! Discard invalid layout.
        }

        // Inter-tag margin validation: different tags must have at least gutter between them
        if (bk1.tagIndex !== bk2.tagIndex && gutter > 0.001) {
          // If they overlap in Y (side by side in X):
          var yOverlap = Math.min(y1_max, y2_max) - Math.max(y1_min, y2_min);
          if (yOverlap > 0.005) {
            var xGap = Math.max(x1_min - x2_max, x2_min - x1_max);
            if (xGap < gutter - 0.005) {
              return; // Insufficient margin between different tags!
            }
          }

          // If they overlap in X (one above the other in Y):
          var xOverlap = Math.min(x1_max, x2_max) - Math.max(x1_min, x2_min);
          if (xOverlap > 0.005) {
            var yGap = Math.max(y1_min - y2_max, y2_min - y1_max);
            if (yGap < gutter - 0.005) {
              return; // Insufficient margin between different tags!
            }
          }
        }
      }
    }

    var totalTagArea = 0;
    for (var i = 0; i < cfg.blocks.length; i++) {
      var bk = cfg.blocks[i];
      totalTagArea += (bk.count * bk.tagL * bk.tagW);
    }

    // Determine sheets needed so EVERY tag fulfills its entered order quantity
    var slotsByTag = {};
    var targetQtyByTag = {};
    var nameByTag = {};
    cfg.blocks.forEach(function(bk) {
      var tIdx = bk.tagIndex != null ? bk.tagIndex : 0;
      slotsByTag[tIdx] = (slotsByTag[tIdx] || 0) + bk.slots;
      targetQtyByTag[tIdx] = bk.targetQty;
      nameByTag[tIdx] = bk.tagName;
    });

    var sheetsNeeded = 0;
    Object.keys(slotsByTag).forEach(function(tIdx) {
      var totalSlotsForThisTag = slotsByTag[tIdx];
      var tagsPerSheetForThisTag = cfg.totalPieces * totalSlotsForThisTag;
      var target = targetQtyByTag[tIdx] || 5000;
      var sheetsForThis = Math.ceil(target / tagsPerSheetForThisTag);
      if (sheetsForThis > sheetsNeeded) {
        sheetsNeeded = sheetsForThis;
      }
    });

    var totalPiecesRun = sheetsNeeded * cfg.totalPieces;
    var totalTagsAll = 0;
    Object.keys(slotsByTag).forEach(function(tIdx) {
      totalTagsAll += (totalPiecesRun * slotsByTag[tIdx]);
    });

    var totalTagsPerSheet = cfg.totalSlotsThisM * cfg.totalPieces;
    var totalSheetTagArea = cfg.totalPieces * totalTagArea;
    var util = sheetArea > 0 ? Math.min(100, (totalSheetTagArea / sheetArea) * 100) : 0;
    var wastePct = Math.max(0, 100 - util);

    var descParts = Object.keys(slotsByTag).map(function(tIdx) {
      return nameByTag[tIdx] + " (" + slotsByTag[tIdx] + " UP)";
    });
    var k = cfg.ni + "x" + cfg.mi + "|" + cfg.formation + (cfg.keySuffix || "") + "|" + cfg.multiplier + "x|" + descParts.join("+");
    var tidy = layoutTidiness(cfg.blocks, gutter);
    var prevCand = seen[k];
    if (prevCand && !(prevCand.cleanScore > tidy)) return;

    var guillotineCuts = (cfg.ni - 1) + (cfg.mi - 1);
    var MAX_CUTS = 14;
    var cutsScore = Math.max(0, (1 - guillotineCuts / MAX_CUTS)) * 100;
    var pieceReuseScore = 100;
    var handlingLabel = cfg.totalPieces === 1 ? 'Single Piece Full Sheet' : (cfg.totalPieces <= 2 ? 'Excellent' : (cfg.totalPieces <= 4 ? 'Good' : 'Moderate'));
    var handlingScore = cfg.totalPieces === 1 ? 100 : (cfg.totalPieces <= 2 ? 90 : (cfg.totalPieces <= 4 ? 75 : 60));
    var prodScore = Math.round(
      util * 0.40 +
      pieceReuseScore * 0.25 +
      cutsScore * 0.20 +
      handlingScore * 0.15
    );
    prodScore = Math.max(0, Math.min(100, prodScore));

    var whySelected = [];
    if (cfg.totalPieces === 1) {
      whySelected.push('Bigger Die (1 pc) — full sheet fed directly with zero guillotine cuts');
      whySelected.push('Minimum machine press impressions (' + totalPiecesRun.toLocaleString() + ' pulls)');
    } else {
      whySelected.push('Smaller Die (' + cfg.totalPieces + ' pcs: ' + cfg.pL.toFixed(2) + '" x ' + cfg.pW.toFixed(2) + '")');
      whySelected.push(guillotineCuts + ' guillotine slitting cut' + (guillotineCuts > 1 ? 's' : '') + ' required (' + totalPiecesRun.toLocaleString() + ' pulls)');
    }
    if (util >= 65) whySelected.push('Paper utilization: ' + util.toFixed(1) + '%');
    if (cfg.formation === "free") whySelected.push('Tags turned and placed in the gaps so every order finishes on the fewest sheets');
    else if (cfg.formation === "strip") whySelected.push('Cavities per tag sized so every order finishes on the fewest sheets');
    else whySelected.push('Balanced ' + cfg.multiplier + 'x ratio across all tag SKUs');

    var dieCategory = cfg.totalPieces === 1 ? "Bigger Die (1 pc)" : ("Smaller Die (" + cfg.totalPieces + " pcs)");

    var candObj = {
      isMultiTag: true,
      multiplier: cfg.multiplier,
      formation: cfg.formation,
      formationLabel: cfg.formationLabel,
      desc: "Combo Die: " + descParts.join(" + ") + " [" + cfg.formationLabel + "]",
      tagDesc: descParts.join(" + "),
      pieceDesc: cfg.ni + " x " + cfg.mi + " (" + cfg.pL.toFixed(2) + '" x ' + cfg.pW.toFixed(2) + '")',
      n: cfg.ni,
      m: cfg.mi,
      pieceL: cfg.pL,
      pieceW: cfg.pW,
      totalPieces: cfg.totalPieces,
      autoPiecesPerSheet: cfg.totalPieces,
      tagsRows: cfg.blocks[0] ? cfg.blocks[0].rows : 1,
      tagsCols: cfg.blocks[0] ? cfg.blocks[0].cols : 1,
      tagsPerPieceNominal: cfg.totalSlotsThisM,
      totalTagsPerSheet: totalTagsPerSheet,
      reclaimedTags: 0,
      reclaimedTagsPerPiece: 0,
      leftoverL: Math.max(0, cfg.pL - cfg.boundL),
      leftoverW: Math.max(0, cfg.pW - cfg.boundW),
      sheetsNeeded: sheetsNeeded,
      totalPiecesRun: totalPiecesRun,
      totalTags: totalTagsAll,
      utilization: util,
      wastePct: wastePct,
      blocks: cfg.blocks,
      tagsList: activeTags,
      slotsByTag: slotsByTag,
      itemizedTags: Object.keys(slotsByTag).map(function(tIdx) {
        var tObj = activeTags[tIdx] || {};
        return {
          id: tObj.id || ("mt_" + tIdx),
          tagIndex: Number(tIdx),
          name: nameByTag[tIdx] || tObj.name || ("Tag " + (Number(tIdx) + 1)),
          slots: slotsByTag[tIdx],
          l: tObj.l,
          w: tObj.w,
          targetQty: targetQtyByTag[tIdx]
        };
      }),
      totalSlots: cfg.totalSlotsThisM,
      TL: activeTags[0] ? Number(activeTags[0].l) : 0,
      TW: activeTags[0] ? Number(activeTags[0].w) : 0,
      feedMode: feedLabel,
      balanceScore: 100,
      production: {
        pieceTypes: [{
          L: cfg.pL, W: cfg.pW,
          count: cfg.totalPieces,
          tagsPerPiece: cfg.totalSlotsThisM,
          rows: cfg.blocks[0] ? cfg.blocks[0].rows : 1,
          cols: cfg.blocks[0] ? cfg.blocks[0].cols : 1,
          sizeDesc: cfg.pL.toFixed(2) + ' \u00d7 ' + cfg.pW.toFixed(2) + '"',
          label: cfg.totalPieces === 1 ? 'Full Sheet Die' : 'Die Piece'
        }],
        uniquePieceTypes: 1,
        verticalCuts: cfg.ni - 1,
        horizontalCuts: cfg.mi - 1,
        guillotineCuts: guillotineCuts,
        pieceReuseScore: pieceReuseScore,
        rectangularScore: 100,
        handlingScore: handlingScore,
        handlingLabel: handlingLabel,
        cutsScore: Math.round(cutsScore),
        productionScore: prodScore,
        whySelected: whySelected,
        isMixed: false,
        dieCategory: dieCategory
      }
    };
    candObj.cleanScore = tidy;
    if (prevCand) candidates[candidates.indexOf(prevCand)] = candObj; else candidates.push(candObj);
    seen[k] = candObj;
  }
  // ---------------------------------------------------------------
  // Strip packer. The die is built from columns ("strips") of one tag
  // each, side by side across the piece. Instead of a fixed UP ratio,
  // the cavities per tag are chosen so every order finishes on the fewest
  // sheets. Tag counts that don't fill a whole column share a column with
  // other tags (stacked, with a full gutter between different tags).
  // Within a column of one tag, gaps are removed only when that fits one
  // more tag (smart common cut), as in the single-tag engine.
  // ---------------------------------------------------------------
  function runStripPack() {
    var T = activeTags.length;
    if (T < 1 || T > 8) return;
    var EPS = 1e-6;
    var shared = !!removeSameTagBleed;
    var g = gutter;
    var tg = activeTags.map(function(t) {
      // A tag marked noShare (a shaped tag, e.g. round) keeps its gap even with common cut on.
      return { l: Number(t.l), w: Number(t.w), qty: Math.max(1, Math.round(Number(t.qty) || 5000)), sh: shared && !t.noShare };
    });

    // Length of a run of r same tags along a column (and gaps removed to fit), or null.
    function runFit(r, along, colLen, sh) {
      if (r <= 0) return { h: 0, rem: 0 };
      if (sh) { var hs = r * along; return hs <= colLen + EPS ? { h: hs, rem: 0 } : null; }
      var full = r * along + (r - 1) * g;
      if (full <= colLen + EPS) return { h: full, rem: 0 };
      if (g <= EPS) return null;
      var rem = Math.ceil((full - colLen - EPS) / g);
      if (rem > r - 1) return null;
      return { h: full - rem * g, rem: rem };
    }
    function maxPerCol(along, colLen, sh) {
      var n = Math.floor((colLen + EPS) / along);
      while (n > 0 && !runFit(n, along, colLen, sh)) n--;
      return n;
    }

    // Orientation choices: bit t set = tag t turned 90 degrees (skipped for square tags).
    var masks = [];
    for (var mask = 0; mask < (1 << T); mask++) {
      var dup = false;
      for (var ti = 0; ti < T; ti++) {
        if (((mask >> ti) & 1) && Math.abs(tg[ti].l - tg[ti].w) < EPS) { dup = true; break; }
      }
      if (!dup) masks.push(mask);
    }

    // Try to fit the cavities needed to finish all orders in S sheets.
    function pack(S, P, mask, colLen, acrossLen) {
      var groups = [], segs = [];
      for (var t = 0; t < T; t++) {
        var rot = (mask >> t) & 1;
        var along = rot ? tg[t].w : tg[t].l;
        var across = rot ? tg[t].l : tg[t].w;
        var n = maxPerCol(along, colLen, tg[t].sh);
        if (n < 1 || across > acrossLen + EPS) return null;
        var need = Math.ceil(tg[t].qty / (S * P));
        var k = Math.floor(need / n);
        var r = need - k * n;
        if (k > 0) groups.push({ t: t, along: along, across: across, n: n, k: k, sh: tg[t].sh });
        if (r > 0) segs.push({ t: t, along: along, across: across, r: r, h: runFit(r, along, colLen, tg[t].sh).h });
      }
      // Part-columns: first-fit decreasing into shared columns.
      segs.sort(function(a, b) { return b.h - a.h; });
      var cols = [];
      for (var si = 0; si < segs.length; si++) {
        var sg = segs[si], placed = false;
        for (var c = 0; c < cols.length && !placed; c++) {
          if (cols[c].used + g + sg.h <= colLen + EPS) {
            sg.y = cols[c].used + g;
            cols[c].used += g + sg.h;
            cols[c].w = Math.max(cols[c].w, sg.across);
            cols[c].items.push(sg);
            placed = true;
          }
        }
        if (!placed) { sg.y = 0; cols.push({ used: sg.h, w: sg.across, items: [sg] }); }
      }
      var width = 0, first = true;
      groups.forEach(function(gr) {
        gr.width = gr.k * gr.across + (gr.k - 1) * (gr.sh ? 0 : g);
        width += (first ? 0 : g) + gr.width; first = false;
      });
      cols.forEach(function(cl) { width += (first ? 0 : g) + cl.w; first = false; });
      if (width > acrossLen + EPS) return null;
      return { S: S, groups: groups, cols: cols, width: width };
    }

    function bestPlanFor(P, colLen, acrossLen) {
      var best = null;
      var sHi = 1;
      tg.forEach(function(t) { sHi = Math.max(sHi, Math.ceil(t.qty / P)); });
      for (var mi2 = 0; mi2 < masks.length; mi2++) {
        var m = masks[mi2];
        if (!pack(sHi, P, m, colLen, acrossLen)) continue;
        var lo = 1, hi = sHi;
        while (lo < hi) {
          var mid = Math.floor((lo + hi) / 2);
          if (pack(mid, P, m, colLen, acrossLen)) hi = mid; else lo = mid + 1;
        }
        var plan = pack(lo, P, m, colLen, acrossLen);
        for (var d = 1; d <= 3 && lo - d >= 1; d++) {
          var alt = pack(lo - d, P, m, colLen, acrossLen);
          if (alt) plan = alt;
        }
        if (!best || plan.S < best.S || (plan.S === best.S && plan.width < best.width)) best = plan;
      }
      return best;
    }

    function emit(plan, swap, cfgBase) {
      var blocks = [];
      var idNext = {};
      function mk(t, along, across, nAlong, k, a0, c0) {
        var sh = tg[t].sh;
        var fit = runFit(nAlong, along, swap ? cfgBase.usableW : cfgBase.usableL, sh);
        var tObj = activeTags[t];
        var cutAlong = sh ? along : along + 2 * actualOverlap;
        var cutAcross = sh ? across : across + 2 * actualOverlap;
        var spanAcross = k * across + (k - 1) * (sh ? 0 : g);
        var b = {
          tagIndex: t,
          tagName: tObj.name || ("Tag " + (t + 1)),
          tagPrefix: String.fromCharCode(65 + (t % 26)),
          tagColor: getMultiTagColor(t),
          targetQty: tg[t].qty,
          slots: nAlong * k,
          count: nAlong * k,
          sharedCut: sh,
          crease: !!tObj.crease,
          idStart: idNext[t] || 0
        };
        idNext[t] = (idNext[t] || 0) + nAlong * k;
        if (!swap) {
          b.tagL = along; b.tagW = across; b.rows = nAlong; b.cols = k;
          b.cutL = cutAlong; b.cutW = cutAcross;
          b.spanL = fit.h; b.spanW = spanAcross;
          b.yOffset = a0; b.xOffset = c0;
          b.gapsRemovedL = fit.rem; b.gapsRemovedW = 0;
        } else {
          b.tagW = along; b.tagL = across; b.cols = nAlong; b.rows = k;
          b.cutW = cutAlong; b.cutL = cutAcross;
          b.spanW = fit.h; b.spanL = spanAcross;
          b.xOffset = a0; b.yOffset = c0;
          b.gapsRemovedW = fit.rem; b.gapsRemovedL = 0;
        }
        b.isRotated = Math.abs(b.tagL - tg[t].l) > EPS;
        blocks.push(b);
      }
      var x = 0, first = true;
      plan.groups.forEach(function(gr) {
        if (!first) x += g;
        mk(gr.t, gr.along, gr.across, gr.n, gr.k, 0, x);
        x += gr.width; first = false;
      });
      plan.cols.forEach(function(cl) {
        if (!first) x += g;
        cl.items.forEach(function(sg) { mk(sg.t, sg.along, sg.across, sg.r, 1, sg.y, x); });
        x += cl.w; first = false;
      });
      var slotsByT = {};
      blocks.forEach(function(b) { slotsByT[b.tagIndex] = (slotsByT[b.tagIndex] || 0) + b.slots; });
      blocks.forEach(function(b) { b.ratioUp = slotsByT[b.tagIndex]; });
      var totalSlots = blocks.reduce(function(a, b) { return a + b.slots; }, 0);
      var maxAlong = 0;
      blocks.forEach(function(b) { maxAlong = Math.max(maxAlong, swap ? (b.xOffset + b.spanW) : (b.yOffset + b.spanL)); });
      addMultiCandidate({
        multiplier: 0,
        formation: "strip",
        formationLabel: "Strip Packed (cavities sized to quantities)",
        pL: cfgBase.pL, pW: cfgBase.pW, ni: cfgBase.ni, mi: cfgBase.mi,
        totalPieces: cfgBase.totalPieces,
        blocks: blocks,
        boundL: swap ? plan.width : maxAlong,
        boundW: swap ? maxAlong : plan.width,
        totalSlotsThisM: totalSlots,
        keySuffix: swap ? "s" : "n"
      });
    }

    for (var ni = 1; ni <= 8; ni++) {
      for (var mi = 1; mi <= 8; mi++) {
        var pW = sheetW / ni, pL = sheetL / mi, P = ni * mi;
        if (overridePieces && manualPiecesPerSheet > 0 && P !== manualPiecesPerSheet) continue;
        if (!fitsFeed(pL, pW) || !meetsMinSize(pL, pW)) continue;
        var u = getUsablePiece(pL, pW);
        var base = { pL: pL, pW: pW, ni: ni, mi: mi, totalPieces: P, usableL: u.usableL, usableW: u.usableW };
        var planN = bestPlanFor(P, u.usableL, u.usableW);
        if (planN) emit(planN, false, base);
        var planS = bestPlanFor(P, u.usableW, u.usableL);
        if (planS) emit(planS, true, base);
      }
    }
  }

  runStripPack();
  runBlockPack();

  // ---------------------------------------------------------------
  // Free packing: like a hand-made mixed die. Each piece's tags go in blocks
  // (rows x columns of one piece, turned either way), placed one by one in the
  // free space left (max-rects), so one block can lie sideways to fill a gap.
  // Cavities are sized to the quantities, as in strip packing.
  // ---------------------------------------------------------------
  function runBlockPack() {
    var T = activeTags.length;
    if (T < 1 || T > 6) return;
    var EPS = 1e-6;
    var g = gutter;
    var tg = activeTags.map(function(t) {
      return { l: Number(t.l), w: Number(t.w), qty: Math.max(1, Math.round(Number(t.qty) || 5000)),
        sh: !!removeSameTagBleed && !t.noShare, pair: pairCut && !t.noShare };
    });
    function span(n, size, sh) { return n * size + (n - 1) * (sh ? 0 : g); }

    // Places need[t] tags of every piece in W (across, x) by L (along, y), or null.
    function pack(need, W, L, strategy) {
      var free = [{ x: 0, y: 0, w: W + g, h: L + g }];
      var rem = need.slice(), placed = [];
      var guard = 0;
      var top = typeof strategy === "object" && strategy.k > 1 ? [] : null;
      while (rem.some(function(r) { return r > 0; })) {
        if (++guard > 80) return null;
        var best = null;
        if (top) top.length = 0;
        for (var t = 0; t < T; t++) {
          if (rem[t] <= 0) continue;
          var tt = tg[t];
          var orients = Math.abs(tt.l - tt.w) < EPS ? [0] : [0, 1];
          for (var oi = 0; oi < orients.length; oi++) {
            var o = orients[oi];
            var tx = o ? tt.l : tt.w, ty = o ? tt.w : tt.l;
            var maxA = 0; while (span(maxA + 1, tx, tt.sh) <= W + EPS) maxA++;
            var maxB = 0; while (span(maxB + 1, ty, tt.sh) <= L + EPS) maxB++;
            var shapes = [];
            for (var a = 1; a <= Math.min(maxA, rem[t]); a++) {
              var bTop = Math.min(maxB, Math.floor(rem[t] / a));
              // Fixed passes try only the tallest block; retries try every height.
              for (var b = bTop; b >= (typeof strategy === "object" ? 1 : bTop) && b >= 1; b--) shapes.push({ a: a, b: b, sh: tt.sh });
            }
            // Pair cut: two tags sharing one cut line, side by side or one above the other.
            // Pairs can repeat in rows and columns, with a gap between pairs.
            if (tt.pair && rem[t] >= 2) {
              [[2, 1], [1, 2], [2, 2]].forEach(function(u) {
                var uw = span(u[0], tx, true) + g, uh = span(u[1], ty, true) + g, un = u[0] * u[1];
                var mpa = Math.floor((W + g + EPS) / uw), mpb = Math.floor((L + g + EPS) / uh);
                for (var pa = 1; pa <= mpa; pa++) for (var pb = 1; pb <= mpb; pb++)
                  if (un * pa * pb <= rem[t]) shapes.push({ a: u[0], b: u[1], sh: true, pa: pa, pb: pb });
              });
            }
            for (var si = 0; si < shapes.length; si++) {
              var a = shapes[si].a, b = shapes[si].b, bsh = shapes[si].sh, pa = shapes[si].pa || 1, pb = shapes[si].pb || 1;
              if (span(a, tx, bsh) > W + EPS || span(b, ty, bsh) > L + EPS) continue;
              var fw = pa * (span(a, tx, bsh) + g), fh = pb * (span(b, ty, bsh) + g), cnt = a * b * pa * pb;
              for (var fi = 0; fi < free.length; fi++) {
                var f = free[fi];
                if (fw > f.w + EPS || fh > f.h + EPS) continue;
                var ss = Math.min(f.w - fw, f.h - fh);
                var sc;
                if (typeof strategy === "object") sc = [-cnt * strategy.c + ss * strategy.s + f.y * strategy.y + f.x * strategy.x + (fw * fh) * strategy.a + t * strategy.t + o * strategy.o];
                else if (strategy === 0) sc = [-cnt, ss, f.y, f.x];
                else if (strategy === 1) sc = [ss, -cnt, f.y, f.x];
                else if (strategy === 2) sc = [-cnt, f.y, f.x, ss];
                else sc = [-(fw * fh), ss, f.y, f.x];
                if (top) top.push({ sc: sc[0], t: t, o: o, a: a, b: b, pa: pa, pb: pb, sh: bsh, tx: tx, ty: ty, x: f.x, y: f.y, fw: fw, fh: fh, cnt: cnt });
                var better = !best;
                if (!better) for (var k = 0; k < sc.length; k++) {
                  if (sc[k] < best.sc[k] - EPS) { better = true; break; }
                  if (sc[k] > best.sc[k] + EPS) break;
                }
                if (better) best = { sc: sc, t: t, o: o, a: a, b: b, pa: pa, pb: pb, sh: bsh, tx: tx, ty: ty, x: f.x, y: f.y, fw: fw, fh: fh, cnt: cnt };
              }
            }
          }
        }
        if (!best) return null;
        if (top && top.length > 1) {
          // Randomised retry: take one of the k best moves (distinct blocks), not always the best.
          top.sort(function(p1, p2) { return p1.sc - p2.sc; });
          var pickN = Math.min(strategy.k, top.length);
          best = top[Math.floor(strategy.rnd() * pickN)];
        }
        placed.push(best);
        rem[best.t] -= best.cnt;
        // Max-rects split of every free space the block overlaps.
        var nf = [];
        free.forEach(function(f) {
          var bx0 = best.x, by0 = best.y, bx1 = best.x + best.fw, by1 = best.y + best.fh;
          if (bx0 >= f.x + f.w - EPS || bx1 <= f.x + EPS || by0 >= f.y + f.h - EPS || by1 <= f.y + EPS) { nf.push(f); return; }
          if (bx0 > f.x + EPS) nf.push({ x: f.x, y: f.y, w: bx0 - f.x, h: f.h });
          if (bx1 < f.x + f.w - EPS) nf.push({ x: bx1, y: f.y, w: f.x + f.w - bx1, h: f.h });
          if (by0 > f.y + EPS) nf.push({ x: f.x, y: f.y, w: f.w, h: by0 - f.y });
          if (by1 < f.y + f.h - EPS) nf.push({ x: f.x, y: by1, w: f.w, h: f.y + f.h - by1 });
        });
        free = nf.filter(function(f, i) {
          return !nf.some(function(o2, j) {
            return j !== i && o2.x <= f.x + EPS && o2.y <= f.y + EPS && o2.x + o2.w >= f.x + f.w - EPS && o2.y + o2.h >= f.y + f.h - EPS
              && (j < i || !(Math.abs(o2.x - f.x) < EPS && Math.abs(o2.y - f.y) < EPS && Math.abs(o2.w - f.w) < EPS && Math.abs(o2.h - f.h) < EPS));
          });
        });
      }
      return placed;
    }
    function packAny(need, W, L) {
      for (var st = 0; st < 4; st++) { var r = pack(need, W, L, st); if (r) return r; }
      return null;
    }
    // Column search: the die as columns left to right, each a stack of blocks
    // (as dies are made by hand). Depth-first, with an area bound and a step budget.
    function packCols(need, W, L, budget, msLimit, maxBlocks) {
      var WW = W + g, LL = L + g, steps = 0, stopAt = Date.now() + (msLimit || 400);
      var shapesByT = tg.map(function(tt, t) {
        var out = [];
        var orients = Math.abs(tt.l - tt.w) < EPS ? [0] : [0, 1];
        orients.forEach(function(o) {
          var tx = o ? tt.l : tt.w, ty = o ? tt.w : tt.l;
          function add(a, b, sh, pa, pb) {
            var fw = pa * (span(a, tx, sh) + g), fh = pb * (span(b, ty, sh) + g);
            if (fw <= WW + EPS && fh <= LL + EPS) out.push({ t: t, o: o, a: a, b: b, sh: sh, pa: pa, pb: pb, tx: tx, ty: ty, fw: fw, fh: fh, cnt: a * b * pa * pb, area: fw * fh });
          }
          for (var a = 1; a <= need[t]; a++) for (var b = 1; a * b <= need[t]; b++) add(a, b, tt.sh, 1, 1);
          if (tt.pair) for (var pa = 1; 2 * pa <= need[t]; pa++) for (var pb = 1; 2 * pa * pb <= need[t]; pb++) {
            add(2, 1, true, pa, pb); add(1, 2, true, pa, pb);
            if (4 * pa * pb <= need[t]) add(2, 2, true, pa, pb);
          }
        });
        out.sort(function(x, y) { return y.cnt - x.cnt || y.area - x.area; });
        return out;
      });
      // Smallest footprint per tag, to bound the area still needed.
      var unitArea = tg.map(function(tt, t) {
        var m = Infinity;
        shapesByT[t].forEach(function(sp) { m = Math.min(m, sp.area / sp.cnt); });
        return m;
      });
      var rem = need.slice(), placed = [], failed = {};
      // Columns left to right; a column is shelves top to bottom; a shelf holds blocks
      // side by side. x: column left, cw: column width, ch: shelf top, sw: width used
      // in the shelf, shH: shelf height.
      function dfs(x, cw, ch, sw, shH) {
        if (++steps > budget) return false;
        if ((steps & 1023) === 0 && Date.now() > stopAt) { steps = budget + 1; return false; }
        var left = 0;
        for (var t = 0; t < T; t++) left += rem[t] * unitArea[t];
        if (left <= EPS) return true;
        if (left > (WW - x - cw) * LL + cw * (LL - ch - shH) + (cw - sw) * shH + EPS) return false;
        if (maxBlocks) {
          var still = 0;
          for (var t3 = 0; t3 < T; t3++) if (rem[t3] > 0) still++;
          if (placed.length + still > maxBlocks) return false;
        }
        var key = (maxBlocks ? placed.length + "#" : "") + rem.join(",") + "|" + Math.round((x + cw) * 1000) + "|" + Math.round(cw * 1000) + "|" + Math.round(ch * 1000) + "|" + Math.round(sw * 1000) + "|" + Math.round(shH * 1000);
        if (failed[key]) return false;
        for (var t2 = 0; t2 < T; t2++) {
          if (rem[t2] <= 0) continue;
          var list = shapesByT[t2];
          for (var i = 0; i < list.length; i++) {
            var sp = list[i];
            if (sp.cnt > rem[t2]) continue;
            var moves = [];
            if (cw > 0 && sw + sp.fw <= cw + EPS && sp.fh <= shH + EPS) moves.push([x + sw, ch, x, cw, ch, sw + sp.fw, shH]);
            if (cw > 0 && sp.fw <= cw + EPS && ch + shH + sp.fh <= LL + EPS) moves.push([x, ch + shH, x, cw, ch + shH, sp.fw, sp.fh]);
            if (x + cw + sp.fw <= WW + EPS && sp.fh <= LL + EPS) moves.push([x + cw, 0, x + cw, sp.fw, 0, sp.fw, sp.fh]);
            for (var mv = 0; mv < moves.length; mv++) {
              var m = moves[mv];
              placed.push({ sp: sp, x: m[0], y: m[1] }); rem[t2] -= sp.cnt;
              if (dfs(m[2], m[3], m[4], m[5], m[6])) return true;
              placed.pop(); rem[t2] += sp.cnt;
              if (steps > budget) return false;
            }
          }
        }
        failed[key] = true;
        return false;
      }
      var okd = dfs(0, 0, 0, 0, 0);
      if (!okd) return null;
      return placed.map(function(pl) { return Object.assign({}, pl.sp, { x: pl.x, y: pl.y }); });
    }
    // The column search turned 90 degrees: the die as rows, top to bottom.
    function packRows(need, W, L) {
      var tgSave = tg;
      tg = tg.map(function(t) { return Object.assign({}, t, { l: t.w, w: t.l }); });
      var r;
      try { r = packCols(need, L, W, arguments[3] || 3000000, arguments[4] || 700, arguments[5]); } finally { tg = tgSave; }
      if (!r) return null;
      return r.map(function(pc) {
        return Object.assign({}, pc, { x: pc.y, y: pc.x, tx: pc.ty, ty: pc.tx, a: pc.b, b: pc.a, pa: pc.pb, pb: pc.pa, fw: pc.fh, fh: pc.fw });
      });
    }
    // Seeded retries with varied preferences: same result every time for the same job.
    function packTry(need, W, L, tries) {
      var seed = 12345;
      function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
      for (var i = 0; i < tries; i++) {
        var w = { c: rnd() * 4, s: rnd() * 2, y: rnd() * 0.5, x: rnd() * 0.5, a: -rnd() * 0.3, t: (rnd() - 0.5) * 2, o: (rnd() - 0.5) * 2,
          k: i < tries / 3 ? 1 : 3, rnd: rnd };
        var r = pack(need, W, L, w);
        if (r) return r;
      }
      return null;
    }

    var packDeadline = Date.now() + 2500;
    function bestSheetsSoFar() {
      var m = Infinity;
      candidates.forEach(function(cd) { if (cd.sheetsNeeded > 0 && cd.sheetsNeeded < m) m = cd.sheetsNeeded; });
      return m;
    }
    for (var ni = 1; ni <= 8; ni++) {
      for (var mi = 1; mi <= 8; mi++) {
        var pW = sheetW / ni, pL = sheetL / mi, P = ni * mi;
        if (overridePieces && manualPiecesPerSheet > 0 && P !== manualPiecesPerSheet) continue;
        if (!fitsFeed(pL, pW) || !meetsMinSize(pL, pW)) continue;
        var u = getUsablePiece(pL, pW);
        var W = u.usableW, L = u.usableL;
        // Fewest sheets: no fewer than the paper area allows.
        var areaPer = tg.reduce(function(acc, t) { return acc + t.qty * t.l * t.w; }, 0);
        var lo = Math.max(1, Math.ceil(areaPer / (P * W * L))), hi = 1;
        tg.forEach(function(t) { hi = Math.max(hi, Math.ceil(t.qty / P)); });
        function needFor(S) { return tg.map(function(t) { return Math.ceil(t.qty / (S * P)); }); }
        if (needFor(lo).reduce(function(x, y) { return x + y; }, 0) > 80) {
          // Too many cavities to place one by one: start where it is reasonable.
          while (lo < hi && needFor(lo).reduce(function(x, y) { return x + y; }, 0) > 80) lo = Math.ceil(lo * 1.25);
        }
        if (!packAny(needFor(hi), W, L)) continue;
        while (lo < hi) {
          var mid = Math.floor((lo + hi) / 2);
          if (packAny(needFor(mid), W, L)) hi = mid; else lo = mid + 1;
        }
        var plan = packAny(needFor(hi), W, L);
        if (!plan) continue;
        // Fewer sheets with retries, while the die stays small enough to try.
        for (var down = 0; down < 6 && hi > 1; down++) {
          var nd = needFor(hi - 1);
          if (nd.join() === needFor(hi).join()) { hi--; continue; }
          if (nd.reduce(function(x, y) { return x + y; }, 0) > 40) break;
          // The slow column search only where it could beat the best layout so far.
          var better = packTry(nd, W, L, 200);
          if (!better && hi - 1 < bestSheetsSoFar() && Date.now() < packDeadline) better = packCols(nd, W, L, 3000000, 700) || packRows(nd, W, L);
          if (!better) break;
          plan = better; hi--;
        }
        // Several layouts of the same counts (greedy, columns, rows): each is offered,
        // and the tidiest is kept where they cost the same.
        var plans = [plan], needHi = needFor(hi);
        // Tidiest first: one block per piece, then one more block at a time.
        var nPieces = needHi.filter(function(v) { return v > 0; }).length;
        // Plain grids (no common cut) first, as on a hand-set die; then with shared cuts.
        var tgAll = tg;
        [false, true].forEach(function(allowShare) {
          if (plans.length > 1) return;
          tg = allowShare ? tgAll : tgAll.map(function(t) { return Object.assign({}, t, { sh: false, pair: false }); });
          try {
            for (var K = nPieces; K <= nPieces + 4 && Date.now() < packDeadline; K++) {
              var tidyC = packCols(needHi, W, L, 300000, 150, K);
              var tidyR = packRows(needHi, W, L, 300000, 150, K);
              if (tidyC) plans.push(tidyC);
              if (tidyR) plans.push(tidyR);
              if (tidyC || tidyR) break;
            }
          } finally { tg = tgAll; }
        });
        plans.forEach(function(plan) {
        var blocks = [], idNext = {}, slotsByT = {}, maxX = 0, maxY = 0;
        // A repeated pair is drawn as one block per pair.
        var units = [];
        plan.forEach(function(pc) {
          var pa = pc.pa || 1, pb = pc.pb || 1;
          var uw = span(pc.a, pc.tx, pc.sh) + g, uh = span(pc.b, pc.ty, pc.sh) + g;
          for (var ia = 0; ia < pa; ia++) for (var ib = 0; ib < pb; ib++)
            units.push(Object.assign({}, pc, { x: pc.x + ia * uw, y: pc.y + ib * uh, cnt: pc.a * pc.b }));
        });
        units.forEach(function(pc) {
          var tt = tg[pc.t], tObj = activeTags[pc.t];
          var b = {
            tagIndex: pc.t,
            tagName: tObj.name || ("Tag " + (pc.t + 1)),
            tagPrefix: String.fromCharCode(65 + (pc.t % 26)),
            tagColor: getMultiTagColor(pc.t),
            targetQty: tt.qty,
            slots: pc.cnt, count: pc.cnt,
            sharedCut: pc.sh,
            crease: !!tObj.crease,
            idStart: idNext[pc.t] || 0,
            tagL: pc.ty, tagW: pc.tx, rows: pc.b, cols: pc.a,
            cutL: pc.sh ? pc.ty : pc.ty + 2 * actualOverlap,
            cutW: pc.sh ? pc.tx : pc.tx + 2 * actualOverlap,
            spanL: span(pc.b, pc.ty, pc.sh), spanW: span(pc.a, pc.tx, pc.sh),
            xOffset: pc.x, yOffset: pc.y,
            gapsRemovedL: 0, gapsRemovedW: 0
          };
          b.isRotated = Math.abs(b.tagL - tt.l) > EPS;
          idNext[pc.t] = (idNext[pc.t] || 0) + pc.cnt;
          slotsByT[pc.t] = (slotsByT[pc.t] || 0) + pc.cnt;
          maxX = Math.max(maxX, b.xOffset + b.spanW); maxY = Math.max(maxY, b.yOffset + b.spanL);
          blocks.push(b);
        });
        blocks.forEach(function(b) { b.ratioUp = slotsByT[b.tagIndex]; });
        addMultiCandidate({
          multiplier: 0,
          formation: "free",
          formationLabel: "Free packed (tags turned to fill the die)",
          pL: pL, pW: pW, ni: ni, mi: mi,
          totalPieces: P,
          blocks: blocks,
          boundL: maxY, boundW: maxX,
          totalSlotsThisM: blocks.reduce(function(x, b) { return x + b.slots; }, 0),
          keySuffix: "f"
        });
        });
      }
    }
  }
  } // end runSearchWithTags

  runSearchWithTags(tagsWithRatio);

  if (candidates.length === 0 && tagsWithRatio.some(function(t) { return t.baseSlots > 1; })) {
    var halfTags = tagsWithRatio.map(function(t) {
      var h = Math.max(1, Math.round(t.baseSlots / 2));
      return Object.assign({}, t, { ratioUp: h, baseSlots: h });
    });
    runSearchWithTags(halfTags);

    if (candidates.length === 0) {
      var eqTags = tagsWithRatio.map(function(t) {
        return Object.assign({}, t, { ratioUp: 1, baseSlots: 1 });
      });
      runSearchWithTags(eqTags);
    }
  }

  // Sort candidates:
  // 1. Highest total tags per sheet (yield)
  // 2. Paper utilization (within 1% tolerance)
  // 3. When yield is equal, prioritize fewer pieces (Bigger Die: 1 pc) over more pieces (Smaller Die)
  //    because fewer pieces require zero slitting cuts and half the machine impressions!
  // With cost inputs, the cheapest job comes first (what the customer pays for).
  if (costParams) {
    candidates.forEach(function(c) {
      try { c.jobCost = computeMultiTagCosts(c, tagsList, costParams).subtotal; } catch (e) { c.jobCost = Infinity; }
    });
  }
  candidates.sort(function(a, b) {
    if (costParams && Math.abs(a.jobCost - b.jobCost) > 0.5) return a.jobCost - b.jobCost;
    // Same cost: the tidier die (pieces kept together, tags in line) is easier to make and pack.
    if (costParams && Math.abs((a.cleanScore || 0) - (b.cleanScore || 0)) >= 5) return (a.cleanScore || 0) - (b.cleanScore || 0);
    if (b.totalTagsPerSheet !== a.totalTagsPerSheet) return b.totalTagsPerSheet - a.totalTagsPerSheet;
    if (Math.abs(b.utilization - a.utilization) > 1.0) return b.utilization - a.utilization;
    if (a.totalPieces !== b.totalPieces) return a.totalPieces - b.totalPieces;
    if (a.sheetsNeeded !== b.sheetsNeeded) return a.sheetsNeeded - b.sheetsNeeded;
    return (b.pieceL * b.pieceW) - (a.pieceL * a.pieceW);
  });

  // Diversify top candidates so the user has immediate access to:
  // - Best 1-piece Bigger Die layout
  // - Best 2-piece Smaller Die layout
  // - Best 3-piece / 4-piece layouts
  var primaryCandidates = [];
  var secondaryCandidates = [];
  var pieceKeySeen = {};

  for (var dIdx = 0; dIdx < candidates.length; dIdx++) {
    var cand = candidates[dIdx];
    var pKey = cand.n + "x" + cand.m + "|" + cand.totalTagsPerSheet;
    if (!pieceKeySeen[pKey]) {
      pieceKeySeen[pKey] = true;
      primaryCandidates.push(cand);
    } else {
      secondaryCandidates.push(cand);
    }
  }

  return primaryCandidates.concat(secondaryCandidates);
}

/**
 * Compute detailed job costing and per-tag selling prices for a Multi-Tag Die run.
 * Quantities are specified per tag SKU.
 * Selling prices and costs are allocated strictly proportional to each tag's physical die surface area.
 */
function computeMultiTagCosts(layout, tagsList, params) {
  var sheetRate = Number(params.sheetRate) || 0;
  var printMethod = params.printMethod || "offset";
  var colors = Number(params.colors) || 1;
  var lamination = !!params.lamination;
  var transport = Number(params.transport) || 0;
  var effectiveMarginPct = Number(params.effectiveMarginPct) || 0;
  var effectiveMarginMode = params.effectiveMarginMode || "markup";
  var repeatDie = !!params.repeatDie;
  var foil = !!params.foil;
  var foilL = Number(params.foilL) || 0;
  var foilW = Number(params.foilW) || 0;
  var emboss = !!params.emboss;
  var embossL = Number(params.embossL) || 0;
  var embossW = Number(params.embossW) || 0;
  var actualOverlap = Number(params.overlapIn) || 0;
  var actualMargin = Number(params.marginIn) || 0;

  var r = layout && layout.result ? layout.result : layout;
  var piecesPerSheet = (r && r.totalPieces) ? r.totalPieces : 1;

  var blocks = (r && r.blocks) ? r.blocks : [];
  var sheetsNeeded = r ? (r.sheetsNeeded || 1) : 1;
  var totalPieces = sheetsNeeded * piecesPerSheet; // Total machine pulls/impressions

  var materialCost = sheetsNeeded * sheetRate;

  var rates = (typeof PROCESS_RATES !== "undefined" && PROCESS_RATES) ? PROCESS_RATES : _DEFAULT_RATES;

  // Printing cost based on total machine pieces (pulls) run
  var printSlabs = _computeSlabsLocal(totalPieces);
  var screen = screenTier(r.pieceL || 0, r.pieceW || 0);
  var printingCost = 0;
  if (totalPieces > 0) {
    if (printMethod === "offset") {
      printingCost = rates.printing.offsetBase + (printSlabs - 1) * rates.printing.offsetSlabIncrement;
    } else {
      printingCost = colors * screen.perColor * printSlabs;
    }
  }

  // Lamination cost based on piece area
  var pieceAreaSqIn = (r.pieceL || 0) * (r.pieceW || 0);
  var laminationAreaSqIn = pieceAreaSqIn * totalPieces;
  var laminationCost = lamination ? laminationAreaSqIn * rates.lamination.ratePerSqIn : 0;

  // Calculate produced quantities and total tags
  var totalTagsAll = 0;
  blocks.forEach(function(b) {
    totalTagsAll += (totalPieces * b.slots);
  });
  if (totalTagsAll <= 0) totalTagsAll = totalPieces * (r.totalSlots || 1);

  // Foil calculation based on total tags run
  var foilArea = foilL * foilW;
  var foilPieceRate = foilArea <= 4 ? 0.20 : (foilArea <= 8 ? 0.25 : 0.30);
  var foilBlockCost = (foil && totalTagsAll > 0) ? 250 : 0;
  var foilRunningCost = (foil && totalTagsAll > 0) ? totalTagsAll * foilPieceRate : 0;
  var foilCost = foilBlockCost + foilRunningCost;

  // Emboss calculation based on total tags run
  var embossArea = embossL * embossW;
  var embossPieceRate = embossArea <= 6 ? 0.25 : 0.30;
  var embossBlockCost = (emboss && totalTagsAll > 0) ? (embossArea <= 6 ? 500 : 1000) : 0;
  var embossRunningCost = (emboss && totalTagsAll > 0) ? totalTagsAll * embossPieceRate : 0;
  var embossCost = embossBlockCost + embossRunningCost;

  // Die Making and Running
  var tier = _pieceTierLocal(r.pieceL, r.pieceW);
  var dieSlabs = _computeSlabsLocal(totalPieces);
  var dieRunningCost = totalPieces > 0 ? tier.runRate * dieSlabs : 0;
  var dieMakingCost = (totalPieces > 0 && !repeatDie) ? tier.dieCost : 0;
  var dieTotalCost = dieMakingCost + dieRunningCost;

  var transportCost = totalPieces > 0 ? transport : 0;

  var subtotal = materialCost + printingCost + laminationCost + dieTotalCost + transportCost + foilCost + embossCost;

  var sellingPrice = 0;
  if (effectiveMarginMode === "markup") {
    var factor = 1 + effectiveMarginPct / 100;
    sellingPrice = subtotal * factor;
  } else {
    var denom = 1 - effectiveMarginPct / 100;
    sellingPrice = denom > 0 ? subtotal / denom : NaN;
  }

  var profitAmount = sellingPrice - subtotal;

  // Proportional itemized breakdown per tag based on total die slot surface area
  // Group blocks by tagIndex so multiple strips of the same tag SKU form one itemized entry
  var tagAggregates = {};
  blocks.forEach(function(b) {
    var tIdx = b.tagIndex != null ? b.tagIndex : 0;
    if (!tagAggregates[tIdx]) {
      tagAggregates[tIdx] = {
        tagIndex: tIdx,
        name: b.tagName,
        prefix: b.tagPrefix,
        color: b.tagColor,
        l: b.tagL,
        w: b.tagW,
        targetQty: b.targetQty,
        ratioUp: b.ratioUp,
        slots: 0,
        crease: !!b.crease
      };
    }
    tagAggregates[tIdx].slots += b.slots;
  });

  var totalDieSurfaceArea = 0;
  Object.keys(tagAggregates).forEach(function(tIdx) {
    var agg = tagAggregates[tIdx];
    totalDieSurfaceArea += (agg.slots * agg.l * agg.w);
  });
  if (totalDieSurfaceArea <= 0) totalDieSurfaceArea = 1;

  var itemizedTags = Object.keys(tagAggregates).map(function(tIdx) {
    var agg = tagAggregates[tIdx];
    var tagArea = agg.l * agg.w;
    var tagTotalDieArea = agg.slots * tagArea;
    var areaShare = tagTotalDieArea / totalDieSurfaceArea;

    var qtyProduced = totalPieces * agg.slots;
    var tagAllocatedCost = subtotal * areaShare;
    var tagAllocatedPrice = sellingPrice * areaShare;

    var costPerTag = qtyProduced > 0 ? tagAllocatedCost / qtyProduced : 0;
    var pricePerTag = qtyProduced > 0 ? tagAllocatedPrice / qtyProduced : 0;

    return {
      id: (tagsList && tagsList[tIdx] && tagsList[tIdx].id) ? tagsList[tIdx].id : ("mt_" + tIdx),
      tagIndex: Number(tIdx),
      name: agg.name,
      prefix: agg.prefix,
      color: agg.color,
      l: agg.l,
      w: agg.w,
      targetQty: agg.targetQty,
      qtyRequired: agg.targetQty,
      ratioUp: agg.ratioUp,
      slots: agg.slots,
      tagArea: tagArea,
      areaSharePct: (areaShare * 100),
      qtyProduced: qtyProduced,
      allocatedCost: tagAllocatedCost,
      allocatedPrice: tagAllocatedPrice,
      costPerTag: costPerTag,
      pricePerTag: pricePerTag
    };
  });

  return {
    isMultiTag: true,
    totalSlots: r.totalSlots,
    multiplier: r.formation === "strip" ? 0 : (r.multiplier || 1),
    itemizedTags: itemizedTags,
    pieceL: r.pieceL, pieceW: r.pieceW,
    n: r.n, m: r.m,
    overlapIn: actualOverlap, marginIn: actualMargin,
    totalTagsPerSheet: r.totalTagsPerSheet,
    autoPiecesPerSheet: piecesPerSheet,
    piecesPerSheet: piecesPerSheet,
    sheetsNeeded: sheetsNeeded,
    totalPieces: totalPieces,
    totalTags: totalTagsAll,
    materialCost: materialCost,
    printSlabs: printSlabs,
    printingCost: printingCost,
    pieceAreaSqIn: pieceAreaSqIn,
    laminationCost: laminationCost,
    tier: tier,
    screen: screen,
    dieSlabs: dieSlabs,
    dieRunningCost: dieRunningCost,
    dieMakingCost: dieMakingCost,
    dieTotalCost: dieTotalCost,
    transportCost: transportCost,
    foilCost: foilCost, foilBlockCost: foilBlockCost, foilRunningCost: foilRunningCost,
    embossCost: embossCost, embossBlockCost: embossBlockCost, embossRunningCost: embossRunningCost,
    subtotal: subtotal,
    rawSubtotal: subtotal,
    costPerTag: totalTagsAll > 0 ? subtotal / totalTagsAll : 0,
    pricePerTag: totalTagsAll > 0 ? sellingPrice / totalTagsAll : 0,
    exactSellingPrice: sellingPrice,
    sellingPrice: sellingPrice,
    profitAmount: profitAmount,
    utilization: r.utilization,
    wastePct: r.wastePct,
    formation: r.formation,
    formationLabel: r.formationLabel,
    TL: r.TL,
    TW: r.TW,
    blocks: r.blocks
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    MULTI_TAG_PALETTE: MULTI_TAG_PALETTE,
    getMultiTagColor: getMultiTagColor,
    calculateTagUpRatio: calculateTagUpRatio,
    generateMultiTagLayouts: generateMultiTagLayouts,
    computeMultiTagCosts: computeMultiTagCosts
  };
}
