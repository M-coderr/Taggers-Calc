var PROCESS_RATES = {
  printing: {
    offsetBase: 2000,
    offsetSlabIncrement: 350,
    // Screen printing, per colour per 1000 pieces. First size that holds the piece sets the rate.
    screenTiers: [
      { maxL: 12, maxW: 18, label: 'Up to 12" x 18"', perColor: 500 },
      { maxL: Infinity, maxW: Infinity, label: 'Bigger than 12" x 18"', perColor: 500 },
    ],
  },
  lamination: {
    ratePerSqIn: 0.004,
  },
  die: {
    // First size that holds the piece (either way round) sets the price.
    // dieCost: making a new die. runRate: punching, per 1000 pieces.
    tiers: [
      { tier: "small", maxL: 9, maxW: 12, label: 'Up to 9" x 12"', dieCost: 1200, runRate: 500 },
      { tier: "medium", maxL: 14, maxW: 20, label: 'Up to 14" x 20"', dieCost: 1600, runRate: 500 },
      { tier: "large", maxL: Infinity, maxW: Infinity, label: 'Bigger than 14" x 20"', dieCost: 2800, runRate: 750 },
    ],
  },
  // Flash cut: square-corner tags cut without a die, no gap between tags.
  // Charged per started 1000 sheets (1-1000 sheets = Rs500, 1001-2000 = Rs1000, ...).
  flashCut: {
    perThousandSheets: 500,
  },
  slab: {
    base: 1000,
    grace: 200,
  },
};

// ---------------------------------------------------------------
// Rates the owner can change on the Rates page. The numbers above are
// the starting values; saved ones replace them through applyRates().
// ---------------------------------------------------------------
var RATE_FIELDS = {
  dieSmall: [PROCESS_RATES.die.tiers[0], "dieCost"],
  dieMedium: [PROCESS_RATES.die.tiers[1], "dieCost"],
  dieLarge: [PROCESS_RATES.die.tiers[2], "dieCost"],
  punchSmall: [PROCESS_RATES.die.tiers[0], "runRate"],
  punchMedium: [PROCESS_RATES.die.tiers[1], "runRate"],
  punchLarge: [PROCESS_RATES.die.tiers[2], "runRate"],
  flashCut: [PROCESS_RATES.flashCut, "perThousandSheets"],
  offsetFirst: [PROCESS_RATES.printing, "offsetBase"],
  offsetNext: [PROCESS_RATES.printing, "offsetSlabIncrement"],
  screenSmall: [PROCESS_RATES.printing.screenTiers[0], "perColor"],
  screenLarge: [PROCESS_RATES.printing.screenTiers[1], "perColor"],
};

function currentRates() {
  var out = {};
  Object.keys(RATE_FIELDS).forEach(function(k) { out[k] = RATE_FIELDS[k][0][RATE_FIELDS[k][1]]; });
  return out;
}
var STANDARD_RATES = currentRates();

// Uses the saved rates for all costing. A missing or bad value falls back to the standard one.
function applyRates(saved) {
  Object.keys(RATE_FIELDS).forEach(function(k) {
    var v = saved ? saved[k] : undefined;
    // Rates saved before screen printing was split by size had one rate for both.
    if (v === undefined && saved && k.indexOf("screen") === 0) v = saved.screenColour;
    RATE_FIELDS[k][0][RATE_FIELDS[k][1]] = typeof v === "number" && isFinite(v) && v >= 0 ? v : STANDARD_RATES[k];
  });
  return currentRates();
}
