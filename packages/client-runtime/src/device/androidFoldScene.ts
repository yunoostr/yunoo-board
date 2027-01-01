import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Raycaster,
  ShapeGeometry,
  Vector2,
  Vector3,
  type Camera,
  type Material,
  type Texture,
} from "three";
import { createSlab, roundedRect } from "./deviceBody.ts";
import type { PhoneDisplayLayout } from "./phoneScene.ts";

const HEIGHT = 2.2;
const DEPTH = 0.075;
const INSET = 0.026;
const CREASE = 0.004;
const BEVEL = 0.008;
const SCREEN_COLUMNS = 40;
const CORNER_ROWS = 12;
const PIVOT_Z = DEPTH / 2 + 0.005;
const SPINE_RADIUS = PIVOT_Z + DEPTH / 2 - 0.002;
export const DEFAULT_FOLD_INNER_ASPECT = 2076 / 2152;
export const isFoldInnerAspect = (aspect: number) =>
  Number.isFinite(aspect) && aspect > 0.75 && aspect < 1.5;

function panelPath(
  halfWidth: number,
  side: "left" | "right",
  inset: number,
  radius: number,
  hinge = CREASE / 2,
) {
  return roundedRect(
    {
      left: side === "left" ? -halfWidth + inset : hinge,
      right: side === "left" ? -hinge : halfWidth - inset,
      bottom: -HEIGHT / 2 + inset,
      top: HEIGHT / 2 - inset,
    },
    side === "left" ? radius : 0,
    side === "left" ? 0 : radius,
  );
}

function coverPath(halfWidth: number) {
  const width = halfWidth - INSET * 2 - 0.02;
  const height = HEIGHT - INSET * 2 - 0.04;
  return roundedRect(
    { left: -width / 2, right: width / 2, bottom: -height / 2, top: height / 2 },
    0.07,
  );
}

