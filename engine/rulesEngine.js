function validateLayout(layout) {
  var result = { valid: true, warnings: [], errors: [] };
  if (!layout.tagsPerPieceNominal || layout.tagsPerPieceNominal === 0) {
    result.valid = false;
    result.errors.push("No tags fit on this sheet.");
  }
  return result;
}

function fitsBox(a, b, boxA, boxB) {
  return (a <= boxA && b <= boxB) || (a <= boxB && b <= boxA);
}

// First size bracket that holds the piece, either way round. The last one takes the rest.
function findTier(tiers, pieceL, pieceW) {
  for (var i = 0; i < tiers.length - 1; i++) {
    if (fitsBox(pieceL, pieceW, tiers[i].maxL, tiers[i].maxW)) return tiers[i];
  }
  return tiers[tiers.length - 1];
}

// Die size bracket and its prices.
function pieceTier(pieceL, pieceW) { return findTier(PROCESS_RATES.die.tiers, pieceL, pieceW); }

// Screen printing size bracket and its rate per colour.
function screenTier(pieceL, pieceW) { return findTier(PROCESS_RATES.printing.screenTiers, pieceL, pieceW); }
