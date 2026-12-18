#!/usr/bin/env python3
"""Generate the grid-fit model and catalog geometry from Kenney's CC0 Road Block Kit 2.0.

Run `python3 scripts/adapt-roundabout.py` from any directory. The vendored input
is not edited. No texture, material, or vertical geometry changes are baked in.
"""

import copy
import json
from math import hypot
from pathlib import Path
import struct

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / 'public/assets/kenney/road-block-kit'
SOURCE = 'pavement-road-roundabout-assembled'
TARGET = SOURCE + '-grid'
EPS = 1e-9


def cross(a, b, p):
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def xz(vertex):
    return vertex[0], vertex[2]


def fan(poly):
    return ((poly[0], poly[i], poly[i + 1]) for i in range(1, len(poly) - 1))


def rotate(p, turns):
    x, z = p
    return ((x, z), (-z, x), (-x, -z), (z, -x))[turns]


def control_mesh():
    # The upstream pavement model fills the original 3×3 square. Its central
    # tile and four corner tiles supply the island and roundabout perimeter.
    center = [(-.5, -.5), (.5, -.5), (.5, .5), (-.5, .5)]
    yield center, [(x / 2, z / 2) for x, z in center]
    corner = [(.5, .5), (1.5, .5), (1.5, 1.05), (1.5, 1.5), (1.05, 1.5), (.5, 1.5)]
    fit_corner = [(.25, .25), (.5, .375), (.75, .525), (.75, .75), (.525, .75), (.375, .5)]
    # Each straight throat ends on the ordinary cell edge. In the 0.75-wide
    # footprint seam, pin the asphalt endpoints at ±0.25 to match empty-road.
    breaks = [-.5, -.25, .25, .5]
    seam = [-.375, -.25, .25, .375]
    for turns in range(4):
        yield [rotate(p, turns) for p in corner], [rotate(p, turns) for p in fit_corner]
        for l, r, a, b in zip(breaks, breaks[1:], seam, seam[1:]):
            yield (
                [rotate(p, turns) for p in [(l, .5), (r, .5), (r, 1.5), (l, 1.5)]],
                [rotate(p, turns) for p in [(l / 2, .25), (r / 2, .25), (b, .5), (a, .5)]],
            )


def read_input():
    glb = (KIT / f'{SOURCE}.glb').read_bytes()
    size, tag = struct.unpack_from('<I4s', glb, 12)
    assert glb[:8] == b'glTF\x02\0\0\0' and tag == b'JSON'
    doc = json.loads(glb[20:20 + size])
    binary = glb[28 + size:]
    assert doc['nodes'] == [{'mesh': 0, 'name': SOURCE}]
    primitive, = doc['meshes'][0]['primitives']

    def read(index, fmt, component_type, kind):
        acc = doc['accessors'][index]
        view = doc['bufferViews'][acc['bufferView']]
        assert acc['componentType'] == component_type and acc['type'] == kind
        stride = view.get('byteStride', struct.calcsize(fmt))
        start = view.get('byteOffset', 0) + acc.get('byteOffset', 0)
        return (struct.unpack_from(fmt, binary, start + i * stride) for i in range(acc['count']))

    attrs = primitive['attributes']
    # Remove sub-micron placement noise from the assembled source tiles, so
    # their shared seams use exactly the same control triangles.
    positions = [tuple(round(c, 6) for c in p) for p in read(attrs['POSITION'], '<3f', 5126, 'VEC3')]
    vertices = [p + n + uv for p, n, uv in zip(
        positions, read(attrs['NORMAL'], '<3f', 5126, 'VEC3'),
        read(attrs['TEXCOORD_0'], '<2f', 5126, 'VEC2'), strict=True,
    )]
    indices = [i for i, in read(primitive['indices'], '<H', 5123, 'SCALAR')]
    pending = {}
    outward = {}
    for j in range(0, len(indices), 3):
        tri = tuple(vertices[i] for i in indices[j:j + 3])
        # The source exports each outward face followed later by its coplanar
        # reverse with matching UVs. Clip only the outward face, otherwise two
        # independent triangulations of the same plane cause z-fighting.
        keys = tuple(v[:3] + tuple(round(uv, 7) for uv in v[6:]) for v in tri)
        forward = min(keys[i:] + keys[:i] for i in range(3))
        reverse = (forward[0], forward[2], forward[1])
        if reverse in pending:
            outward[reverse] = pending.pop(reverse)
        else:
            assert forward not in pending
            pending[forward] = tri
    assert not pending
    # Coincident outward faces in opposite directions are internal walls
    # between upstream tiles. Omit those matched walls, not the exterior walls.
    return doc, [tri for (a, b, c), tri in outward.items() if (a, c, b) not in outward]


