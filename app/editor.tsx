import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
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
import {
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  api,
  type Box,
  clamp,
  color,
  type Detail,
  merge,
  modKey,
  move,
  origins,
  type Point,
  plural,
  rectangle,
  runName,
  type Split,
  splits,
  votes,
} from "./domain";
import { Ask } from "./forms";
import { PhotoImage } from "./photo";

type Drag = { start: Point; index: number; box?: Box; anchor?: Point };
type Props = {
  detail: Detail;
  project: number;
  labels: string[];
  next: (offset: number) => void;
  afterSave: (advance: boolean) => void;
  afterDelete: () => void;
  dirty: (changed: boolean) => void;
  report: (message: string) => void;
  run: () => void;
  position: number;
  total: number;
};

export function Editor({
  project,
  detail,
  labels,
  next,
  afterSave,
  afterDelete,
  dirty,
  report,
  run,
  position,
  total,
}: Props) {
  const { image: photo, predictions } = detail;
  const ask = useContext(Ask);
  const [boxes, setBoxes] = useState<Box[]>(photo.boxes);
  const [history, setHistory] = useState<Box[][]>([]);
  const [future, setFuture] = useState<Box[][]>([]);
  const [selected, setSelected] = useState(-1);
  function select(index: number) {
    if (index !== selected) cancelShape();
    setSelected(index);
  }
  const lastEdit = useRef(0);
  const [tracing, trace] = useState(false);
  const [method, chooseMethod] = useState("grabcut");
  const [shape, setShape] = useState<"polygon" | "keypoints" | null>(null);
  const [points, place] = useState<[number, number][]>([]);
  function cancelShape() {
    setShape(null);
    place([]);
  }
  function replaceShape(update: Partial<Box>) {
    edit(
      boxes.map((b, i) => (i === selected ? { ...b, ...update } : b)),
      selected,
    );
    cancelShape();
  }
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
  const [minScore, setMinScore] = useState(0);
  const [agreementOnly, setAgreementOnly] = useState(false);
  const [proposalSort, setProposalSort] = useState("confidence");
  const drag = useRef<Drag | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const focus = useRef({ x: 0, y: 0, zoom: 1 });
  // Keep the point under the cursor, or the center for the buttons, still while the image grows.
  const scale = useCallback((change: (zoom: number) => number, at?: { x: number; y: number }) => {
    const area = viewport.current?.getBoundingClientRect();
    if (!area) return;
    setZoom((zoom) => {
      focus.current = {
        x: at ? at.x - area.x : area.width / 2,
        y: at ? at.y - area.y : area.height / 2,
        zoom,
      };
      return clamp(change(zoom), 1, 5);
    });
  }, []);
  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area) return;
    const { x, y, zoom: before } = focus.current;
    area.scrollLeft = ((area.scrollLeft + x) * zoom) / before - x;
    area.scrollTop = ((area.scrollTop + y) * zoom) / before - y;
    focus.current.zoom = zoom;
  }, [zoom]);
  // Pinch and Ctrl + wheel would zoom the whole page. React listeners are passive and cannot prevent it.
  useEffect(() => {
    const area = viewport.current;
    if (!area) return;
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      scale((zoom) => zoom * Math.exp(-e.deltaY / 200), e);
    }
    area.addEventListener("wheel", wheel, { passive: false });
    return () => area.removeEventListener("wheel", wheel);
  }, [scale]);
  const source = predictions.find((p) => p.job === job) ?? predictions[0];
  const latest = predictions.filter((p, i) => predictions.findIndex((a) => a.source === p.source) === i);
  const compare = job === -1 && latest.length > 1;
  const candidates = (compare ? latest : source ? [source] : [])
    .flatMap((p) => p.boxes.map((b, i) => ({ ...b, ref: `${p.job}.${i}`, origin: p })))
    .filter((b) => !ignored.includes(b.ref) && !boxes.some((a) => a.ref === b.ref));
  const proposals = candidates
    .filter(
      (b) => (b.score ?? 0) >= minScore && (!agreementOnly || !compare || votes(b, b.origin, latest) >= 2),
    )
    .sort((a, b) =>
      proposalSort === "class"
        ? a.label.localeCompare(b.label, "en")
        : proposalSort === "agreement"
          ? votes(b, b.origin, latest) - votes(a, a.origin, latest) || (b.score ?? -1) - (a.score ?? -1)
          : (b.score ?? -1) - (a.score ?? -1),
    );
  const selectedBox = selected >= 0 ? boxes[selected] : undefined;
  function pick(b: (typeof candidates)[number]): Box {
    const { origin: _origin, ...box } = b;
    return box;
  }
  const altered = JSON.stringify(boxes) !== JSON.stringify(photo.boxes) || split !== photo.split;
  useEffect(() => {
    dirty(altered || points.length > 0);
    return () => dirty(false);
  }, [altered, dirty, points.length]);
  function edit(value: Box[], index = -1) {
    lastEdit.current++;
    setHistory((h) => [...h.slice(-49), boxes]);
    setFuture([]);
    setBoxes(value);
    select(index);
  }
  function undo() {
    if (!history.length) return;
    lastEdit.current++;
    setFuture([boxes, ...future]);
    setBoxes(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    select(-1);
  }
  function redo() {
    if (!future.length) return;
    lastEdit.current++;
    setHistory([...history, boxes]);
    setBoxes(future[0]);
    setFuture(future.slice(1));
    select(-1);
  }
  function duplicateSelected() {
    if (!selectedBox) return;
    edit([...boxes, { ...selectedBox, ref: undefined }], boxes.length);
  }
  function nudgeSelected(dx: number, dy: number, large = false) {
    if (!selectedBox) return;
    const step = large ? 10 : 1;
    edit(
      boxes.map((box, index) =>
        index === selected ? move(box, (dx * step) / photo.width, (dy * step) / photo.height) : box,
      ),
      selected,
    );
  }
  async function save(approve: boolean) {
    if (shape || tracing) {
      report("Finish the current shape before saving.");
      return;
    }
    if (saving) return;
    if (
      approve &&
      !boxes.length &&
      !(await ask({
        title: "Approve without boxes?",
        text: "The image becomes a negative example. Confirm that it shows no objects from your classes.",
        action: "Approve",
      }))
    )
      return;
    if (
      approve &&
      boxes.length &&
      candidates.length &&
      !(await ask({
        title: "Leave the open suggestions out?",
        text: `Only the ${plural(boxes.length, "box", "boxes")} in My boxes will be approved. ${plural(candidates.length, "suggestion")} will be left out.`,
        action: "Approve",
      }))
    )
      return;
    setSaving(true);
    try {
      await api("review", { id: photo.id, version: photo.version, boxes, split, reviewed: approve });
      if (!live.current) return;
      dirty(false);
      afterSave(approve);
    } catch (e) {
      if (live.current) report((e as Error).message);
    } finally {
      if (live.current) setSaving(false);
    }
  }
  async function remove() {
    if (
      saving ||
      !(await ask({
        title: "Delete this image?",
        text: "Its boxes and suggestions go with it. Cota saves a version first, so you can recover the image from Studio → Versions.",
        action: "Delete image",
        danger: true,
      }))
    )
      return;
    setSaving(true);
    try {
      await api("studio", { action: "remove_images", project, ids: [photo.id], confirm: true });
      if (!live.current) return;
      dirty(false);
      afterDelete();
    } catch (e) {
      if (live.current) report((e as Error).message);
    } finally {
      if (live.current) setSaving(false);
    }
  }
  function point(e: PointerEvent): Point {
    const area = canvas.current?.getBoundingClientRect();
    if (!area) throw new Error("Editor unavailable.");
    return { x: clamp((e.clientX - area.left) / area.width), y: clamp((e.clientY - area.top) / area.height) };
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary) return;
    if (shape && selectedBox) {
      const p = point(e);
      const u = (p.x - selectedBox.x) / selectedBox.w,
        v = (p.y - selectedBox.y) / selectedBox.h;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && points.length < (shape === "polygon" ? 512 : 128))
        place((previous) =>
          previous.length < (shape === "polygon" ? 512 : 128) ? [...previous, [u, v]] : previous,
        );
      return;
    }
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
  // A clicked button would keep the focus and take the next Enter.
  useEffect(() => {
    function release(e: globalThis.MouseEvent) {
      const button = (e.target as HTMLElement).closest("button");
      if (e.detail && button && !button.closest("dialog")) button.blur();
    }
    window.addEventListener("click", release);
    return () => window.removeEventListener("click", release);
  }, []);
  // The row of a suggestion disappears once used. The keyboard focus moves to the next one.
  function handover(e: MouseEvent<HTMLButtonElement>) {
    const row = e.currentTarget.closest("fieldset");
    const same = `button[title="${e.currentTarget.title}"]`;
    const next = row?.nextElementSibling?.querySelector<HTMLElement>(same);
    if (!e.detail) (next ?? row?.previousElementSibling?.querySelector<HTMLElement>(same))?.focus();
  }
  // The handler needs the current edit history and selection on every render.
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (saving) return;
      if (shape) {
        if (e.key === "Escape") cancelShape();
        return;
      }
      const target = e.target as HTMLElement;
      if (document.querySelector("dialog[open]") || target.closest("input,textarea,select")) return;
      // Enter and Space belong to the focused control.
      if (["Enter", " "].includes(e.key) && target.closest("a,button,summary")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (altered) void save(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (selectedBox && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const [dx, dy] = directions[e.key as keyof typeof directions];
        nudgeSelected(dx, dy, e.shiftKey);
      } else {
        if (e.key === "ArrowLeft") next(-1);
        if (e.key === "ArrowRight") next(1);
      }
      if (/^[1-9]$/.test(e.key) && labels[Number(e.key) - 1]) {
        const nextLabel = labels[Number(e.key) - 1];
        setLabel(nextLabel);
        if (selectedBox)
          edit(
            boxes.map((box, index) => (index === selected ? { ...box, label: nextLabel } : box)),
            selected,
          );
        else {
          draw(true);
          select(-1);
        }
      }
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
        <svg className="shapeOverlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {b.polygon && (
            <polygon
              points={b.polygon.map(([x, y]) => [100 * x, 100 * y].join(",")).join(" ")}
              fill={stroke}
              fillOpacity={0.28}
              stroke={stroke}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {active && shape === "polygon" && (
            <polyline
              points={points.map(([x, y]) => [100 * x, 100 * y].join(",")).join(" ")}
              fill="none"
              stroke="white"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
            />
          )}
          {Array.from(
            new Map(
              [...(b.keypoints ?? []), ...(active ? points : [])].map((p) => [p.join(","), p]),
            ).values(),
          ).map(([x, y]) => (
            <circle
              cx={x * 100}
              cy={y * 100}
              r="1.5"
              key={`${x}-${y}`}
              stroke={stroke}
              fill="white"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <span
          className="boxlabel"
          style={{
            background: stroke,
            ...(proposal && boxes.length
              ? { top: "auto", bottom: b.y + b.h > 0.94 ? 0 : "-21px", borderRadius: "0 0 3px 3px" }
              : { top: b.y < 0.06 ? 0 : undefined }),
          }}
        >
          {b.label}
          {proposal && b.score !== undefined && <span className="wide"> {Math.round(b.score * 100)}%</span>}
        </span>
        {active && ["tl", "tr", "bl", "br"].map((c) => <i key={c} className={c} data-corner={c} />)}
      </div>
    );
  }
  return (
    <>
      <section className="workspace" inert={saving}>
        <div className="filebar">
          <strong className="truncate">{photo.name}</strong>
          <small>
            {photo.width} × {photo.height}
          </small>
          <button type="button" title="Delete image" disabled={saving} onClick={remove}>
            <Trash2 />
          </button>
          <div className="grow" />
          <button type="button" title="Previous (←)" onClick={() => next(-1)} disabled={!position}>
            <ChevronLeft />
          </button>
          <small>
            {position + 1} / {total}
          </small>
          <button type="button" title="Next (→)" disabled={position === total - 1} onClick={() => next(1)}>
            <ChevronRight />
          </button>
        </div>
        <div className="viewport" ref={viewport}>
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
                if (
                  shape === "polygon" &&
                  selectedBox &&
                  e.buttons === 1 &&
                  points.length &&
                  points.length < 512
                ) {
                  const p = point(e),
                    u = (p.x - selectedBox.x) / selectedBox.w,
                    v = (p.y - selectedBox.y) / selectedBox.h;
                  const [x, y] = points[points.length - 1];
                  if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && Math.hypot(u - x, v - y) > 0.025)
                    place((previous) =>
                      previous.length < (shape === "polygon" ? 512 : 128) ? [...previous, [u, v]] : previous,
                    );
                } else if (drag.current) setTemp(dragTo(e));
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
            title="Select and move (Esc)"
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
            title="Draw box (B)"
          >
            <SquareDashed />
          </button>
          <select
            aria-label="Class for new boxes"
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
          <button type="button" disabled={!history.length} title={`Undo (${modKey()}Z)`} onClick={undo}>
            <Undo2 />
          </button>
          <button
            type="button"
            disabled={!future.length}
            title={`Redo (${modKey() === "⌘" ? "⇧⌘" : "Ctrl+Shift+"}Z)`}
            onClick={redo}
          >
            <Redo2 />
          </button>
          <button
            type="button"
            title="Show or hide suggestions (H)"
            className={shown ? "chosen" : ""}
            onClick={() => show(!shown)}
          >
            {shown ? <Eye /> : <EyeOff />}
          </button>
          <div className="grow" />
          <button type="button" title="Zoom out" disabled={zoom <= 1} onClick={() => scale((z) => z - 0.5)}>
            <Minus />
          </button>
          <small>{Math.round(zoom * 100)}%</small>
          <button type="button" title="Zoom in" disabled={zoom >= 5} onClick={() => scale((z) => z + 0.5)}>
            <Plus />
          </button>
          <button type="button" title="Fit" onClick={() => scale(() => 1)}>
            <Maximize />
          </button>
        </div>
      </section>
      <aside className="inspector" inert={saving}>
        <div className="scroll">
          {photo.provenance?.source && (
            <div className="section credits">
              <a href={photo.provenance.source} target="_blank" rel="noreferrer">
                {origins[photo.provenance.provider] ?? photo.provenance.provider} · {photo.provenance.license}{" "}
                ↗
              </a>
              <small className="truncate">{photo.provenance.author || photo.provenance.title}</small>
            </div>
          )}
          <div className="section">
            <div className="row">
              <h3>Suggestions</h3>
              <span className="number">
                {proposals.length}
                {proposals.length !== candidates.length ? `/${candidates.length}` : ""}
              </span>
              <div className="grow" />
              <button type="button" title="Auto-label" onClick={run}>
                <Scan />
              </button>
            </div>
            {!source ? (
              <p>Run a model or press B to draw a box.</p>
            ) : (
              <>
                <select
                  className="w-full"
                  aria-label="Model predictions"
                  value={compare ? -1 : source.job}
                  onChange={(e) => setJob(Number(e.target.value))}
                >
                  {latest.length > 1 && <option value={-1}>Compare latest results</option>}
                  {predictions.map((p) => (
                    <option key={p.job} value={p.job}>
                      #{p.job} · {runName(p.source)} ({p.boxes.length})
                    </option>
                  ))}
                </select>
                {compare ? (
                  <p>
                    {latest
                      .map((p) => `#${p.job} · ${runName(p.source)} · ${p.error || p.boxes.length}`)
                      .join(" / ")}
                  </p>
                ) : source.error ? (
                  <p className="error">{source.error}</p>
                ) : !source.boxes.length ? (
                  <p>No detections. Check the image before approving it.</p>
                ) : null}
                {!!candidates.length && (
                  <div className="proposalFilters">
                    <div className="row">
                      <select
                        aria-label="Minimum confidence"
                        value={minScore}
                        onChange={(e) => setMinScore(Number(e.target.value))}
                      >
                        <option value={0}>Any score</option>
                        <option value={0.25}>Score ≥ 25%</option>
                        <option value={0.5}>Score ≥ 50%</option>
                        <option value={0.75}>Score ≥ 75%</option>
                        <option value={0.9}>Score ≥ 90%</option>
                      </select>
                      <select
                        aria-label="Sort suggestions"
                        value={proposalSort}
                        onChange={(e) => setProposalSort(e.target.value)}
                      >
                        <option value="confidence">By confidence</option>
                        <option value="agreement">By agreement</option>
                        <option value="class">By class</option>
                      </select>
                    </div>
                    {compare && (
                      <button
                        type="button"
                        className={agreementOnly ? "outline chosen" : "outline"}
                        aria-pressed={agreementOnly}
                        onClick={() => setAgreementOnly(!agreementOnly)}
                      >
                        Only show agreement across 2+ models
                      </button>
                    )}
                    {minScore > 0 && <small>The filter excludes suggestions with no score.</small>}
                  </div>
                )}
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
                        <small title="Models predicting the same class with at least 50% overlap">
                          ×{agreement}
                        </small>
                      )}
                      <div className="grow" />
                      {b.score !== undefined && <small>{Math.round(b.score * 100)}%</small>}
                      <button
                        type="button"
                        title="Accept suggestion"
                        onClick={(e) => {
                          handover(e);
                          edit([...boxes, pick(b)], boxes.length);
                        }}
                      >
                        <Check />
                      </button>
                      <button
                        type="button"
                        title="Dismiss from this view"
                        onClick={(e) => {
                          handover(e);
                          ignore([...ignored, b.ref]);
                        }}
                      >
                        <X />
                      </button>
                    </fieldset>
                  );
                })}
                {compare && (
                  <button
                    type="button"
                    className="outline"
                    onClick={async () => {
                      const change = lastEdit.current;
                      try {
                        const response = await api<{ boxes: Box[] }>("studio", {
                          action: "consensus",
                          project,
                          id: photo.id,
                          votes: 2,
                          jobs: latest.slice(0, 6).map((p) => p.job),
                        });
                        if (!response.boxes.length) {
                          report("No objects have at least two matching predictions.");
                          return;
                        }
                        if (canvas.current && lastEdit.current === change) edit(merge(boxes, response.boxes));
                      } catch (e) {
                        report((e as Error).message);
                      }
                    }}
                  >
                    Add weighted consensus
                  </button>
                )}
                {!!proposals.length && (
                  <div className="proposalBulk">
                    <button
                      type="button"
                      className="outline"
                      onClick={() => edit(merge(boxes, proposals.map(pick)))}
                    >
                      <Check /> Accept {proposals.length} without duplicates
                    </button>
                    <button
                      type="button"
                      className="outline"
                      onClick={() => ignore([...ignored, ...proposals.map((b) => b.ref)])}
                    >
                      <X /> Dismiss visible
                    </button>
                  </div>
                )}
                {!proposals.length && !!candidates.length && (
                  <p>No suggestions match. Lower the confidence threshold or turn off agreement.</p>
                )}
                {!!ignored.length && (
                  <button type="button" className="link" onClick={() => ignore([])}>
                    Restore dismissed
                  </button>
                )}
              </>
            )}
          </div>
          <div className="section">
            <div className="row">
              <h3>My boxes</h3>
              <span className="number">{boxes.length}</span>
            </div>
            {!boxes.length && (
              <p>Your boxes will appear here. Drag to move them or use the corners to resize.</p>
            )}
            {boxes.map((b, i) => (
              <div className={`row annotation ${i === selected ? "selected" : ""}`} key={b.ref ?? i}>
                <button
                  type="button"
                  title="Select box"
                  aria-label={`Select box ${i + 1}, ${b.label}`}
                  onClick={() => {
                    select(i);
                    draw(false);
                  }}
                >
                  <span className="swatch" style={{ background: color(labels, b.label) }} />
                  {i + 1}
                </button>
                <select
                  aria-label={`Class for box ${i + 1}`}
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
                  title="Remove box"
                  aria-label={`Remove box ${i + 1}, ${b.label}`}
                  onClick={() => edit(boxes.filter((_, j) => i !== j))}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            {selectedBox && (
              <div className="boxProperties">
                <div className="row wrap shapeTools">
                  {shape ? (
                    <>
                      <small>
                        {shape === "polygon"
                          ? "Click or trace · four corners for OBB"
                          : "Click inside this box"}{" "}
                        · {plural(points.length, "point")}
                      </small>
                      <button
                        type="button"
                        className="outline"
                        disabled={!points.length}
                        onClick={() => place(points.slice(0, -1))}
                      >
                        Back
                      </button>
                      <button type="button" onClick={cancelShape}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={points.length < (shape === "polygon" ? 3 : 1)}
                        onClick={() => replaceShape({ [shape]: points })}
                      >
                        Finish
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="outline" onClick={() => setShape("polygon")}>
                        Polygon
                      </button>
                      <button type="button" className="outline" onClick={() => setShape("keypoints")}>
                        Keypoints
                      </button>
                      <select
                        aria-label="Outline method"
                        disabled={tracing}
                        value={method}
                        onChange={(e) => chooseMethod(e.target.value)}
                      >
                        <option value="grabcut">GrabCut · fast</option>
                        <option value="sam2">SAM 2.1 · tiny</option>
                        <option value="sam3">SAM 3 · own weights</option>
                      </select>
                      <button
                        type="button"
                        className="outline"
                        disabled={tracing}
                        onClick={async () => {
                          const change = lastEdit.current;
                          trace(true);
                          try {
                            const result = await api<Pick<Box, "polygon">>("studio", {
                              action: "segment",
                              method,
                              confirm: true,
                              project,
                              id: photo.id,
                              box: selectedBox,
                            });
                            if (canvas.current && change === lastEdit.current) replaceShape(result);
                          } catch (e) {
                            report((e as Error).message);
                          } finally {
                            trace(false);
                          }
                        }}
                      >
                        {tracing ? "Tracing…" : "Trace object"}
                      </button>
                      {(selectedBox.polygon || selectedBox.keypoints) && (
                        <button
                          type="button"
                          onClick={() => replaceShape({ polygon: undefined, keypoints: undefined })}
                        >
                          Clear shape
                        </button>
                      )}
                    </>
                  )}
                </div>
                <div className="row">
                  <strong>Box {selected + 1}</strong>
                  <small>{selectedBox.label}</small>
                </div>
                <div className="boxGeometry">
                  {(["x", "y", "w", "h"] as const).map((key) => (
                    <span key={key}>
                      <small>{key === "w" ? "Width" : key === "h" ? "Height" : key.toUpperCase()}</small>
                      <strong>
                        {Math.round(
                          selectedBox[key] * (key === "x" || key === "w" ? photo.width : photo.height),
                        )}{" "}
                        px
                      </strong>
                    </span>
                  ))}
                </div>
                <small>Arrow keys to move · Shift for 10 px steps</small>
                <div className="row">
                  <button
                    type="button"
                    className="outline"
                    title="Center in image"
                    onClick={() =>
                      edit(
                        boxes.map((box, index) =>
                          index === selected ? { ...box, x: (1 - box.w) / 2, y: (1 - box.h) / 2 } : box,
                        ),
                        selected,
                      )
                    }
                  >
                    <Crosshair /> Center
                  </button>
                  <button
                    type="button"
                    className="outline"
                    title={`Duplicate (${modKey()}D)`}
                    onClick={duplicateSelected}
                  >
                    <Copy /> Duplicate
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="review">
          <div className="row">
            <small>
              {altered ? "Unsaved" : photo.reviewed ? "Approved" : boxes.length ? "Draft" : "Pending"}
            </small>
            <select value={split} aria-label="Split" onChange={(e) => setSplit(e.target.value as Split)}>
              {Object.entries(splits).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          {photo.batch && <small>Applies to the entire group “{photo.batch}”.</small>}
          <button type="button" disabled={saving} className="primary w-full" onClick={() => save(true)}>
            <Check />
            {boxes.length ? "Approve and next" : "Confirm no objects"}
            <kbd>↵</kbd>
          </button>
          <button
            type="button"
            className="w-full"
            disabled={saving || (!altered && !photo.reviewed)}
            onClick={() => save(false)}
          >
            {photo.reviewed ? "Reopen draft" : "Save draft"}
          </button>
        </div>
      </aside>
    </>
  );
}
