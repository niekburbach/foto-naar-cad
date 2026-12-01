// Het 3D-model naar Rhino: .3dm (rhino3dm, pas bij de klik geladen) of .obj met .mtl en textuur in een zip.
// Z omhoog (glTF heeft Y omhoog; dit is een draaiing, geen spiegeling), breedte = Blok-breedte, oorsprong midden-onder.
import * as T from 'three';

// Alle driehoeken van het model, al omgezet naar Rhino-coördinaten, plus de textuur per deel.
function collect(root, width) {
  root.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(root), k = width / Math.max(box.max.x - box.min.x, 1e-9);
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, y0 = box.min.y, v = new T.Vector3();
  const parts = [];
  root.traverse((m) => {
    if (!m.isMesh) return;
    const g = m.geometry, p = g.attributes.position, uv = g.attributes.uv, n = p.count, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); pos[i * 3] = (v.x - cx) * k; pos[i * 3 + 1] = -(v.z - cz) * k; pos[i * 3 + 2] = (v.y - y0) * k; }
    let idx = g.index ? g.index.array : Uint32Array.from({ length: n }, (_, i) => i);
    if (m.matrixWorld.determinant() < 0) { idx = Uint32Array.from(idx); for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; }
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    parts.push({ pos, idx, uv: uv ? uv.array : null, map: mat?.map?.image || null, color: mat?.color || new T.Color(1, 1, 1) });
  });
  return parts;
}
function pixels(img) {
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
  return { c, d: x.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}
// Kleur per hoekpunt uit de textuur (glTF-textuur: v = 0 is de bovenste rij), 0..1 zoals three.js het opslaat.
function vertexColors(part) {
  const n = part.pos.length / 3, out = new Float32Array(n * 3), c = part.color;
  if (!part.map || !part.uv) { for (let i = 0; i < n; i++) out.set([c.r, c.g, c.b], i * 3); return out; }
  const { d, w, h } = pixels(part.map), fr = (t) => t - Math.floor(t); // herhalende textuur
  for (let i = 0; i < n; i++) {
    const px = Math.min(w - 1, Math.floor(fr(part.uv[i * 2]) * w)), py = Math.min(h - 1, Math.floor(fr(part.uv[i * 2 + 1]) * h)), o = (py * w + px) * 4;
    out[i * 3] = d[o] / 255; out[i * 3 + 1] = d[o + 1] / 255; out[i * 3 + 2] = d[o + 2] / 255;
  }
  return out;
}

const UNITS = { mm: 'Millimeters', cm: 'Centimeters', m: 'Meters' };
export async function to3dm(root, { name, width, unit }) {
  const rh = await (await import('./vendor/rhino3dm/rhino3dm.module.min.js')).default();
  const doc = new rh.File3dm(); doc.settings().modelUnitSystem = rh.UnitSystem[UNITS[unit] || 'Millimeters'];
  const at = new rh.ObjectAttributes(); at.layerIndex = doc.layers().addLayer(name, { r: 0, g: 0, b: 0, a: 255 }); at.name = name;
  for (const part of collect(root, width)) {
    const yUp = new Float32Array(part.pos.length); // createFromThreejsJSON zet zelf Y-omhoog om naar Z-omhoog: dus terug naar three-assen geven
    for (let i = 0; i < yUp.length; i += 3) { yUp[i] = part.pos[i]; yUp[i + 1] = part.pos[i + 2]; yUp[i + 2] = -part.pos[i + 1]; }
    const json = { data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: Array.from(yUp), normalized: false }, color: { itemSize: 3, type: 'Float32Array', array: Array.from(vertexColors(part)), normalized: false } }, index: { type: 'Uint32Array', array: Array.from(part.idx) } } };
    const mesh = rh.Mesh.createFromThreejsJSON(json); mesh.normals().computeNormals(); doc.objects().add(mesh, at);
  }
  return new Blob([doc.toByteArray()], { type: 'application/octet-stream' });
}

export async function toObjZip(root, { name, width }) {
  const parts = collect(root, width), files = [], f = (x) => +x.toFixed(4);
  let obj = `# ${name}, Z omhoog, eenheid zoals in het Blok-veld\nmtllib ${name}.mtl\n`, mtl = '', base = 1, j = 0;
  for (const part of parts) {
    const n = part.pos.length / 3, tex = part.map && part.uv, mn = 'mat' + j++;
    obj += `o ${name}${parts.length > 1 ? '_' + j : ''}\nusemtl ${mn}\n`;
    for (let i = 0; i < n; i++) obj += `v ${f(part.pos[i * 3])} ${f(part.pos[i * 3 + 1])} ${f(part.pos[i * 3 + 2])}\n`;
    if (tex) for (let i = 0; i < n; i++) obj += `vt ${f(part.uv[i * 2])} ${f(1 - part.uv[i * 2 + 1])}\n`; // OBJ: v = 0 onderaan
    for (let i = 0; i < part.idx.length; i += 3) { const a = part.idx[i] + base, b = part.idx[i + 1] + base, c = part.idx[i + 2] + base; obj += tex ? `f ${a}/${a} ${b}/${b} ${c}/${c}\n` : `f ${a} ${b} ${c}\n`; }
    base += n;
    mtl += `newmtl ${mn}\nKd ${f(part.color.r)} ${f(part.color.g)} ${f(part.color.b)}\n`;
    if (tex) { const png = `${name}_${mn}.png`; mtl += `map_Kd ${png}\n`; files.push([png, new Uint8Array(await (await new Promise((ok) => pixels(part.map).c.toBlob(ok, 'image/png'))).arrayBuffer())]); }
  }
  const te = new TextEncoder();
  return zip([[name + '.obj', te.encode(obj)], [name + '.mtl', te.encode(mtl)], ...files]);
}

// Kleine zip zonder compressie (opslaan), genoeg voor een handvol bestanden.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b) => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
export function zip(entries) {
  const te = new TextEncoder(), out = [], dir = []; let off = 0;
  for (const [nm, data] of entries) {
    const n = te.encode(nm), crc = crc32(data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, n.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    out.push(h, n, data); dir.push(c, n); off += 30 + n.length + data.length;
  }
  const size = dir.reduce((s, p) => s + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...out, ...dir, e], { type: 'application/zip' });
}
