/** Store listing URLs of the mobile apps. The Mobile app settings row stays hidden until one is set. */
export const MOBILE_STORE_LINKS: { readonly ios?: string; readonly android?: string } = {};

export const hasMobileStoreLinks =
  MOBILE_STORE_LINKS.ios !== undefined || MOBILE_STORE_LINKS.android !== undefined;
