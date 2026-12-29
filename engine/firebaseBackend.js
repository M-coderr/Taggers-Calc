// ---------------------------------------------------------------
// firebaseBackend.js - login and shared data on Firebase.
// window.FB is null until data/firebase-config.js is filled in.
//
//   users/{uid}      username, name, role, margin, agentId
//   logins/{name}    which login address a username uses
//   sheets/{id}      number, l, w, rate, order
//   config/settings  transport, overlap, margins, feed, rates
//   quotes/{id}      one saved quote; ids sort newest first
// ---------------------------------------------------------------
window.FB = (function() {
  if (typeof FIREBASE_CONFIG === "undefined" || !FIREBASE_CONFIG || typeof firebase === "undefined") return null;

  var app = firebase.initializeApp(FIREBASE_CONFIG);
  var auth = app.auth(), db = app.firestore();
  var emulator = FIREBASE_CONFIG.emulator; // local testing only
  function useEmulator(a) { if (emulator) a.useEmulator(emulator.auth, { disableWarnings: true }); }
  useEmulator(auth);
  if (emulator) db.useEmulator(emulator.host, emulator.port);

  var CACHE_KEY = "tagx-fb-session";
  var MIN_PASSWORD = 6;
  var MAX_QUOTES = 200;

  function fail(message) { return new Error(message); }
  function explain(e) {
    var code = (e && e.code) || "";
    if (/invalid-credential|invalid-login|wrong-password|user-not-found|user-disabled|invalid-email/.test(code)) return "Wrong username or password.";
    if (/too-many-requests/.test(code)) return "Too many tries. Wait a few minutes, then try again.";
    if (/network|unavailable/.test(code)) return "No internet connection. Check it and try again.";
    if (/weak-password/.test(code)) return "The password needs at least " + MIN_PASSWORD + " characters.";
    if (/permission-denied/.test(code)) return "This login is not allowed to do that.";
    if (/operation-not-allowed|configuration-not-found/.test(code)) return "Email/Password sign-in is not turned on in Firebase.";
    return (e && e.message) || "Something went wrong. Try again.";
  }
  function randomId(n) {
    var bytes = new Uint8Array(n), out = "";
    crypto.getRandomValues(bytes);
    for (var i = 0; i < n; i++) out += "abcdefghijkmnpqrstuvwxyz23456789"[bytes[i] % 32];
    return out;
  }

  // ----- Logins -----
  function cleanName(username) { return String(username || "").trim().toLowerCase(); }
  function loginRef(username) { return db.collection("logins").doc(encodeURIComponent(cleanName(username))); }
  // Firebase signs in with email addresses. Each login gets a made-up one that is never mailed.
  function newAddress(username) {
    var base = cleanName(username).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "user";
    return base + "." + randomId(8) + "@taggers.example.com";
  }
  function checkNew(username, password) {
    var u = cleanName(username);
    if (!u) throw fail("Enter a username.");
    if (u.length > 60) throw fail("That username is too long.");
    if (String(password || "").length < MIN_PASSWORD) throw fail("The password needs at least " + MIN_PASSWORD + " characters.");
  }

  function toSession(uid, d) {
    return { uid: uid, agentId: d.agentId, username: d.username, name: d.name, role: d.role, margin: Number(d.margin) || 0 };
  }
  function readCache(uid) {
    try { var s = JSON.parse(localStorage.getItem(CACHE_KEY)); return s && s.uid === uid ? s : null; } catch (e) { return null; }
  }
  function writeCache(s) {
    try { if (s) localStorage.setItem(CACHE_KEY, JSON.stringify(s)); else localStorage.removeItem(CACHE_KEY); } catch (e) {}
  }

  // Calls back with the signed-in person, or null. Follows live changes to their profile,
  // so a new margin applies at once and a removed agent is signed out.
  function onSession(callback) {
    var stopProfile = null;
    function dropProfile() { if (stopProfile) { stopProfile(); stopProfile = null; } }
    var stopAuth = auth.onAuthStateChanged(function(user) {
      dropProfile();
      if (!user) { writeCache(null); callback(null, ""); return; }
      stopProfile = db.collection("users").doc(user.uid).onSnapshot(function(doc) {
        if (doc.exists) {
          var s = toSession(user.uid, doc.data());
          writeCache(s); callback(s, "");
          return;
        }
        var cached = readCache(user.uid);
        // Offline, "missing" only means it has not been read yet.
        if (doc.metadata.fromCache) { callback(cached, cached ? "" : "No internet connection. Check it and sign in again."); return; }
        dropProfile(); writeCache(null);
        callback(null, "This login is no longer active. Ask the owner for a new one.");
        auth.signOut();
      }, function(e) { callback(null, explain(e)); });
    });
    return function() { dropProfile(); stopAuth(); };
  }

  async function login(username, password) {
    try {
      var doc = await loginRef(username).get({ source: "server" });
      if (!doc.exists) throw { code: "auth/user-not-found" };
      await auth.signInWithEmailAndPassword(doc.data().email, password);
    } catch (e) { throw fail(explain(e)); }
  }
  function logout() { writeCache(null); return auth.signOut(); }

  async function changeMyPassword(current, next) {
    if (String(next || "").length < MIN_PASSWORD) throw fail("The new password needs at least " + MIN_PASSWORD + " characters.");
    var user = auth.currentUser;
    try {
      await user.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(user.email, current));
      await user.updatePassword(next);
    } catch (e) {
      throw fail(/invalid-credential|wrong-password|invalid-login/.test(e.code || "") ? "The current password is wrong." : explain(e));
    }
  }

  // Creating a login signs that person in, so it is done in a second app and the owner stays signed in.
  async function withNewLogin(username, password, save) {
    var second = firebase.initializeApp(FIREBASE_CONFIG, "new-login-" + randomId(6));
    var a = second.auth();
    useEmulator(a);
    try {
      await a.setPersistence(firebase.auth.Auth.Persistence.NONE);
      var email = newAddress(username);
      var cred = await a.createUserWithEmailAndPassword(email, password);
      try { await save(cred.user.uid, email); }
      catch (e) { try { await cred.user.delete(); } catch (e2) {} throw e; }
    } catch (e) { throw fail(explain(e)); }
    finally { try { await second.delete(); } catch (e3) {} }
  }

  async function addAgent(agent) {
    var username = cleanName(agent.username), name = String(agent.name || "").trim();
    checkNew(username, agent.password);
    if (!name) throw fail("Enter the agent's name.");
    if ((await loginRef(username).get()).exists) throw fail("That username already exists.");
    await withNewLogin(username, agent.password, function(uid, email) {
      var b = db.batch();
      b.set(db.collection("users").doc(uid), { username: username, name: name, role: "AGENT", margin: Number(agent.margin) || 0, agentId: randomId(12), order: Date.now() });
      b.set(loginRef(username), { email: email, uid: uid });
      return b.commit();
    });
  }
  // Nobody can read an old password, so a reset swaps in a new login under the same username.
  // The agent keeps their margin and quotes.
  async function resetPassword(user, password) {
    checkNew(user.username, password);
    await flush();
    var oldRef = db.collection("users").doc(user.uid);
    var old = await oldRef.get();
    if (!old.exists) throw fail("That agent no longer exists.");
    await withNewLogin(user.username, password, function(uid, email) {
      var b = db.batch();
      b.set(db.collection("users").doc(uid), old.data());
      b.delete(oldRef);
      b.set(loginRef(user.username), { email: email, uid: uid });
      return b.commit();
    });
  }
  async function removeAgent(user) {
    var b = db.batch();
    b.delete(db.collection("users").doc(user.uid));
    b.delete(loginRef(user.username));
    try { dropPending("users/" + user.uid); await b.commit(); } catch (e) { throw fail(explain(e)); }
  }

  async function isSetUp() { return (await db.collection("meta").doc("setup").get({ source: "server" })).exists; }
  async function createFirstOwner(owner) {
    checkNew(owner.username, owner.password);
    var username = cleanName(owner.username), name = String(owner.name || "").trim();
    if (!name) throw fail("Enter your name.");
    try {
      if (await isSetUp()) throw fail("Setup is already done. Sign in instead.");
      var email = newAddress(username);
      var cred = await auth.createUserWithEmailAndPassword(email, owner.password);
      try {
        var b = db.batch();
        b.set(db.collection("meta").doc("setup"), { at: firebase.firestore.FieldValue.serverTimestamp() });
        b.set(db.collection("users").doc(cred.user.uid), { username: username, name: name, role: "OWNER", margin: 0, agentId: randomId(12), order: 0 });
        b.set(loginRef(username), { email: email, uid: cred.user.uid });
        await b.commit();
      } catch (e) { try { await cred.user.delete(); } catch (e2) {} throw e; }
    } catch (e) { throw fail(explain(e)); }
  }

  // ----- Edits typed into a row: shown at once, saved shortly after typing stops -----
  var pending = {}, onError = function() {};
  function dropPending(path) { if (pending[path]) { clearTimeout(pending[path].timer); delete pending[path]; } }
  async function savePending(path) {
    var p = pending[path];
    if (!p) return;
    clearTimeout(p.timer);
    var fields = p.fields;
    p.fields = {};
    p.sent = Object.assign({}, p.sent, fields);
    try { await db.doc(path).update(fields); }
    catch (e) { onError(explain(e)); }
    if (pending[path] === p) {
      if (Object.keys(p.fields).length === 0) delete pending[path]; else p.sent = {};
    }
  }
  function edit(path, field, value) {
    var p = pending[path] || (pending[path] = { fields: {}, sent: {} });
    p.fields[field] = value;
    clearTimeout(p.timer);
    p.timer = setTimeout(function() { savePending(path); }, 500);
  }
  function flush() { return Promise.all(Object.keys(pending).map(savePending)); }
  window.addEventListener("pagehide", flush);
  function overlay(path, data) { var p = pending[path]; return p ? Object.assign(data, p.sent, p.fields) : data; }

  function editSheet(id, field, value) { edit("sheets/" + id, field, field === "number" ? String(value) : Number(value) || 0); }
  function editAgent(uid, field, value) { edit("users/" + uid, field, field === "margin" ? Number(value) || 0 : String(value)); }
  function sheetData(s, order) {
    return { number: String(s.number), l: Number(s.l) || 0, w: Number(s.w) || 0, rate: Number(s.rate) || 0, order: order };
  }
  async function addSheet(s) {
    try { await db.collection("sheets").doc(String(s.id)).set(sheetData(s, Date.now())); } catch (e) { throw fail(explain(e)); }
  }
  async function removeSheet(id) {
    dropPending("sheets/" + id);
    try { await db.collection("sheets").doc(String(id)).delete(); } catch (e) { throw fail(explain(e)); }
  }
  async function importSheets(list) {
    for (var i = 0; i < list.length; i += 400) {
      var b = db.batch();
      list.slice(i, i + 400).forEach(function(s, k) {
        var id = String(s.id || "").replace(/\//g, "-") || randomId(12);
        b.set(db.collection("sheets").doc(id), sheetData(s, i + k));
      });
      await b.commit();
    }
  }

  var lastConfig = null;
  async function saveConfig(cfg) {
    var json = JSON.stringify(cfg);
    if (json === lastConfig) return;
    try { await db.doc("config/settings").set(JSON.parse(json), { merge: true }); lastConfig = json; } catch (e) { throw fail(explain(e)); }
  }

  // Kept beside the other settings but saved on its own, so neither overwrites the other.
  async function saveRates(rates, transport) {
    try { await db.doc("config/settings").set({ rates: rates, transport: transport }, { merge: true }); } catch (e) { throw fail(explain(e)); }
  }

  // ----- Quotes -----
  // Ids count down over time, so "first 200 by id" is the newest 200 without an extra index.
  function quoteId(entry) {
    var m = /^q_(\d+)_(\w+)$/.exec(entry.id || "");
    return String(9999999999999 - (m ? Number(m[1]) : Date.now())).padStart(13, "0") + "_" + (m ? m[2] : randomId(4));
  }
  function quoteData(entry, session) {
    var d = JSON.parse(JSON.stringify(entry)); // drops undefined, which Firestore refuses
    delete d.id;
    return Object.assign(d, { agentId: session.agentId, username: session.username, userRole: session.role });
  }
  async function addQuote(entry, session) {
    try { await db.collection("quotes").doc(quoteId(entry)).set(quoteData(entry, session)); } catch (e) { throw fail(explain(e)); }
  }
  // Moves quotes this browser saved before Firebase. Each person brings only their own, once.
  async function importLocalQuotes(list, session) {
    var flag = "tagx-fb-quotes-moved-" + session.agentId;
    if (localStorage.getItem(flag)) return 0;
    var mine = (list || []).filter(function(q) { return q && cleanName(q.username) === session.username; });
    for (var i = 0; i < mine.length; i++) {
      var ref = db.collection("quotes").doc(quoteId(mine[i]));
      await ref.set(quoteData(mine[i], session)).catch(function(e) { if (e.code !== "permission-denied") throw e; }); // already there
    }
    localStorage.setItem(flag, "1");
    return mine.length;
  }
  async function clearQuotes() {
    try {
      for (;;) {
        var snap = await db.collection("quotes").limit(300).get({ source: "server" });
        if (snap.empty) return;
        var b = db.batch();
        snap.docs.forEach(function(d) { b.delete(d.ref); });
        await b.commit();
      }
    } catch (e) { throw fail(explain(e)); }
  }

  // Live data for the signed-in person. Returns a function that stops it.
  function watch(session, on) {
    var owner = session.role === "OWNER", stops = [];
    onError = on.error;
    lastConfig = null;
    function listen(query, handler) { stops.push(query.onSnapshot(handler, function(e) { on.error(explain(e)); })); }
    function rows(snap, path, extra) {
      return snap.docs.map(function(d) {
        var r = overlay(path + "/" + d.id, d.data());
        r[extra] = d.id;
        return r;
      });
    }
    listen(db.collection("sheets").orderBy("order"), function(s) { on.sheets(rows(s, "sheets", "id"), s.metadata.fromCache); });
    listen(db.doc("config/settings"), function(d) {
      if (!d.exists && d.metadata.fromCache) return;
      if (lastConfig === null && d.exists) lastConfig = JSON.stringify(d.data());
      on.config(d.exists ? d.data() : null);
    });
    if (owner) listen(db.collection("users").orderBy("order"), function(s) { on.users(rows(s, "users", "uid")); });
    var quotes = db.collection("quotes");
    listen(owner ? quotes.limit(MAX_QUOTES) : quotes.where("agentId", "==", session.agentId).limit(MAX_QUOTES),
      function(s) { on.quotes(rows(s, "quotes", "id")); });
    return function() { flush(); stops.forEach(function(f) { f(); }); };
  }

  return {
    onSession: onSession, login: login, logout: logout, changeMyPassword: changeMyPassword, watch: watch,
    addAgent: addAgent, resetPassword: resetPassword, removeAgent: removeAgent, editAgent: editAgent,
    addSheet: addSheet, editSheet: editSheet, removeSheet: removeSheet, importSheets: importSheets,
    saveConfig: saveConfig, saveRates: saveRates, addQuote: addQuote, importLocalQuotes: importLocalQuotes, clearQuotes: clearQuotes,
    isSetUp: isSetUp, createFirstOwner: createFirstOwner, explain: explain, flush: flush
  };
})();
