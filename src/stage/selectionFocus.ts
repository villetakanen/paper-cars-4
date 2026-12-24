import * as THREE from 'three';
import type { TabletopSafeArea } from './assets.js';
import type { Selection, SelectionState } from './selection.js';

type Point = readonly [number, number];
type ToolMark = 'plus' | 'x';
type Cell = Selection['anchor'];
const plus: Point[] = [
  [-.14, -.5], [.14, -.5], [.14, -.14], [.5, -.14], [.5, .14], [.14, .14],
  [.14, .5], [-.14, .5], [-.14, .14], [-.5, .14], [-.5, -.14], [-.14, -.14],
];
const cross = plus.map(([x, y]): Point => [(x - y) * .85, (x + y) * .85]);
const assessmentMarks: Record<Exclude<SelectionState, 'ready'>, Point[][]> = {
  blocked: [cross],
  incomplete: [
    [[-.5, -.08], [0, -.5], [.5, -.08], [.26, -.08], [0, -.29], [-.26, -.08]],
    [[-.5, .08], [0, .5], [.5, .08], [.26, .08], [0, .29], [-.26, .08]],
  ],
  unchanged: [
    [[-.5, -.34], [.5, -.34], [.5, -.11], [-.5, -.11]],
    [[-.5, .11], [.5, .11], [.5, .34], [-.5, .34]],
  ],
};

const sides = [
  { axis: 'x', fixed: 'z', bound: 'min', direction: 1, dx: 0, dz: -1 },
  { axis: 'z', fixed: 'x', bound: 'max', direction: 1, dx: 1, dz: 0 },
  { axis: 'x', fixed: 'z', bound: 'max', direction: -1, dx: 0, dz: 1 },
  { axis: 'z', fixed: 'x', bound: 'min', direction: -1, dx: -1, dz: 0 },
] as const;
const extensionCount = 12; // Six continuous grid lines cross the perimeter of a 2×2.
let nextId = 0;

function cellEdges(points: THREE.Vector3[]) {
  const box = new THREE.Box3().setFromPoints(points);
  return sides.map(({ axis, fixed, bound, direction }) =>
    points.filter(point => Math.abs(point[fixed] - box[bound][fixed]) < 1e-5)
      .sort((a, b) => direction * (a[axis] - b[axis]))
      .filter((point, i, edge) => i === 0 || Math.abs(point[axis] - edge[i - 1]![axis]) >= 1e-5));
}

const xy = ({ x, y }: THREE.Vector2) => x.toFixed(2) + ',' + y.toFixed(2);
const path = (points: THREE.Vector2[], closed = false) =>
  'M' + points.map(xy).join('L') + (closed ? 'Z' : '');

