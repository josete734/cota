import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  FileArchive,
  LoaderCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { api, browserOnly, inStudio } from "./domain";
import { HostImage } from "./photo";

type Source = {
  provider: string;
  id: number;
  title: string;
  author: string;
  source: string;
  license: string;
  licenseUrl: string;
  revision: string;
};
type Results = { items: Source[]; more: boolean; mode?: "prefix" };
type Props = { pid: number; finish: () => void; report: (text: string) => void };

export function Library({ pid, finish, report }: Props) {
  const [provider, select] = useState("commons");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<Results>();
  const [selected, setSelected] = useState<Source[]>([]);
  const [confirmed, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  function clear() {
    setFound(undefined);
    setSelected([]);
    confirm(false);
    setProgress("");
    report("");
  }
  async function search(target: number, mode?: Results["mode"]) {
    setBusy(true);
    clear();
    try {
      const data = await api<Results>("library", {
        project: pid,
        provider,
        term,
        page: target,
        mode,
      });
      setPage(target);
      setFound(data);
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    setBusy(true);
    report("");
    const failed: Source[] = [];
    let count = 0,
      duplicates = 0,
      reason = "";
    for (const [index, s] of selected.entries()) {
      setProgress(`Checking ${index + 1} of ${selected.length}…`);
      try {
        const result = await api<{ duplicate: boolean }>("library-import", {
          project: pid,
          provider: s.provider,
          id: s.id,
          revision: s.revision,
          confirmed,
        });
        if (result.duplicate) duplicates++;
        else count++;
      } catch (e) {
        failed.push(s);
        reason = (e as Error).message;
      }
    }
    setBusy(false);
    confirm(false);
    setSelected(failed);
    setProgress(`${count} added · ${duplicates} duplicates · ${failed.length} failed`);
    if (reason) report(reason);
    else if (!duplicates) finish();
  }
  return (
    <div className="library">
      <p>
        Search without an API key. The selected catalog receives your query. Cota checks the source license
        before importing each image.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(1);
        }}
        className="librarySearch"
      >
        <select
          aria-label="Catalog"
          value={provider}
          disabled={busy}
          onChange={(e) => {
            select(e.target.value);
            clear();
          }}
        >
          <option value="commons">Wikimedia Commons</option>
          <option value="met">The Met · Open Access</option>
        </select>
        <input
          required
          disabled={busy}
          aria-label="Search the library"
          placeholder={provider === "met" ? "Sunflowers, vase…" : "Red fox, oak tree, bicycle…"}
          maxLength={80}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            clear();
          }}
        />
        <button type="submit" className="primary" disabled={busy || !term.trim()}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Search />}Search
        </button>
      </form>
      {!found && !busy && (
        <div className="catalogIntro">
          <ShieldCheck />
          <h3>Only works marked CC0</h3>
          <p>
            {provider === "met"
              ? "Public domain works with open access images from The Metropolitan Museum of Art."
              : "Cota searches Openverse and verifies each file and its license on Wikimedia Commons. If Openverse is unavailable, search matches the start of Commons filenames."}
          </p>
          <p>
            Open each source record to check for restrictions on people, trademarks or third-party content.
          </p>
        </div>
      )}
      {found && (
        <>
          <div className="row">
            <strong>{found.items.length} verified results</strong>
            <div className="grow" />
            <button
              type="button"
              disabled={busy || page === 1}
              onClick={() => search(page - 1, found.mode)}
              title="Previous page"
            >
              <ArrowLeft />
            </button>
            <small>Page {page}</small>
            <button
              type="button"
              disabled={busy || !found.more || page >= 20}
              onClick={() => search(page + 1, found.mode)}
              title="Next page"
            >
              <ArrowRight />
            </button>
          </div>
          {found.mode === "prefix" && (
            <p role="status">Openverse is unavailable. Showing Commons filenames that start with “{term}”.</p>
          )}
          {!found.items.length && (
            <p>No verified results on this page. Try another term or continue to the next page.</p>
          )}
          <div className="catalogGrid">
            {found.items.map((s) => {
              const checked = selected.some((item) => item.id === s.id);
              return (
                <article key={s.id} className={checked ? "picked" : ""}>
                  <button
                    type="button"
                    aria-pressed={checked}
                    disabled={busy}
                    onClick={() => {
                      setSelected(checked ? selected.filter((i) => i.id !== s.id) : [...selected, s]);
                      confirm(false);
                      setProgress("");
                    }}
                  >
                    {inStudio() ? (
                      <HostImage path={`library-thumb?provider=${s.provider}&id=${s.id}`} alt="" />
                    ) : (
                      <img
                        alt=""
                        loading="lazy"
                        src={
                          browserOnly()
                            ? `/api/catalog?provider=${s.provider}&id=${s.id}&thumb=1`
                            : `/api/library-thumb?provider=${s.provider}&id=${s.id}`
                        }
                      />
                    )}
                    <span>{checked && <Check />}</span>
                    <strong className="truncate" title={s.title}>
                      {s.title}
                    </strong>
                    <small className="truncate">{s.author || "Unknown artist"}</small>
                  </button>
                  <div className="row">
                    <a href={s.source} target="_blank" rel="noreferrer">
                      View source <ExternalLink />
                    </a>
                    <a href={s.licenseUrl} target="_blank" rel="noreferrer">
                      CC0 1.0
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
          <div className="actions">
            <label className="consent">
              <input
                type="checkbox"
                disabled={busy || !selected.length}
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
              I reviewed the sources and the rights relevant to my intended use.
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy || !confirmed || !selected.length}
              onClick={add}
            >
              <ArrowDownToLine />
              Import {selected.length}
            </button>
          </div>
          {progress && <p role="status">{progress}</p>}
        </>
      )}
    </div>
  );
}

export function ZipForm({ pid, finish, report }: Props) {
  const [kind, setKind] = useState("yolo");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  async function upload() {
    if (!file) return;
    setBusy(true);
    report("");
    try {
      const row = await api<{ added: number; boxes: number; duplicates: number }>(
        `import-zip?project=${pid}&format=${kind}`,
        file,
      );
      setResult(
        `${row.added} images added · ${row.boxes} boxes · ${row.duplicates} duplicates. Review drafts before training.`,
      );
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="form">
      <p>Annotations start as drafts. Duplicate images retain their existing boxes and review status.</p>
      <label>
        Format
        <select disabled={busy || !!result} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="yolo">YOLO Detect</option>
          <option value="coco">COCO Detection</option>
        </select>
      </label>
      <p>
        {kind === "yolo"
          ? "Include images/, labels/ and data.yaml or classes.txt. Without a class list, Cota uses the project order."
          : "Include detection JSON files and their images. Category names must match classes or aliases."}
      </p>
      <label className="drop">
        <FileArchive />
        {file?.name ?? "Choose ZIP file"}
        <input
          type="file"
          accept=".zip"
          disabled={busy || !!result}
          onChange={(e) => setFile(e.target.files?.[0])}
        />
        <small>160 MiB compressed · 512 MiB extracted</small>
      </label>
      {result ? (
        <>
          <p>{result}</p>
          <button type="button" className="primary" onClick={finish}>
            Review images
          </button>
        </>
      ) : (
        <button type="button" className="primary" disabled={!file || busy} onClick={upload}>
          {busy ? "Importing…" : "Import dataset"}
        </button>
      )}
    </div>
  );
}
