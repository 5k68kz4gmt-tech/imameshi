// OpenStreetMap（Overpass API）から周辺の飲食店を取得する中継
// 混雑で落ちることがあるので、複数のサーバーを順に試す
const MIRRORS = [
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

  const errs = [];
  for (const mirror of MIRRORS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 11000);
    try {
      const resp = await fetch(mirror, {
        method: "POST",
        body: "data=" + encodeURIComponent(q),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "imameshi/1.0 (personal app)" },
        signal: ctl.signal,
      });
      if (!resp.ok) { errs.push(mirror.split("/")[2] + ":" + resp.status); continue; }
      const json = await resp.json();
      const elements = (json.elements || []).map((e) => {
        const tags = {};
        for (const [k, v] of Object.entries(e.tags || {})) if (KEEP.test(k)) tags[k] = v;
        return { id: e.type + e.id, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon, tags };
      });
      res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
      res.status(200).send(JSON.stringify({ elements }));
      return;
    } catch (e) {
      errs.push(mirror.split("/")[2] + ":" + (e.name || e.message)); // 次のサーバーを試す
    } finally {
      clearTimeout(timer);
    }
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(JSON.stringify({ error: "OpenStreetMapのサーバーが混み合っています。少し待ってから↻を押してください。", detail: errs }));
};
