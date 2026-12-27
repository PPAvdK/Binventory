"""Put the farm layer on a clean copy of Couch TV (made for 0.13.45).

    python3 apply.py <couch-tv folder>

Every change is a piece of text that must be in the file exactly once: a newer Couch TV that moved
one stops here with its name, instead of a home that half works.
"""
import os
import sys

root = sys.argv[1]
web = os.path.join(root, "tv-home", "web")


def patch(path, pairs):
    with open(path, encoding="utf-8") as f:
        s = f.read()
    for old, new in pairs:
        if new in s and old not in s.replace(new, ""):
            continue   # already there
        if s.count(old) != 1:
            raise SystemExit(f"{os.path.basename(path)}: found {s.count(old)} times, expected once:\n  {old[:140]}")
        s = s.replace(old, new)
    with open(path, "w", encoding="utf-8") as f:
        f.write(s)


patch(os.path.join(web, "index.html"), [
    ('<script src="ambient-weather.js"></script>', '<script src="farm-config.js"></script>\n<script src="farm.js"></script>'),
])

patch(os.path.join(web, "app.js"), [
    # the plate for this season and hour
    ("  function sunTargetScene() {\n    var base = sunTargetBuiltIn();",
     "  function sunTargetScene() {\n    var farm = window.CouchFarm && CouchFarm.scene(SCENES);\n    if (farm) return farm;\n    var base = sunTargetBuiltIn();"),
    # the farm's weather draws in the scene itself: the old full screen layers stay out of the page
    ("&& !LIGHTER && !OLD_ENGINE && !LOOP);\n    updateAmbientWeather();", "&& !LIGHTER && !OLD_ENGINE && !LOOP && !a.ownLayer);\n    updateAmbientWeather();"),
    # wind for the farm, in the same request
    ('"&current=temperature_2m,weather_code,is_day&timezone="', '"&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_gusts_10m&timezone="'),
    ('var out = { temp: Math.round(c.temperature_2m), code: code, text: "", is_day: !!c.is_day };',
     'var out = { temp: Math.round(c.temperature_2m), code: code, text: "", is_day: !!c.is_day, wind: c.wind_speed_10m, gust: c.wind_gusts_10m };'),
    # snow has no word of its own in the date line
    ('function wxText(w) { var k = WMO_KEY[w.code]; return k ? t(k) : (w.text || ""); }',
     'function wxText(w) { var k = WMO_KEY[w.code]; return k ? t(k) : w.code >= 71 && w.code <= 86 ? (w.code === 75 || w.code === 86 ? "Heavy snow" : "Snow") : (w.text || ""); }'),
    ("    if (c >= 51) return WX.rain;\n", "    if (c >= 71 && c <= 77 || c === 85 || c === 86) return WX.snow;\n    if (c >= 51) return WX.rain;\n"),
    ("  var WX = {\n    sun:", "  var WX = {\n    snow: '<svg viewBox=\"0 0 24 24\"><path d=\"M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5\"/></svg>',\n    sun:"),
    # once, when the farm comes on a TV that had Couch TV: look settings made there before make room for it.
    # The town, photos, Spotify and the calendar stay, and anything changed after this counts again.
    ("    ST = loadSettings();\n    idbLoad();",
     '    ST = loadSettings();\n'
     '    if (window.CouchFarm && CouchFarm.on() && !kept("tvhome.farm.first")) { ST = CouchFarm.makeRoom(ST); keep("tvhome.farm.first", 1); keepSettings(true); }\n'
     '    idbLoad();'),
    # a computer that still says "Person 1" does not take the names away
    ("    PEOPLE = (list || []).filter(", "    if (window.CouchFarm) list = CouchFarm.names(list);\n    PEOPLE = (list || []).filter("),
    # and it hears the names, through the same road as names changed in Home settings with the computer off
    ('    var lo = kept("tvhome.people.order"), lst = kept("tvhome.people.list");\n',
     '    var lo = kept("tvhome.people.order"), lst = kept("tvhome.people.list");\n'
     '    if (!(lst && lst.pending) && window.CouchFarm && CouchFarm.unnamed(list)) lst = { people: CouchFarm.names(list), pending: true };\n'),
    # two titles: the countdown and the hours stand beside them
    ("return KW_ON ? (data.showsBy[who] || []).slice(0, KEEP_MAX) : [];", "return KW_ON ? (data.showsBy[who] || []).slice(0, window.CouchFarm && CouchFarm.on() ? 2 : KEEP_MAX) : [];"),
    # hide the rows after 15 minutes
    ("var IDLE_PHOTO_STEPS = [0, 5, 10, 15, 30, 60];", "var IDLE_PHOTO_STEPS = [0, 5, 10, 15, 30, 60, 300, 900, 1800];"),
    ('value: IDLE_PHOTO_SECONDS ? t("n_secs", { n: IDLE_PHOTO_SECONDS }) : t("off")',
     'value: IDLE_PHOTO_SECONDS >= 300 ? IDLE_PHOTO_SECONDS / 60 + " min" : IDLE_PHOTO_SECONDS ? t("n_secs", { n: IDLE_PHOTO_SECONDS }) : t("off")'),
    # an app order for each person, kept on this TV
    ('  function persistOrder() {\n    var o = data.order;',
     '  // the farm: each person has an app order of their own, on this TV only (the bridge keeps one per TV)\n'
     '  function ownOrders() { return !!(window.CouchFarm && CouchFarm.on() && !NOBODY); }\n'
     '  function orderOf(id) {\n'
     '    var lo = kept(CouchFarm.orderKey(id));\n'
     '    return lo && lo.packages ? { saved: true, line: lo.line, packages: lo.packages.slice() } : CouchFarm.firstOrder();\n'
     '  }\n'
     '  function takeOwnOrder() { if (!ownOrders()) return false; data.order = orderOf(who); return true; }\n'
     '  function persistOrder() {\n    var o = data.order;\n'
     '    if (ownOrders()) { keep(CouchFarm.orderKey(who), { line: o.line, packages: o.packages }); save(); return; }'),
    ('  function bridgeOrder(j) {\n', '  function bridgeOrder(j) {\n    if (takeOwnOrder()) return;\n'),
    ('        if (!data.bridge) {   // no bridge: the order this TV keeps itself\n',
     '        if (!takeOwnOrder() && !data.bridge) {   // no bridge: the order this TV keeps itself\n'),
    ('    if (OFFLINE) {   // no bridge: an order made with this TV\'s remote wins\n',
     '    if (!takeOwnOrder() && OFFLINE) {   // no bridge: an order made with this TV\'s remote wins\n'),
    ('    if (!NOBODY) api("POST", "/api/who", { who: who }).catch(function () {});\n    renderShelf();\n',
     '    if (!NOBODY) api("POST", "/api/who", { who: who }).catch(function () {});\n    if (takeOwnOrder()) render(); else renderShelf();\n'),
    ('        try { localStorage.setItem("tvhome.who", who); } catch (e) {}\n        renderShelf();\n        kidSync();\n      } catch (e) { console.error(e); }',
     '        try { localStorage.setItem("tvhome.who", who); } catch (e) {}\n        if (takeOwnOrder()) render(); else renderShelf();\n        kidSync();\n      } catch (e) { console.error(e); }'),
    # no wave in the dock around a focus that is not drawn yet
    ('    if (!DOCK_MAC || !NIGHT || root.classList.contains("expanded")) return;\n    var fe =',
     '    if (!DOCK_MAC || !NIGHT || root.classList.contains("expanded")) return;\n'
     '    if (window.CouchFarm && root.classList.contains("cd") && !root.classList.contains("cd-keys")) { CouchFarm.keys = magnify; return; }\n    var fe ='),
    # the countdown reads the same calendar link as the Agenda (Home settings, Designs, At home)
    ('  function calWindow() {',
     '  if (window.CouchFarm && AH) CouchFarm.attach({\n'
     '    link: function () { return (AH.store.get().cal || {}).url || ""; },\n'
     '    fetch: calFetch,\n'
     '    setLink: function (u) { u = CouchAtHome.calUrl(u); if (u) AH.store.edit(function (x) { x.cal = { url: u }; }); },\n'
     '    changed: function (key) { if (typeof CouchDesign !== "undefined" && CouchDesign.dataChanged) CouchDesign.dataChanged("farm", key); if (zone === "settings") renderSettings(); },\n'
     '    quiet: function (ms) { return Date.now() - lastKeyAt > ms && ["grid", "shelf", "people", "quick", "np"].indexOf(zone) >= 0; }\n'
     '  });\n'
     '  function calWindow() {'),
    ('  function calRefresh(force) {\n    if (!AH) return;\n', '  function calRefresh(force) {\n    if (!AH) return;\n    if (force && window.CouchFarm) CouchFarm.calendar(true);\n'),
    ('      sub: r.cal ? (CAL.err || (CAL.events ?', '      sub: r.cal ? ((window.CouchFarm && CouchFarm.status()) || CAL.err || (CAL.events ?'),
])

