import {
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  Scan,
  SquareDashed,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import {
  api,
  type Box,
  clamp,
  color,
  type Detail,
  merge,
  move,
  type Point,
  rectangle,
  type Split,
  splits,
  votes,
} from "./domain";
import { PhotoImage } from "./photo";

type Drag = { start: Point; index: number; box?: Box; anchor?: Point };
type Props = {
  detail: Detail;
  labels: string[];
  next: (offset: number) => void;
  afterSave: (advance: boolean) => void;
  dirty: (changed: boolean) => void;
  report: (message: string) => void;
  run: () => void;
  position: number;
  total: number;
};

export function Editor({ detail, labels, next, afterSave, dirty, report, run, position, total }: Props) {
  const { image: photo, predictions } = detail;
  const [boxes, setBoxes] = useState<Box[]>(photo.boxes);
  const [history, setHistory] = useState<Box[][]>([]);
  const [future, setFuture] = useState<Box[][]>([]);
  const [selected, select] = useState(-1);
  const [label, setLabel] = useState(labels[0]);
  const [drawing, draw] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [shown, show] = useState(true);
  const [saving, setSaving] = useState(false);
  const [split, setSplit] = useState(photo.split);
  const [job, setJob] = useState<number>();
  const [ignored, ignore] = useState<string[]>([]);
  const [hover, setHover] = useState<string>();
  const [temp, setTemp] = useState<Box>();
  const drag = useRef<Drag | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const source = predictions.find((p) => p.job === job) ?? predictions[0];
  const latest = predictions.filter((p, i) => predictions.findIndex((a) => a.source === p.source) === i);
  const compare = job === -1 && latest.length > 1;
  const proposals = (compare ? latest : source ? [source] : [])
    .flatMap((p) => p.boxes.map((b, i) => ({ ...b, ref: `${p.job}.${i}`, origin: p })))
    .filter((b) => !ignored.includes(b.ref) && !boxes.some((a) => a.ref === b.ref));
  function pick(b: (typeof proposals)[number]): Box {
    const { origin: _origin, ...box } = b;
    return box;
  }
  const altered = JSON.stringify(boxes) !== JSON.stringify(photo.boxes) || split !== photo.split;
  useEffect(() => {
    dirty(altered);
    return () => dirty(false);
  }, [altered, dirty]);
  function edit(value: Box[], index = -1) {
    setHistory((h) => [...h.slice(-49), boxes]);
    setFuture([]);
    setBoxes(value);
    select(index);
  }
  function undo() {
    if (!history.length) return;
    setFuture([boxes, ...future]);
    setBoxes(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    select(-1);
  }
  function redo() {
    if (!future.length) return;
    setHistory([...history, boxes]);
    setBoxes(future[0]);
    setFuture(future.slice(1));
    select(-1);
  }
  async function save(approve: boolean) {
    if (saving) return;
    if (
      approve &&
      !boxes.length &&
      !window.confirm("¿Confirmar que la imagen no tiene objetos de tus clases? Se incluirá como negativa.")
    )
      return;
    if (
      approve &&
      boxes.length &&
      proposals.length &&
      !window.confirm("Quedan propuestas sin aceptar. ¿Aprobar solo las cajas que has elegido?")
    )
      return;
    setSaving(true);
    try {
      await api("review", { id: photo.id, version: photo.version, boxes, split, reviewed: approve });
      dirty(false);
      afterSave(approve);
    } catch (e) {
      report((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  function point(e: PointerEvent): Point {
    const area = canvas.current?.getBoundingClientRect();
    if (!area) throw new Error("Editor no disponible.");
    return { x: clamp((e.clientX - area.left) / area.width), y: clamp((e.clientY - area.top) / area.height) };
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    const target = e.target as HTMLElement;
    const index = drawing ? -1 : Number(target.closest<HTMLElement>("[data-index]")?.dataset.index ?? -1);
    select(index);
    if (!drawing && index === -1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = boxes[index],
      corner = target.dataset.corner;
    drag.current = {
      start: point(e),
      index,
      box,
      anchor:
        corner && box
          ? { x: box.x + (corner.includes("l") ? box.w : 0), y: box.y + (corner.includes("t") ? box.h : 0) }
          : undefined,
    };
  }
  function dragTo(e: PointerEvent) {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    const p = point(e);
    if (!d.box) return rectangle(d.start, p, label);
    if (d.anchor) return { ...d.box, ...rectangle(d.anchor, p, d.box.label) };
    return move(d.box, p.x - d.start.x, p.y - d.start.y);
  }
  function finish(e: PointerEvent) {
    const d = drag.current,
      b = dragTo(e);
    if (!e.isPrimary) return;
    if (d && b && b.w * photo.width >= 2 && b.h * photo.height >= 2) {
      if (!d.box) {
        edit([...boxes, b], boxes.length);
        draw(false);
      } else if (JSON.stringify(b) !== JSON.stringify(d.box))
        edit(
          boxes.map((old, i) => (i === d.index ? b : old)),
          d.index,
        );
    }
    setTemp(undefined);
    drag.current = null;
  }
  // The handler needs the current edit history and selection on every render.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement)?.closest("input,textarea,select,button:focus-visible")
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft") next(-1);
      if (e.key === "ArrowRight") next(1);
      if (e.key.toLowerCase() === "b") {
        draw(true);
        select(-1);
      }
      if (e.key === "Escape") {
        draw(false);
        select(-1);
        drag.current = null;
        setTemp(undefined);
      }
      if (e.key.toLowerCase() === "h") show(!shown);
      if (e.key === "Enter" && !e.repeat) void save(true);
      if ((e.key === "Delete" || e.key === "Backspace") && selected >= 0) {
        e.preventDefault();
        edit(boxes.filter((_, i) => i !== selected));
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function overlay(b: Box, i: number, proposal = false) {
    const active = !proposal && selected === i;
    const stroke = color(labels, b.label);
    return (
      <div
        key={proposal ? b.ref : i}
        data-index={proposal ? undefined : i}
        className={`box ${proposal ? "proposal" : ""} ${active ? "active" : ""} ${b.ref && hover === b.ref ? "lit" : ""}`}
        style={{
          left: `${b.x * 100}%`,
          top: `${b.y * 100}%`,
          width: `${b.w * 100}%`,
          height: `${b.h * 100}%`,
          color: stroke,
        }}
      >
        <span className="boxlabel" style={{ background: stroke, top: b.y < 0.06 ? "0" : undefined }}>
          {b.label}
          {proposal && b.score !== undefined && <span className="wide"> {Math.round(b.score * 100)}%</span>}
        </span>
        {active && ["tl", "tr", "bl", "br"].map((c) => <i key={c} className={c} data-corner={c} />)}
      </div>
    );
  }
  return (
    <>
      <section className="workspace">
        <div className="filebar">
          <strong className="truncate">{photo.name}</strong>
          <small>
            {photo.width} × {photo.height}
          </small>
          <div className="grow" />
          <button type="button" title="Anterior (←)" onClick={() => next(-1)} disabled={!position}>
            <ChevronLeft />
          </button>
          <small>
            {position + 1} / {total}
          </small>
          <button
            type="button"
            title="Siguiente (→)"
            disabled={position === total - 1}
            onClick={() => next(1)}
          >
            <ChevronRight />
          </button>
        </div>
        <div className="viewport">
          <div className="surface" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
            <div
              ref={canvas}
              className={`canvas ${drawing ? "drawing" : ""}`}
              style={{
                width: `min(100cqw, ${(100 * photo.width) / photo.height}cqh)`,
                aspectRatio: `${photo.width}/${photo.height}`,
              }}
              onPointerDown={start}
              onPointerMove={(e) => {
                if (drag.current) setTemp(dragTo(e));
              }}
              onPointerUp={finish}
              onPointerCancel={() => {
                drag.current = null;
                setTemp(undefined);
              }}
            >
              <PhotoImage id={photo.id} name={photo.name} />
              {shown && proposals.map((b, i) => overlay(b, i, true))}
              {boxes.map((b, i) => overlay(temp && drag.current?.index === i ? temp : b, i))}
              {temp && drag.current?.index === -1 && overlay(temp, -1)}
            </div>
          </div>
        </div>
        <div className="tools">
          <button
            type="button"
            className={!drawing ? "chosen" : ""}
            onClick={() => draw(false)}
            title="Seleccionar y mover (Esc)"
          >
            <MousePointer2 />
          </button>
          <button
            type="button"
            className={drawing ? "chosen" : ""}
            onClick={() => {
              draw(true);
              select(-1);
            }}
            title="Dibujar caja (B)"
          >
            <SquareDashed />
          </button>
          <select
            aria-label="Clase para dibujar"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              draw(true);
              select(-1);
            }}
          >
            {labels.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <span />
          <button type="button" disabled={!history.length} title="Deshacer" onClick={undo}>
            <Undo2 />
          </button>
          <button type="button" disabled={!future.length} title="Rehacer" onClick={redo}>
            <Redo2 />
          </button>
          <button
            type="button"
            title="Mostrar u ocultar propuestas (H)"
            className={shown ? "chosen" : ""}
            onClick={() => show(!shown)}
          >
            {shown ? <Eye /> : <EyeOff />}
          </button>
          <div className="grow" />
          <button
            type="button"
            title="Acercar menos"
            disabled={zoom <= 1}
            onClick={() => setZoom(zoom - 0.5)}
          >
            <Minus />
          </button>
          <small>{zoom * 100}%</small>
          <button type="button" title="Acercar" disabled={zoom >= 5} onClick={() => setZoom(zoom + 0.5)}>
            <Plus />
          </button>
          <button type="button" title="Ajustar" onClick={() => setZoom(1)}>
            <Maximize />
          </button>
        </div>
      </section>
      <aside className="inspector">
        <div className="scroll">
          {photo.provenance?.source && (
            <div className="section credits">
              <a href={photo.provenance.source} target="_blank" rel="noreferrer">
                {photo.provenance.provider === "commons" ? "Wikimedia Commons" : "The Met"} ·{" "}
                {photo.provenance.license} ↗
              </a>
              <small className="truncate">{photo.provenance.author || photo.provenance.title}</small>
            </div>
          )}
          <div className="section">
            <div className="row">
              <h3>Propuestas</h3>
              <span className="number">{proposals.length}</span>
              <div className="grow" />
              <button type="button" title="Autoetiquetar" onClick={run}>
                <Scan />
              </button>
            </div>
            {!source ? (
              <p>Ejecuta un modelo o dibuja una caja con la tecla B.</p>
            ) : (
              <>
                <select
                  className="w-full"
                  aria-label="Resultados del modelo"
                  value={compare ? -1 : source.job}
                  onChange={(e) => setJob(Number(e.target.value))}
                >
                  {latest.length > 1 && <option value={-1}>Comparar últimos resultados</option>}
                  {predictions.map((p) => (
                    <option key={p.job} value={p.job}>
                      #{p.job} · {p.source} ({p.boxes.length})
                    </option>
                  ))}
                </select>
                {compare ? (
                  <p>
                    {latest.map((p) => `#${p.job} ${p.source} · ${p.error || p.boxes.length}`).join(" / ")}
                  </p>
                ) : source.error ? (
                  <p className="error">{source.error}</p>
                ) : !source.boxes.length ? (
                  <p>Sin detecciones. Comprueba la imagen antes de aprobarla.</p>
                ) : null}
                {proposals.map((b) => {
                  const agreement = votes(b, b.origin, latest);
                  return (
                    <fieldset
                      key={b.ref}
                      aria-label={b.label}
                      className="row annotation"
                      onMouseEnter={() => setHover(b.ref)}
                      onMouseLeave={() => setHover(undefined)}
                    >
                      <span className="swatch" style={{ background: color(labels, b.label) }} />
                      {compare && <small>#{b.origin.job}</small>}
                      <strong className="truncate">{b.label}</strong>
                      {agreement > 1 && (
                        <small title="Modelos con la misma clase y al menos un 50 % de solapamiento">
                          ×{agreement}
                        </small>
                      )}
                      <div className="grow" />
                      {b.score !== undefined && <small>{Math.round(b.score * 100)}%</small>}
                      <button
                        type="button"
                        title="Aceptar propuesta"
                        onClick={() => edit([...boxes, pick(b)], boxes.length)}
                      >
                        <Check />
                      </button>
                      <button
                        type="button"
                        title="Descartar propuesta de esta vista"
                        onClick={() => ignore([...ignored, b.ref])}
                      >
                        <X />
                      </button>
                    </fieldset>
                  );
                })}
                {!!proposals.length && (
                  <button
                    type="button"
                    className="outline w-full"
                    onClick={() => edit(merge(boxes, proposals.map(pick)))}
                  >
                    Aceptar sin duplicados
                  </button>
                )}
                {!!ignored.length && (
                  <button type="button" className="link" onClick={() => ignore([])}>
                    Recuperar descartadas
                  </button>
                )}
              </>
            )}
          </div>
          <div className="section">
            <div className="row">
              <h3>Mis cajas</h3>
              <span className="number">{boxes.length}</span>
            </div>
            {!boxes.length && (
              <p>Las cajas confirmadas aparecerán aquí. Puedes moverlas y ajustar las esquinas.</p>
            )}
            {boxes.map((b, i) => (
              <div className={`row annotation ${i === selected ? "selected" : ""}`} key={b.ref ?? i}>
                <button
                  type="button"
                  title="Seleccionar caja"
                  onClick={() => {
                    select(i);
                    draw(false);
                  }}
                >
                  <span className="swatch" style={{ background: color(labels, b.label) }} />
                  {i + 1}
                </button>
                <select
                  aria-label={`Clase de la caja ${i + 1}`}
                  value={b.label}
                  onFocus={() => select(i)}
                  onChange={(e) =>
                    edit(
                      boxes.map((a, j) => (j === i ? { ...a, label: e.target.value } : a)),
                      i,
                    )
                  }
                >
                  {labels.map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
                <button
                  type="button"
                  title="Quitar caja"
                  onClick={() => edit(boxes.filter((_, j) => i !== j))}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="review">
          <div className="row">
            <small>{altered ? "Sin guardar" : photo.reviewed ? "Aprobada" : "Partición"}</small>
            <select value={split} aria-label="Partición" onChange={(e) => setSplit(e.target.value as Split)}>
              {Object.entries(splits).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          {photo.batch && <small>Se aplica a todo el grupo «{photo.batch}».</small>}
          <button type="button" disabled={saving} className="primary w-full" onClick={() => save(true)}>
            <Check />
            {boxes.length ? "Aprobar y seguir" : "Confirmar sin objetos"}
            <kbd>↵</kbd>
          </button>
          <button
            type="button"
            className="w-full"
            disabled={saving || (!altered && !photo.reviewed)}
            onClick={() => save(false)}
          >
            {photo.reviewed ? "Volver a borrador" : "Guardar borrador"}
          </button>
        </div>
      </aside>
    </>
  );
}
