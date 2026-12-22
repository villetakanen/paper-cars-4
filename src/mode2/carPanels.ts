import * as THREE from 'three';

// Hard normals at folds; batch by stock so trim needn't be individual meshes.
export class Panels {
  private readonly batches = new Map<THREE.Material, number[]>();

  face(stock: THREE.Material, outward: THREE.Vector3, ...corners: THREE.Vector3[]) {
    const batch = this.batches.get(stock) ?? [];
    for (let i = 1; i < corners.length - 1; i++) {
      const a = corners[0]!, b = corners[i]!, c = corners[i + 1]!;
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      if (normal.lengthSq() < 1e-10) continue;
      for (const p of normal.dot(outward) < 0 ? [a, c, b] : [a, b, c]) batch.push(p.x, p.y, p.z);
    }
    this.batches.set(stock, batch);
  }

  mesh(name: string, scale: THREE.Vector3, contact = 0) {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const materials: THREE.Material[] = [];
    for (const [stock, batch] of this.batches) {
      if (!batch.length) continue;
      geometry.addGroup(positions.length / 3, batch.length / 3, materials.length);
      materials.push(stock);
      for (let i = 0; i < batch.length; i += 3) {
        positions.push(batch[i]! * scale.x, (batch[i + 1]! - contact) * scale.y, batch[i + 2]! * scale.z);
      }
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = name;
    return mesh;
  }
}

export function stock(name: string, color: THREE.ColorRepresentation, celSurface?: 'glow') {
  const material = new THREE.MeshStandardMaterial({ name, color, roughness: .88, flatShading: true });
  if (celSurface) material.userData.celSurface = celSurface;
  if (celSurface === 'glow') material.emissive.set(color).multiplyScalar(.45);
  return material;
}