function outlinePoints(reticle: THREE.Group): THREE.Vector3[] {
  const outline = reticle.getObjectByName('placement-hover-reticle-outline') as THREE.LineSegments | undefined;
  const position = outline?.geometry.getAttribute('position');
  if (!outline || !position) return [];
  outline.updateWorldMatrix(true, false);
  return Array.from({ length: position.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(outline.matrixWorld));
}

// Project the draped outlines so the grid follows terrain and raised roads.
export function createSelectionFocus(viewport: HTMLElement) {
  const id = 'selection-focus-' + nextId++;
  const layer = document.createElement('div');
  layer.className = 'selection-focus';
  layer.hidden = true;
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = `
    <svg width="100%" height="100%">
      <defs>
        <filter id="${id}-halo" x="-110%" y="-110%" width="320%" height="320%">
          <feGaussianBlur in="SourceAlpha" result="blur"/>
          <feComposite in="blur" in2="SourceAlpha" operator="out" result="fade"/>
          <feFlood flood-color="#000" flood-opacity=".88" result="ink"/>
          <feComposite in="ink" in2="fade" operator="in"/>
        </filter>
        <filter id="${id}-tint" x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur in="SourceAlpha" result="blur"/>
          <feComposite in="SourceAlpha" in2="blur" operator="out" result="fade"/>
          <feFlood flood-color="currentColor" flood-opacity=".54" result="ink"/>
          <feComposite in="ink" in2="fade" operator="in"/>
        </filter>
        ${Array.from({ length: extensionCount }, (_, index) => `
          <linearGradient id="${id}-line-${index}" gradientUnits="userSpaceOnUse">
            <stop class="selection-focus__extension-color" offset="0" stop-opacity=".55"/>
            <stop class="selection-focus__extension-color" offset="1" stop-opacity="0"/>
          </linearGradient>`).join('')}
      </defs>
      <path class="selection-focus__halo" filter="url(#${id}-halo)"/>
      <path class="selection-focus__anchor-tint" filter="url(#${id}-tint)"/>
      <g class="selection-focus__extensions">
        ${Array.from({ length: extensionCount }, (_, index) =>
          `<line stroke="url(#${id}-line-${index})"/>`).join('')}
      </g>
      <path class="selection-focus__anchor-corners"/>
      <path class="selection-focus__outline"/>
      <path class="selection-focus__interior"/>
      <path class="selection-focus__mark"/>
    </svg>
    <div class="selection-focus__flag"><strong></strong><small></small></div>`;
  viewport.append(layer);
  const svg = layer.querySelector('svg')!;
  const halo = svg.querySelector<SVGPathElement>('.selection-focus__halo')!;
  const tint = svg.querySelector<SVGPathElement>('.selection-focus__anchor-tint')!;
  const corners = svg.querySelector<SVGPathElement>('.selection-focus__anchor-corners')!;
  const outline = svg.querySelector<SVGPathElement>('.selection-focus__outline')!;
  const interior = svg.querySelector<SVGPathElement>('.selection-focus__interior')!;
  const mark = svg.querySelector<SVGPathElement>('.selection-focus__mark')!;
  const blurs = svg.querySelectorAll('feGaussianBlur');
  const lines = svg.querySelectorAll('line');
  const gradients = svg.querySelectorAll('linearGradient');
  const flag = layer.querySelector('div')!;
  const state = flag.querySelector('strong')!;
  const hint = flag.querySelector('small')!;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  function hide() {
    layer.hidden = true;
  }

  function show(camera: THREE.Camera, width: number, height: number, safeArea: TabletopSafeArea, selection: Selection,
    reticles: THREE.Group[], assessment: SelectionState, _rotation: number | null, label: string,
    feedback: string, terrainAnchor?: THREE.Vector3[], toolMark: ToolMark = 'plus') {
    const project = (point: THREE.Vector3) => {
      const p = point.clone().project(camera);
      return new THREE.Vector2((1 + p.x) * width / 2, (1 - p.y) * height / 2);
    };
    const cells = [selection.anchor, ...selection.cells.filter(cell =>
      cell.x !== selection.anchor.x || cell.z !== selection.anchor.z)];
    const worldCells = terrainAnchor ? [terrainAnchor] : reticles.map(outlinePoints);
    const tiles = worldCells.map((points, index) => ({ cell: cells[index]!, edges: cellEdges(points) }));
    const anchor = tiles[0]?.edges;
    if (!anchor?.every(edge => edge.length >= 2)) return hide();

    const tile = anchor.map(edge => project(edge[0]!));
    const tileBox = new THREE.Box2().setFromPoints(tile);
    const cellPixels = Math.min(...tile.map((point, i) => point.distanceTo(tile[(i + 1) % 4]!)));
    const box = new THREE.Box2();
    const perimeter: THREE.Vector2[] = [];
    let internalPath = '';
    let extensions = 0;
    const contains = ({ x, z }: Cell, dx: number, dz: number) =>
      tiles.some(({ cell }) => cell.x === x + dx && cell.z === z + dz);

    for (const [index, side] of sides.entries()) {
      // Gather the perimeter clockwise, using the draped points along each cell edge.
      const ordered = [...tiles].sort((a, b) => side.direction * (a.cell[side.axis] - b.cell[side.axis]));
      for (const { cell, edges } of ordered) {
        const edge = edges[index]!;
        if (edge.length < 2) continue;
        const projected = edge.map(project);
        projected.forEach(point => box.expandByPoint(point));
        if (!contains(cell, side.dx, side.dz)) {
          perimeter.push(...projected);
        } else if (index === 1 || index === 2) {
          internalPath += path(projected);
        }

        // Draw each shared grid line once, extending the local grade at its endpoints.
        if (index !== 1 && index !== 2 && contains(cell, side.dx, side.dz)) continue;
        for (const sign of [-1, 1]) {
          const direction = sign * side.direction;
          if (contains(cell, side.axis === 'x' ? direction : 0, side.axis === 'z' ? direction : 0)) continue;
          const i = sign < 0 ? 0 : edge.length - 1;
          const start = edge[i]!;
          const near = edge[i - sign]!;
          const cellSpan = Math.abs(edge.at(-1)![side.axis] - edge[0]![side.axis]);
          const distance = Math.abs(start[side.axis] - near[side.axis]);
          const end = start.clone().lerp(near, -.86 * cellSpan / distance);
          const a = projected[i]!;
          const b = project(end);
          const line = lines[extensions]!;
          const gradient = gradients[extensions++]!;
          for (const element of [line, gradient]) {
            element.setAttribute('x1', String(a.x));
            element.setAttribute('y1', String(a.y));
            element.setAttribute('x2', String(b.x));
            element.setAttribute('y2', String(b.y));
          }
          line.style.display = '';
        }
      }
    }
    if (box.max.x < 0 || box.min.x > width || box.max.y < 0 || box.min.y > height) return hide();
    for (let i = extensions; i < lines.length; i++) lines[i]!.style.display = 'none';
    layer.hidden = false;
    layer.dataset.assessment = assessment;
    const center = box.getCenter(new THREE.Vector2());
    const border = path(perimeter, true);
    halo.setAttribute('d', border);
    outline.setAttribute('d', border);
    interior.setAttribute('d', internalPath);
    tint.setAttribute('d', path(anchor.flatMap(edge => edge.map(project)), true));
    blurs[0]!.setAttribute('stdDeviation', (.32 * cellPixels).toFixed(2));
    blurs[1]!.setAttribute('stdDeviation', (.13 * cellPixels).toFixed(2));

    const tileAt = (u: number, v: number) =>
      tile[0]!.clone().lerp(tile[1]!, u).lerp(tile[3]!.clone().lerp(tile[2]!, u), v);
    const cornerSize = .18;
    corners.setAttribute('d', ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([u, v]) =>
      path([tileAt(u, v), tileAt(u + (1 - 2 * u) * cornerSize, v),
        tileAt(u, v + (1 - 2 * v) * cornerSize)], true)).join(''));

    // Express screen lower-left in the tile's axes. Tool rotation changes
    // the footprint around this tile, so it never enters the mark transform.
    const tileSize = tileBox.getSize(new THREE.Vector2());
    const east = tileAt(1, .5).sub(tileAt(0, .5));
    const south = tileAt(.5, 1).sub(tileAt(.5, 0));
    const leftDown = new THREE.Vector2(-tileSize.x, tileSize.y);
    const u = leftDown.cross(south);
    const v = east.cross(leftDown);
    const scale = Math.sign(east.cross(south)) * (assessment === 'ready' ? .13 : .26) / (Math.max(Math.abs(u), Math.abs(v)) || 1);
    const shapes = assessment === 'ready' ? [toolMark === 'x' ? cross : plus] : assessmentMarks[assessment];
    const markSize = assessment === 'ready' ? .66 : .26;
    mark.setAttribute('d', shapes.map(shape => path(shape.map(([x, y]) =>
      tileAt(.5 + u * scale + x * markSize, .5 + v * scale + y * markSize)), true)).join(''));
    layer.style.setProperty('--focus', center.x + 'px ' + center.y + 'px');

    // Keep contextual confirmation instructions outside the selection.
    const ready = assessment === 'ready';
    const action = ready && label !== 'sculpt'
      ? feedback.split(' · ').filter(part => /^(Tap |Click to replace |Removes |Updates )/.test(part)).join(' · ')
      : feedback;
    flag.hidden = ready && !action;
    state.hidden = ready;
    if (state.textContent !== assessment) state.textContent = assessment;
    if (hint.textContent !== action) hint.textContent = action;
    if (flag.hidden) return;
    const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
    const top = safeArea.top + 6;
    const bottom = height - safeArea.bottom - flag.offsetHeight - 6;
    const below = box.max.y + 10;
    const above = box.min.y - flag.offsetHeight - 10;
    flag.style.left = clamp(box.min.x, 12, width - flag.offsetWidth - 12) + 'px';
    flag.style.top = clamp(below <= bottom ? below : above, top, bottom) + 'px';
  }

  function confirm() {
    if (layer.hidden || reduced.matches) return;
    const echo = svg.cloneNode(false) as SVGSVGElement;
    echo.append(outline.cloneNode());
    echo.classList.add('selection-impact');
    echo.setAttribute('aria-hidden', 'true');
    echo.style.transformOrigin = layer.style.getPropertyValue('--focus');
    viewport.append(echo);
    const impact = echo.animate([{ transform: 'scale(.98)' }, { transform: 'scale(1.15)', opacity: 0 }],
      { duration: 230, easing: 'ease-out' });
    impact.onfinish = impact.oncancel = () => echo.remove();
  }
  return { show, hide, confirm };
}
