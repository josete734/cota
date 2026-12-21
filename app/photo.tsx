import { type ReactNode, useEffect, useRef, useState } from "react";
import { browserOnly, inStudio, studioFile } from "./domain";
import { download } from "./zip";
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
  if (inStudio())
    return <HostImage path={`image?id=${id}${thumb ? "&thumb=1" : ""}`} thumb={thumb} alt={name} />;
  return (
    <img
      alt={name}
      loading={thumb ? "lazy" : "eager"}
      draggable={false}
      src={web ? src || undefined : `/api/image?id=${id}${thumb ? "&thumb=1" : ""}`}
    />
  );
}

export function HostImage({ path, alt, thumb = true }: { path: string; alt: string; thumb?: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const [src, set] = useState("");
  useEffect(() => {
    const image = ref.current;
    if (!image) return;
    const controller = new AbortController();
    let blob = "";
    set("");
    const obtain = async () => {
      try {
        const data = await (await studioFile(path, controller.signal)).blob();
        if (controller.signal.aborted) return;
        blob = URL.createObjectURL(data);
        set(blob);
      } catch {
        if (!controller.signal.aborted) set("");
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          void obtain();
        }
      },
      { rootMargin: "240px" },
    );
    if (thumb) observer.observe(image);
    else void obtain();
    return () => {
      observer.disconnect();
      controller.abort();
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [path, thumb]);
  return <img ref={ref} alt={alt} draggable={false} src={src || undefined} />;
}

export function HostDownload({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const [pending, setPending] = useState(false);
  if (!inStudio())
    return (
      <a className={className} href={href}>
        {children}
      </a>
    );
  async function save() {
    if (pending) return;
    setPending(true);
    try {
      const response = await studioFile(href.replace(/^\/api\//, ""));
      const filename =
        response.headers.get("Content-Disposition")?.match(/filename="([a-zA-Z0-9._-]+)"/)?.[1] ||
        "cota-download";
      download(await response.blob(), filename);
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <button type="button" className={className || "outline"} disabled={pending} onClick={save}>
      {pending ? "Preparing…" : children}
    </button>
  );
}
