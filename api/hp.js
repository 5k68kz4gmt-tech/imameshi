// ホットペッパー グルメサーチAPIの中継（ブラウザから直接呼べないため）
const ALLOWED = ["key", "lat", "lng", "range", "start", "count"];

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  const url = new URL("https://webservice.recruit.co.jp/hotpepper/gourmet/v1/");
  for (const k of ALLOWED) {
    const v = req.query[k];
    if (typeof v === "string" && v.length < 100) url.searchParams.set(k, v);
  }
  url.searchParams.set("format", "json");

  try {
    const r = await fetch(url);
    const text = await r.text();
    if (text.trim().startsWith("<")) {
      // エラー時はXMLが返ることがあるので、メッセージだけ取り出してJSONで返す
      const m = text.match(/<message>([\s\S]*?)<\/message>/);
      res.status(200).send(JSON.stringify({ results: { error: [{ message: m ? m[1] : "不明なエラー" }] } }));
      return;
    }
    res.status(200).send(text);
  } catch (e) {
    res.status(200).send(JSON.stringify({ results: { error: [{ message: "ホットペッパーに接続できませんでした" }] } }));
  }
}
