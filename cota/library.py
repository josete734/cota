"""Small, user-selected CC0 imports. Only fetch URLs issued by known providers."""
import hashlib
import html
import io
import json
import re
import threading
import time
import unicodedata
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from PIL import Image, ImageOps

from . import USER_AGENT
from .providers import NoRedirect
from .store import Invalid, clean, require

CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"
MET = "https://collectionapi.metmuseum.org/public/collection/v1/"
WIKI = "https://commons.wikimedia.org/w/api.php?"
OPENVERSE = "https://api.openverse.org/v1/images/?"
HOSTS = {"api.openverse.org", "commons.wikimedia.org", "upload.wikimedia.org",
         "thumb.wikimedia.org", "collectionapi.metmuseum.org", "images.metmuseum.org"}
LIMIT = 32 * 1024 * 1024
slots = threading.BoundedSemaphore(3)
cache_lock = threading.Lock()
retry_openverse_at = 0.0
EXCLUDED = re.compile(r"inaturalist|unsplash|pexels[.]com", re.I)
SENSITIVE = re.compile(
    r"(?:^|[\s_()|:-])(?:nsfw|nude|nudity|naked|sexually explicit|pornography|pornographic|"
    r"genitalia|sexual intercourse)(?:$|[\s_()|.:-])", re.I
)


def retry_delay(value):
    """Retry-After can be a number of seconds or an HTTP date."""
    try:
        if value and value.isascii() and value.isdecimal():
            return max(1, int(value)) if len(value) <= 10 else 60
        return max(1, parsedate_to_datetime(value).timestamp() - time.time())
    except (TypeError, ValueError, OverflowError, OSError):
        return 60


def allowed(url, hosts):
    parts = urlsplit(url)
    return parts.scheme == "https" and parts.netloc in hosts and not parts.fragment


def fetch(url, limit=4_000_000):
    global retry_openverse_at
    require(allowed(url, HOSTS), "Host outside the library.")
    req = Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "identity"})
    timeout = 4.5 if url.startswith(OPENVERSE) else 14
    try:
        with slots, build_opener(ProxyHandler({}), NoRedirect).open(req, timeout=timeout) as response:
            data = response.read(limit + 1)
            require(len(data) <= limit, "File exceeds download limit.")
            return data
    except HTTPError as exc:
        if exc.code == 429:
            if url.startswith(OPENVERSE):
                delay = retry_delay(exc.headers.get("Retry-After", ""))
                with cache_lock:
                    retry_openverse_at = max(retry_openverse_at, time.monotonic() + delay)
            raise Invalid("Catalog rate limit reached. Try again later.") from None
        raise Invalid(f"Catalog returned HTTP {exc.code}.") from None
    except (URLError, OSError):
        raise Invalid("Could not reach the catalog.") from None


def metadata(url):
    try:
        return json.loads(fetch(url))
    except (json.JSONDecodeError, UnicodeDecodeError):
        raise Invalid("Could not read the catalog response.") from None


