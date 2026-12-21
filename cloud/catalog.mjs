const museum = "https://collectionapi.metmuseum.org/public/collection/v1/";
const commons = "https://commons.wikimedia.org/w/api.php?";
const licenseUrl = "https://creativecommons.org/publicdomain/zero/1.0/";
const excluded = /inaturalist|unsplash|pexels[.]com/i;
// Direct Commons results don't have Openverse's mature flag. Check filenames and category tags.
const sensitive =
  /(?:^|[\s_()|:-])(?:nsfw|nude|nudity|naked|sexually explicit|pornography|pornographic|genitalia|sexual intercourse)(?:$|[\s_()|.:-])/i;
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
async function get(url, timeout = 14000) {
  const r = await fetch(url, {
    headers: { "User-Agent": "CotaStudio/0.7 (https://github.com/josete734/cota)" },
    redirect: "manual",
    signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) {
    const error = new Error("Catalog request failed");
    if (r.status === 429) {
      const after = r.headers.get("Retry-After");
      const time = Number(after) > 0 ? Date.now() + Number(after) * 1000 : Date.parse(after);
      error.retryAt = time > Date.now() ? time : Date.now() + 60000;
    }
    throw error;
  }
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
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|License|Restrictions|Credit|Categories",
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
      excluded.test(`${p.title} ${t.Credit?.value}`) ||
      sensitive.test(`${p.title}|${t.Categories?.value || ""}`) ||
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
  const query = term.normalize("NFC").replaceAll("_", " ");
  // Preserve the search mode across pages, even if Openverse recovers mid-search.
  let found;
  if (q.get("mode") !== "prefix" && Date.now() >= retryOpenverseAt) {
    retryOpenverseAt = 0;
    try {
      found = await openverse(query, page);
    } catch (error) {
      if (error.retryAt) retryOpenverseAt = error.retryAt;
    }
  }
  found ??= await commonsByTitle(query, page);
  return Response.json({ items: await wiki(found.ids), more: found.more, mode: found.mode });
}

// This timestamp is shared only within the current isolate. It contains no query or account data.
let retryOpenverseAt = 0;

async function openverse(term, page) {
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
      4500,
    )
  ).json();
  const ids = hits.results
    .filter(
      (r) => r.license === "cc0" && !r.mature && valid(r.foreign_landing_url, ["commons.wikimedia.org"]),
    )
    .map((r) => Number(new URL(r.foreign_landing_url).searchParams.get("curid")))
    .filter((id) => id > 0 && Number.isSafeInteger(id));
  return { ids: [...new Set(ids)], more: page < 20 && hits.page_count > page };
}

async function commonsByTitle(term, page) {
  // Category membership is a discovery hint. wiki() still checks every file and revision.
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    list: "categorymembers",
    cmtitle: "Category:CC-Zero",
    cmtype: "file",
    cmprop: "ids|title",
    cmstartsortkeyprefix: term,
    cmendsortkeyprefix: `${term}\u{10fffd}`,
    cmlimit: "500",
  });
  const result = await (await get(commons + params)).json();
  const members = result.query?.categorymembers;
  if (!Array.isArray(members)) throw Error("Wikimedia Commons search failed");
  const prefix = `file:${term.toLowerCase()}`;
  const ids = members
    .filter(
      (entry) =>
        entry.ns === 6 &&
        Number.isSafeInteger(entry.pageid) &&
        entry.pageid > 0 &&
        entry.title.toLowerCase().startsWith(prefix) &&
        /\.(?:jpe?g|png|webp)$/i.test(entry.title) &&
        !excluded.test(entry.title) &&
        !sensitive.test(entry.title),
    )
    .map((entry) => entry.pageid);
  const unique = [...new Set(ids)];
  const end = page * 16;
  return { ids: unique.slice(end - 16, end), more: page < 20 && unique.length > end, mode: "prefix" };
}
