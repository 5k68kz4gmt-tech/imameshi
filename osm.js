"use strict";
/* ========== OpenStreetMap の飲食店を取得して、ホットペッパーの結果と合わせる ========== */
// ホットペッパーに載っていない大手チェーンや個人店を補う。
// index.html の関数（parseHours, openStatus, foodTags, CHAINS, baseName, branchName, store, fetchJSON など）を使う。

const OSM_RANGE_METERS = { 1: 300, 2: 500, 3: 1000, 4: 2000, 5: 3000 };
const OSM_DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/* ---- 取得 ---- */
async function searchOSM(lat, lng, range) {
  const params = new URLSearchParams({ lat: lat.toFixed(3), lng: lng.toFixed(3), r: OSM_RANGE_METERS[range] || 1000 });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch("api/osm?" + params.toString(), { signal: ctl.signal });
    if (!r.ok) throw new Error("中継サーバーの応答がありません（" + r.status + "）");
    const data = await r.json();
    if (data.error) throw new Error(data.error);
    return data.elements || [];
  } catch (e) {
    if (e.name === "AbortError") throw new Error("時間がかかりすぎたため中止しました");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/* ---- 業種 ---- */
function osmGenre(t) {
  const list = (t.cuisine || "").toLowerCase().split(/[;,]/).map((s) => s.trim());
  const has = (...ks) => ks.some((k) => list.includes(k));
  if (has("ramen")) return "G013";
  if (has("okonomiyaki", "takoyaki", "monjayaki")) return "G016";
  if (has("yakiniku", "barbecue", "bbq", "korean_barbecue")) return "G008";
  if (has("korean")) return "G017";
  if (has("chinese", "gyoza", "dim_sum", "taiwanese")) return "G007";
  if (has("italian", "french", "pizza", "pasta", "spanish")) return "G006";
  if (has("indian", "curry", "thai", "vietnamese", "asian", "nepalese", "indonesian")) return "G009";
  if (t.amenity === "izakaya" || has("izakaya", "yakitori")) return "G001";
  if (t.amenity === "fast_food" && !has("sushi", "udon", "soba")) return "G900";
  if (has("sushi", "japanese", "udon", "soba", "noodle", "donburi", "beef_bowl", "tempura", "tonkatsu", "unagi", "teishoku", "kaiseki")) return "G004";
  if (["cafe", "ice_cream"].includes(t.amenity) || has("coffee_shop", "cake", "dessert", "crepe", "pancake", "donut", "tea", "ice_cream")) return "G014";
  if (["bar", "pub"].includes(t.amenity)) return "G012";
  if (has("steak_house", "western", "american", "burger", "hamburger", "european", "family_restaurant")) return "G005";
  if (has("international", "mexican", "turkish", "brazilian", "greek")) return "G010";
  return "G015";
}

const OSM_CUISINE_TAG = {
  ramen: "ramen", sushi: "sushi", yakiniku: "yakiniku", steak_house: "yakiniku", yakitori: "yakitori",
  curry: "curry", japanese_curry: "curry", udon: "udon", soba: "udon", donburi: "don", beef_bowl: "don",
  teishoku: "don", burger: "burger", hamburger: "burger", pizza: "pizza", pasta: "pasta", seafood: "seafood",
  gyoza: "gyoza", okonomiyaki: "konamon", takoyaki: "konamon", cake: "sweets", dessert: "sweets",
  ice_cream: "sweets", crepe: "sweets", donut: "sweets", coffee_shop: "coffee",
};

/* ---- 営業時間（OpenStreetMapの書式: "Mo-Fr 11:00-22:00; Sa,Su 10:00-23:00" など） ---- */
function osmDays(text) {
  const days = new Set();
  for (const part of text.split(",")) {
    const m = part.trim().match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
    if (!m) continue; // PH（祝日）などは無視
    const a = OSM_DAYS.indexOf(m[1]);
    const b = m[2] ? OSM_DAYS.indexOf(m[2]) : a;
    for (let d = a; ; d = (d + 1) % 7) { days.add(d); if (d === b) break; }
  }
  return [...days];
}

function parseOSMHours(oh) {
  const sch = { byDay: {}, explicit: new Set(), closed: new Set(), is24: false };
  if (!oh) return sch;
  const text = oh.trim();
  if (text === "24/7") { sch.is24 = true; return sch; }
  for (let rule of text.split(";")) {
    rule = rule.trim();
    if (!rule || /^(PH|SH)\b/.test(rule)) continue;
    const m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?\s*,?\s*)+)\s+(.*)$/);
    const days = m ? osmDays(m[1].replace(/\s+/g, "")) : [0, 1, 2, 3, 4, 5, 6];
    const rest = m ? m[2] : rule;
    if (!days.length) continue;
    if (/^(off|closed)$/i.test(rest.trim())) {
      days.forEach((d) => { sch.byDay[d] = []; sch.explicit.add(d); });
      continue;
    }
    const ranges = [...rest.matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)].map((x) => {
      const start = +x[1] * 60 + +x[2];
      let end = +x[3] * 60 + +x[4];
      if (end <= start) end += 1440;
      return [start, end];
    });
    if (!ranges.length) continue;
    days.forEach((d) => { sch.byDay[d] = ranges.slice(); sch.explicit.add(d); }); // 後の指定で上書き（OSMの決まり）
  }
  return sch;
}

function osmHoursJa(oh) {
  if (!oh) return "";
  if (oh.trim() === "24/7") return "24時間営業";
  const map = { Mo: "月", Tu: "火", We: "水", Th: "木", Fr: "金", Sa: "土", Su: "日", PH: "祝" };
  return oh.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/g, (d) => map[d])
    .replace(/\boff\b|\bclosed\b/g, "休み").replace(/;\s*/g, " ／ ").replace(/-/g, "〜");
}

