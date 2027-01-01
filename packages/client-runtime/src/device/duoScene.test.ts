import { MeshStandardMaterial, PerspectiveCamera, Texture, Vector3 } from "three";
import { expect, it } from "vite-plus/test";
import { createDuoScene, duoDisplayKey, duoRawPoint } from "./duoScene.ts";

function fixture() {
  const scene = createDuoScene({ 1: new Texture(), 3: new Texture() }, new MeshStandardMaterial());
  const camera = new PerspectiveCamera(36, 1, 0.1, 150);
  camera.position.z = 35;
  camera.updateMatrixWorld();
  const project = (point: Vector3) => {
    scene.root.updateMatrixWorld();
    const ndc = scene.root.localToWorld(point).project(camera);
    return [(ndc.x + 1) / 2, (1 - ndc.y) / 2] as const;
  };
  return { scene, camera, project };
}

it("maps active display input through hardware mounting and blocks rear, inactive and stale surfaces", () => {
  const { scene, camera, project } = fixture();
  scene.setAngle(180);
  const screen = { width: 2007, height: 2853, orientation: "portrait" as const, screenId: 3 };
  const key = duoDisplayKey(screen);
  const inner = scene.restFrames(3)[0]!;
  const [x, y] = project(inner.center.clone().add(new Vector3(-15.64 / 4, -11 / 4, 0)));
  const hit = scene.screenPoint(x, y, camera, screen, key);
  expect(hit?.x).toBeCloseTo(0.75);
  expect(hit?.y).toBeCloseTo(0.75);
  expect(
    scene.screenPoint(
      x,
      y,
      camera,
      { ...screen, screenId: 1 },
      duoDisplayKey({ ...screen, screenId: 1 }),
    ),
  ).toBeNull();
  expect(scene.screenPoint(x, y, camera, screen, "old")).toBeNull();
  expect(scene.screenPoint(x, y, camera, screen, key)).not.toBeNull();
  expect(scene.screenPoint(x, 1.1, camera, screen, key, true)?.x).toBeGreaterThan(1);
  expect(duoRawPoint(1, 0.2, 0.7)).toEqual({ x: 0.2, y: 0.7 });
  scene.dispose();
});

it("reads the cover display upright when the halves are folded shut", () => {
  const { scene, camera, project } = fixture();
  const screen = { width: 784, height: 1140, orientation: "portrait" as const, screenId: 1 };
  scene.setAngle(0);
  const [cover] = scene.restFrames(1);
  // Folded shut, the cover faces sideways; turn it to the camera.
  scene.root.quaternion.setFromUnitVectors(cover!.normal, new Vector3(0, 0, 1));
  const right = cover!.up.clone().cross(cover!.normal);
  const point = cover!.center
    .clone()
    .addScaledVector(right, 7.56 / 4)
    .addScaledVector(cover!.up, 11 / 4);
  const hit = scene.screenPoint(...project(point), camera, screen, duoDisplayKey(screen));
  expect(hit?.x).toBeCloseTo(0.75);
  expect(hit?.y).toBeCloseTo(0.25);
  scene.dispose();
});

it("grabs either half of the body, its back and its hinge included, at every fold", () => {
  const { scene, camera, project } = fixture();
  for (const angle of [180, 90, 0]) {
    scene.setAngle(angle);
    for (const turn of [0, Math.PI]) {
      scene.root.rotation.y = turn;
      expect(scene.hingeLeafAt(...project(new Vector3(0.05, 0, 0)), camera)).not.toBeNull();
    }
  }
  scene.setAngle(180);
  scene.root.rotation.y = 0;
  expect(scene.hingeLeafAt(...project(new Vector3(-4, 0, 0)), camera)).toBe("left");
  expect(scene.hingeLeafAt(...project(new Vector3(4, 0, 0)), camera)).toBe("right");
  scene.dispose();
});
