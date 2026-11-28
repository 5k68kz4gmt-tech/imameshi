"use strict";
/* ========== 地図（Googleマップ / OpenStreetMap）と Google の店データ ========== */
// Google の APIキーが設定されていれば Googleマップ＋Google の店データを使い、
// なければ今までどおり OpenStreetMap の地図を使う。
// どちらの地図も同じ形（setView / getCenter / getZoom / distance / on / setMarkers / setMe）で扱えるようにしている。

const GOOGLE_DAILY_LIMIT = 30; // 1日に Google の店検索をする最大回数（無料枠 月1,000回を超えないため）
const DEFAULT_CENTER = [36.6953, 137.2113];

function haversine(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ---- OpenStreetMap の地図（Leaflet） ---- */
function createLeafletMap() {
  const m = L.map("map", { zoomControl: false, attributionControl: true }).setView(DEFAULT_CENTER, 15);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "© OpenStreetMap contributors",
  }).addTo(m);
  const layer = L.layerGroup().addTo(m);
  let me = null;
  return {
    kind: "osm",
    setView: (ll, z) => m.setView(ll, z),
    getCenter: () => { const c = m.getCenter(); return { lat: c.lat, lng: c.lng }; },
    getZoom: () => m.getZoom(),
    distance: haversine,
    on: (ev, fn) => m.on(ev, fn),
    setMarkers(items) {
      layer.clearLayers();
      for (const it of items) {
        const mk = L.marker([it.lat, it.lng], {
          icon: L.divIcon({ className: "pin-wrap", html: it.html, iconSize: [34, 43], iconAnchor: [17, 43] }),
          zIndexOffset: it.z, title: it.title,
        });
        mk.on("click", it.onClick);
        layer.addLayer(mk);
      }
    },
    setMe(lat, lng) {
      if (me) me.setLatLng([lat, lng]);
      else me = L.marker([lat, lng], {
        icon: L.divIcon({ className: "pin-wrap", html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
        interactive: false, zIndexOffset: 2000,
      }).addTo(m);
    },
  };
}

/* ---- Googleマップ ---- */
function loadGoogleMaps(key) {
  return new Promise((resolve, reject) => {
    if (window.google && google.maps && google.maps.importLibrary) { resolve(); return; }
    const timer = setTimeout(() => reject(new Error("Googleマップの読み込みがタイムアウトしました")), 15000);
    window.__gmapsReady = () => { clearTimeout(timer); resolve(); };
    window.gm_authFailure = () => {
      showMessage("GoogleのAPIキーが使えませんでした。設定画面でキーを確認してください（このアドレス以外では使えないよう制限しています）。");
    };
    const s = document.createElement("script");
    s.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(key) +
      "&v=weekly&language=ja&region=JP&loading=async&callback=__gmapsReady";
    s.async = true;
    s.onerror = () => { clearTimeout(timer); reject(new Error("Googleマップを読み込めませんでした")); };
    document.head.appendChild(s);
  });
}

async function createGoogleMap(key) {
  await loadGoogleMaps(key);
  const { Map } = await google.maps.importLibrary("maps");
  const { AdvancedMarkerElement } = await google.maps.importLibrary("marker");
  const el = document.getElementById("map");
  const m = new Map(el, {
    center: { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] }, zoom: 15,
    mapId: "DEMO_MAP_ID", disableDefaultUI: true, clickableIcons: false, gestureHandling: "greedy",
  });
  let markers = [];
  let me = null;
  const toEl = (html) => { const d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild; };
  return {
    kind: "google",
    setView: (ll, z) => { m.setCenter({ lat: ll[0], lng: ll[1] }); if (z) m.setZoom(z); },
    getCenter: () => { const c = m.getCenter(); return c ? { lat: c.lat(), lng: c.lng() } : { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] }; },
    getZoom: () => m.getZoom() || 15,
    distance: haversine,
    on(ev, fn) { m.addListener(ev === "moveend" ? "idle" : ev, fn); },
    setMarkers(items) {
      markers.forEach((mk) => (mk.map = null));
      markers = items.map((it) => {
        const mk = new AdvancedMarkerElement({ map: m, position: { lat: it.lat, lng: it.lng }, content: toEl(it.html), title: it.title, zIndex: it.z });
        mk.addListener("click", it.onClick);
        return mk;
      });
    },
    setMe(lat, lng) {
      if (me) me.position = { lat, lng };
      else me = new AdvancedMarkerElement({ map: m, position: { lat, lng }, content: toEl('<div class="me"></div>'), zIndex: 2000 });
    },
  };
}

async function createMap() {
  if (store.gkey) {
    try {
      const m = await createGoogleMap(store.gkey);
      document.body.classList.add("gmap");
      return m;
    } catch (e) {
      showMessage(e.message + "。OpenStreetMapの地図で表示します。");
    }
  }
  return createLeafletMap();
}

/* ---- Google の店データ（Places API: Nearby Search） ---- */
function googleUsage() {
  const today = new Date().toLocaleDateString("ja-JP");
  let u;
  try { u = JSON.parse(localStorage.getItem("g_usage") || "{}"); } catch { u = {}; }
  if (u.date !== today) u = { date: today, count: 0 };
  return u;
}
function countGoogleUse() {
  const u = googleUsage();
  u.count += 1;
  localStorage.setItem("g_usage", JSON.stringify(u));
}

