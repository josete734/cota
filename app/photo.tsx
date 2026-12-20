import { useEffect, useState } from "react";
import { browserOnly } from "./domain";
export function PhotoImage({ id, thumb = false, name = "" }: { id: number; thumb?: boolean; name?: string }) {
  const [src, change] = useState("");
  const web = browserOnly();
  useEffect(() => {
    if (!web) return;
    let alive = true,
      uri = "";
    import("./browser")
      .then((b) => b.readImage(id, thumb))
      .then((blob) => {
        if (alive) {
          uri = URL.createObjectURL(blob);
          change(uri);
        }
      })
      .catch(() => {
        if (alive) change("");
      });
    return () => {
      alive = false;
      if (uri) URL.revokeObjectURL(uri);
    };
  }, [id, thumb, web]);
  return (
    <img
      alt={name}
      loading={thumb ? "lazy" : "eager"}
      draggable={false}
      src={web ? src || undefined : `/api/image?id=${id}${thumb ? "&thumb=1" : ""}`}
    />
  );
}
