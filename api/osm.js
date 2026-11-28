// OpenStreetMap（Overpass API）から周辺の飲食店を取得する中継
// 公開サーバーはよく混むので、複数のサーバーに同時に問い合わせて一番早い結果を使う
const MIRRORS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const KEEP = /^(name|name:ja|amenity|cuisine|brand|brand:ja|opening_hours|website|contact:website|addr:.*)$/;

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  const lat = parseFloat(req.query.lat);
  const lng = parseFloat(req.query.lng);
  const r = Math.min(3000, Math.max(100, parseInt(req.query.r, 10) || 1000));
  if (!isFinite(lat) || !isFinite(lng)) {
    res.status(200).send(JSON.stringify({ error: "位置が正しくありません" }));
    return;
  }

  const q = `[out:json][timeout:25];nwr["amenity"~"^(restaurant|cafe|fast_food|bar|pub|food_court|ice_cream|izakaya)$"](around:${r},${lat},${lng});out center tags;`;
  const controllers = [];
  const errs = [];

  const ask = async (mirror) => {
    const ctl = new AbortController();
    controllers.push(ctl);
    const timer = setTimeout(() => ctl.abort(), 30000);
    try {
      const resp = await fetch(mirror, {
        method: "POST",
        body: "data=" + encodeURIComponent(q),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "imameshi/1.0 (personal app)" },
        signal: ctl.signal,
      });
      if (!resp.ok) throw new Error(String(resp.status));
      const json = await resp.json();
      if (!Array.isArray(json.elements)) throw new Error("bad json");
      return json.elements;
    } catch (e) {
      errs.push(mirror.split("/")[2] + ":" + (e.name === "AbortError" ? "timeout" : e.message));
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const raw = await Promise.any(MIRRORS.map(ask));
    controllers.forEach((c) => c.abort()); // 残りの問い合わせは止める
    const elements = raw.map((e) => {
      const tags = {};
      for (const [k, v] of Object.entries(e.tags || {})) if (KEEP.test(k)) tags[k] = v;
      return { id: e.type + e.id, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags };
    });
    res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
    res.status(200).send(JSON.stringify({ elements }));
  } catch (e) {
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(JSON.stringify({
      error: "OpenStreetMapのサーバーが混み合っています。少し待ってから↻を押してください。",
      detail: errs,
    }));
  }
};