function googleGenre(type) {
  const t = type || "";
  const has = (...ks) => ks.some((k) => t.includes(k));
  if (has("ramen")) return "G013";
  if (has("izakaya", "yakitori")) return "G001";
  if (has("yakiniku", "barbecue")) return "G008";
  if (has("korean")) return "G017";
  if (has("okonomiyaki", "takoyaki", "monjayaki")) return "G016";
  if (has("chinese", "dumpling", "dim_sum")) return "G007";
  if (has("italian", "french", "pizza", "pasta", "spanish")) return "G006";
  if (has("indian", "thai", "vietnamese", "asian", "indonesian", "curry", "nepal")) return "G009";
  if (has("sushi", "japanese", "udon", "soba", "noodle", "tonkatsu", "tempura", "donburi", "unagi", "kaiseki", "shabu", "sukiyaki")) return "G004";
  if (has("fast_food", "hamburger", "sandwich")) return "G900";
  if (has("cafe", "coffee", "bakery", "dessert", "cake", "ice_cream", "tea", "confectionery", "donut")) return "G014";
  if (has("bar", "pub", "wine")) return "G012";
  if (has("steak", "american", "western", "family", "diner", "brunch")) return "G005";
  if (has("mexican", "turkish", "brazilian", "greek", "mediterranean", "middle_eastern", "spanish")) return "G010";
  return "G015";
}

/** Google の営業時間（periods）→ このアプリの営業時間の形 */
function googleSchedule(oh) {
  const sch = { byDay: {}, explicit: new Set(), closed: new Set(), is24: false };
  const periods = oh && oh.periods;
  if (!periods || !periods.length) return sch;
  if (periods.length === 1 && periods[0].open && !periods[0].close) { sch.is24 = true; return sch; }
  for (let d = 0; d < 7; d++) { sch.byDay[d] = []; sch.explicit.add(d); } // 書かれていない曜日は定休日
  for (const p of periods) {
    if (!p.open || !p.close) continue;
    const day = (p.open.day + 6) % 7; // Google は 0=日曜、このアプリは 0=月曜
    const start = p.open.hour * 60 + (p.open.minute || 0);
    let end = ((p.close.day - p.open.day + 7) % 7) * 1440 + p.close.hour * 60 + (p.close.minute || 0);
    if (end <= start) end += 7 * 1440;
    sch.byDay[day].push([start, end]);
  }
  return sch;
}

async function searchGoogle(center, now) {
  if (!store.gkey || !window.google || !google.maps) return { list: [], note: "" };
  if (googleUsage().count >= GOOGLE_DAILY_LIMIT) {
    return { list: [], note: `今日のGoogle検索は上限（${GOOGLE_DAILY_LIMIT}回）に達したので、Googleの店は明日また表示します。` };
  }
  const { Place, SearchNearbyRankPreference } = await google.maps.importLibrary("places");
  countGoogleUse();
  const radius = Math.min(OSM_RANGE_METERS[store.range] || 1000, 3000);
  const { places } = await Place.searchNearby({
    fields: ["id", "displayName", "location", "primaryType", "primaryTypeDisplayName", "regularOpeningHours",
      "businessStatus", "formattedAddress", "websiteURI", "googleMapsURI"],
    locationRestriction: { center: { lat: center.lat, lng: center.lng }, radius },
    includedTypes: ["restaurant", "cafe", "bar", "fast_food_restaurant", "bakery", "meal_takeaway"],
    maxResultCount: 20,
    rankPreference: SearchNearbyRankPreference.DISTANCE,
    language: "ja",
    region: "jp",
  });
  const overrides = store.overrides;
  const list = (places || []).filter((p) => p.businessStatus !== "CLOSED_PERMANENTLY" && p.location).map((p) => {
    const id = "g-" + p.id;
    const name = p.displayName || "";
    const genre = googleGenre(p.primaryType);
    const schedule = googleSchedule(p.regularOpeningHours);
    const typeLabel = p.primaryTypeDisplayName || "";
    const clean = cleanName(name);
    const knownChain = CHAINS.find((c) => clean.includes(c));
    let storeType = "independent", storeReason = "チェーンの特徴がないため個人店と推定";
    if (overrides[id]) { storeType = overrides[id]; storeReason = "手動で設定"; }
    else if (knownChain) { storeType = "chain"; storeReason = `チェーン「${knownChain}」`; }
    else if (branchName(clean)) { storeType = "chain"; storeReason = `支店名「${branchName(clean)}」があります（推定）`; }
    const hoursText = (p.regularOpeningHours && p.regularOpeningHours.weekdayDescriptions || []).join("\n");
    return {
      id, name, lat: p.location.lat(), lng: p.location.lng(), genre,
      catchCopy: typeLabel, budget: "", openText: hoursText, closeText: "",
      address: (p.formattedAddress || "").replace(/^日本、(〒\d{3}-\d{4} )?/, ""), access: "",
      url: p.googleMapsURI || p.websiteURI || "", photo: "",
      storeType, storeReason,
      tags: foodTags({ name, catch: typeLabel, genre: {}, sub_genre: {} }, genre),
      schedule,
      status: p.businessStatus === "CLOSED_TEMPORARILY" ? { state: "closed" } : openStatus(schedule, now),
      source: "Google",
    };
  });
  return { list, note: "" };
}
