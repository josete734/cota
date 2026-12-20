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
import { api, browserOnly } from "./domain";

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
type Props = { pid: number; finish: () => void; report: (text: string) => void };

export function Library({ pid, finish, report }: Props) {
  const [provider, select] = useState("commons");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [found, setFound] = useState<{ items: Source[]; more: boolean }>();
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
  async function search(target: number) {
    setBusy(true);
    clear();
    try {
      const data = await api<{ items: Source[]; more: boolean }>("library", {
        project: pid,
        provider,
        term,
        page: target,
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
      setProgress(`Comprobando ${index + 1} de ${selected.length}…`);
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
    setProgress(`${count} nuevas · ${duplicates} repetidas · ${failed.length} fallidas`);
    if (reason) report(reason);
    else if (!duplicates) finish();
  }
  return (
    <div className="library">
      <p>
        Busca imágenes sin clave. La consulta se envía al catálogo elegido. Cota comprueba la licencia en la
        fuente antes de guardar cada foto.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(1);
        }}
        className="librarySearch"
      >
        <select
          aria-label="Catálogo"
          value={provider}
          disabled={busy}
          onChange={(e) => {
            select(e.target.value);
            clear();
          }}
        >
          <option value="commons">Commons · Openverse</option>
          <option value="met">The Met · Open Access</option>
        </select>
        <input
          required
          disabled={busy}
          aria-label="Buscar en la biblioteca"
          placeholder={provider === "met" ? "Sunflowers, vase…" : "Red fox, oak tree, bicycle…"}
          maxLength={80}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            clear();
          }}
        />
        <button type="submit" className="primary" disabled={busy || !term.trim()}>
          {busy ? <LoaderCircle className="animate-spin" /> : <Search />}Buscar
        </button>
      </form>
      {!found && !busy && (
        <div className="catalogIntro">
          <ShieldCheck />
          <h3>Solo obras identificadas como CC0</h3>
          <p>
            {provider === "met"
              ? "Obras de dominio público con imágenes de acceso abierto de The Metropolitan Museum of Art."
              : "Openverse localiza las fotos. Wikimedia Commons confirma la versión, el autor disponible y la licencia."}
          </p>
          <p>
            Busca también en inglés. Abre la ficha de cada obra para revisar posibles restricciones sobre
            personas, marcas o contenido de terceros.
          </p>
        </div>
      )}
      {found && (
        <>
          <div className="row">
            <strong>{found.items.length} resultados compatibles</strong>
            <div className="grow" />
            <button
              type="button"
              disabled={busy || page === 1}
              onClick={() => search(page - 1)}
              title="Página anterior"
            >
              <ArrowLeft />
            </button>
            <small>Página {page}</small>
            <button
              type="button"
              disabled={busy || !found.more || page >= 20}
              onClick={() => search(page + 1)}
              title="Página siguiente"
            >
              <ArrowRight />
            </button>
          </div>
          {!found.items.length && (
            <p>No hay resultados verificados en esta página. Prueba otro término o avanza a la siguiente.</p>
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
                    <img
                      alt=""
                      loading="lazy"
                      src={
                        browserOnly()
                          ? `/api/catalog?provider=${s.provider}&id=${s.id}&thumb=1`
                          : `/api/library-thumb?provider=${s.provider}&id=${s.id}`
                      }
                    />
                    <span>{checked && <Check />}</span>
                    <strong className="truncate" title={s.title}>
                      {s.title}
                    </strong>
                    <small className="truncate">{s.author || "Autor sin indicar"}</small>
                  </button>
                  <div className="row">
                    <a href={s.source} target="_blank" rel="noreferrer">
                      Ver ficha <ExternalLink />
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
              He revisado las fichas y los derechos aplicables a mi uso.
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy || !confirmed || !selected.length}
              onClick={add}
            >
              <ArrowDownToLine />
              Importar {selected.length}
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
        `${row.added} imágenes nuevas · ${row.boxes} cajas · ${row.duplicates} duplicadas. Revisa los borradores antes de entrenar.`,
      );
    } catch (e) {
      report((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="form">
      <p>
        Las anotaciones se importan como borradores. Las imágenes repetidas conservan sus cajas y decisiones.
      </p>
      <label>
        Formato
        <select disabled={busy || !!result} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="yolo">YOLO Detect</option>
          <option value="coco">COCO Detection</option>
        </select>
      </label>
      <p>
        {kind === "yolo"
          ? "Incluye images/, labels/ y data.yaml o classes.txt. Sin lista de clases se aplica el orden del proyecto."
          : "Incluye los JSON de detección y las imágenes a las que apuntan. Los nombres deben coincidir con las clases o sus alias."}
      </p>
      <label className="drop">
        <FileArchive />
        {file?.name ?? "Seleccionar archivo ZIP"}
        <input
          type="file"
          accept=".zip"
          disabled={busy || !!result}
          onChange={(e) => setFile(e.target.files?.[0])}
        />
        <small>160 MB comprimidos · 512 MB descomprimidos</small>
      </label>
      {result ? (
        <>
          <p>{result}</p>
          <button type="button" className="primary" onClick={finish}>
            Revisar imágenes
          </button>
        </>
      ) : (
        <button type="button" className="primary" disabled={!file || busy} onClick={upload}>
          {busy ? "Importando…" : "Importar dataset"}
        </button>
      )}
    </div>
  );
}
