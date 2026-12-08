"use client";

import { useEffect, useRef } from "react";

/**
 * The ASCII heart: characters shaded from the dense core to a dotted edge, beating with a
 * lub-dub rhythm. Characters near the pointer are pushed away and drift back. Static when the
 * visitor prefers reduced motion. Decorative only.
 */

const COLUMNS = 66;
const ROWS = 30;
const RAMP = ".:-=+*#%@";
const BEATS_PER_SECOND = 64 / 60;

/** The classic heart curve: negative inside, zero on the outline. */
function heartField(x: number, y: number): number {
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y;
}

/**
 * Finds the scale of heart whose outline passes through (x, y), by binary search: the point is
 * inside the heart scaled by k exactly when (x / k, y / k) is inside the base heart.
 */
function extentOf(x: number, y: number): number {
  let low = 0.001;
  let high = 4;
  for (let step = 0; step < 28; step++) {
    const middle = (low + high) / 2;
    if (heartField(x / middle, y / middle) <= 0) high = middle;
    else low = middle;
  }
  return high;
}

/** A soft two-part heartbeat (lub, then dub), 0 at rest and 1 at the strongest beat. */
function beat(seconds: number): number {
  const phase = (seconds * BEATS_PER_SECOND) % 1;
  const pulse = (center: number, width: number) =>
    Math.exp(-((phase - center) ** 2) / (2 * width * width));
  return Math.min(1, pulse(0.08, 0.035) + 0.55 * pulse(0.26, 0.04));
}

/** Stable pseudo-random value in [0, 1) for a cell. */
function noise(column: number, row: number): number {
  const v = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

interface Cell {
  column: number;
  row: number;
  /** Heart-space coordinates before the beat scales them. */
  x: number;
  y: number;
  /**
   * The size of heart whose outline passes through this cell, relative to the base heart: below 1
   * means inside. Precomputed so each frame only compares it with the beat's scale.
   */
  extent: number;
  /** Pointer displacement in pixels, eased back to zero. */
  dx: number;
  dy: number;
}

export function Heart({ small = false }: { small?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pointer = { x: 0, y: 0, active: false };
    let color = "#d7263d";
    let cellWidth = 7;
    let cellHeight = 11;
    let frame = 0;

    const cells: Cell[] = [];
    for (let row = 0; row < ROWS; row++) {
      for (let column = 0; column < COLUMNS; column++) {
        cells.push({
          column,
          row,
          x: ((column + 0.5) / COLUMNS - 0.5) * 3.0,
          y: (0.5 - (row + 0.5) / ROWS) * 2.75 + 0.18,
          extent: 0,
          dx: 0,
          dy: 0,
        });
      }
    }

    for (const cell of cells) cell.extent = extentOf(cell.x, cell.y);

    const size = () => {
      const style = getComputedStyle(canvas);
      const fontSize = parseFloat(style.fontSize) || 11;
      color = getComputedStyle(document.documentElement).getPropertyValue("--red").trim() || color;
      context.font = `${fontSize}px ${style.fontFamily}`;
      cellWidth = context.measureText("M").width;
      cellHeight = fontSize * 1.05;
      const width = Math.ceil(COLUMNS * cellWidth);
      const height = Math.ceil(ROWS * cellHeight);
      const ratio = window.devicePixelRatio || 1;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.font = `${fontSize}px ${style.fontFamily}`;
      context.textBaseline = "top";
      context.textAlign = "center";
    };

    const paint = (seconds: number, dt: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      const scale = 1 + 0.07 * (still ? 0 : beat(seconds));
      const reach = cellWidth * 9;
      for (const cell of cells) {
        // The heart swells with each beat: a cell is inside while its extent is below the scale.
        const ratio = cell.extent / scale;
        const flicker = still
          ? 0
          : (noise(cell.column, cell.row + Math.floor(seconds * 6)) - 0.5) * 0.1;
        let strength: number;
        if (ratio <= 1) {
          // Dots at the rim, dense characters at the core, lit from the upper left.
          const depth = 1 - ratio;
          const light = -cell.x * 0.12 + cell.y * 0.1;
          strength = Math.max(
            0.1,
            Math.min(1, 0.12 + 0.95 * Math.pow(depth, 0.55) + light + flicker),
          );
        } else if (ratio < 1.07 && noise(cell.column, cell.row) > 0.6) {
          strength = 0.05; // a sparse dotted halo just outside the edge
        } else {
          continue;
        }

        const homeX = (cell.column + 0.5) * cellWidth;
        const homeY = cell.row * cellHeight;
        if (!still) {
          // Push characters away from the pointer, then ease them home.
          if (pointer.active) {
            const ox = homeX + cell.dx - pointer.x;
            const oy = homeY + cell.dy - pointer.y;
            const distance = Math.hypot(ox, oy);
            if (distance < reach && distance > 0.01) {
              const push = (1 - distance / reach) ** 2 * 90 * dt;
              cell.dx += (ox / distance) * push * cellWidth;
              cell.dy += (oy / distance) * push * cellWidth;
            }
          }
          const ease = Math.min(1, dt * 3.2);
          cell.dx -= cell.dx * ease;
          cell.dy -= cell.dy * ease;
        }

        const glyph = RAMP[Math.min(RAMP.length - 1, Math.floor(strength * RAMP.length))] ?? ".";
        context.globalAlpha = 0.28 + strength * 0.72;
        context.fillStyle = color;
        context.fillText(glyph, homeX + cell.dx, homeY + cell.dy);
      }
      context.globalAlpha = 1;
    };

    size();
    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    if (!still) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
    }

    const start = performance.now();
    let last = start;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      paint((now - start) / 1000, dt);
      frame = requestAnimationFrame(tick);
    };
    if (still) paint(0, 0);
    else frame = requestAnimationFrame(tick);

    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const resize = () => {
      size();
      if (still) paint(0, 0);
    };
    scheme.addEventListener("change", resize);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      scheme.removeEventListener("change", resize);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className={small ? "heart small" : "heart"} aria-hidden="true" />;
}
