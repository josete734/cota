"""Spatially referenced, north-up WGS84 imagery. Keep camera GPS out of object coordinates."""

from hashlib import sha256
import io
import math
from PIL import Image, UnidentifiedImageError

from .store import Invalid, require


def bounds(raw):
    require(
        isinstance(raw, list)
        and len(raw) == 4
        and all(type(v) in (float, int) and math.isfinite(v) for v in raw),
        "Use four WGS84 bounds in west, south, east, north order.",
    )
    west, south, east, north = raw
    require(
        -180 <= west < east <= 180 and -90 <= south < north <= 90 and east - west <= 180,
        "Check longitude, latitude and bounds order. Split imagery at the antimeridian first.",
    )
    return [float(v) for v in raw]


def geotiff(image):
    tags = getattr(image, "tag_v2", {})
    directory = tags.get(34735, ())
    keys = {
        directory[i]: directory[i + 3]
        for i in range(4, len(directory) - 3, 4)
        if directory[i + 1] == 0 and directory[i + 2] == 1
    }
    scale = tags.get(33550, ())
    point = tags.get(33922, ())
    require(
        keys.get(1024) == 2
        and keys.get(2048) == 4326
        and keys.get(1025, 1) == 1
        and len(scale) >= 2
        and len(point) == 6
        and 34264 not in tags
        and min(scale[:2]) > 0,
        "Expected a north-up WGS84 PixelIsArea GeoTIFF. Reproject or supply verified outer bounds.",
    )
    west = point[3] - point[0] * scale[0]
    north = point[4] + point[1] * scale[1]
    return bounds([west, north - scale[1] * image.height, west + scale[0] * image.width, north])


def raster(ws, pid, data, size, extent=None):
    ws.project(pid)
    require(type(size) is int and size in (640, 1024, 1280, 2048, 4096), "Choose a supported tile size.")
    digest = sha256(data).hexdigest()
    group = "ortho-" + digest[:24]
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG", "PNG", "TIFF", "WEBP"]) as image:
            w, h = image.size
            require(
                w * h <= 84_000_000
                and max(w, h) <= 50000
                and image.getexif().get(274, 1) == 1
                and not getattr(image, "is_animated", False),
                "Use an upright, single raster up to 84 MP.",
            )
            west, south, east, north = geotiff(image) if extent is None else bounds(extent)
            image.load()
            ids = []
            added = 0
            for y in range(0, h, size):
                for x in range(0, w, size):
                    right, bottom = min(w, x + size), min(h, y + size)
                    footprint = [
                        west + (east - west) * x / w,
                        north - (north - south) * bottom / h,
                        west + (east - west) * right / w,
                        north - (north - south) * y / h,
                    ]
                    data = io.BytesIO()
                    tile = image.crop((x, y, right, bottom)).convert("RGB")
                    tile.info.clear()
                    tile.save(data, format="PNG")
                    origin = dict(
                        provider="orthophoto",
                        title=group,
                        author="",
                        source="",
                        license="",
                        bounds=footprint,
                        offset=[x, y],
                        originalSha256=digest,
                        grid=[size, west, south, east, north],
                    )
                    row = ws.add_image(
                        pid, f"{group}-{y}-{x}.jpg", data.getvalue(), batch=group, provenance=origin
                    )
                    ids.append(row["id"])
                    added += not row["duplicate"]
        return dict(batch=group, ids=ids, added=added, duplicates=len(ids) - added, width=w, height=h)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise Invalid("Cannot decode the orthophoto.") from exc


def geojson(ws, pid):
    snapshot = ws.snapshot(pid)
    features = []
    mapped = 0
    for image in snapshot["images"]:
        origin = image.get("provenance") or {}
        if origin.get("provider") != "orthophoto":
            continue
        west, south, east, north = bounds(origin["bounds"])
        mapped += 1
        for n, b in enumerate(image["boxes"]):
            outline = b.get("polygon") or [[0, 0], [0, 1], [1, 1], [1, 0]]
            path = [
                [
                    west + (b["x"] + b["w"] * x) * (east - west),
                    north - (b["y"] + b["h"] * y) * (north - south),
                ]
                for x, y in outline
            ]
            if path[-1] != path[0]:
                path.append(path[0])
            if sum((c - a) * (d + b0) for (a, b0), (c, d) in zip(path, path[1:])) > 0:
                path.reverse()
            features.append(
                dict(
                    type="Feature",
                    id=f"{image['id']}-{n}",
                    geometry=dict(type="Polygon", coordinates=[path]),
                    properties=dict(
                        label=b["label"], image=image["id"], split=image["split"], batch=image["batch"]
                    ),
                )
            )
    require(mapped, "Approve at least one georeferenced tile first.")
    return dict(
        type="FeatureCollection", features=features, tiles=mapped, omitted=len(snapshot["images"]) - mapped
    )
