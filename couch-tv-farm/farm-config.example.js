// This household's home: people, place, look and design. Copy to farm-config.js and fill in.
// It goes over the settings Couch TV has (config.js), so the home looks the same with the computer
// on or off. Never put a calendar link or a key in here.
(function (root) {
  "use strict";
  var F = root.COUCH_FARM = {
    // the dock, left to right, until a person moves something (HDMI 2 is the console)
    apps: ["com.netflix.ninja", "com.wbd.stream", "com.amazon.amazonvideo.livingroom", "com.google.android.youtube.tv", "com.spotify.tv.android", "input:HDMI_2"],
    people: [{ id: "person1", name: "Person 1" }, { id: "person2", name: "Person 2" }],
    weather: { lat: 52.37, lon: 4.89, place: "Home", timezone: "Europe/Amsterdam" }
  };
  // the countdown before a calendar link is typed in
  var FIRST = { label: "Our next trip", day: 1, month: 1, year: 2028, unit: "sleeps" };

  var C = root.COUCH_CONFIG = root.COUCH_CONFIG || {}, scenes = [], ids = [];
  ["winter", "lente", "zomer", "herfst"].forEach(function (s) {
    ["ochtend", "middag", "avond", "nacht"].forEach(function (p) {
      ids.push(s + p);
      scenes.push({ id: s + p, cutout: true, clock: { x: "centre", y: 0.195, size: 0.38, font: "antonio" }, date: "above", text: "light" });
    });
  });
  // a computer still on its first settings has no names and Sydney's weather
  var names = (C.people || []).map(function (p) { return p && p.name; }).join();
  if (!names || /^Person 1(,|$)/.test(names)) C.people = F.people;
  if (!C.weather || C.weather.lat == null || Math.abs(C.weather.lat + 33.8688) < 0.001) C.weather = F.weather;

  var home = { look: "night", language: "en", clock: "24h", dock: "mac", dock_size: 10, glass: "on", nav_sound: "soft",
    keep_watching: true, idle_photo_seconds: 900, sun_sync: true, ambient_weather: true, scenes: ids, my_scenes: scenes, scene_seconds: 60,
    inputs: [{ port: 2, label: "PS5", icon: "ps5", image: "app-icons/ps5x.svg" }] };
  C.home = C.home || {};
  Object.keys(home).forEach(function (k) { C.home[k] = home[k]; });

  // no round buttons at the top right (the sleep timer): Home settings can bring them back
  (C.tvs || []).forEach(function (t) { t.quick = []; });

  function card(id, kind, x, y, w, h, opts) {
    return { id: id, type: "widget", kind: kind, on_home: true, x: x, y: y, w: w, h: h, size: "wtile", opts: opts, style: { panel: "glass" }, layer: "front" };
  }
  C.design = { v: 1, owner_config: true, home: {}, apps: {},
    elements: { dock: { scale: 0.82, y: 14 }, keep_watching: { y: -34 }, clock: { at: "scene" } },
    objects: [
      card("cd", "countdown", 1180, 652, 300, 145, FIRST),
      card("hr", "hourly", 1496, 652, 344, 145, {}),
      card("bn", "worldclock", 1560, 190, 280, 120, { cities: ["Australia/Brisbane"], fmt: "24h" })
    ] };
})(window);
