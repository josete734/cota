const museum = "https://collectionapi.metmuseum.org/public/collection/v1/";
const commons = "https://commons.wikimedia.org/w/api.php?";
const licenseUrl = "https://creativecommons.org/publicdomain/zero/1.0/";
const clean = (v) =>
  String(v || "")
    .replace(/<[^>]*>/g, "")
    .slice(0, 220);
const valid = (url, hosts) => {
  try {
    return new URL(url).protocol === "https:" && hosts.includes(new URL(url).host);
  } catch {
    return false;
  }
};
async function get(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": "CotaStudio/0.7 (https://github.com/josete734/cota)" },
    redirect: "manual",
    signal: AbortSignal.timeout(14000),
  });
  if (!r.ok) throw Error("Catalog request failed");
  return r;
}
async function wiki(ids) {
  if (!ids.length) return [];
  const query = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    pageids: ids.join("|"),
    prop: "imageinfo",
    iiprop: "url|extmetadata|size|mime|sha1",
    iiurlwidth: "330",
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|License|Restrictions|Credit",
  });
  const data = await (await get(commons + query)).json();
  return data.query.pages.flatMap((p) => {
    const i = p.imageinfo?.[0],
      t = i?.extmetadata;
    if (
      !ids.includes(p.pageid) ||
      p.ns !== 6 ||
      !i?.sha1 ||
      t?.License?.value !== "cc0" ||
      t.LicenseShortName?.value !== "CC0" ||
      !t.LicenseUrl?.value?.replace("http://", "https://").startsWith(licenseUrl) ||
      t.Restrictions?.value?.trim() ||
      /inaturalist|unsplash|pexels[.]com/i.test(`${p.title} ${t.Credit?.value}`) ||
      i.size > 33554432 ||
      i.width * i.height > 36000000 ||
      !["image/jpeg", "image/png", "image/webp"].includes(i.mime) ||
      !valid(i.url, ["upload.wikimedia.org"]) ||
      !valid(i.thumburl, ["upload.wikimedia.org", "thumb.wikimedia.org"])
    )
      return [];
    return [
      {
        id: p.pageid,
        provider: "commons",
        license: "CC0-1.0",
        licenseUrl,
        title: clean(p.title.slice(5)),
        author: clean(t.Artist?.value),
        revision: i.sha1,
        source: `https://commons.wikimedia.org/?curid=${p.pageid}`,
        url: i.url,
        thumbnail: i.thumburl,
      },
    ];
  });
}
async function met(id) {
  const o = await (await get(`${museum}objects/${id}`)).json();
  if (o.objectID !== id || o.isPublicDomain !== true || !valid(o.primaryImage, ["images.metmuseum.org"]))
    return [];
  return [
    {
      id,
      provider: "met",
      license: "CC0-1.0",
      licenseUrl,
      title: clean(o.title),
      author: clean(o.artistDisplayName) || "The Metropolitan Museum of Art",
      revision: o.primaryImage,
      source: `https://www.metmuseum.org/art/collection/search/${id}`,
      url: o.primaryImage,
      thumbnail: valid(o.primaryImageSmall, ["images.metmuseum.org"]) ? o.primaryImageSmall : o.primaryImage,
    },
  ];
}
export async function catalog(q) {
  const provider = q.get("provider"),
    id = Number(q.get("id")),
    term = q.get("term")?.trim(),
    page = Number(q.get("page"));
  const reject = () => Response.json({ error: "Could not verify the image source." }, { status: 400 });
  if (!["commons", "met"].includes(provider)) return reject();
  if (id > 0 && Number.isSafeInteger(id)) {
    const [item] = provider === "commons" ? await wiki([id]) : await met(id);
    if (!item) return reject();
    const thumb = q.has("thumb");
    if (!thumb && !q.has("revision")) return Response.json(item);
    if (!thumb && item.revision !== q.get("revision")) return reject();
    const result = await get(thumb ? item.thumbnail : item.url);
    const mime = result.headers.get("Content-Type")?.split(";")[0];
    const size = Number(result.headers.get("Content-Length"));
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(mime) ||
      !size ||
      size > (thumb ? 8000000 : 33554432)
    )
      return reject();
    return new Response(result.body, { headers: { "Content-Type": mime } });
  }
  if (!term || term.length > 80 || !Number.isInteger(page) || page < 1 || page > 20) return reject();
  if (provider === "met") {
    const data = await (
      await get(
        museum.replace("/v1/", "/v1.1/") +
          "search?" +
          new URLSearchParams({
            q: term,
            hasImages: "true",
            isPublicDomain: "true",
            limit: "8",
            offset: String((page - 1) * 8),
          }),
      )
    ).json();
    const results = await Promise.all(
      (data.objectIDs || []).filter(Number.isSafeInteger).slice(0, 8).map(met),
    );
    return Response.json({ items: results.flat(), more: data.total > page * 8 });
  }
  const hits = await (
    await get(
      "https://api.openverse.org/v1/images/?" +
        new URLSearchParams({
          q: term,
          license: "cc0",
          source: "wikimedia",
          page: String(page),
          page_size: "16",
          mature: "false",
        }),
    )
  ).json();
  const ids = hits.results
    .filter((r) => r.license === "cc0" && valid(r.foreign_landing_url, ["commons.wikimedia.org"]))
    .map((r) => Number(new URL(r.foreign_landing_url).searchParams.get("curid")))
    .filter((id) => id > 0 && Number.isSafeInteger(id));
  return Response.json({ items: await wiki(ids), more: hits.page_count > page });
}
