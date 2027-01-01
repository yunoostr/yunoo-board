import {
  AmbientLight,
  DirectionalLight,
  ExtrudeGeometry,
  MeshStandardMaterial,
  Shape,
  type Scene,
} from "three";

export type DeviceAppearance = "light" | "dark";

const BODY_COLORS: Record<DeviceAppearance, number> = { light: 0xc3c7cd, dark: 0x43474e };

/** The one plain material of every drawn device. Its viewer owns it. */
export function createBodyMaterial(appearance: DeviceAppearance) {
  return new MeshStandardMaterial({ color: BODY_COLORS[appearance], roughness: 0.75 });
}

export function paintBody(material: MeshStandardMaterial, appearance: DeviceAppearance) {
  material.color.setHex(BODY_COLORS[appearance]);
}

/** Soft, even light from the front, with enough behind the device to read its back. */
export function addDeviceLights(scene: Scene) {
  const key = new DirectionalLight(0xffffff, 1.6);
  key.position.set(-3, 4, 5);
  const back = new DirectionalLight(0xffffff, 1.2);
  back.position.set(3, 2, -5);
  scene.add(new AmbientLight(0xffffff, 1.9), key, back);
}

interface Edges {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

/** A rectangle whose left and right corners round separately, so half of a folding device can stay square at its hinge. */
export function roundedRect(
  { left, right, bottom, top }: Edges,
  leftRadius: number,
  rightRadius = leftRadius,
) {
  const path = new Shape();
  const corner = (x: number, y: number, radius: number, from: number) => {
    if (radius > 0) path.absarc(x, y, radius, from, from + Math.PI / 2, false);
    else path.lineTo(x, y);
  };
  path.moveTo(left + leftRadius, bottom);
  path.lineTo(right - rightRadius, bottom);
  corner(right - rightRadius, bottom + rightRadius, rightRadius, -Math.PI / 2);
  path.lineTo(right, top - rightRadius);
  corner(right - rightRadius, top - rightRadius, rightRadius, 0);
  path.lineTo(left + leftRadius, top);
  corner(left + leftRadius, top - leftRadius, leftRadius, Math.PI / 2);
  path.lineTo(left, bottom + leftRadius);
  corner(left + leftRadius, bottom + leftRadius, leftRadius, Math.PI);
  return path;
}

/** Extrudes an outline backwards from z = 0. The softened edges stay inside the outline. */
export function createSlab(outline: Shape, depth: number, edge: number) {
  const geometry = new ExtrudeGeometry(outline, {
    depth: depth - edge * 2,
    bevelEnabled: true,
    bevelSize: edge,
    bevelOffset: -edge,
    bevelThickness: edge,
    bevelSegments: 4,
    curveSegments: 16,
    steps: 1,
  });
  geometry.translate(0, 0, edge - depth);
  return geometry;
}
