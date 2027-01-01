import type { DevicePlatform } from "@yunoo/contracts";

/** Proportions of a drawn device, for a screen 2.2 units tall. */
export interface DeviceShapeProfile {
  readonly id: "ios-phone" | "ios-tablet" | "android-phone" | "android-tablet";
  readonly bezel: number;
  readonly screenRadius: number;
  readonly depth: number;
}

export const IOS_PHONE_SHAPE: DeviceShapeProfile = {
  id: "ios-phone",
  bezel: 0.036,
  screenRadius: 0.12,
  depth: 0.11,
};

const IOS_TABLET_SHAPE: DeviceShapeProfile = {
  id: "ios-tablet",
  bezel: 0.06,
  screenRadius: 0.045,
  depth: 0.05,
};

const ANDROID_PHONE_SHAPE: DeviceShapeProfile = {
  id: "android-phone",
  bezel: 0.036,
  screenRadius: 0.08,
  depth: 0.11,
};

const ANDROID_TABLET_SHAPE: DeviceShapeProfile = { ...IOS_TABLET_SHAPE, id: "android-tablet" };

export function resolveDeviceShape(options: {
  platform: DevicePlatform;
  name?: string;
  portraitAspect: number;
}): DeviceShapeProfile {
  const name = options.name ?? "";
  const namedTablet = /\b(ipad|tablet)\b/i.test(name);
  const namedPhone = /\b(iphone|phone)\b/i.test(name);
  const tablet = namedTablet || (!namedPhone && options.portraitAspect >= 0.6);
  return options.platform === "ios"
    ? tablet
      ? IOS_TABLET_SHAPE
      : IOS_PHONE_SHAPE
    : tablet
      ? ANDROID_TABLET_SHAPE
      : ANDROID_PHONE_SHAPE;
}
