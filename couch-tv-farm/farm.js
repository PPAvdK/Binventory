// The farm: a household layer over Couch TV. Three parts, all ES5 for older TV engines.
//   CouchFarm       which plate belongs to this season and hour, the next "#tv" plan from the
//                   calendar, and each person's own app order
//   AmbientWeather  takes the place of ambient-weather.js (same calls): pixel weather, 240 x 135,
//                   drawn inside the scene behind the clock and the cut-out, 12 frames a second
// Settings come from window.COUCH_FARM (farm-config.js). No calendar link is ever written here: it is
// given to the installer on the computer or typed at the TV (Settings, More, Designs, At home), and
// stays on that TV.
(function (root) {
  "use strict";
  var DAY = 86400000, HOUR = 3600000;
  function farm() { return root.COUCH_FARM || {}; }
  function on() { return !!root.COUCH_FARM; }
  function query(name) {
    var m = root.location && root.location.search ? root.location.search.match(new RegExp("[?&]" + name + "=([^&]+)")) : null;
    return m ? decodeURIComponent(m[1]) : null;
  }

  // ---------------- the plate: season + part of the day ----------------
  function season(d) {
    var n = (d.getMonth() + 1) * 100 + d.getDate();
    return n >= 1221 || n < 320 ? "winter" : n < 621 ? "lente" : n < 922 ? "zomer" : "herfst";
  }
  function part(d) {
    var h = d.getHours();
    return h >= 22 || h < 6 ? "nacht" : h < 12 ? "ochtend" : h < 17 ? "middag" : "avond";
  }
  function sceneId(d) { return season(d) + part(d); }
  // the plate for now, when it is among these scenes ([{id}]); else null and Couch TV picks itself
  function scene(list, d) {
    if (!on()) return null;
    var id = sceneId(d || new Date());
    for (var i = 0; i < (list || []).length; i++) if (list[i].id === id && !list[i].lost) return id;
    return null;
  }

  // ---------------- each person's own app order ----------------
  var ORDER = "tvhome.order.tv";
  function orderKey(who) { return on() && who ? ORDER + "." + who : ORDER; }
  // nobody arranged anything yet: the apps the household chose, the rest under More apps
  function firstOrder() {
    var l = farm().apps;
    return on() && l && l.length ? { saved: true, line: l.length, packages: l.slice() } : null;
  }

  // a computer nobody told the names yet answers with "Person 1" (and "Person 2")
  function unnamed(list) {
    var mine = farm().people || [];
    if (!on() || !mine.length || !list) return false;
    for (var i = 0; i < list.length; i++) if (!list[i] || !/^Person \d+$/.test(list[i].name)) return false;
    return true;
  }
  function names(list) {
    return unnamed(list) ? farm().people.map(function (p) { return { id: p.id, name: p.name }; }) : list;
  }
  // the forecast's hours from the one going on now
  function hours(list, now) {
    var i = 0;
    while (list && i < list.length - 2 && new Date(list[i].time).getTime() + HOUR <= now) i++;
    return i ? list.slice(i) : list;
  }
  // what a home had chosen before the farm came, less the settings the farm brings itself
  var ROOM = ["lang", "look", "clock", "scene_order", "scenes_off", "scene_seconds", "sun_sync", "dock", "dock_glass", "dock_banners", "glass", "glass_icons",
    "glass_amount", "clock_style", "show_clock", "clock_in_front", "ambient_weather", "ambient_sun_grade", "christmas_look", "nav_sound", "idle_photo_seconds",
    "smart_idle", "keep_watching", "keep_watching_style", "keep_photo", "video", "input_tile", "wx_show", "soundscape", "app_tiles", "hidden_apps"];
  function makeRoom(st) {
    var o = {}, k;
    for (k in st) if (ROOM.indexOf(k) < 0) o[k] = st[k];
    return o;
  }

  // ---------------- the next plan with #tv in its description ----------------
  var KEPT = "tvhome.farm.plans", EVERY = HOUR, RETRY = 5 * 60000, AHEAD = 1100 * DAY;
  var io = null, state = { at: 0, next: 0, busy: false, err: "", mark: "", plans: null }, shownDay = "";
  // tells two links apart without writing the link down a second time
  function markOf(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
  function readKept() {
    try {
      var k = JSON.parse(root.localStorage.getItem(KEPT) || "null");
      if (k && Object.prototype.toString.call(k.plans) === "[object Array]") { state.mark = k.mark || ""; state.plans = k.plans; }
    } catch (e) {}
  }
  function writeKept() {
    try {
      if (state.plans) root.localStorage.setItem(KEPT, JSON.stringify({ mark: state.mark, plans: state.plans }));
      else root.localStorage.removeItem(KEPT);
    } catch (e) {}
  }
  function dayStart(ms) { var d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  // the plan to count down to: today's or the next one to start; with none ahead, one that is still going
  function pick(plans, now) {
    var today = dayStart(now), going = null;
    for (var i = 0; i < (plans || []).length; i++) {
      var p = plans[i];
      if (dayStart(p.start) >= today) return p;
      if (p.end > now) going = p;
    }
    return going;
  }
  // what the countdown card shows: null leaves the date built in to the design
  function plan(now) {
    if (!on()) return null;
    now = now || Date.now();
    var link = "";
    try { link = io ? io.link() : ""; } catch (e) {}
    if (!link || !state.plans) return null;
    var p = pick(state.plans, now);
    if (!p) return { none: true };
    var d = new Date(p.start);
    return { label: p.title, year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), going: dayStart(p.start) < dayStart(now) };
  }
  function changed() { if (io && io.changed) io.changed(JSON.stringify(state.plans) + dayStart(Date.now())); }
  function calendar(force) {
    if (!io || !on()) return;
    var url = "", now = Date.now();
    try { url = io.link() || ""; } catch (e) {}
    if (!url) { if (state.plans || state.err) { state.plans = null; state.err = ""; state.mark = ""; state.next = 0; writeKept(); changed(); } return; }
    var mark = markOf(url);
    if (mark !== state.mark) { state.mark = mark; state.plans = null; state.next = 0; writeKept(); changed(); }
    if (state.busy || (!force && now < state.next)) return;
    state.busy = true;
    io.fetch(url).then(function (text) {
      state.busy = false;
      if (!root.CouchAtHome.isIcs(text)) throw new Error("no calendar");
      var from = dayStart(Date.now());
      var list = root.CouchAtHome.parseIcs(text, from, from + AHEAD, 12, true);
      state.plans = list.map(function (e) { return { title: e.title, start: e.start, end: e.end }; });
      state.at = Date.now(); state.next = state.at + EVERY; state.err = "";
      writeKept(); changed();
    }).then(null, function (e) {
      // the plans from last time stay: an evening with no internet still counts down
      state.busy = false; state.err = String((e && e.message) || "failed"); state.next = Date.now() + RETRY;
    });
  }
  // one line for Home settings, so whoever typed the link sees that it worked
  function status() {
    if (state.busy) return "Reading it...";
    if (state.plans) {
      var p = pick(state.plans, Date.now());
      return p ? "Counting down to: " + p.title : "No plan with #tv in its description yet";
    }
    return state.err ? "The calendar did not answer (" + state.err + ")" : "";
  }

  // ---------------- the computer switched on later ----------------
  // The home opened without the computer (offline=1). Once the computer answers and nobody has touched the
  // remote for two minutes, open again with it, so Keep watching comes back by itself.
  function lookForComputer() {
    var S = root.COUCH_TIZEN || {}, b = String(S.bridge || "").replace(/\/+$/, "");
    if (!b || query("offline") !== "1" || !io) return;
    setInterval(function () {
      if (document.hidden || !io.quiet(120000)) return;
      var x = new XMLHttpRequest();
      x.open("GET", b + "/tv/config.js"); x.timeout = 3000;
      x.onload = function () { if (x.status === 200 && /COUCH_CONFIG/.test(x.responseText) && io.quiet(120000)) root.location.replace("boot.html"); };
      try { x.send(); } catch (e) {}
    }, 180000);
  }
  // Samsung's own screen saver would cover the farm after a few minutes
  function stayOn() {
    try {
      var a = root.webapis.appcommon;
      a.setScreenSaver(a.AppCommonScreenSaverState.SCREEN_SAVER_OFF, function () {}, function () {});
    } catch (e) {}
  }

  // o: { link(), fetch(url) -> promise of the calendar's text, changed(key), quiet(ms) }
  function attach(o) {
    if (io || !on()) return;
    io = o;
    // a link given to the installer on the computer (settings.js of this TV's own copy), taken once
    try {
      var given = (root.COUCH_TIZEN || {}).farm_link, m = given ? markOf(given) : "";
      if (given && root.localStorage.getItem("tvhome.farm.given") !== m) { io.setLink(given); root.localStorage.setItem("tvhome.farm.given", m); }
    } catch (e) {}
    readKept();
    if (state.plans) changed();
    stayOn();
    lookForComputer();
    setTimeout(function () { calendar(false); }, 4000);   // after the home is up
    setInterval(function () {
      var day = new Date().toDateString();
      if (day !== shownDay) { shownDay = day; changed(); }   // a new day: one sleep less
      if (!document.hidden) calendar(false);
    }, 60000);
    shownDay = new Date().toDateString();
  }

  root.CouchFarm = { on: on, season: season, part: part, scene: scene, orderKey: orderKey, firstOrder: firstOrder, names: names, unnamed: unnamed, makeRoom: makeRoom, hours: hours,
    attach: attach, calendar: calendar, plan: plan, pick: pick, status: status };

  // ================= the weather on the farm =================
  var W = 240, H = 135, SKY = 72, TICK = 83;
  // the date line stands here: no drop, flake, leaf or gust is drawn over it
  var DX0 = 62, DX1 = 178, DY0 = 15, DY1 = 28;
  var STORM = [95, 96, 99], HEAVY = [65, 67, 82], RAIN = [61, 63, 66, 80, 81], SNOW = [71, 73, 75, 77, 85, 86], FOG = [45, 48];
  var CLOUDY = [3, 51, 53, 55, 56, 57];   // drizzle shows as a grey sky, not as rain
  var WIND_KMH = 39, GUST_KMH = 62;       // from Beaufort 6
  function has(l, v) { return l.indexOf(v) >= 0; }
  function kindOf(w) {
    if (!w || w.code == null) return "clear";
    var c = +w.code;
    if (has(STORM, c)) return "storm";
    if (has(HEAVY, c)) return "heavy";
    if (has(RAIN, c)) return "rain";
    if (has(SNOW, c)) return "snow";
    if (has(FOG, c)) return "fog";
    if (+w.wind >= WIND_KMH || +w.gust >= GUST_KMH) return "wind";
    return has(CLOUDY, c) ? "cloudy" : "clear";
  }

  var cv = null, cx = null, tint = null, host = null;
  var enabled = false, lighter = false, paused = false, timer = null;
  var weather = null, kind = "clear", light = 1, frame = 0, bits = [], clouds = [], bolt = null, nextBolt = 0;

  // the same "random" numbers every start: a row of them from one seed
  function rnd(seed) { var s = seed; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
  function rgba(r, g, b, a) { return "rgba(" + Math.round(r * light) + "," + Math.round(g * light) + "," + Math.round(b * light) + "," + a + ")"; }
  function overDate(x, y, w) { return x + (w || 1) > DX0 && x < DX1 && y > DY0 && y < DY1; }

  // for each kind: the film over the photo, how dark the cut-out goes, the clouds' two greys
  var LOOK = {
    storm: { film: "rgba(14,16,44,.42)", sky: [26, 28, 58, 0.5], fg: 0.6, a: [74, 78, 104, 0.97], b: [56, 58, 84, 0.97], speed: 0.22 },
    heavy: { film: "rgba(30,42,64,.28)", sky: [60, 76, 98, 0.5], fg: 0.78, a: [120, 130, 146, 0.95], b: [98, 108, 126, 0.95], speed: 0.16 },
    rain: { film: "rgba(44,58,80,.14)", sky: [96, 110, 130, 0.3], fg: 0.9, a: [168, 178, 192, 0.9], b: [146, 157, 173, 0.92], speed: 0.1 },
    cloudy: { film: "rgba(70,80,92,.16)", sky: [112, 124, 138, 0.55], fg: 0.9, a: [214, 220, 226, 0.92], b: [188, 196, 205, 0.95], speed: 0.3 },
    wind: { film: "", sky: [130, 146, 160, 0.28], fg: 1, a: [214, 220, 226, 0.55], b: [226, 231, 236, 0.6], speed: 0.7 },
    snow: { film: "", sky: [150, 162, 180, 0.18], fg: 1, a: [206, 213, 224, 0.75], b: [188, 197, 210, 0.8], speed: 0.05 },
    fog: { film: "rgba(214,220,228,.14)", sky: null, fg: 1, a: null, b: null, speed: 0 }
  };
  // x, y, width, height: a low row above the date and one under it, so no cloud drifts behind the words
  var CLOUDS = [[-14, 2, 70, 8], [40, 5, 62, 7], [92, 1, 66, 8], [150, 6, 60, 8], [206, 0, 60, 7], [262, 4, 52, 6], [10, 31, 52, 6], [118, 34, 44, 5], [206, 30, 56, 6]];

  function make() {
    var r = rnd(4711), i, n;
    bits = []; clouds = []; bolt = null; frame = 0; nextBolt = 30;
    if (kind === "clear") return;
    if (LOOK[kind].a) for (i = 0; i < CLOUDS.length; i++) clouds.push({ x: CLOUDS[i][0], y: CLOUDS[i][1], w: CLOUDS[i][2], h: CLOUDS[i][3], odd: i % 2 });
    n = { storm: 300, heavy: 460, rain: 190, snow: 170, fog: 34, wind: 60 }[kind] || 0;
    if (lighter) n = Math.round(n / 2);
    for (i = 0; i < n; i++) {
      if (kind === "snow") bits.push({ x: r() * W, y: r() * H, v: 0.5 + r() * 0.9, sway: r() * 6.28, big: i % 6 === 0, a: i % 3 ? 0.8 : 0.95 });
      else if (kind === "fog") bits.push({ x: r() * 300 - 60, y: 26 + r() * 76, w: 50 + r() * 70, h: 2 + (i % 3), v: (0.05 + r() * 0.16) * (i % 2 ? 1 : -1), a: 0.16 + (i % 4) * 0.07 });
      else if (kind === "wind") bits.push(i < 24 ? { gust: true, x: r() * 300 - 40, y: 3 + r() * 66, w: 16 + r() * 26, v: 4 + r() * 3 } :
        { x: r() * W, y: 4 + r() * 118, v: 2.2 + r() * 2.4, sway: r() * 6.28, c: i % 3 });
      else bits.push({ x: r() * 300 - 20, y: r() * 150 - 8, l: (kind === "heavy" ? 6 : kind === "storm" ? 5 : 3) + (i % 4), v: (kind === "rain" ? 5 : 8) + r() * 3, pale: i % 3 === 0 });
    }
  }

  function cloud(c, x, y, w, h, fill) {
    var step = [9, 5, 2, 0, 0, 1];
    c.fillStyle = fill;
    for (var r = 0; r < h; r++) { var i = step[r] == null ? 1 : step[r]; c.fillRect(Math.round(x) + i, y + r, w - i * 2, 1); }
  }
  function drawClouds(c, look) {
    var a = rgba(look.a[0], look.a[1], look.a[2], look.a[3]), b = rgba(look.b[0], look.b[1], look.b[2], look.b[3]);
    for (var i = 0; i < clouds.length; i++) {
      var k = clouds[i];
      k.x += look.speed;
      if (k.x > W + 6) k.x = -k.w - 6;
      cloud(c, k.x, k.y, k.w, k.h, k.odd ? a : b);
    }
  }
  function drawRain(c) {
    var slope = kind === "rain" ? 0.4 : 0.5, windy = weather && +weather.wind >= WIND_KMH ? 0.35 : 0;
    var dim = rgba(190, 220, 255, 0.6), pale = rgba(235, 246, 255, 0.8);
    slope += windy;
    for (var i = 0; i < bits.length; i++) {
      var p = bits[i];
      p.y += p.v; p.x -= p.v * slope;
      if (p.y > H) { p.y = -p.l - (i % 9); p.x = (p.x + H * slope + 41) % 330; if (p.x < 0) p.x += 330; }
      c.fillStyle = p.pale ? pale : dim;
      for (var k = 0; k < p.l; k++) {
        var x = Math.round(p.x - k * slope), y = Math.round(p.y) + k;
        if (!overDate(x, y)) c.fillRect(x, y, 1, 1);
      }
    }
    // splashes on the ground
    c.fillStyle = rgba(220, 240, 255, 0.6);
    var n = kind === "rain" ? 26 : 60;
    for (i = 0; i < n; i++) {
      var s = (i * 61 + frame * 37) % W, t = 76 + (i * 29 + frame * 13) % 56;
      c.fillRect(s - 1, t, 1, 1); c.fillRect(s + 1, t, 1, 1);
    }
  }
  function drawSnow(c) {
    for (var i = 0; i < bits.length; i++) {
      var p = bits[i], z = p.big ? 2 : 1;
      p.y += p.v; p.sway += 0.08;
      if (p.y > H) { p.y = -2; p.x = (p.x + 53) % W; }
      var x = Math.round(p.x + Math.sin(p.sway) * 3), y = Math.round(p.y);
      if (overDate(x, y, z)) continue;
      c.fillStyle = "rgba(255,255,255," + p.a + ")";
      c.fillRect(x, y, z, z);
    }
  }
  function drawFog(c) {
    for (var i = 0; i < bits.length; i++) {
      var p = bits[i], x, y = Math.round(p.y);
      p.x += p.v;
      if (p.x > W + 10) p.x = -p.w - 8; else if (p.x < -p.w - 10) p.x = W + 8;
      x = Math.round(p.x);
      if (overDate(x, y, p.w)) continue;
      c.fillStyle = rgba(240, 243, 248, p.a);
      c.fillRect(x, y, Math.round(p.w), p.h);
      c.fillRect(x + 6, y - 1, Math.round(p.w) - 14, 1);
    }
  }
  function drawWind(c) {
    var air = rgba(245, 250, 255, 0.6), leaf = [rgba(200, 100, 42, 1), rgba(224, 160, 60, 1), rgba(156, 59, 42, 1)];
    for (var i = 0; i < bits.length; i++) {
      var p = bits[i], x, y;
      p.x += p.v;
      if (p.x > W + 8) { p.x = -(p.w || 4) - (i * 7) % 40; }
      x = Math.round(p.x);
      if (p.gust) {
        y = Math.round(p.y);
        if (overDate(x, y, p.w + 5)) continue;
        c.fillStyle = air;
        c.fillRect(x, y, Math.round(p.w), 1); c.fillRect(x + Math.round(p.w), y - 1, 3, 1); c.fillRect(x + Math.round(p.w) + 3, y - 2, 1, 1);
      } else {
        p.sway += 0.3; y = Math.round(p.y + Math.sin(p.sway) * 3);
        if (overDate(x, y, 3) || overDate(x, y + 1, 3)) continue;
        c.fillStyle = leaf[p.c];
        c.fillRect(x, y, 2, 1);
        c.fillRect(x + (frame + i & 4 ? 1 : -1), y + 1, 2, 1);
      }
    }
  }
  // one bolt every 4 to 9 seconds, left of the date, with one soft glow over the sky (no flicker)
  function drawBolt(c) {
    if (!bolt && frame >= nextBolt) {
      var x = 34 + Math.floor(Math.random() * 20), pts = [[x, 9]], y = 9;
      while (y < 70) { y += 6 + Math.floor(Math.random() * 4); x += Math.floor(Math.random() * 9) - 5; x = Math.max(12, Math.min(DX0 - 8, x)); pts.push([x, y]); }
      bolt = { pts: pts, left: 7 };
    }
    if (!bolt) return;
    var a = bolt.left / 7;
    c.fillStyle = "rgba(210,214,255," + (0.2 * a).toFixed(3) + ")";
    c.fillRect(0, 0, W, SKY);
    for (var j = 0; j < bolt.pts.length - 1; j++) {
      var p = bolt.pts[j], q = bolt.pts[j + 1], n = Math.max(Math.abs(q[0] - p[0]), q[1] - p[1]);
      for (var k = 0; k <= n; k++) {
        var bx = Math.round(p[0] + (q[0] - p[0]) * k / n), by = Math.round(p[1] + (q[1] - p[1]) * k / n);
        c.fillStyle = "rgba(255,236,140," + (0.55 * a).toFixed(2) + ")"; c.fillRect(bx - 2, by, 6, 1);
        c.fillStyle = "rgba(255,246,200," + a.toFixed(2) + ")"; c.fillRect(bx, by, 2, 1);
      }
    }
    if (--bolt.left <= 0) { bolt = null; nextBolt = frame + 48 + Math.floor(Math.random() * 60); }
  }

  function draw() {
    if (!cx || kind === "clear") return;
    var look = LOOK[kind];
    frame++;
    cx.clearRect(0, 0, W, H);
    if (look.sky) {
      cx.fillStyle = rgba(look.sky[0], look.sky[1], look.sky[2], look.sky[3]);
      cx.fillRect(0, 0, W, SKY);
    }
    if (look.a) drawClouds(cx, look);
    if (kind === "snow") drawSnow(cx);
    else if (kind === "fog") drawFog(cx);
    else if (kind === "wind") drawWind(cx);
    else if (kind !== "cloudy") { if (kind === "storm") drawBolt(cx); drawRain(cx); }
  }

  function layer(tag) {
    var e = document.createElement(tag);
    e.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;image-rendering:pixelated";
    return e;
  }
  // into the scene on screen, under its clock and cut-out; the scene that went gets its own light back
  function place() {
    var el = kind === "clear" ? null : document.querySelector("#scenes .scene.on"), fg;
    if (host && host !== el) { fg = host.querySelector(".fg"); if (fg) fg.style.filter = ""; }
    if (!el) {
      if (cv && cv.parentNode) cv.parentNode.removeChild(cv);
      if (tint && tint.parentNode) tint.parentNode.removeChild(tint);
      host = null;
      return false;
    }
    if (!cv) { cv = layer("canvas"); cv.className = "farm-weather"; cv.width = W; cv.height = H; cx = cv.getContext("2d"); tint = layer("div"); }
    if (host !== el || cv.parentNode !== el) {
      var clock = el.querySelector(".gclock");
      el.insertBefore(cv, clock);
      el.insertBefore(tint, cv);
      host = el;
    }
    tint.style.background = LOOK[kind].film || "none";
    fg = el.querySelector(".fg");
    if (fg) { var f = LOOK[kind].fg < 1 ? "brightness(" + LOOK[kind].fg + ")" : ""; if (fg.style.filter !== f) fg.style.filter = f; }
    return true;
  }
  function stop() { clearTimeout(timer); timer = null; }
  function loop() {
    stop();
    if (paused || !enabled || document.hidden || kind === "clear") return;
    // a cloudy sky drifts slowly: three frames a second are plenty for it
    timer = setTimeout(loop, (kind === "cloudy" || kind === "fog" ? TICK * 4 : TICK) * (lighter ? 2 : 1));
    if (!host || !host.classList.contains("on")) { if (!place()) return; }
    draw();
  }
  function apply() {
    var test = query("farmwx"), k = enabled ? test && (LOOK[test] || test === "clear") ? test : kindOf(weather) : "clear";
    var l = { nacht: 0.5, avond: 0.72, ochtend: 0.96, middag: 1 }[part(new Date())];
    if (k !== kind || (l !== light && k !== "clear")) { kind = k; light = l; make(); place(); }
    if (kind === "clear") { stop(); place(); } else if (!timer) loop();
  }

  root.AmbientWeather = {
    ownLayer: true,   // app.js: the old full screen canvas stays out of the page
    init: function () { document.addEventListener("visibilitychange", function () { if (document.hidden) stop(); else apply(); }); },
    setWeather: function (w) { weather = w || null; apply(); },
    setSolarGrading: function () {}, setSunGradeEnabled: function () {}, setChristmas: function () {}, setForce: function () {},
    setEnabled: function (v) { enabled = !!v; apply(); },
    setLighter: function (v) { lighter = !!v; },
    pause: function () { paused = true; stop(); },
    resume: function () { paused = false; apply(); },
    getType: function () { return kind; },
    kindOf: kindOf
  };
})(window);
