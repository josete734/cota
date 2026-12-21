"""Local CLIP search. Store vectors by image digest, independently from user annotations."""

import hashlib
from pathlib import Path
import tempfile
import threading
from urllib.request import urlopen

from PIL import Image

from .store import Invalid, clean, require

DIGEST = "40d365715913c9da98579312b702a82c18be219cc2a73407c4526f58eba950af"
LOCK = threading.Lock()


def engine(ws):
    try:
        import clip  # noqa: F401 - check the optional dependency before Ultralytics imports it
        from ultralytics.nn.text_model import CLIP
    except ImportError:
        raise Invalid("Install requirements-search.txt to enable local semantic search.") from None
    file = weights(
        ws, "ViT-B-32.pt", DIGEST, f"https://openaipublic.azureedge.net/clip/models/{DIGEST}/ViT-B-32.pt"
    )
    return CLIP(str(file.resolve()), "cpu")


def weights(ws, name, digest, url):
    root = ws.root / "models" / "assist"
    root.mkdir(exist_ok=True)
    file = root / name
    require(not file.is_symlink() and not root.is_symlink(), "Invalid model weights directory.")
    if not file.exists():
        require(url, f"Install trusted {name} weights under data/models/assist first.")
        try:
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                part = Path(tmp) / file.name
                with urlopen(url, timeout=60) as response, part.open("wb") as target:
                    while block := response.read(1024**2):
                        require(target.tell() + len(block) <= 400 * 1024**2, "Invalid model download size.")
                        target.write(block)
                with part.open("rb") as src:
                    require(
                        hashlib.file_digest(src, "sha256").hexdigest() == digest, "Invalid model download."
                    )
                part.replace(file)
        except OSError:
            raise Invalid("Cannot download weights. Put the model in data/models/assist.") from None
    if not digest:
        return file
    with file.open("rb") as src:
        require(hashlib.file_digest(src, "sha256").hexdigest() == digest, "Invalid model weights.")
    return file


def semantic(ws, state, args):
    limit = args.get("limit", 20)
    require(type(limit) is int and 1 <= limit <= 100, "Choose 1 to 100 matches.")
    query = clean(args["query"], 300)
    require(state["images"], "Import images first.")
    with LOCK:
        model = engine(ws)
        import torch

        with torch.inference_mode():
            vector = model.encode_text(model.tokenize([query]))[0]
            ranking = []
            for row in state["images"]:
                with ws.db() as db:
                    feature = db.execute(
                        "SELECT vector FROM embeddings WHERE digest=? AND model=?", (row["digest"], DIGEST)
                    ).fetchone()
                if feature:
                    embedding = torch.frombuffer(bytearray(feature[0]), dtype=torch.float32)
                else:
                    with Image.open(ws.path(row["digest"])) as image:
                        embedding = model.encode_image(image)[0].float().cpu().contiguous()
                    with ws.db() as db:
                        db.execute(
                            "INSERT OR REPLACE INTO embeddings VALUES(?,?,?)",
                            (row["digest"], DIGEST, embedding.numpy().tobytes()),
                        )
                ranking.append(dict(id=row["id"], similarity=round(float(vector @ embedding), 5)))
    ranking.sort(key=lambda hit: -hit["similarity"])
    return dict(model="CLIP ViT-B/32", checked=len(ranking), matches=ranking[:limit])


def cluster(ws, state, args):
    from .vision import signature, distance

    n = args.get("groups", 6)
    require(type(n) is int and 2 <= n <= 24, "Choose 2 to 24 groups.")
    items = {i["id"]: signature(ws.path(i["digest"], True)) for i in state["images"]}
    nearest = {}
    centers = []
    while items and len(centers) < min(n, len(items)):
        center = max(nearest, key=lambda k: nearest[k][0]) if nearest else next(iter(items))
        if nearest and nearest[center][0] == 0:
            break
        centers.append(center)
        for key, row in items.items():
            value = distance(row, items[center])
            if key not in nearest or value < nearest[key][0]:
                nearest[key] = (value, center)
    return dict(
        groups=[dict(representative=c, ids=[i for i in items if nearest[i][1] == c]) for c in centers]
    )