patch(os.path.join(web, "athome.js"), [
    ("  function parseIcs(text, from, to, max) {", "  // tvOnly (the farm): only events with #tv in their description\n  function parseIcs(text, from, to, max, tvOnly) {"),
    ('      if (p.name === "SUMMARY") cur.title = line(unesc(p.value), 120);',
     '      if (p.name === "SUMMARY") cur.title = line(unesc(p.value), 120);\n'
     '      else if (p.name === "DESCRIPTION") cur.tv = /#(?:\\s|&nbsp;)*tv(?![a-z0-9])/i.test(unesc(p.value));'),
    ('    evs.forEach(function (e) {\n      if (!e.start || isNaN(e.start.ms)) return;',
     '    evs.forEach(function (e) {\n      if (!e.start || isNaN(e.start.ms) || (tvOnly && !e.tv)) return;'),
])

patch(os.path.join(web, "widgets.js"), [
    ("    var n = daysTo(month, day, yr);\n    // no name: Christmas",
     '    // the farm: the next plan with #tv in the calendar\n'
     '    var plan = window.CouchFarm && CouchFarm.plan(now().getTime());\n'
     '    if (plan && plan.none) q = { label: "No #tv plan yet" };\n'
     '    else if (plan) { month = plan.month; day = plan.day; yr = plan.year; rd = null; q = { label: plan.label, unit: q.unit, icon: q.icon }; }\n'
     "    var n = plan && plan.going ? 0 : daysTo(month, day, yr);\n    // no name: Christmas"),
    ("    // the unit under the number: its words picked",
     "    // the farm's card: the number large on the left, the plan's name beside it\n"
     "    if (window.CouchFarm && CouchFarm.on() && b.h < 200) {\n"
     "      if (plan && plan.none) { add(root, [fitWords(root, label, b.w - 48, 25, 2, 700, \"color:var(--sub)\")]); return; }\n"
     "      var here = n === 0, under = here ? (plan && plan.going ? \"Happening now\" : \"It's today!\") : gone ? \"It has been and gone\" : n === 1 ? \"sleep\" : \"sleeps\";\n"
     "      var side = E(\"div\", \"\", \"flex:1;min-width:0;text-align:left\", [E(\"div\", \"\", \"font-size:24px;line-height:28px;font-weight:700;max-height:84px;overflow:hidden\", [label]), here || gone ? E(\"div\", \"cw-t23\", \"color:var(--sub);margin-top:4px\", [under]) : null]);\n"
     "      add(root, E(\"div\", \"cw-row\", \"height:100%;align-items:center\", [here || gone ? null : E(\"div\", \"\", \"flex:none;text-align:center;margin-right:16px\", [E(\"div\", \"cw-big\", \"line-height:1;font-size:\" + (n > 999 ? 48 : 64) + \"px\", [String(n)]), E(\"div\", \"cw-t23\", \"color:var(--sub);margin-top:4px\", [under])]), side]));\n"
     "      return;\n"
     "    }\n"
     "    // the unit under the number: its words picked"),
    # hours already past drop off between two readings
    ("out.hourly = w.hourly.slice(0, 8)", "out.hourly = (window.CouchFarm ? CouchFarm.hours(w.hourly, now().getTime()) : w.hourly).slice(0, 8)"),
    ('  function hourLabel(d, i) { if (i === 0) return "Now"; var h = d.getHours();',
     '  function hourLabel(d, i) { if (i === 0) return "Now"; var h = d.getHours(); if (window.CouchFarm && CouchFarm.on()) return (h < 10 ? "0" : "") + h + ":00";'),
])

