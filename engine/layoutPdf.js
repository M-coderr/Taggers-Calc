// ---------------------------------------------------------------------------
// Export the sheet layout as a one-page landscape A4 PDF, built here rather than
// through the browser's print dialog: phones ignore the page orientation asked
// for in CSS and can spill the layout onto a second page.
// The page is drawn on a canvas (die drawing plus the info read from the layout
// panel) and wrapped in a minimal PDF holding one JPEG.
// ---------------------------------------------------------------------------

var LAYOUT_PDF_PAGE = { mmW: 297, mmH: 210 };

function exportLayoutPdf(shell, fileName, extraNote) {
  return drawLayoutPage(shell, extraNote).then(function(cv) { downloadPdf(pagesToPdf([cv]), fileName); return cv; });
}

// Several pages in one PDF (an order set: one page per job).
function exportLayoutPdfPages(canvases, fileName) { downloadPdf(pagesToPdf(canvases), fileName); }

function downloadPdf(blob, fileName) {
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName || "Coster-layout.pdf";
  document.body.appendChild(a); a.click();
  setTimeout(function() { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

// Draw one landscape A4 page of the layout panel; resolves to the canvas.
// heading, if given, replaces the title bar's "Sheet layout".
function drawLayoutPage(shell, extraNote, heading) {
  var DPI = 200, PW = 297, PH = 210;                // A4 landscape, mm
  var W = Math.round(PW / 25.4 * DPI), H = Math.round(PH / 25.4 * DPI);
  var mm = DPI / 25.4;
  var cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  var g = cv.getContext("2d");
  var FONT = "Roboto, 'Segoe UI', Arial, sans-serif";
  function font(px, weight) { g.font = (weight || 400) + " " + Math.round(px) + "px " + FONT; }
  function txt(el) { return el ? String(el.textContent || "").replace(/\s+/g, " ").trim() : ""; }
  function fit(s, maxW) {
    if (g.measureText(s).width <= maxW) return s;
    while (s.length > 1 && g.measureText(s + "…").width > maxW) s = s.slice(0, -1);
    return s + "…";
  }

  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  var M = 8 * mm, x0 = M, x1 = W - M, y = M;

  // Title bar
  var barH = 11 * mm;
  g.fillStyle = "#12305c"; g.fillRect(x0, y, x1 - x0, barH);
  g.fillStyle = "#ffc247"; g.fillRect(x0, y + barH - 0.8 * mm, x1 - x0, 0.8 * mm);
  font(5 * mm, 800); g.fillStyle = "#fff"; g.textBaseline = "middle";
  var title = heading || "Sheet layout";
  g.fillText(title, x0 + 4 * mm, y + barH / 2);
  var tw = g.measureText(title).width;
  font(3.1 * mm, 500); g.fillStyle = "#dbe6f5";
  g.fillText(fit(txt(shell.querySelector(".lp-title-sub")), x1 - x0 - tw - 12 * mm), x0 + tw + 8 * mm, y + barH / 2);
  y += barH + 3 * mm;

  // Piece sizes line
  var spec = shell.querySelector(".lp-piece-spec-bar");
  if (spec) {
    var parts = [];
    spec.querySelectorAll("[class*='lp-piece-badge']").forEach(function(b) { parts.push(txt(b)); });
    var total = "";
    spec.querySelectorAll("*").forEach(function(e) { if (!total && /^Total:/.test(txt(e)) && e.children.length <= 2) total = txt(e); });
    font(3.4 * mm, 700); g.fillStyle = "#12305c";
    g.fillText(fit("Piece sizes:  " + (parts.length ? parts.join("   |   ") : txt(spec)), x1 - x0 - 70 * mm), x0, y + 2.5 * mm);
    if (total) { font(3.2 * mm, 600); g.fillStyle = "#334155"; g.textAlign = "right"; g.fillText(total, x1, y + 2.5 * mm); g.textAlign = "left"; }
    y += 7 * mm;
  }

  // Right column: production info
  var infoW = 72 * mm, infoX = x1 - infoW, drawX1 = infoX - 6 * mm;
  var iy = y + 2 * mm;
  var panel = shell.querySelector(".lp-info-panel");
  if (panel) {
    panel.querySelectorAll(".lp-info-section-title, .lp-info-piece-title, .lp-info-kv, .lp-info-piece-row-main, .lp-info-piece-row-offcut").forEach(function(r) {
      var cls = String(r.className);
      if (/section-title/.test(cls)) {
        font(4 * mm, 800); g.fillStyle = "#12305c"; g.fillText(txt(r), infoX, iy + 2 * mm);
        iy += 4.5 * mm; g.fillStyle = "#12305c"; g.fillRect(infoX, iy, infoW, 0.5 * mm); iy += 4 * mm; return;
      }
      if (/piece-title/.test(cls)) { font(3.3 * mm, 700); g.fillStyle = "#12305c"; g.fillText(txt(r), infoX, iy + 2 * mm); iy += 6 * mm; return; }
      var kids = r.children, k = kids.length > 1 ? txt(kids[0]) : txt(r), v = kids.length > 1 ? txt(kids[kids.length - 1]) : "";
      var off = /offcut/.test(cls);
      font(3.3 * mm, /piece-row/.test(cls) ? 700 : 500); g.fillStyle = off ? "#b45309" : (/piece-row/.test(cls) ? "#12305c" : "#334155");
      g.fillText(fit(k, infoW * 0.62), infoX, iy + 2 * mm);
      font(3.3 * mm, 700); g.textAlign = "right"; g.fillText(fit(v, infoW * 0.45), x1, iy + 2 * mm); g.textAlign = "left";
      iy += 5.2 * mm;
      g.fillStyle = "#e2e8f0"; g.fillRect(infoX, iy - 1.6 * mm, infoW, 0.25 * mm);
    });
  }

  // Bottom lines: legend, note, footer
  var bottomLines = [];
  var legend = [];
  shell.querySelectorAll(".lp-legend .lp-leg-item").forEach(function(it) { var t = txt(it.querySelector("span:last-child")) || txt(it); if (t && t !== "+") legend.push(t); });
  if (legend.length) bottomLines.push({ t: "Legend: " + legend.join("  ·  "), c: "#334155", w: 600 });
  if (extraNote) bottomLines.push({ t: extraNote, c: "#0f172a", w: 700 });
  var foot = txt(shell.querySelector(".lp-footer"));
  if (foot) bottomLines.push({ t: foot, c: "#64748b", w: 400 });
  var by = H - M - bottomLines.length * 5 * mm;

  // Die drawing, fitted into the space left
  var svg = shell.querySelector(".lp-drawing .lp-svg") || shell.querySelector(".lp-svg");
  var box = { x: x0, y: y, w: drawX1 - x0, h: by - 3 * mm - y };

  return new Promise(function(resolve, reject) {
    if (!svg) return reject(new Error("No layout drawing"));
    var vb = (svg.getAttribute("viewBox") || "0 0 800 600").split(/[\s,]+/).map(Number);
    var c = svg.cloneNode(true);
    c.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    c.setAttribute("width", vb[2]); c.setAttribute("height", vb[3]);
    c.removeAttribute("class"); c.removeAttribute("style");
    var src = new XMLSerializer().serializeToString(c);
    var img = new Image();
    img.onload = function() {
      var s = Math.min(box.w / vb[2], box.h / vb[3]);
      var dw = vb[2] * s, dh = vb[3] * s;
      g.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
      g.textBaseline = "middle";
      bottomLines.forEach(function(l, i) { font(3.1 * mm, l.w); g.fillStyle = l.c; g.fillText(fit(l.t, x1 - x0), x0, by + i * 5 * mm + 2.5 * mm); });
      resolve(cv);
    };
    img.onerror = function() { reject(new Error("Could not draw the layout")); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(src);
  });
}

// A PDF with one landscape A4 page per canvas, each page one JPEG.
function pagesToPdf(canvases) {
  var ptW = (LAYOUT_PDF_PAGE.mmW / 25.4 * 72).toFixed(2), ptH = (LAYOUT_PDF_PAGE.mmH / 25.4 * 72).toFixed(2);
  var chunks = [], offsets = [], len = 0;
  function add(x) { if (typeof x === "string") { var u = new Uint8Array(x.length); for (var j = 0; j < x.length; j++) u[j] = x.charCodeAt(j) & 255; x = u; } chunks.push(x); len += x.length; }
  function obj(n, body, stream) {
    offsets[n] = len;
    add(n + " 0 obj\n" + body + "\n");
    if (stream) { add("stream\n"); add(stream); add("\nendstream\n"); }
    add("endobj\n");
  }
  var n = canvases.length, kids = [];
  // Objects: 1 catalog, 2 pages, then per page: page, image, content.
  for (var i = 0; i < n; i++) kids.push((3 + i * 3) + " 0 R");
  add("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count " + n + " >>");
  canvases.forEach(function(cv, i) {
    var bin = atob(cv.toDataURL("image/jpeg", 0.92).split(",")[1]);
    var jpg = new Uint8Array(bin.length);
    for (var k = 0; k < bin.length; k++) jpg[k] = bin.charCodeAt(k);
    var pg = 3 + i * 3, content = "q " + ptW + " 0 0 " + ptH + " 0 0 cm /Im0 Do Q";
    obj(pg, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + ptW + " " + ptH + "] /Resources << /XObject << /Im0 " + (pg + 1) + " 0 R >> >> /Contents " + (pg + 2) + " 0 R >>");
    obj(pg + 1, "<< /Type /XObject /Subtype /Image /Width " + cv.width + " /Height " + cv.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>", jpg);
    obj(pg + 2, "<< /Length " + content.length + " >>", content);
  });
  var total = 3 + n * 3, xref = len;
  var x = "xref\n0 " + total + "\n0000000000 65535 f \n";
  for (var o = 1; o < total; o++) x += String(offsets[o]).padStart(10, "0") + " 00000 n \n";
  add(x + "trailer\n<< /Size " + total + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
  return new Blob(chunks, { type: "application/pdf" });
}
