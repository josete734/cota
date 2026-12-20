"""Small, user-selected CC0 imports. Only fetch URLs issued by known providers."""
import hashlib
import html
import io
import json
import re
import threading
import time
from datetime import datetime, timezone
from functools import lru_cache
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from PIL import Image, ImageOps

from .providers import NoRedirect
from .store import Invalid, clean, require

CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"
MET = "https://collectionapi.metmuseum.org/public/collection/v1/"
WIKI = "https://commons.wikimedia.org/w/api.php?"
OPENVERSE = "https://api.openverse.org/v1/images/?"
HOSTS = {"api.openverse.org", "commons.wikimedia.org", "upload.wikimedia.org",
         "thumb.wikimedia.org", "collectionapi.metmuseum.org", "images.metmuseum.org"}
AGENT = "CotaStudio/0.2 (https://github.com/josete734/cota)"
LIMIT = 32 * 1024 * 1024
slots = threading.BoundedSemaphore(3)


def allowed(url, hosts):
    parts = urlsplit(url)
    return parts.scheme == "https" and parts.netloc in hosts and not parts.fragment


def fetch(url, limit=4_000_000):
    require(allowed(url, HOSTS), "Dominio fuera de la biblioteca.")
    req = Request(url, headers={"User-Agent": AGENT, "Accept-Encoding": "identity"})
    try:
        with slots, build_opener(ProxyHandler({}), NoRedirect).open(req, timeout=14) as response:
            data = response.read(limit + 1)
            require(len(data) <= limit, "El archivo supera el límite de descarga.")
            return data
    except HTTPError as exc:
        if exc.code == 429:
            raise Invalid("Límite del catálogo alcanzado. Vuelve más tarde.") from None
        raise Invalid(f"El catálogo respondió con HTTP {exc.code}.") from None
    except (URLError, OSError):
        raise Invalid("No se pudo contactar con el catálogo.") from None


def metadata(url):
    try:
        return json.loads(fetch(url))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise Invalid("El catálogo devolvió una respuesta ilegible.") from None


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", "", value or "")).split())[:220]


def commons(ids):
    if not ids:
        return []
    query = dict(action="query", format="json", formatversion=2,
                 pageids="|".join(map(str, ids)), prop="imageinfo",
                 iiprop="url|extmetadata|size|mime|sha1", iiurlwidth=330,
                 iiextmetadatafilter="LicenseShortName|LicenseUrl|Artist|License|Restrictions|Credit")
    response = metadata(WIKI + urlencode(query))
    require("query" in response, "Wikimedia Commons no pudo verificar la consulta.")
    rows = []
    for page in response["query"]["pages"]:
        info = (page.get("imageinfo") or [{}])[0]
        if not info or page.get("pageid") not in ids or page.get("ns") != 6:
            continue
        tags = {k: v.get("value", "") for k, v in info.get("extmetadata", {}).items()}
        link = tags.get("LicenseUrl", "").replace("http://", "https://", 1)
        if (tags.get("License") != "cc0" or tags.get("LicenseShortName") != "CC0"
                or not link.startswith(CC0) or tags.get("Restrictions", "").strip()
                or info.get("mime") not in ("image/jpeg", "image/png", "image/webp")
                or info["width"] * info["height"] > 36_000_000 or info["size"] > LIMIT
                or not info.get("sha1") or not allowed(info["url"], {"upload.wikimedia.org"})
                or not allowed(info.get("thumburl", ""), {"upload.wikimedia.org", "thumb.wikimedia.org"})):
            continue
        text = (page["title"] + " " + tags.get("Credit","")).lower()
        if any(s in text for s in ("inaturalist","unsplash","pexels.com")):
            continue
        pid = page["pageid"]
        rows.append(dict(provider="commons", id=pid, title=plain(page["title"][5:]),
                         author=plain(tags.get("Artist")), url=info["url"], thumbnail=info["thumburl"],
                         source=f"https://commons.wikimedia.org/?curid={pid}", license="CC0-1.0",
                         licenseUrl=CC0, revision=info["sha1"]))
    return sorted(rows, key=lambda x: ids.index(x["id"]))