patch(os.path.join(web, "design.js"), [
    # with no order of its own the design leaves the dock as the person arranged it, the PS5 tile included
    ("      var apps = out.filter(function (it) { return !free(it) && !pin(it); });",
     "      if (!order.length && window.CouchFarm && CouchFarm.on()) return out.filter(function (it) { return !free(it); }).slice(0, max || 10).concat(out.filter(free));\n"
     "      var apps = out.filter(function (it) { return !free(it) && !pin(it); });"),
    # the world clock and the hours move on too: only a design with a plain clock was drawn again each minute
    ('return obj(o).type === "clock"; });\n    if (clocks', 'return obj(o).type === "clock" || (obj(o).type === "widget" && ["worldclock", "hourly", "countdown"].indexOf(obj(o).kind) >= 0); });\n    if (clocks'),
    # the first press shows where the remote is: the Mac dock's wave may start then (app.js magnify)
    ('    if (!ON || ROOT.classList.contains("cd-keys")) return;\n    ROOT.classList.add("cd-keys");',
     '    if (!ON || ROOT.classList.contains("cd-keys")) return;\n    ROOT.classList.add("cd-keys");\n    if (window.CouchFarm && CouchFarm.keys) CouchFarm.keys();'),
])

patch(os.path.join(root, "samsung", "app", "boot.html"), [
    # settings kept from last time: a computer that is off costs less than a second, not four
    ("    x.timeout = 4000;", '    var known = false;\n    try { known = !!localStorage.getItem("couch.configjs") || !!localStorage.getItem("couch.farm.booted"); } catch (e) {}\n'
     '    store("couch.farm.booted", "1");\n    x.timeout = known ? 900 : 4000;'),
])
patch(os.path.join(root, "samsung", "app", "tizen-policy.js"), [
    # opened with the computer off: the farm may still ask whether it is on again (farm.js lookForComputer)
    ('[api ? decodeURIComponent(api[1]) : "", S.log]', '[api ? decodeURIComponent(api[1]) : "", S.bridge, S.log]'),
])
print("the farm layer is in")
