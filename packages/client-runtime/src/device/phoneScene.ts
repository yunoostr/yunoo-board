import {
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Raycaster,
  ShapeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
  type Texture,
} from "three";
import { createSlab, roundedRect } from "./deviceBody.ts";
import type { DeviceScreenSize } from "./stream.ts";
import type { DeviceShapeProfile } from "./shapeProfile.ts";

const SCREEN_HEIGHT = 2.2;
const BODY_EDGE = 0.014;

function centeredRect(width: number, height: number, radius: number) {
  return roundedRect(
    { left: -width / 2, right: width / 2, bottom: -height / 2, top: height / 2 },
    radius,
  );
}

export function phoneDisplayLayout(
  screen: DeviceScreenSize | null,
  rawWidth: number,
  rawHeight: number,
) {
  const width = rawWidth || screen?.width || 900;
  const height = rawHeight || screen?.height || 1950;
  const landscape =
    screen?.orientation === "landscape_left" || screen?.orientation === "landscape_right";
  const rotation =
    screen?.orientation === "landscape_left"
      ? -Math.PI / 2
      : screen?.orientation === "landscape_right"
        ? Math.PI / 2
        : screen?.orientation === "portrait_upside_down"
          ? Math.PI
          : 0;
  return {
    aspect: Math.min(width, height) / Math.max(width, height),
    rotation,
    landscape,
    rawLandscape: width > height,
  };
}

export function createPhoneScene(
  texture: Texture,
  layout: ReturnType<typeof phoneDisplayLayout>,
  profile: DeviceShapeProfile,
  bodyMaterial: Material,
) {
  const root = new Group();
  const orientation = new Group();
  root.add(orientation);
  const screenWidth = SCREEN_HEIGHT * layout.aspect;
  const width = screenWidth + profile.bezel * 2;
  const height = SCREEN_HEIGHT + profile.bezel * 2;
  const body = new Mesh(
    createSlab(
      centeredRect(width, height, profile.screenRadius + profile.bezel),
      profile.depth,
      BODY_EDGE,
    ),
    bodyMaterial,
  );
  body.position.z = profile.depth / 2;
  orientation.add(body);

  const screenGeometry = new ShapeGeometry(
    centeredRect(screenWidth, SCREEN_HEIGHT, profile.screenRadius),
    20,
  );
  updateDisplayUv(screenGeometry, screenWidth, SCREEN_HEIGHT, layout);
  const screenMaterial = new MeshBasicMaterial({ map: texture, toneMapped: false });
  const display = new Mesh(screenGeometry, screenMaterial);
  display.position.z = profile.depth / 2 + 0.003;
  orientation.add(display);

  let activeLayout = layout;
  const screenPoint = createDisplayProjection(
    display,
    orientation,
    screenWidth,
    SCREEN_HEIGHT,
    () => activeLayout,
  );
  return {
    root,
    orientation,
    screenPoint,
    setDisplay(nextTexture: Texture, nextLayout: PhoneDisplayLayout) {
      activeLayout = nextLayout;
      screenMaterial.map = nextTexture;
      updateDisplayUv(screenGeometry, screenWidth, SCREEN_HEIGHT, activeLayout);
    },
    dispose() {
      root.traverse((object) => {
        if (object instanceof Mesh) object.geometry.dispose();
      });
      screenMaterial.dispose();
    },
  };
}

export type PhoneDisplayLayout = ReturnType<typeof phoneDisplayLayout>;

function updateDisplayUv(
  geometry: BufferGeometry,
  width: number,
  height: number,
  layout: PhoneDisplayLayout,
) {
  const position = geometry.getAttribute("position");
  if (!geometry.hasAttribute("uv")) {
    geometry.setAttribute(
      "uv",
      new Float32BufferAttribute(new Float32Array(position.count * 2), 2),
    );
  }
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < position.count; i++) {
    const u = (position.getX(i) + width / 2) / width;
    const v = (position.getY(i) + height / 2) / height;
    uv.setXY(
      i,
      layout.rawLandscape ? (layout.rotation > 0 ? 1 - v : v) : u,
      layout.rawLandscape ? (layout.rotation > 0 ? u : 1 - u) : v,
    );
  }
  uv.needsUpdate = true;
}

function createDisplayProjection(
  display: Mesh,
  orientation: Group,
  width: number,
  height: number,
  getLayout: () => PhoneDisplayLayout,
) {
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const local = new Vector3();
  display.geometry.computeBoundingBox();
  const z = display.position.z + (display.geometry.boundingBox?.max.z ?? 0);
  const plane = new Plane(new Vector3(0, 0, 1), -z);
  return (x: number, y: number, camera: Camera, captured = false) => {
    orientation.updateWorldMatrix(true, true);
    camera.updateMatrixWorld(true);
    pointer.set(x * 2 - 1, 1 - y * 2);
    raycaster.setFromCamera(pointer, camera);
    if (!captured) {
      const hit = raycaster.intersectObject(display, false)[0];
      if (!hit) return null;
      local.copy(hit.point);
      orientation.worldToLocal(local);
    } else {
      const ray = raycaster.ray.clone().applyMatrix4(orientation.matrixWorld.clone().invert());
      if (!ray.intersectPlane(plane, local)) return null;
    }
    const u = Math.min(1, Math.max(0, (local.x + width / 2) / width));
    const v = Math.min(1, Math.max(0, (local.y + height / 2) / height));
    const { rotation } = getLayout();
    if (rotation === -Math.PI / 2) return { x: v, y: u };
    if (rotation === Math.PI / 2) return { x: 1 - v, y: 1 - u };
    if (rotation === Math.PI) return { x: 1 - u, y: v };
    return { x: u, y: 1 - v };
  };
}
