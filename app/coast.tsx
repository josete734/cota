import { useEffect, useRef } from "react";

// A projected height field. Each column keeps only the visible side of the ridge.
export function Coast({ portrait = false }: { portrait?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      phase = 0;
    function paint(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = w * scale;
      canvas.height = h * scale;
      ctx.scale(scale, scale);
      const step = Math.max(3, Math.min(w, h) / 90);
      const peak = (x: number, y: number, a: number, b: number, r: number) =>
        Math.exp(-((x - a) ** 2 + (y - b) ** 2) / r);
      ctx.fillStyle = "#203ce1";
      for (let col = 0; col < w + step; col += step) {
        let high = h + step;
        for (let i = 0; i < 130; i++) {
          const x = col / w,
            z = i / 130;
          const height =
            0.55 * peak(x, z, 0.58, 0.55, 0.047) +
            0.34 * peak(x, z, 0.94, 0.46, 0.033) +
            0.25 * peak(x, z, 0.23, 0.7, 0.04);
          const ripple =
            Math.sin(23 * x + 6 * z + phase) * 0.042 +
            Math.cos(14 * z - 9 * x - phase) * 0.034 +
            Math.sin(46 * x - 16 * z) * 0.015;
          const y = h * (1.18 - 0.68 * z - height + ripple);
          if (y >= high - step * 0.36) continue;
          high = y;
          ctx.globalAlpha = Math.min(1, (1.13 - z * 0.7 + height) * Math.min(1, x * 8));
          ctx.beginPath();
          ctx.arc(col, y, step * (0.42 - 0.26 * z + height * 0.19), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(canvas, ctx));
    };
    const move = (e: PointerEvent) => {
      if (!motion.matches) {
        phase = (e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth - 0.5;
        redraw();
      }
    };
    canvas.addEventListener("pointermove", move);
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    redraw();
    return () => {
      observer.disconnect();
      canvas.removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div className={portrait ? "coast portrait" : "coast"} aria-hidden="true">
      <canvas ref={ref} />
      <div className="summit">
        <span>Ridge</span>
        <i />
        <i />
      </div>
      <div className="crossmark">+</div>
      <div className="survey">COTA / 01</div>
    </div>
  );
}