def clip(poly, cell):
    # Clip positions, normals and UVs together before applying each affine map.
    # This also handles vertical faces: their XZ projection can be just a line.
    for a, b in zip(cell, (*cell[1:], cell[0])):
        out = []
        for p, q in zip(poly, (*poly[1:], poly[0])):
            dp, dq = cross(a, b, xz(p)), cross(a, b, xz(q))
            dp = 0 if abs(dp) < EPS else dp
            dq = 0 if abs(dq) < EPS else dq
            if dp >= 0:
                out.append(p)
            if dp * dq < 0:
                t = dp / (dp - dq)
                out.append(tuple(x + (y - x) * t for x, y in zip(p, q)))
        poly = out
        if len(poly) < 3:
            return []
    return poly


def transform(source, target, vertex):
    a, b, c = source
    d, e, f = target
    x, y, z, nx, ny, nz, u, v = vertex
    area = cross(a, b, c)
    fitted_area = cross(d, e, f)
    assert area > 0 and fitted_area > 0  # No foldovers in the control mesh.
    beta = cross(c, a, (x, z)) / area
    gamma = cross(a, b, (x, z)) / area
    tx, tz = (d[i] + beta * (e[i] - d[i]) + gamma * (f[i] - d[i]) for i in range(2))
    # Inverse transpose of the planar affine Jacobian, leaving Y unchanged.
    nb = nx * (b[0] - a[0]) + nz * (b[1] - a[1])
    nc = nx * (c[0] - a[0]) + nz * (c[1] - a[1])
    fx = (nb * (f[1] - d[1]) - nc * (e[1] - d[1])) / fitted_area
    fz = (nc * (e[0] - d[0]) - nb * (f[0] - d[0])) / fitted_area
    length = hypot(fx, ny, fz)
    return round(tx, 7), y, round(tz, 7), fx / length, ny / length, fz / length, u, v


def adapt(triangles, controls):
    cells = [(s, t) for source, target in controls for s, t in zip(fan(source), fan(target))]
    for triangle in triangles:
        seen = set()
        for source, target in cells:
            clipped = clip(triangle, source)
            for tri in fan([transform(source, target, v) for v in clipped]):
                a, b, c = [v[:3] for v in tri]
                # Drop zero-area fragments, and avoid emitting vertical triangles
                # twice when their face lies exactly on a control edge.
                ab, ac = ([p[i] - a[i] for i in range(3)] for p in (b, c))
                if hypot(*(ab[i - 1] * ac[i - 2] - ab[i - 2] * ac[i - 1] for i in range(3))) < EPS:
                    continue
                key = tuple(sorted((a, b, c)))
                if key not in seen:
                    yield tri
                    seen.add(key)


