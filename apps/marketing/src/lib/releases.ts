import { GITHUB_REPOSITORY as REPO } from "./site";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
/** GitHub sends this address to the page of the newest release. */
export const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;

const LATEST_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const CACHE_KEY = "yunoo-stable-release";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  assets: ReleaseAsset[];
}

export async function fetchLatestRelease(): Promise<Release> {
  let cached: string | null = null;
  try {
    cached = sessionStorage.getItem(CACHE_KEY);
  } catch {}
  if (cached) return JSON.parse(cached);

  const response = await fetch(LATEST_API_URL);
  if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
  const data: Release = await response.json();

  if (data?.assets) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(data));
    } catch {}
  }

  return data;
}
