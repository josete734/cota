import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  CircleAlert,
  Download,
  FileArchive,
  LoaderCircle,
  Search,
  Shuffle,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, browserOnly, datasetFile, inStudio, type Listing, type Split, splits } from "./domain";
import { HostDownload, PhotoImage } from "./photo";
import { download } from "./zip";

type Part = { images: number; boxes: number; negative: number };
type Summary = {
  reviewed: number;
  total: number;
  boxes: number;
  accepted: number;
  negative: number[];
  tiny: number[];
  duplicates: number[];
  ready: boolean;
  groups: number;
  heat: number[][];
  areas: number[];
  counts: Record<Split, Part>;
  classes: ({ name: string; images: number } & Record<Split, number>)[];
  classImages: Record<string, number[]>;
  missing: Record<Split, string[]>;
  origins: Record<string, number>;
};
const parts = Object.keys(splits) as Split[];
const palette = { train: "#087c79", val: "#e78c3a", test: "#8988d9" };
const legend = {
  synthetic: "Cota generator",
  local: "Local",
  commons: "Wikimedia Commons",
  met: "The Met",
};
const percent = (n: number, total: number) => (total ? `${Math.round((n / total) * 100)}%` : "—");
const fmt = (n: number) => n.toLocaleString("en-US");
type Open = "train" | "library" | "zip" | "upload" | "labels" | "partition";
type Props = {
  pid: number;
  listing: Listing;
  open: (name: Open) => void;
  choose: (id: number) => void;
  revision: number;
};
export function Dataset({ pid, listing, open, choose, revision }: Props) {
  const [data, setData] = useState<Summary>();
  const [error, setError] = useState("");
  const [format, setFormat] = useState("all");
  const [group, select] = useState("all");
  const [classFilter, setClassFilter] = useState("all");
  const [classQuery, setClassQuery] = useState("");
  const [classSort, setClassSort] = useState("scarce");
  const [galleryQuery, setGalleryQuery] = useState("");
  const [cap, show] = useState(24);
  const { images } = listing;
  useEffect(() => {
    let alive = true;
    api<Summary>(`summary?project=${pid}&v=${revision}`)
      .then((s) => {
        if (alive) {
          setData(s);
          setError("");
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [pid, revision]);
  if (error) return <p className="page error">{error}</p>;
  if (!data)
    return (
      <div className="loading">
        <LoaderCircle className="animate-spin" />
      </div>
    );
  const approved = images.filter((i) => i.reviewed);
  const pending = images.find((i) => !i.reviewed);
  const rows = approved.filter(
    (i) =>
      (group === "all" ||
        i.split === group ||
        (group === "negative" && !i.count) ||
        (group === "duplicates" && data.duplicates.includes(i.id)) ||
        (group === "tiny" && data.tiny.includes(i.id))) &&
      (classFilter === "all" || data.classImages[classFilter]?.includes(i.id)) &&
      i.name.toLocaleLowerCase().includes(galleryQuery.trim().toLocaleLowerCase()),
  );
  const visibleClasses = data.classes
    .filter((c) => c.name.toLocaleLowerCase().includes(classQuery.trim().toLocaleLowerCase()))
    .sort((a, b) =>
      classSort === "name"
        ? a.name.localeCompare(b.name, "en")
        : classSort === "count"
          ? b.train + b.val + b.test - (a.train + a.val + a.test)
          : a.train - b.train || a.train + a.val + a.test - (b.train + b.val + b.test),
    );
  const sparse = data.classes.filter((c) => c.train > 0 && c.train < 5).length;
  const peak = Math.max(1, ...data.classes.map((c) => c.train + c.val + c.test));
  const hottest = Math.max(1, ...data.heat.flat());
  const empty = data.total === 0;
  const missing = data.missing.train;
  const issues = [
    [!empty, `${fmt(data.total)} images · ${fmt(data.groups)} approved groups`],
    [!!data.counts.train.boxes, "Approved objects in training"],
    [!!data.counts.val.boxes, "Approved objects in validation"],
    [
      !missing.length,
      missing.length ? `Missing from training · ${missing.join(", ")}` : "All classes in training",
    ],
    [
      !data.missing.val.length,
      data.missing.val.length
        ? `Missing from validation · ${data.missing.val.join(", ")}`
        : "All classes in validation",
    ],
    [!!data.counts.test.boxes, "Test split includes objects"],
    [
      !sparse,
      sparse ? `${sparse} classes have fewer than 5 training boxes` : "At least 5 training boxes per class",
    ],
  ] as const;
  const clear = issues.every(([ok]) => ok) && !data.duplicates.length && !data.tiny.length;
  return (
    <main className="page overview">
      <div className="row wrap head">
        <h1>Dataset</h1>
        <div className="grow" />
        <button type="button" className="outline" onClick={() => open("upload")}>
          <Upload />
          Images
        </button>
        <button type="button" className="outline" onClick={() => open("zip")}>
          <FileArchive />
          Import ZIP
        </button>
        <button type="button" className="outline" disabled={!data.reviewed} onClick={() => open("partition")}>
          <Shuffle />
          Split dataset
        </button>
        <button type="button" className="primary" onClick={() => open("train")}>
          <Boxes />
          Train YOLO
        </button>
      </div>
      <div className="statGrid">
        {[
          ["Images", data.total, `${data.total - data.reviewed} pending`],
          ["Approved", data.reviewed, `${percent(data.reviewed, data.total)} of project`],
          [
            "Objects",
            data.boxes,
            `${data.accepted} from models · ${data.boxes - data.accepted} from other sources`,
          ],
          ["Negatives", data.negative.length, "Reviewed with no objects"],
        ].map(([label, n, note]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{fmt(Number(n))}</strong>
            <small>{note}</small>
          </div>
        ))}
      </div>
      <section className="dashboard">
        <article className="panel distribution">
          <div className="row">
            <h3>Classes and splits</h3>
            <div className="grow" />
            <button type="button" title="Classes and aliases" onClick={() => open("labels")}>
              <SlidersHorizontal />
            </button>
          </div>
          <div className="legend">
            {parts.map((k) => (
              <span key={k}>
                <i style={{ background: palette[k] }} />
                {splits[k]} · {data.counts[k].images} · {percent(data.counts[k].images, approved.length)}
              </span>
            ))}
          </div>
          <div className="classTools">
            <div className="find">
              <Search />
              <input
                aria-label="Find a class"
                placeholder="Find a class"
                value={classQuery}
                onChange={(e) => setClassQuery(e.target.value)}
              />
            </div>
            <select
              aria-label="Sort classes"
              value={classSort}
              onChange={(e) => setClassSort(e.target.value)}
            >
              <option value="scarce">Fewest examples first</option>
              <option value="count">Most objects first</option>
              <option value="name">Name</option>
            </select>
          </div>
          <div className="distributionRows">
            {visibleClasses.map((c) => {
              const n = c.train + c.val + c.test;
              return (
                <button
                  type="button"
                  key={c.name}
                  className="classBars"
                  title={`View approved images with ${c.name}`}
                  onClick={() => {
                    setClassFilter(c.name);
                    show(24);
                    document.getElementById("approved")?.scrollIntoView();
                  }}
                >
                  <div className="row">
                    <strong>{c.name}</strong>
                    <small>{c.images} images</small>
                    <div className="grow" />
                    <strong>{fmt(n)}</strong>
                  </div>
                  <div className="stack">
                    {parts.map((k) => (
                      <span
                        key={k}
                        title={`${splits[k]} · ${c[k]} boxes`}
                        style={{ background: palette[k], width: `${(c[k] / peak) * 100}%` }}
                      />
                    ))}
                  </div>
                  <small>{parts.map((k) => `${splits[k]} ${fmt(c[k])}`).join(" · ")}</small>
                </button>
              );
            })}
            {!visibleClasses.length && <p>No classes match your search.</p>}
          </div>
        </article>
        <article className="panel readiness">
          <div className="row">
            <span className="signal" />
            <small>Preflight check</small>
          </div>
          <h2>
            {data.ready
              ? clear
                ? "Ready to train"
                : "Ready with warnings"
              : empty
                ? "Add your first images"
                : "More approvals needed"}
          </h2>
          {issues.map(([ok, text]) => (
            <div key={text} className="row">
              {ok ? <CheckCircle2 /> : <CircleAlert className="alertIcon" />}
              {text}
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              empty
                ? open("upload")
                : pending
                  ? choose(pending.id)
                  : data.ready
                    ? open("train")
                    : choose(approved[0].id)
            }
          >
            {empty
              ? "Import images"
              : pending
                ? "Review next"
                : data.ready
                  ? "Set up training"
                  : "Review splits"}
            <ArrowRight />
          </button>
        </article>
        <article className="panel geometry">
          <div>
            <h3>Object locations</h3>
            <small>Centers of approved boxes</small>
            <div className="heat">
              {data.heat.map((r, y) =>
                r.map((v, x) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: Coordinates identify fixed grid cells.
                    key={`${y}-${x}`}
                    title={`Row ${y + 1}, column ${x + 1} · ${v} boxes`}
                    style={{
                      background: v ? `rgba(27,105,73,${0.16 + (0.84 * v) / hottest})` : "#eef1eb",
                      color: v / hottest > 0.53 ? "white" : "#335342",
                    }}
                  >
                    {v || ""}
                  </span>
                )),
              )}
            </div>
          </div>
          <div>
            <h3>Relative size</h3>
            <small>Share of image area</small>
            {["Small · < 1%", "Medium · 1–10%", "Large · ≥ 10%"].map((label, i) => (
              <div className="area" key={label}>
                <div className="row">
                  <small>{label}</small>
                  <div className="grow" />
                  <strong>{fmt(data.areas[i])}</strong>
                </div>
                <progress max={Math.max(1, data.boxes)} value={data.areas[i]} />
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <h3>Sources and quality</h3>
          {Object.entries(data.origins).map(([k, n]) => (
            <div className="row sourceLine" key={k}>
              {legend[k as keyof typeof legend] ?? k}
              <div className="grow" />
              <strong>{n}</strong>
            </div>
          ))}
          {!approved.length && <p>Sources appear here as you approve images.</p>}
          <div className="flagList">
            {(["duplicates", "tiny"] as const).map((k) => (
              <button
                type="button"
                key={k}
                disabled={!data[k].length}
                onClick={() => {
                  select(k);
                  document.getElementById("approved")?.scrollIntoView();
                }}
              >
                {data[k].length} images with {k === "tiny" ? "boxes under 4 px" : "duplicate boxes"}
                <ArrowUpRight />
              </button>
            ))}
          </div>
        </article>
      </section>
      <section className="panel exportRow row wrap">
        <div>
          <h3>Export dataset</h3>
          <small>Approved images, annotations, manifest and sources</small>
        </div>
        <div className="grow" />
        <select aria-label="Export format" value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="all">Detection bundle</option>
          <option value="segment">YOLO Segment · polygons</option>
          <option value="obb">YOLO OBB · four corners</option>
          <option value="classify">Classification · single class</option>
          <option value="yolo">YOLO Detect · TXT</option>
          <option value="coco">COCO · JSON</option>
          <option value="voc">Pascal VOC · XML</option>
          <option value="csv">CSV · pixels</option>
        </select>
        {data.reviewed && inStudio() ? (
          <HostDownload className="outline" href={`/api/export?project=${pid}&format=${format}`}>
            <Download />
            Download ZIP
          </HostDownload>
        ) : data.reviewed ? (
          <a
            className="outline"
            href={`/api/export?project=${pid}&format=${format}`}
            onClick={async (e) => {
              if (!browserOnly() && !["segment", "obb", "classify"].includes(format)) return;
              e.preventDefault();
              try {
                download(await datasetFile(pid, format), `cota-${pid}-${format}.zip`);
              } catch (e) {
                window.alert((e as Error).message);
              }
            }}
          >
            <Download />
            Download ZIP
          </a>
        ) : (
          <button type="button" disabled>
            Download ZIP
          </button>
        )}
      </section>
      <div id="approved" className="row wrap">
        <h3>Approved images</h3>
        <span className="number">{rows.length}</span>
        <div className="grow" />
        <select
          aria-label="Filter approved images"
          value={group}
          onChange={(e) => {
            select(e.target.value);
            show(24);
          }}
        >
          <option value="all">All</option>
          {parts.map((k) => (
            <option key={k} value={k}>
              {splits[k]}
            </option>
          ))}
          <option value="negative">Negatives</option>
          <option value="duplicates">Duplicate boxes</option>
          <option value="tiny">Tiny boxes</option>
        </select>
      </div>
      <div className="galleryTools">
        <div className="find">
          <Search />
          <input
            aria-label="Search approved images"
            placeholder="Search by name"
            value={galleryQuery}
            onChange={(e) => {
              setGalleryQuery(e.target.value);
              show(24);
            }}
          />
        </div>
        <select
          aria-label="Filter by class"
          value={classFilter}
          onChange={(e) => {
            setClassFilter(e.target.value);
            show(24);
          }}
        >
          <option value="all">All classes</option>
          {data.classes.map((c) => (
            <option value={c.name} key={c.name}>
              {c.name} · {c.images} images
            </option>
          ))}
        </select>
        {(classFilter !== "all" || galleryQuery || group !== "all") && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setClassFilter("all");
              setGalleryQuery("");
              select("all");
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {!rows.length && (
        <div className="empty galleryEmpty">
          <Search />
          <h3>No matching images</h3>
          <p>Change the class, split or search term.</p>
        </div>
      )}
      <div className="gallery">
        {rows.slice(0, cap).map((i) => (
          <button type="button" key={i.id} onClick={() => choose(i.id)}>
            <PhotoImage id={i.id} thumb />
            <strong className="truncate">{i.name}</strong>
            <small>
              {splits[i.split]} · {i.count} boxes
            </small>
          </button>
        ))}
      </div>
      {rows.length > cap && (
        <button type="button" className="outline" onClick={() => show(cap + 24)}>
          Show more
        </button>
      )}
    </main>
  );
}