def museum(oid):
    obj = metadata(MET + f"objects/{oid}")
    url = obj.get("primaryImage", "")
    if (obj.get("objectID") != oid or obj.get("isPublicDomain") is not True
            or not allowed(url, {"images.metmuseum.org"})):
        return []
    thumb = obj.get("primaryImageSmall","")
    return [dict(provider="met", id=oid, title=plain(obj["title"]),
                 author=plain(obj.get("artistDisplayName")) or "The Metropolitan Museum of Art",
                 url=url, thumbnail=thumb if allowed(thumb, {"images.metmuseum.org"}) else url,
                 source=f"https://www.metmuseum.org/art/collection/search/{oid}",
                 license="CC0-1.0", licenseUrl=CC0, revision=url)]


@lru_cache(maxsize=48)
def search_page(provider, term, page, interval):
    if provider == "commons":
        result = metadata(OPENVERSE + urlencode(dict(q=term, license="cc0", source="wikimedia",
                                                    page=page, page_size=16, mature="false")))
        ids = []
        for hit in result.get("results", []):
            url = hit.get("foreign_landing_url") or ""
            if hit.get("license")!="cc0" or not allowed(url, {"commons.wikimedia.org"}):
                continue
            number = parse_qs(urlsplit(url).query).get("curid", [""])[0]
            if number.isdigit():
                ids.append(int(number))
        return dict(items=commons(ids), more=result.get("page_count",0)>page)
    require(provider=="met", "Catálogo desconocido.")
    result = metadata(MET.replace("/v1/", "/v1.1/") + "search?" + urlencode(
        dict(q=term, hasImages="true", isPublicDomain="true", limit=8, offset=(page-1)*8)))
    ids = result.get("objectIDs") or []
    rows = []
    for oid in ids[:8]:
        if type(oid) is int:
            rows.extend(museum(oid))
    return dict(items=rows, more=result.get("total",0)>page*8)


thumbnails = {}
cache_lock = threading.Lock()


def search(provider, term, page):
    require(type(page) is int and 1 <= page <= 20, "Página inválida.")
    result = search_page(provider, clean(term), page, int(time.time()//600))
    with cache_lock:
        for item in result["items"]:
            thumbnails[provider,item["id"]] = (time.monotonic(), item["thumbnail"])
        while len(thumbnails)>512:
            thumbnails.pop(next(iter(thumbnails)))
    return result


def resolve(provider, oid):
    require(provider in ("commons","met") and type(oid) is int and 0 < oid < 10**12, "Ficha inválida.")
    rows = commons([oid]) if provider=="commons" else museum(oid)
    require(rows, "La fuente ya no confirma la licencia de esta imagen.")
    return rows[0]


@lru_cache(maxsize=100)
def preview(provider, oid, interval):
    # Only use a thumbnail from a validated search or re-resolve by integer ID.
    with cache_lock:
        created, url = thumbnails.get((provider,oid),(0,""))
    require(url and time.monotonic()-created<1200, "Repite la búsqueda.")
    data = fetch(url, 8_000_000)
    with Image.open(io.BytesIO(data),formats=["JPEG","PNG","WEBP"]) as im:
        require(im.width * im.height <= 36_000_000, "Imagen demasiado grande.")
        im.thumbnail((400,320))
        out = io.BytesIO()
        ImageOps.exif_transpose(im).convert("RGB").save(out,"JPEG",quality=84)
        return out.getvalue()


def import_photo(ws, pid, provider, oid, revision):
    ws.project(pid)
    item = resolve(provider, oid)
    require(item["revision"]==revision, "La imagen ha cambiado. Repite la búsqueda.")
    data = fetch(item["url"], LIMIT)
    if provider == "commons":
        require(hashlib.sha1(data,usedforsecurity=False).hexdigest()==revision,
                "El archivo no coincide con la versión de Commons. Actualiza la búsqueda.")
    item.pop("thumbnail")
    item.update(retrieved=datetime.now(timezone.utc).isoformat(), originalSha256=hashlib.sha256(data).hexdigest())
    return ws.add_image(pid, f"{provider}-{oid}.jpg", data, provenance=item)