def encode(source, triangles):
    doc = copy.deepcopy(source)
    doc['asset']['generator'] = 'Paper Cars 4 grid-fit Kenney assembly'
    doc['nodes'][0]['name'] = doc['meshes'][0]['name'] = doc['scenes'][0]['name'] = TARGET
    doc['accessors'], doc['bufferViews'] = [], []
    primitive = doc['meshes'][0]['primitives'][0]
    primitive['attributes'] = {}
    vertex_indices = {}
    indices = []
    for a, b, c in triangles:
        # Emit the exact paired topology expected by the common ground style.
        # Mirror source back-face normals, not the texture coordinates.
        reverse = tuple(v[:3] + tuple(-n for n in v[3:6]) + v[6:] for v in (a, c, b))
        for vertex in (a, b, c, *reverse):
            # Key by the bytes we actually emit (attribute seams stay distinct).
            packed = struct.pack('<8f', *(component if component else 0 for component in vertex))
            indices.append(vertex_indices.setdefault(packed, len(vertex_indices)))
    vertices = [struct.unpack('<8f', packed) for packed in vertex_indices]
    binary = bytearray()
    # No normal map on the original material, so tangents are not used.
    for semantic, start, width in [('POSITION', 0, 3), ('NORMAL', 3, 3), ('TEXCOORD_0', 6, 2)]:
        values = [v[start:start + width] for v in vertices]
        offset = len(binary)
        binary.extend(b''.join(struct.pack(f'<{width}f', *v) for v in values))
        idx = len(doc['accessors'])
        doc['bufferViews'].append(dict(buffer=0, byteOffset=offset, byteLength=len(binary) - offset, target=34962))
        accessor = dict(bufferView=idx, componentType=5126, count=len(values), type=f'VEC{width}')
        if semantic == 'POSITION':
            floats = list(struct.iter_unpack('<3f', binary[offset:]))
            accessor.update(min=list(map(min, zip(*floats))), max=list(map(max, zip(*floats))))
        doc['accessors'].append(accessor)
        primitive['attributes'][semantic] = idx
    primitive['indices'] = len(doc['accessors'])
    doc['accessors'].append(dict(bufferView=len(doc['bufferViews']), componentType=5123,
                                 count=len(indices), type='SCALAR'))
    doc['bufferViews'].append(dict(buffer=0, byteOffset=len(binary), byteLength=2 * len(indices), target=34963))
    binary.extend(struct.pack(f'<{len(indices)}H', *indices))
    binary.extend(b'\0' * (-len(binary) % 4))
    doc['buffers'] = [dict(byteLength=len(binary))]
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    return (struct.pack('<4sIII4s', b'glTF', 2, 28 + len(text) + len(binary), len(text), b'JSON')
            + text + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def catalog_data(triangles, controls):
    footprint = [target for _, target in controls]
    # Match the triangles actually rendered at asphalt height (but not raised
    # curbs, islands or vertical faces), in anchor-relative coordinates.
    road = [[xz(v) for v in tri] for tri in triangles
            if all(abs(v[1] - .2) < EPS for v in tri) and cross(*map(xz, tri)) < -EPS]
    openings = [dict(direction=d, **{'from': rotate((-.25, -.5), i), 'to': rotate((.25, -.5), i)})
                for i, d in enumerate(['north', 'east', 'south', 'west'])]

    def rows(values):
        return '\n'.join('      ' + json.dumps(row, separators=(',', ':')) + ',' for row in values)

    return f'''// Generated by scripts/adapt-roundabout.py from Kenney Road Block Kit 2.0 (CC0).
import type {{ FlatRoadData }} from './catalogRoadData.js';

export const GRID_ROUNDABOUT = {{
  label: 'Assembled Roundabout', roadShape: 'roundabout', verge: 'pavement', surface: 'asphalt',
  bounds: {{ min: [-0.75, 0, -0.75], max: [0.75, 0.21, 0.75] }},
  modelOffsetXZ: [0, 0],
  geometry: {{
    footprint: [
{rows(footprint)}
    ],
    roadSurface: {{ y: 0.2, polygons: [
{rows(road)}
    ] }},
    roadOpenings: [
{rows(openings)}
    ],
  }},
}} as const satisfies FlatRoadData;
'''


def main():
    doc, source = read_input()
    controls = list(control_mesh())
    triangles = list(adapt(source, controls))
    (KIT / f'{TARGET}.glb').write_bytes(encode(doc, triangles))
    (ROOT / 'src/city/catalogRoundaboutData.ts').write_text(catalog_data(triangles, controls))


if __name__ == '__main__':
    main()
