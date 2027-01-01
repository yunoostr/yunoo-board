import { Group, LatheGeometry, Mesh, ShapeGeometry, Vector2, type Material } from "three";
import { createSlab, roundedRect } from "./deviceBody.ts";

// Both displays share one height; their widths follow the two native framebuffers.
const SCREEN_HEIGHT = 11;
const INNER_WIDTH = (SCREEN_HEIGHT * 1600) / 1125;
const COVER_WIDTH = (SCREEN_HEIGHT * 784) / 1140;
const BEZEL = 0.3;
const DEPTH = 0.5;
const EDGE = 0.07;
const SCREEN_RADIUS = 0.6;
const BODY_RADIUS = SCREEN_RADIUS + BEZEL;
const HALF_WIDTH = INNER_WIDTH / 2 + BEZEL;
const HALF_HEIGHT = SCREEN_HEIGHT / 2 + BEZEL;
/** Keeps a display clear of the body it lies on. */
const LIFT = 0.02;

/** The slab's end from bottom to top, soft edges included, so turning it around the axis continues the slab. */
const HINGE_PROFILE = [
  new Vector2(0, -HALF_HEIGHT),
  ...[-90, -67.5, -45, -22.5, 0].map((angle) => softenedCorner(angle, -1)),
  ...[0, 22.5, 45, 67.5, 90].map((angle) => softenedCorner(angle, 1)),
  new Vector2(0, HALF_HEIGHT),
];

function softenedCorner(angle: number, end: 1 | -1) {
  const turn = (angle * Math.PI) / 180;
  return new Vector2(
    DEPTH - EDGE + EDGE * Math.cos(turn),
    end * (HALF_HEIGHT - EDGE) + EDGE * Math.sin(turn),
  );
}

/**
 * Two plain halves that turn around the y axis, where their inner displays meet. Each half
 * carries a quarter of a cylinder on the far side of that axis, so the back stays closed while
 * the halves fold together.
 */
export function createDuoBody(body: Material, inner: Material, outer: Material) {
  const half = (side: "left" | "right") => {
    const group = new Group();
    const isLeft = side === "left";
    const outline = (width: number, height: number, radius: number, past = 0) =>
      roundedRect(
        {
          left: isLeft ? -width : -past,
          right: isLeft ? past : width,
          bottom: -height,
          top: height,
        },
        isLeft ? radius : 0,
        isLeft ? 0 : radius,
      );
    // Reaching past the axis by its softened edge, the slab's flat faces end on the axis.
    const slab = new Mesh(
      createSlab(outline(HALF_WIDTH, HALF_HEIGHT, BODY_RADIUS, EDGE), DEPTH - LIFT, EDGE),
      body,
    );
    slab.position.z = -LIFT;
    const hinge = new Mesh(
      new LatheGeometry(HINGE_PROFILE, 24, isLeft ? Math.PI / 2 : Math.PI, Math.PI / 2),
      body,
    );
    const display = new Mesh(
      new ShapeGeometry(outline(INNER_WIDTH / 2, SCREEN_HEIGHT / 2, SCREEN_RADIUS), 20),
      inner,
    );
    group.add(slab, hinge, display);
    return { group, display };
  };
  const left = half("left");
  const right = half("right");
  const coverGeometry = new ShapeGeometry(
    roundedRect(
      {
        left: -COVER_WIDTH / 2,
        right: COVER_WIDTH / 2,
        bottom: -SCREEN_HEIGHT / 2,
        top: SCREEN_HEIGHT / 2,
      },
      SCREEN_RADIUS,
    ),
    20,
  );
  coverGeometry.rotateY(Math.PI);
  coverGeometry.translate(-HALF_WIDTH / 2, 0, -DEPTH - LIFT);
  const cover = new Mesh(coverGeometry, outer);
  left.group.add(cover);
  const root = new Group();
  root.add(left.group, right.group);
  return {
    root,
    left: left.group,
    right: right.group,
    cover,
    innerLeft: left.display,
    innerRight: right.display,
  };
}
