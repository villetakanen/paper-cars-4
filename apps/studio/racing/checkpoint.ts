import * as THREE from 'three';
import { NOOP_RAYCAST } from '../../../src/render/autumnScenery.js';
import { CERAMIC_WHITE_HEX, LIGHT_JADE_HEX } from './paint.js';

/** Whole central tile paint bounds inside the ±0.40 asphalt road edges and ±0.50 tile seams. */
export const CHECKPOINT_PAINT_WIDTH = 0.78;
export const CHECKPOINT_PAINT_DEPTH = 0.96;

/** Subtle height lift matching the asphalt paint plane above y = 0. */
export const CHECKPOINT_PAINT_LIFT = 0.002;

const CANVAS_WIDTH = 832;
const CANVAS_HEIGHT = 1024;
const CHECKPOINT_LABEL_HEIGHT = 0.025;

export const CHECKPOINT_TILE_ANCHOR = Object.freeze({
  cornerX: CHECKPOINT_PAINT_WIDTH * 0.5,
  cornerZ: -CHECKPOINT_PAINT_DEPTH * 0.5,
  y: CHECKPOINT_LABEL_HEIGHT,
  minX: -CHECKPOINT_PAINT_WIDTH * 0.5,
  maxX: CHECKPOINT_PAINT_WIDTH * 0.5,
});

function drawCornerBracket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  sx: 1 | -1,
  sy: 1 | -1,
): void {
  const armX = 224;
  const armY = 236;
  const thick = 48;
  const chamfer = 18;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(armX, 0);
  ctx.lineTo(armX - chamfer, thick);
  ctx.lineTo(thick + 14, thick);
  ctx.lineTo(thick, thick + 14);
  ctx.lineTo(thick, armY - chamfer);
  ctx.lineTo(0, armY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSlantedRallyStripes(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  direction: 1 | -1,
): void {
  const barWidth = 22;
  const barGap = 20;
  const barHeight = 56;
  const slant = 20;

  ctx.save();
  ctx.translate(startX, startY);
  ctx.scale(direction, direction);
  for (let i = 0; i < 3; i += 1) {
    const ox = i * (barWidth + barGap);
    ctx.beginPath();
    ctx.moveTo(ox + slant, 0);
    ctx.lineTo(ox + slant + barWidth, 0);
    ctx.lineTo(ox + barWidth, barHeight);
    ctx.lineTo(ox, barHeight);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawRoadWear(ctx: CanvasRenderingContext2D): void {
  // Deterministic subtle tarmac scuffs so paint reads integrated into asphalt, never plastic.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  let seed = 0x53c01e;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < 320; i += 1) {
    const x = rand() * CANVAS_WIDTH;
    const y = rand() * CANVAS_HEIGHT;
    const w = 3 + rand() * 14;
    const h = 1.5 + rand() * 3.5;
    ctx.globalAlpha = 0.04 + rand() * 0.1;
    ctx.fillRect(x, y, w, h);
  }
  // Faint longitudinal tyre-track wear along both lanes.
  for (const laneX of [CANVAS_WIDTH * 0.28, CANVAS_WIDTH * 0.72]) {
    const trackGrad = ctx.createLinearGradient(laneX - 58, 0, laneX + 58, 0);
    trackGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    trackGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0.12)');
    trackGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = trackGrad;
    ctx.fillRect(laneX - 58, 0, 116, CANVAS_HEIGHT);
  }
  ctx.restore();
}

/** Paint the permanent omnidirectional asphalt marking for CP 01 onto an aspect-matched canvas. */
export function drawCheckpointPaintCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const padX = 24;
  const padY = 24;

  // Soft tarmac value bed suppresses Kenney's center dash behind "01" without creating a box edge.
  const padGrad = ctx.createRadialGradient(
    CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.5, 48,
    CANVAS_WIDTH * 0.5, CANVAS_HEIGHT * 0.5, CANVAS_WIDTH * 0.52,
  );
  padGrad.addColorStop(0, 'rgba(30, 35, 44, 0.42)');
  padGrad.addColorStop(0.75, 'rgba(30, 35, 44, 0.20)');
  padGrad.addColorStop(1, 'rgba(30, 35, 44, 0)');
  ctx.fillStyle = padGrad;
  ctx.fillRect(padX, padY, CANVAS_WIDTH - padX * 2, CANVAS_HEIGHT - padY * 2);

  // Thin Light Jade edge ticks tie all four sides into one whole-tile target.
  ctx.fillStyle = LIGHT_JADE_HEX;
  ctx.globalAlpha = 0.48;
  const sideTick = 12;
  ctx.fillRect(CANVAS_WIDTH * 0.5 - 78, padY + 6, 156, sideTick);
  ctx.fillRect(CANVAS_WIDTH * 0.5 - 78, CANVAS_HEIGHT - padY - 6 - sideTick, 156, sideTick);
  ctx.fillRect(padX + 6, CANVAS_HEIGHT * 0.5 - 92, sideTick, 184);
  ctx.fillRect(CANVAS_WIDTH - padX - 6 - sideTick, CANVAS_HEIGHT * 0.5 - 92, sideTick, 184);
  ctx.globalAlpha = 1;

  // Four bold Light Jade corner brackets framing the full tile symmetrically.
  drawCornerBracket(ctx, padX, padY, 1, 1);
  drawCornerBracket(ctx, CANVAS_WIDTH - padX, padY, -1, 1);
  drawCornerBracket(ctx, padX, CANVAS_HEIGHT - padY, 1, -1);
  drawCornerBracket(ctx, CANVAS_WIDTH - padX, CANVAS_HEIGHT - padY, -1, -1);

  // 180-degree-symmetric slanted rally stripes (no arrows, no chevrons, no checkers).
  drawSlantedRallyStripes(ctx, 118, 128, 1);
  drawSlantedRallyStripes(ctx, CANVAS_WIDTH - 118, CANVAS_HEIGHT - 128, -1);

  // Prominent Ceramic White "01" in bold italic Kanit.
  ctx.save();
  ctx.font = 'italic 900 410px Kanit, "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(24, 28, 36, 0.42)';
  ctx.lineWidth = 14;
  ctx.strokeText('01', CANVAS_WIDTH * 0.5 - 12, CANVAS_HEIGHT * 0.5 + 18);
  ctx.fillStyle = CERAMIC_WHITE_HEX;
  ctx.fillText('01', CANVAS_WIDTH * 0.5 - 12, CANVAS_HEIGHT * 0.5 + 18);
  ctx.restore();

  drawRoadWear(ctx);
}

export function createCheckpointPaintTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  drawCheckpointPaintCanvas(canvas);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export interface CheckpointAssembly {
  readonly group: THREE.Group;
  readonly paintMesh: THREE.Mesh;
}

export function createCheckpointAssembly(texture: THREE.CanvasTexture): CheckpointAssembly {
  const group = new THREE.Group();
  group.name = 'checkpoint-marker';

  const paintGeometry = new THREE.PlaneGeometry(CHECKPOINT_PAINT_WIDTH, CHECKPOINT_PAINT_DEPTH);
  paintGeometry.rotateX(-Math.PI / 2);
  const paintMaterial = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  paintMaterial.userData.preserveGroundColor = true;
  const paintMesh = new THREE.Mesh(paintGeometry, paintMaterial);
  paintMesh.name = 'checkpoint-asphalt-paint';
  paintMesh.position.y = CHECKPOINT_PAINT_LIFT;
  paintMesh.renderOrder = 3;
  paintMesh.raycast = NOOP_RAYCAST;

  group.add(paintMesh);

  return {
    group,
    paintMesh,
  };
}
