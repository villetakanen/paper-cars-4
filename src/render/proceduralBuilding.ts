import * as THREE from 'three';
import type { BuildingDescriptor } from '../city/buildings.js';
import { metres, worldUnits } from '../city/scale.js';
import type { GraphicStyle } from './graphicStyle.js';

type Point = [number, number, number];
const ink = 0x223148, steel = 0x566981, ivory = 0xfff8e9, teal = 0x498c82, oxide = 0xd94b32;

// Draw the elevations as seen from the street. Rotate into the game's -Z frontage
// and convert metres to cell units only when writing the final vertex buffers.
class Batch {
  private readonly paint = new THREE.Color();
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private uvs: number[] = [];

  face(points: Point[], color: number) {
    const start = this.positions.length / 3;
    const { r, g, b } = this.paint.setHex(color);
    for (const [x, y, z] of points) {
      this.positions.push(-worldUnits(x), worldUnits(y), -worldUnits(z));
      this.colors.push(r, g, b);
      this.uvs.push(.5, Math.min(1, y / 1.2));
    }
    for (let i = 2; i < points.length; i++) this.indices.push(start, start + i - 1, start + i);
  }

  solid(bottom: Point[], top: Point[], color: number) {
    this.face([...bottom].reverse(), color);
    this.face(top, color);
    bottom.forEach((point, i) => {
      const j = (i + 1) % bottom.length;
      this.face([point, bottom[j]!, top[j]!, top[i]!], color);
    });
  }

  box(x: number, y: number, z: number, width: number, height: number, depth: number, color: number, rise = 0) {
    const l = x - width / 2, r = x + width / 2, back = z - depth / 2, front = z + depth / 2;
    const ring = (v: number, slope: number): Point[] =>
      [[l,v,back], [l,v,front], [r,v+slope,front], [r,v+slope,back]];
    this.solid(ring(y, 0), ring(y + height, rise), color);
  }

  cylinder(x: number, y: number, z: number, diameter: number, height: number, color: number) {
    const ring = (v: number) => Array.from({ length: 12 }, (_, i): Point => {
      const a = i * Math.PI / 6;
      return [x + Math.cos(a) * diameter / 2, v, z - Math.sin(a) * diameter / 2];
    });
    this.solid(ring(y), ring(y + height), color);
  }

  add(root: THREE.Group, name: string, cx: number, cz: number, surface?: 'glass' | 'glow') {
    if (!this.indices.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.translate(cx, 0, cz);
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .88 });
    material.userData.buildingPaint = !surface;
    if (name === 'walls') {
      // A low contact band grounds the concrete without darkening upper floors.
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
      material.map = new THREE.DataTexture(new Uint8Array([165,165,165,255, 242,242,242,255, 255,255,255,255]), 1, 3);
      material.map.magFilter = material.map.minFilter = THREE.LinearFilter;
      material.map.needsUpdate = true;
    }
    if (surface) material.userData.celSurface = surface;
    if (surface === 'glow') material.emissive.setHex(0xffac4f).multiplyScalar(.45);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'building-' + name;
    if (name !== 'walls' && name !== 'roof') mesh.userData.noHull = mesh.userData.noCreases = true;
    root.add(mesh);
  }
}

// Five rows of three-bit strokes per glyph. Signs share the trim batch, including
// in headless previews, without a font request or a texture for each inscription.
const letters: Record<string, number[]> = {
  A:[2,5,7,5,5], E:[7,4,6,4,7], I:[7,2,2,2,7], K:[5,5,6,5,5],
  L:[4,4,4,4,7], M:[5,7,7,5,5], O:[7,5,5,5,7], P:[7,5,7,4,4],
  R:[6,5,6,5,5], S:[7,4,7,1,7], T:[7,2,2,2,2], U:[5,5,5,5,7],
  V:[5,5,5,5,2], 0:[7,5,5,5,7], 1:[2,6,2,2,7], 2:[7,1,7,4,7], 4:[5,5,7,1,1],
};

