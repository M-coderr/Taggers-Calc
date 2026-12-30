// ---------------------------------------------------------------------------
// Read tag sizes printed on the artwork ("2.25 X 4 INCH", "2X4''", "2.75*3.75",
// "SIZE : 1.25 INCH") and pick the one that belongs to the tapped tag.
// The text reader (lib/ocr, about 7 MB) loads only when an artwork is uploaded.
// ---------------------------------------------------------------------------

var SIZE_READER = { worker: null, loading: null };

function loadSizeReader() {
  if (SIZE_READER.loading) return SIZE_READER.loading;
  SIZE_READER.loading = new Promise(function(resolve, reject) {
    function start() {
      Tesseract.createWorker("eng", 1, {
        workerPath: "lib/ocr/worker.min.js",
        corePath: "lib/ocr/",
        langPath: "lib/ocr/",
      }).then(function(w) { SIZE_READER.worker = w; resolve(w); }, reject);
    }
    if (typeof Tesseract !== "undefined") return start();
    var s = document.createElement("script");
    s.src = "lib/ocr/tesseract.min.js";
    s.onload = start;
    s.onerror = function() { reject(new Error("The text reader did not load.")); };
    document.head.appendChild(s);
  }).catch(function(e) { SIZE_READER.loading = null; throw e; });
  return SIZE_READER.loading;
}

// Sizes in one line of text. Returns [{ a, b }] in inches; a circle gives a = b.
function parseSizes(text) {
  var t = String(text || "").toUpperCase()
    .replace(/[“”″]/g, '"').replace(/[‘’′]/g, "'").replace(/''/g, '"')
    .replace(/(\d)\s*[,](\d)/g, "$1.$2")          // 2,25 -> 2.25
    .replace(/(\d)\s*\.\s+(\d)/g, "$1.$2")       // 2. 50 -> 2.50
    .replace(/[×✕*]/g, "X");
  var out = [];
  function inches(v, unit) {
    var n = Number(v);
    if (/MM/.test(unit || "")) return n / 25.4;
    if (/CM/.test(unit || "")) return n / 2.54;
    return n;
  }
  var unit = "\\s*(\"|IN(?:CH(?:ES)?)?\\.?|MM|CM)?";
  var pair = new RegExp("(\\d+(?:\\.\\d+)?|\\.\\d+)" + unit + "\\s*X\\s*(\\d+(?:\\.\\d+)?|\\.\\d+)" + unit, "g");
  var m;
  while ((m = pair.exec(t))) {
    var u = m[4] || m[2];
    var a = inches(m[1], u), b = inches(m[3], u);
    if (a >= 0.3 && a <= 20 && b >= 0.3 && b <= 20) out.push({ a: a, b: b });
  }
  if (!out.length) {
    // One number after SIZE, or a number with an inch mark: a round tag's diameter.
    var one = /SIZE\s*[:\-=]?\s*(\d+(?:\.\d+)?|\.\d+)\s*("|IN(?:CH(?:ES)?)?|MM|CM)?/.exec(t)
      || /(\d+(?:\.\d+)?|\.\d+)\s*("|INCH(?:ES)?)/.exec(t);
    if (one) { var d = inches(one[1], one[2]); if (d >= 0.3 && d <= 20) out.push({ a: d, b: d, round: true }); }
  }
  return out;
}

// Read every size label in the picture. Resolves to [{ a, b, box: {x, y, w, h} }],
// boxes in 0..1 of the picture.
function readArtworkSizes(img) {
  var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  // Small text reads better a little larger.
  var scale = Math.max(1, Math.min(3, 2600 / Math.max(iw, ih)));
  function canvas(turn) {
    var cv = document.createElement("canvas"), w = Math.round(iw * scale), h = Math.round(ih * scale);
    cv.width = turn ? h : w; cv.height = turn ? w : h;
    var ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    if (turn) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2); }
    ctx.drawImage(img, 0, 0, w, h);
    return { cv: cv, w: w, h: h };
  }
  // psm "3": page layout; "11": scattered text, which finds labels sitting alone
  // between pictures. Each misreads some labels, so both run.
  function pass(worker, turn, psm) {
    var c = canvas(turn);
    return worker.setParameters({ tessedit_pageseg_mode: psm }).then(function() {
      return worker.recognize(c.cv, {}, { blocks: true, text: false }).then(function(res) {
      var found = [];
      (res.data.blocks || []).forEach(function(bl) {
        (bl.paragraphs || []).forEach(function(par) {
          (par.lines || []).forEach(function(line) {
            var b = line.bbox, x0 = b.x0, y0 = b.y0, x1 = b.x1, y1 = b.y1;
            // Turned 90 deg clockwise: picture point (x, y) sits at (h - y, x).
            if (turn) { var nx0 = y0, nx1 = y1, ny0 = c.h - x1, ny1 = c.h - x0; x0 = nx0; x1 = nx1; y0 = ny0; y1 = ny1; }
            var box = { x: x0 / c.w, y: y0 / c.h, w: (x1 - x0) / c.w, h: (y1 - y0) / c.h };
            parseSizes(line.text).forEach(function(s) {
              found.push({ a: s.a, b: s.b, round: !!s.round, text: line.text.trim(), box: box });
            });
            // Words that mark a tag as not a separate piece: its back side, or a mock-up.
            // Placed by the word itself: a line can run across two tags' titles.
            if (!turn) {
              var ws = line.words || [];
              ws.forEach(function(wd, wi) {
                var t = String(wd.text || "").toUpperCase().replace(/[^A-Z]/g, "");
                var nextT = ws[wi + 1] ? String(ws[wi + 1].text || "").toUpperCase().replace(/[^A-Z]/g, "") : "";
                var kind = t === "BACK" ? "back" : (t === "FINAL" && nextT === "LOOK") || t === "MOCKUP" || t === "PREVIEW" ? "mock" : null;
                if (!kind) return;
                var wb = wd.bbox, end = kind === "mock" && nextT === "LOOK" ? ws[wi + 1].bbox : wb;
                words.push({ kind: kind, box: { x: wb.x0 / c.w, y: Math.min(wb.y0, end.y0) / c.h, w: (Math.max(wb.x1, end.x1) - wb.x0) / c.w, h: (Math.max(wb.y1, end.y1) - Math.min(wb.y0, end.y0)) / c.h } });
              });
            }
          });
        });
      });
      return found;
    });
    });
  }
  var words = [];
  return loadSizeReader().then(function(worker) {
    var all = [];
    function keep(list) { all = all.concat(list); }
    function skip() {}
    // Sizes are sometimes written sideways; read the picture turned as well.
    return pass(worker, false, "3").then(keep, skip)
      .then(function() { return pass(worker, false, "11").then(keep, skip); })
      .then(function() { return pass(worker, true, "11").then(keep, skip); })
      .then(function() { all.words = words; return all; });
  });
}

