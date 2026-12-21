import type { Photo } from "./domain";
import { check, type ImageRow } from "./web-data";
import { hash } from "./zip";

export function bounds(raw: unknown) {
  check(
    Array.isArray(raw) && raw.length === 4 && raw.every(Number.isFinite),
    "Supply west, south, east and north in WGS84 decimal degrees.",
  );
  const [west, south, east, north] = raw as number[];
  check(
    west >= -180 &&
      west < east &&
      east <= 180 &&
      east - west <= 180 &&
      south >= -90 &&
      south < north &&
      north <= 90,
    "Check the coordinate order and split imagery at the antimeridian first.",
  );
  return [west, south, east, north];
}

export function geographicObjects(images: ImageRow[]) {
  const approved = images.filter((i) => i.reviewed);
  const mapped = approved.filter((i) => i.provenance?.provider === "orthophoto");
  check(mapped.length, "Approve at least one georeferenced tile first.");
  const features = mapped.flatMap((image) => {
    const [west, south, east, north] = bounds(image.provenance?.bounds);
    return image.boxes.map((b, n) => {
      const outline = b.polygon || [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ];
      const ring = outline.map(([x, y]) => [
        west + (b.x + b.w * x) * (east - west),
        north - (b.y + b.h * y) * (north - south),
      ]);
      const last = ring[ring.length - 1];
      if (ring[0][0] !== last[0] || ring[0][1] !== last[1]) ring.push(ring[0]);
      const area = ring.slice(1).reduce((sum, [x, y], i) => sum + (x - ring[i][0]) * (y + ring[i][1]), 0);
      if (area > 0) ring.reverse();
      return {
        type: "Feature",
        id: `${image.id}-${n}`,
        geometry: { type: "Polygon", coordinates: [ring] },
        properties: { label: b.label, image: image.id, split: image.split, batch: image.batch },
      };
    });
  });
  return {
    type: "FeatureCollection",
    tiles: mapped.length,
    omitted: approved.length - mapped.length,
    features,
  };
}

export async function tileRaster(file: File, size: number, extent: unknown) {
  const [west, south, east, north] = bounds(extent);
  check([640, 1024, 1280, 2048, 4096].includes(size));
  check(
    file.size <= 64 * 1024 ** 2 && /\.(jpe?g|png|webp)$/i.test(file.name),
    "Use a JPEG, PNG or WebP up to 64 MiB.",
  );
  const originalSha256 = await hash(file),
    batch = `ortho-${originalSha256.slice(0, 24)}`;
  const original = await createImageBitmap(file);
  const entries = [];
  try {
    const { width: w, height: h } = original;
    check(
      w * h <= 36000000 && Math.max(w, h) <= 32768,
      "Use a raster up to 36 MP and 32,768 pixels per side.",
    );
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    check(context);
    for (let y = 0; y < h; y += size)
      for (let x = 0; x < w; x += size) {
        const tw = Math.min(size, w - x),
          th = Math.min(size, h - y);
        canvas.width = tw;
        canvas.height = th;
        context.drawImage(original, x, y, tw, th, 0, 0, tw, th);
        const photo = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error("Cannot encode tile."))),
            "image/jpeg",
            0.96,
          ),
        );
        check(photo.type === "image/jpeg", "JPEG encoding is unavailable.");
        const footprint = [
          west + ((east - west) * x) / w,
          north - ((north - south) * (y + th)) / h,
          west + ((east - west) * (x + tw)) / w,
          north - ((north - south) * y) / h,
        ];
        const provenance: Photo["provenance"] = {
          provider: "orthophoto",
          title: batch,
          license: "",
          author: "",
          source: "",
          bounds: footprint,
          grid: [size, west, south, east, north],
          offset: [x, y],
          originalSha256,
        };
        // Keep distinct locations with identical pixels without writing coordinates in the JPEG.
        const identity = await hash(new Blob([JSON.stringify([originalSha256, [x, y], footprint])]));
        const blob = new Blob(
          [photo.slice(0, 2), new Uint8Array([255, 254, 0, 66]), identity, photo.slice(2)],
          { type: "image/jpeg" },
        );
        entries.push({ name: `${batch}-${y}-${x}.jpg`, blob, batch, provenance, preserve: true });
      }
    return entries;
  } finally {
    original.close();
  }
}
