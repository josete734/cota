import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { inStudio, studioFile } from "./domain";
import { download } from "./zip";

// The page shows these messages as notifications.
export const Report = createContext((message: string) => window.alert(message));

export function PhotoImage({ id, thumb = false, name = "" }: { id: number; thumb?: boolean; name?: string }) {
  return <HostImage path={`image?id=${id}${thumb ? "&thumb=1" : ""}`} thumb={thumb} alt={name} />;
}

export function HostImage({ path, alt, thumb = true }: { path: string; alt: string; thumb?: boolean }) {
  if (inStudio()) return <LinkedImage path={path} alt={alt} thumb={thumb} />;
  return <img alt={alt} loading={thumb ? "lazy" : "eager"} draggable={false} src={`/api/${path}`} />;
}

function LinkedImage({ path, alt, thumb }: { path: string; alt: string; thumb: boolean }) {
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

// On this computer the browser streams the file. `check` reads it first when Cota can refuse with a reason.
export function FileLink({
  path,
  children,
  className = "outline",
  check = false,
}: {
  path: string;
  children: ReactNode;
  className?: string;
  check?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const report = useContext(Report);
  if (!inStudio() && !check)
    return (
      <a className={className} href={`/api/${path}`} download>
        {children}
      </a>
    );
  async function save() {
    setPending(true);
    try {
      const response = await studioFile(path);
      const filename =
        response.headers.get("Content-Disposition")?.match(/filename="([a-zA-Z0-9._-]+)"/)?.[1] ||
        "cota-download";
      download(await response.blob(), filename);
    } catch (e) {
      report((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <button type="button" className={className} disabled={pending} onClick={save}>
      {pending ? "Preparing…" : children}
    </button>
  );
}