// The size label for a tag at tagBox (0..1 of the picture), with the tag's
// width / height in the picture. Prefers labels whose proportions match the drawing.
function pickSizeForTag(labels, tagBox, imgW, imgH) {
  if (!labels || !labels.length || !tagBox) return null;
  var tw = tagBox.w * imgW, th = tagBox.h * imgH;
  var drawn = Math.max(tw, th) / Math.max(1e-6, Math.min(tw, th));
  var best = null;
  labels.forEach(function(l) {
    var lx0 = l.box.x * imgW, ly0 = l.box.y * imgH, lx1 = lx0 + l.box.w * imgW, ly1 = ly0 + l.box.h * imgH;
    var x0 = tagBox.x * imgW, y0 = tagBox.y * imgH, x1 = x0 + tw, y1 = y0 + th;
    var dx = Math.max(0, x0 - lx1, lx0 - x1), dy = Math.max(0, y0 - ly1, ly0 - y1);
    var dist = Math.sqrt(dx * dx + dy * dy) / Math.max(tw, th);
    var written = Math.max(l.a, l.b) / Math.min(l.a, l.b);
    var off = Math.abs(written - drawn) / drawn;
    var score = dist + (off > 0.15 ? 1.5 : off * 2);
    if (!best || score < best.score) best = { a: l.a, b: l.b, text: l.text, score: score, ratioOff: off, dist: dist };
  });
  // Too far from the tag and not matching it: probably another tag's size.
  if (best && best.dist > 1.2 && best.ratioOff > 0.15) return null;
  // Written far from the tag: another tag's size, unless no other tag is nearer to it.
  if (best && best.dist > 0.8) return null;
  return best;
}

// The word label ("back" / "mock") written right above or on a tag at tagBox, if any.
function wordForTag(words, tagBox) {
  var hit = null;
  (words || []).forEach(function(wd) {
    var cx = wd.box.x + wd.box.w / 2, cy = wd.box.y + wd.box.h / 2;
    var inX = cx > tagBox.x - tagBox.w * 0.1 && cx < tagBox.x + tagBox.w * 1.1;
    var nearY = cy > tagBox.y - tagBox.h * 0.35 && cy < tagBox.y + tagBox.h * 1.1;
    if (inX && nearY && (!hit || wd.kind === "mock")) hit = wd.kind;
  });
  return hit;
}