export function createAndroidFoldScene(
  texture: Texture,
  layout: PhoneDisplayLayout,
  initialAngle: number,
  innerAspect: number,
  bodyMaterial: Material,
) {
  const screenHeight = HEIGHT - 2 * INSET;
  const halfWidth = (innerAspect * screenHeight) / 2 + INSET;
  const root = new Group();
  const orientation = new Group();
  root.add(orientation);
  const left = new Group();
  const right = new Group();
  orientation.add(left, right);
  const displayMaterial = new MeshBasicMaterial({ map: texture, toneMapped: false });
  const hitMaterial = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const coverMaterial = new MeshBasicMaterial({ map: texture, toneMapped: false });
  const materials = [displayMaterial, hitMaterial, coverMaterial];

  left.position.z = PIVOT_Z;
  const leftBody = new Group();
  leftBody.position.z = -PIVOT_Z;
  left.add(leftBody);

  function half(group: Group, side: "left" | "right") {
    const body = new Mesh(
      // Past the axis by its softened edge, so the halves meet without a notch.
      createSlab(panelPath(halfWidth, side, 0, 0.1, -BEVEL), DEPTH, BEVEL),
      bodyMaterial,
    );
    body.position.z = DEPTH / 2;
    group.add(body);
    const geometry = new ShapeGeometry(panelPath(halfWidth, side, INSET, 0.076));
    geometry.computeBoundingBox();
    const display = new Mesh(geometry, hitMaterial);
    display.name = `${side}-inner-screen`;
    display.position.z = DEPTH / 2 + 0.003;
    group.add(display);
    return display;
  }

  const innerLeft = half(leftBody, "left");
  const innerRight = half(right, "right");
  const screenWidth = 2 * (halfWidth - INSET);
  const screenGeometry = new PlaneGeometry(
    screenWidth,
    screenHeight,
    SCREEN_COLUMNS,
    CORNER_ROWS * 2,
  );
  const screenPositions = screenGeometry.getAttribute("position");
  const screenUvs = screenGeometry.getAttribute("uv");
  const baseX = new Float32Array(screenPositions.count);
  for (let i = 0; i < screenPositions.count; i++) {
    const outerX = screenWidth / 2;
    const outerY = screenHeight / 2;
    const radius = 0.076;
    // Every row follows a rounded corner; the straight sides between them need none.
    const row = Math.floor(i / (SCREEN_COLUMNS + 1));
    const bottom = row > CORNER_ROWS;
    const turn = ((bottom ? CORNER_ROWS * 2 - row : row) / CORNER_ROWS) * (Math.PI / 2);
    const y = (bottom ? -1 : 1) * (outerY - radius + radius * Math.cos(turn));
    const limit = outerX - radius + radius * Math.sin(turn);
    const x = Math.max(-limit, Math.min(limit, screenPositions.getX(i)));
    screenPositions.setY(i, y);
    baseX[i] = x;
    screenUvs.setXY(i, x / screenWidth + 0.5, y / screenHeight + 0.5);
  }
  screenUvs.needsUpdate = true;
  const innerSurface = new Mesh(screenGeometry, displayMaterial);
  innerSurface.name = "continuous-inner-screen";
  orientation.add(innerSurface);
  const spineSlack = 0.15;
  const spine = new Mesh(
    new CylinderGeometry(
      SPINE_RADIUS,
      SPINE_RADIUS,
      HEIGHT - 0.012,
      32,
      1,
      false,
      Math.PI / 2 + spineSlack,
      Math.PI - spineSlack * 2,
    ),
    bodyMaterial,
  );
  spine.name = "hinge-spine";
  spine.position.z = PIVOT_Z;
  orientation.add(spine);

  const cover = new Mesh(new ShapeGeometry(coverPath(halfWidth)), coverMaterial);
  cover.name = "cover-screen";
  cover.position.set(-halfWidth / 2, 0, -DEPTH / 2 - 0.003);
  cover.rotation.y = Math.PI;
  leftBody.add(cover);

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const local = new Vector3();
  let capturedDisplay: Mesh | null = null;
  let activeLayout = layout;
  let angle = initialAngle;
  const updateVisibleScreen = () => {
    const innerActive = angle >= 90;
    innerSurface.visible = innerActive;
    innerLeft.visible = innerActive;
    innerRight.visible = innerActive;
    cover.visible = !innerActive;
  };
  const setAngle = (next: number) => {
    angle = Math.max(0, Math.min(180, next));
    left.rotation.y = Math.PI * (1 - angle / 180);
    spine.rotation.y = left.rotation.y / 2;
    const radians = left.rotation.y;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    const frontZ = DEPTH / 2 + 0.004 - PIVOT_Z;
    for (let i = 0; i < screenPositions.count; i++) {
      const x = baseX[i]!;
      if (x < 0) {
        screenPositions.setXYZ(
          i,
          x * cosine + frontZ * sine,
          screenPositions.getY(i),
          -x * sine + frontZ * cosine + PIVOT_Z,
        );
      } else {
        screenPositions.setXYZ(i, x, screenPositions.getY(i), frontZ + PIVOT_Z);
      }
    }
    screenPositions.needsUpdate = true;
    screenGeometry.computeBoundingBox();
    screenGeometry.computeBoundingSphere();
    updateVisibleScreen();
  };
  const setDisplay = (nextTexture: Texture, nextLayout: PhoneDisplayLayout) => {
    activeLayout = nextLayout;
    displayMaterial.map = nextTexture;
    coverMaterial.map = nextTexture;
    cover.geometry.computeBoundingBox();
    const bounds = cover.geometry.boundingBox!;
    const uv = cover.geometry.getAttribute("uv");
    const position = cover.geometry.getAttribute("position");
    for (let i = 0; i < uv.count; i++) {
      const u = (position.getX(i) - bounds.min.x) / (bounds.max.x - bounds.min.x);
      const v = (position.getY(i) - bounds.min.y) / (bounds.max.y - bounds.min.y);
      uv.setXY(i, u, v);
    }
    uv.needsUpdate = true;
    updateVisibleScreen();
  };
  setAngle(initialAngle);
  setDisplay(texture, layout);

  return {
    root,
    orientation,
    setAngle,
    setDisplay,
    screenPoint(x: number, y: number, camera: Camera, captured = false) {
      orientation.updateWorldMatrix(true, true);
      camera.updateMatrixWorld(true);
      pointer.set(x * 2 - 1, 1 - y * 2);
      raycaster.setFromCamera(pointer, camera);
      const screens = cover.visible ? [cover] : [innerLeft, innerRight];
      const hit = raycaster.intersectObjects(screens, false)[0];
      if (!hit && !captured) {
        capturedDisplay = null;
        return null;
      }
      const display =
        (hit?.object as Mesh | undefined) ??
        (capturedDisplay?.visible ? capturedDisplay : screens[0]);
      if (!display) return null;
      if (hit) capturedDisplay = display;
      if (hit) local.copy(hit.point);
      else {
        const plane = new Vector3(0, 0, 1).transformDirection(display.matrixWorld);
        const point = new Vector3().setFromMatrixPosition(display.matrixWorld);
        const distance =
          plane.dot(point.clone().sub(raycaster.ray.origin)) / plane.dot(raycaster.ray.direction);
        if (!Number.isFinite(distance)) return null;
        local.copy(raycaster.ray.direction).multiplyScalar(distance).add(raycaster.ray.origin);
      }
      display.worldToLocal(local);
      const bounds = display.geometry.boundingBox!;
      const u = Math.max(0, Math.min(1, (local.x - bounds.min.x) / (bounds.max.x - bounds.min.x)));
      const v = Math.max(0, Math.min(1, (bounds.max.y - local.y) / (bounds.max.y - bounds.min.y)));
      const across = display === cover ? u : (display === innerLeft ? u : 1 + u) / 2;
      return activeLayout.rotation === Math.PI ? { x: 1 - across, y: 1 - v } : { x: across, y: v };
    },
    dispose() {
      root.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
      for (const material of materials) material.dispose();
    },
  };
}