/* ---- OSMの要素 → 店データ ---- */
function buildOSM(elements, now, overrides) {
  return elements.map((e) => {
    const t = e.tags || {};
    const name = t["name:ja"] || t.name;
    if (!name || !isFinite(e.lat) || !isFinite(e.lng)) return null;
    const id = "osm-" + e.id;
    const genre = osmGenre(t);
    const brand = t["brand:ja"] || t.brand || "";
    const schedule = parseOSMHours(t.opening_hours);
    const tags = foodTags({ name, catch: brand, genre: {}, sub_genre: {} }, genre);
    (t.cuisine || "").toLowerCase().split(/[;,]/).forEach((c) => { const id2 = OSM_CUISINE_TAG[c.trim()]; if (id2) tags.add(id2); });
    if (["bar", "pub"].includes(t.amenity) || t.amenity === "izakaya") tags.add("alcohol");

    const clean = cleanName(name);
    const knownChain = CHAINS.find((c) => clean.includes(c));
    let storeType = "independent", storeReason = "チェーンの特徴がないため個人店と推定";
    if (overrides[id]) { storeType = overrides[id]; storeReason = "手動で設定"; }
    else if (brand) { storeType = "chain"; storeReason = `OpenStreetMapにブランド「${brand}」として登録`; }
    else if (knownChain) { storeType = "chain"; storeReason = `チェーン「${knownChain}」`; }
    else if (branchName(clean)) { storeType = "chain"; storeReason = `支店名「${branchName(clean)}」があります（推定）`; }

    const address = t["addr:full"] || [t["addr:province"], t["addr:city"], t["addr:quarter"] || t["addr:suburb"],
      t["addr:neighbourhood"], t["addr:block_number"], t["addr:housenumber"]].filter(Boolean).join("");

    return {
      id, name, lat: e.lat, lng: e.lng, genre,
      catchCopy: brand && !name.includes(brand) ? brand : "",
      budget: "", openText: osmHoursJa(t.opening_hours), closeText: "",
      address, access: "", url: t.website || t["contact:website"] || "", photo: "",
      storeType, storeReason, tags, schedule, status: openStatus(schedule, now),
      source: "OpenStreetMap",
    };
  }).filter(Boolean);
}

/* ---- 同じ店かどうか（ホットペッパーとOSMの重複を除く） ---- */
function normShopName(n) {
  return baseName(n).normalize("NFKC").toLowerCase().replace(/[\s・･\-ー'’&＆()（）「」]/g, "");
}
function sameShop(a, b) {
  if (map.distance([a.lat, a.lng], [b.lat, b.lng]) > 80) return false;
  const x = normShopName(a.name), y = normShopName(b.name);
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x) || (x.length >= 3 && y.length >= 3 && x.slice(0, 3) === y.slice(0, 3));
}

/* ---- 両方から取って1つにまとめる ---- */
async function searchAll(center) {
  if (!GENRES.G900) GENRES.G900 = { label: "ファストフード", emoji: "🍔", color: "#e0a800" };
  const now = new Date();
  const notes = [];
  const [hp, osm, gg] = await Promise.allSettled([
    store.key ? searchShops(center.lat, center.lng, store.range) : Promise.resolve([]),
    searchOSM(center.lat, center.lng, store.range),
    typeof searchGoogle === "function" ? searchGoogle(center, now) : Promise.resolve({ list: [], note: "" }),
  ]);

  let hpList = [];
  if (hp.status === "fulfilled") hpList = buildRestaurants(hp.value).map((r) => Object.assign(r, { source: "ホットペッパー" }));
  else notes.push(hp.reason.message);

  let osmList = [];
  if (osm.status === "fulfilled") osmList = buildOSM(osm.value, now, store.overrides);
  else notes.push("OpenStreetMapの店は読み込めませんでした（" + osm.reason.message + "）");

  let gList = [];
  if (gg.status === "fulfilled") { gList = gg.value.list; if (gg.value.note) notes.push(gg.value.note); }
  else notes.push("Googleの店は読み込めませんでした（" + (gg.reason && gg.reason.message || "不明なエラー") + "）");

  // ホットペッパー → Google → OpenStreetMap の順にまとめる。
  // 同じ店が見つかったら、営業時間がわからない方に Google の営業時間を補う。
  const merged = hpList.slice();
  for (const g of gList) {
    const same = merged.find((m) => sameShop(m, g));
    if (!same) merged.push(g);
    else if (same.status.state === "unknown" && g.status.state !== "unknown") {
      Object.assign(same, { schedule: g.schedule, status: g.status, openText: same.openText || g.openText });
    }
  }
  for (const o of osmList) {
    const same = merged.find((m) => sameShop(m, o));
    if (!same) merged.push(o);
    else if (same.status.state === "unknown" && o.status.state !== "unknown") {
      Object.assign(same, { schedule: o.schedule, status: o.status, openText: same.openText || o.openText });
    }
  }

  // 周辺に同じ名前の店が複数あればチェーンとみなす（両方のデータをまとめて数える）
  const counts = {};
  merged.forEach((r) => { const b = baseName(r.name); counts[b] = (counts[b] || 0) + 1; });
  merged.forEach((r) => {
    if (r.storeType === "independent" && r.storeReason !== "手動で設定" && counts[baseName(r.name)] >= 2) {
      r.storeType = "chain";
      r.storeReason = "近くに同じ名前の店が複数あります";
    }
  });
  return { list: merged, notes };
}