def plain(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", "", value or "")).split())[:220]


def commons(ids):
    if not ids:
        return []
    query = dict(action="query", format="json", formatversion=2,
                 pageids="|".join(map(str, ids)), prop="imageinfo",
                 iiprop="url|extmetadata|size|mime|sha1", iiurlwidth=330,
                 iiextmetadatafilter="LicenseShortName|LicenseUrl|Artist|License|Restrictions|Credit|Categories")
    response = metadata(WIKI + urlencode(query))
    data = response.get("query") if isinstance(response, dict) else None
    pages = data.get("pages") if isinstance(data, dict) else None
    require(isinstance(pages, list), "Wikimedia Commons could not verify the search.")
    rows = []
    for page in pages:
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
        if (EXCLUDED.search(page["title"] + " " + tags.get("Credit", ""))
                or SENSITIVE.search(page["title"] + "|" + tags.get("Categories", ""))):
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


class OpenverseUnavailable(Invalid):
    """Only discovery failures should switch catalogs, never verification failures."""


def openverse(term, page):
    result = metadata(OPENVERSE + urlencode(dict(q=term, license="cc0", source="wikimedia",
                                               page=page, page_size=16, mature="false")))
    require(isinstance(result, dict) and isinstance(result.get("results"), list)
            and type(result.get("page_count")) is int, "Invalid Openverse response.")
    ids = []
    for hit in result["results"][:16]:
        if not isinstance(hit, dict) or hit.get("license") != "cc0" or hit.get("mature"):
            continue
        url = hit.get("foreign_landing_url")
        if not isinstance(url, str) or not allowed(url, {"commons.wikimedia.org"}):
            continue
        number = parse_qs(urlsplit(url).query).get("curid", [""])[0]
        if re.fullmatch(r"[1-9][0-9]{0,11}", number):
            ids.append(int(number))
    return list(dict.fromkeys(ids)), page < min(20, result["page_count"])


@lru_cache(maxsize=48)
def commons_titles(term, interval):
    # Category membership only discovers candidates. commons() verifies each file independently.
    query = dict(action="query", format="json", formatversion=2, list="categorymembers",
                 cmtitle="Category:CC-Zero", cmtype="file", cmprop="ids|title", cmlimit=500,
                 cmstartsortkeyprefix=term, cmendsortkeyprefix=term + "\U0010fffd")
    result = metadata(WIKI + urlencode(query))
    data = result.get("query") if isinstance(result, dict) else None
    members = data.get("categorymembers") if isinstance(data, dict) else None
    require(isinstance(members, list), "Wikimedia Commons search failed. Try again later.")
    prefix = "file:" + term.casefold()
    ids = []
    for item in members:
        if not isinstance(item, dict):
            continue
        title, pid = item.get("title"), item.get("pageid")
        if (item.get("ns") == 6 and type(pid) is int and 0 < pid < 10**12
                and isinstance(title, str) and title.casefold().startswith(prefix)
                and title.casefold().endswith((".jpg", ".jpeg", ".png", ".webp"))
                and not EXCLUDED.search(title) and not SENSITIVE.search(title)):
            ids.append(pid)
    return list(dict.fromkeys(ids))


@lru_cache(maxsize=48)
def search_page(provider, term, page, interval, mode=None):
    if provider == "commons":
        if mode != "prefix":
            try:
                ids, more = openverse(term, page)
            except ValueError as exc:
                raise OpenverseUnavailable("Openverse search failed.") from exc
            return dict(items=commons(ids), more=more)
        ids = commons_titles(term, interval)
        end = page * 16
        return dict(items=commons(ids[end-16:end]), more=page < 20 and len(ids) > end, mode="prefix")
    require(provider=="met", "Unknown catalog.")
    result = metadata(MET.replace("/v1/", "/v1.1/") + "search?" + urlencode(
        dict(q=term, hasImages="true", isPublicDomain="true", limit=8, offset=(page-1)*8)))
    ids = result.get("objectIDs") or []
    rows = []
    for oid in ids[:8]:
        if type(oid) is int:
            rows.extend(museum(oid))
    return dict(items=rows, more=result.get("total",0)>page*8)


thumbnails = {}


def search(provider, term, page, mode=None):
    require(type(page) is int and 1 <= page <= 20, "Invalid page.")
    require(provider in ("commons", "met"), "Unknown catalog.")
    require(mode is None or (mode == "prefix" and provider == "commons"), "Invalid search mode.")
    term = clean(term)
    if provider == "commons":
        term = clean(unicodedata.normalize("NFC", term).replace("_", " "))
        with cache_lock:
            if time.monotonic() < retry_openverse_at:
                mode = "prefix"
    interval = int(time.time() // 600)
    try:
        result = search_page(provider, term, page, interval, mode)
    except OpenverseUnavailable:
        result = search_page(provider, term, page, interval, "prefix")
    with cache_lock:
        for item in result["items"]:
            thumbnails[provider,item["id"]] = (time.monotonic(), item["thumbnail"])
        while len(thumbnails)>512:
            thumbnails.pop(next(iter(thumbnails)))
    return result


def resolve(provider, oid):
    require(provider in ("commons","met") and type(oid) is int and 0 < oid < 10**12, "Invalid record.")
    rows = commons([oid]) if provider=="commons" else museum(oid)
    require(rows, "The source no longer confirms the license for this image.")
    return rows[0]


@lru_cache(maxsize=100)
def preview(provider, oid, interval):
    # Only use a thumbnail from a validated search or re-resolve by integer ID.
    with cache_lock:
        created, url = thumbnails.get((provider,oid),(0,""))
    require(url and time.monotonic()-created<1200, "Search again.")
    data = fetch(url, 8_000_000)
    with Image.open(io.BytesIO(data),formats=["JPEG","PNG","WEBP"]) as im:
        require(im.width * im.height <= 36_000_000, "Image too large.")
        im.thumbnail((400,320))
        out = io.BytesIO()
        ImageOps.exif_transpose(im).convert("RGB").save(out,"JPEG",quality=84)
        return out.getvalue()


def import_photo(ws, pid, provider, oid, revision):
    ws.project(pid)
    item = resolve(provider, oid)
    require(item["revision"]==revision, "The image has changed. Search again.")
    data = fetch(item["url"], LIMIT)
    if provider == "commons":
        require(hashlib.sha1(data,usedforsecurity=False).hexdigest()==revision,
                "File does not match the Commons revision. Search again.")
    item.pop("thumbnail")
    item.update(retrieved=datetime.now(timezone.utc).isoformat(), originalSha256=hashlib.sha256(data).hexdigest())
    return ws.add_image(pid, f"{provider}-{oid}.jpg", data, provenance=item)