export function createProceduralBuilding(descriptor: BuildingDescriptor): THREE.Group {
  const { footprint: f, style, storeys, windowBays: bays, palette, roof } = descriptor;
  const w = metres(f.maxX - f.minX), d = metres(f.maxZ - f.minZ), h = metres(descriptor.wallHeight);
  const front = d / 2, left = -w / 2, right = w / 2;
  const { walls: cream, accent } = palette;
  const walls = new Batch(), caps = new Batch(), trim = new Batch(), glass = new Batch(), light = new Batch();
  const box = trim.box.bind(trim);

  function slab(x: number, y: number, z: number, width: number, depth: number, color = ivory) {
    box(x, y - .12, z, width, .13, depth, ink);
    caps.box(x, y, z, width, metres(roof.height), depth, color);
  }
  function block(x: number, y: number, z: number, width: number, height: number, depth: number, color = cream) {
    walls.box(x, y, z, width, height, depth, color);
    box(x, y, z, width + .025, .24, depth + .025, steel);
    const lip = 2 * metres(roof.overhang);
    slab(x, y + height, z, width + lip, depth + lip);
  }
  function sign(text: string, x: number, y: number, z: number, width: number, height: number, color = ink) {
    box(x, y, z, width, height, .1, color);
    const dx = width / (text.length * 4 + 1), dy = height / 7;
    [...text].forEach((letter, i) => letters[letter]?.forEach((row, j) => {
      for (let bit = 0; bit < 3; bit++) {
        if (!(row & (4 >> bit))) continue;
        const u = x - width / 2 + (4 * i + bit + 1) * dx, v = y + (5 - j) * dy;
        trim.face([[u,v,z+.065],[u+dx,v,z+.065],[u+dx,v+dy,z+.065],[u,v+dy,z+.065]], ivory);
      }
    }));
  }
  function glazing(x: number, y: number, z: number, width: number, height: number, count: number, lit = false) {
    box(x, y, z, width, height, .14, ink);
    const pitch = width / count;
    for (let i = 0; i < count; i++) {
      const u = x - width / 2 + (i + .5) * pitch;
      glass.box(u, y + .08, z + .08, pitch - .09, height - .16, .055, 0x344c65);
      const warm = lit && i % 3 !== 2;
      (warm ? light : trim).box(u, y + height * .64, z + .12, pitch - .09, height * .23, .03,
        warm ? 0xffcb80 : 0x84a4b7);
    }
    box(x, y, z + .09, width + .12, .09, .29, ivory);
    box(x, y + height - .1, z + .1, width + .12, .13, .36, steel);
  }
  function shutter(x: number, width: number, height: number, color: number, z = front) {
    box(x, 0, z, width, height, .22, ink);
    box(x, .12, z + .12, width - .22, height - .24, .08, color);
    for (let y = .4; y < height - .2; y += .32) box(x, y, z + .17, width - .22, .028, .04, steel);
    glazing(x, height * .58, z + .21, width - .54, .52, 4);
  }
  function vent(x: number, y: number, z: number, width: number, height: number) {
    box(x, y, z, width, height, .22, ink);
    for (let v = .13; v < height - .06; v += .19) box(x, y + v, z + .16, width - .14, .075, .19, steel);
  }
  function plant(x: number, y: number, z: number) {
    box(x, y, z, 2.7, .32, 1.9, steel);
    box(x, y + .32, z, 2.4, 1.23, 1.55, ivory);
    vent(x - .29, y + .49, z + .8, 1.44, .9);
    box(x + .81, y + .43, z + .81, .5, .92, .09, cream);
    box(x + .8, y + 1.18, z + .88, .28, .09, .06, oxide);
    box(x - 1.65, y + .36, z, .98, .72, .83, steel);
  }
  function services(x: number, height: number, z = front) {
    for (let j = 0; j < 3; j++) {
      const u = x + j * .27;
      trim.cylinder(u, 0, z + .14, .14, height, j ? steel : oxide);
      for (let y = .6; y < height; y += 1.55) box(u, y, z + .14, .2, .09, .28, ink);
    }
    box(x + .29, .55, z + .26, 1.24, 1.45, .42, ivory);
    vent(x + .22, 1.28, z + .48, .8, .49);
    box(x, .89, z + .5, .25, .12, .06, oxide);
  }
  function gallery(x: number, y: number, z: number, width: number) {
    slab(x, y, z + .68, width, 1.55);
    box(x, y + .36, z + 1.4, width, .68, .14, teal);
    box(x, y + 1.18, z + 1.4, width, .08, .14, ink);
    for (let i = 0; i <= 4; i++) box(x + width * (i / 4 - .5), y + .21, z + 1.4, .07, 1, .16, ink);
  }

  // Glazed returns keep the corner legible when approached along a side street.
  function sideWindows(width: number, depth: number, y: number, height: number, center = 0) {
    for (const side of [-1, 1]) {
      const x = side * width / 2;
      box(x, y, center, .13, height, depth, ink);
      for (let i = 0; i < 4; i++) {
        const z = center + (i - 1.5) * depth / 4;
        glass.box(x + side * .08, y + .09, z, .065, height - .18, depth / 4 - .1, 0x344c65);
        box(x + side * .12, y + height * .64, z, .04, height * .22, depth / 4 - .1, 0x84a4b7);
      }
      box(x, y + height, center, .38, .11, depth + .2, steel);
    }
  }

  // The concrete footing marks the solid collision rectangle, including open-frame structures.
  walls.box(0, 0, 0, w, .16, d, 0x949eac);
  switch (style) {
    case 'building-workshop': {
      const bay = w * .36;
      block(-w * .13, 0, -.5, w * .74, h, d - 1);
      block(w * .37, 0, 0, w * .26, 3.55, d, teal);
      for (const x of [left + bay * .51, left + bay * 1.49]) {
        shutter(x, bay - .56, 3.65, 0xa0b2bd, front - 1);
      }
      glazing(w * .37, .68, front, w * .23, 2.4, 4, true);
      slab(-w * .13, 3.92, front - .4, w * .77, 2.55, accent);
      sign('KIVI AUTO', -w * .24, 4.43, front - .91, 6.4, .98);
      vent(w * .11, 4.46, front - .94, 3.25, .86);
      services(w * .17, 3.8, front - 1);
      sideWindows(w, d * .48, 1.5, 1.32);
      plant(1, h + .22, 0);
      break;
    }
    case 'building-rowhouse': {
      block(0, 0, -1, w, h, d - 2);
      block(w * .35, 0, .3, w * .24, h + 1, d - .6);
      for (let i = 0; i < storeys; i++) {
        const y = i * h / storeys;
        glazing(-w * .14, y + .43, front - 2, w * .63, 2.34, bays);
        sideWindows(w, d * .48, y + .96, 1.52, -1);
        gallery(-w * .14, y + .16, front - 2, w * .68);
        glazing(w * .35, y + .4, front, 1.18, 2.26, 2, i === 0);
      }
      plant(-1, h + .22, 0);
      break;
    }
    case 'building-shopfront': {
      block(0, 0, 0, w, h, d);
      sideWindows(w, d * .72, .3, 2.4);
      glazing(0, .15, front, w - .6, 2.76, bays, true);
      for (let i = 0; i < 12; i++) box((i - 5.5) * w / 12, 2.88, front + .75, w / 12, .28, 1.64, i % 2 ? ivory : accent);
      for (let i = 1; i < storeys; i++) glazing(-w * .07, i * 3.2 + .75, front, w * .74, 1.73, bays);
      const step = (h - 3.6) / 4;
      box(right - 1, 3.45, front + .64, 1.26, step * 4, 1.36, accent);
      [...'TORI'].forEach((letter, i) => sign(letter, right - 1, 3.45 + (3 - i) * step, front + 1.36, 1.21, step, accent));
      plant(-2, h + .22, 0);
      break;
    }
    case 'building-cottage':
      block(-w * .16, 0, 0, w * .68, 3, d, steel);
      shutter(-w * .16, w * .6, 2.76, accent);
      box(right - .25, 0, front - .25, .34, 3.12, .34, ink);
      block(0, 3.1, 0, w, h - 3.1, d);
      sideWindows(w, d * .53, 3.7, 2.12);
      glazing(0, 3.7, front, w - .6, 2.12, bays);
      slab(0, h + .23, 0, w + 1.4, d + 1.4, accent);
      block(-w * .18, h + .45, -1, w * .54, 2.6, d * .48);
      glazing(-w * .18, h + 1.01, d * .24 - 1, w * .45, 1.51, 3);
      break;
    case 'building-pump':
      block(-w * .15, 0, -.5, w * .7, h - 1.7, d - 1);
      block(w * .35, 0, 0, w * .3, h, d, teal);
      vent(-w * .15, 3.63, front - .94, w * .59, 2.55);
      shutter(.45, 2.75, 3.2, steel, front - 1);
      sign('P 04', -w * .31, 1.28, front - .9, 3.23, 1.16);
      for (let i = 0; i < bays; i++) {
        const x = w * (.23 + i * .23 / (bays - 1));
        trim.cylinder(x, 0, front + .42, .61, 6.42, accent);
        box(x, 5.95, front + .35, .63, .54, .89, accent);
        for (const y of [1,4,5.8]) trim.cylinder(x, y, front + .42, .74, .13, ink);
      }
      break;
    case 'building-signal':
      block(0, 0, 0, w, 6.7, d, oxide);
      services(.46, 6.68);
      block(0, 6.7, 0, 9, 3.5, 7);
      sideWindows(9, 6.7, 7.41, 2.16);
      glazing(0, 7.41, 3.5, 8.86, 2.16, bays);
      slab(0, h + .23, 0, 10.9, 9, accent);
      trim.cylinder(3, h + .45, -1, .11, 3.42, ink);
      for (const y of [13,13.5]) box(3, y, -1, 1.7, .07, .06, ink);
      break;
    case 'building-works':
      for (let i = 0; i < bays; i++) {
        const pitch = w / bays, x = left + (i + .5) * pitch;
        walls.box(x, 0, 0, pitch - .025, h - 1.12, d, cream, 1.02);
        caps.box(x, h - 1.13, 0, pitch + .15, .23, d + .58, accent, 1.04);
        glazing(x, 5.19, front, pitch - .32, .91, 4);
        shutter(x, pitch - .76, 4.21, steel);
      }
      break;
    case 'building-terminal':
      block(-w * .15, 0, -.95, w * .7, 4, d - 1.9, teal);
      glazing(-w * .15, .2, front - 1.9, w * .66, 3.2, bays, true);
      for (const x of [-.47,-.15,.16,.47]) box(x * w, 0, front - .21, .26, h, .26, accent);
      slab(0, h, 0, w + .83, d + .86);
      for (let x = left; x < right; x++) box(x, h + .21, 0, .15, .32, d + .83, ivory);
      sign('SATAMA', 1, 3.13, front + .46, 5.5, .93);
      break;
    case 'building-water':
      trim.cylinder(0, 0, 0, 1.6, 8, accent);
      for (const x of [left + .36,right - .36]) for (const z of [-front + .36,front - .36])
        walls.box(x, 0, z, .7, 8, .7, cream);
      for (const y of [3.8,7.6]) slab(0, y, 0, w, d);
      walls.cylinder(0, 7.8, 0, 10, 4.2, cream);
      trim.cylinder(0, 11.14, 0, 10.09, .52, accent);
      caps.cylinder(0, h, 0, 10.47, .31, ink);
      plant(1, h + .31, -1);
      break;
    case 'building-fire':
      block(-w * .12, 0, 0, w * .76, 5.4, d);
      for (let i = 0; i < bays; i++) shutter(left + (i + .5) * w * .25, w * .25 - .45, 4.56, accent);
      block(w * .38, 0, 0, w * .24, h, d * .83);
      vent(w * .38, 9.41, front * .83, 2.72, 1.8);
      sign('112', w * .38, 7, front * .83 + .09, 3, 1.76, accent);
      slab(-w * .12, 5.64, 0, w * .78, d + .98, accent);
      break;
    case 'building-corner-house':
      block(-w * .31, 0, 0, w * .38, 3.1, d, teal);
      glazing(-w * .31, .26, front, w * .34, 2.43, 4, true);
      for (const x of [0,.21,.46]) box(x * w, 0, front - .29, .32, 3.25, .32, steel);
      // Project the cap over the access gallery, including the end posts.
      walls.box(0, 3.25, 0, w, h - 3.25, d, cream);
      slab(0, h, .67, w + .48, d + 1.82);
      for (let i = 1; i < storeys; i++) {
        const y = i * 3.25, pitch = w / bays;
        sideWindows(w, d * .41, y + .95, 1.58);
        gallery(0, y, front, w);
        for (let j = 0; j < bays; j++) {
          const x = left + (j + .5) * pitch;
          glazing(x - .53, y + .95, front, pitch - 1.42, 1.58, 2);
          box(x + pitch / 2 - .64, y + .24, front, .94, 2.21, .18, accent);
        }
      }
      sign('MOTEL', left + 3.31, h + .21, front - .59, 5.85, 1.54, accent);
      break;
  }

  const root = new THREE.Group();
  root.name = 'procedural-' + style;
  const cx = (f.minX + f.maxX) / 2, cz = (f.minZ + f.maxZ) / 2;
  walls.add(root, 'walls', cx, cz);
  caps.add(root, 'roof', cx, cz);
  trim.add(root, 'frames', cx, cz);
  glass.add(root, 'glass', cx, cz, 'glass');
  light.add(root, 'warm-light', cx, cz, 'glow');
  return root;
}

/** Style an exclusive generated building, returning paint meshes (not the added ink).
 * The root still owns the wall bake: the cel material borrows the same map, so
 * replacing its source material must not dispose the texture. */
export function styleProceduralBuilding(root: THREE.Object3D, style: GraphicStyle): THREE.Mesh[] {
  const surfaces: THREE.Mesh[] = [];
  root.traverse(child => { if (child instanceof THREE.Mesh) surfaces.push(child); });
  const getMaterials = (): THREE.Material[] => surfaces.flatMap(({ material }) => material);
  const detached = new Set(getMaterials());
  try {
    style.style(root, 'structure');
  } finally {
    for (const material of getMaterials()) detached.delete(material);
    for (const material of detached) material.dispose();
  }
  return surfaces;
}
