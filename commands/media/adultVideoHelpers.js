const axios = require("axios");

const MEDIA_PROVIDER_BASE = String(
  process.env.TALKLESS_MEDIA_API_BASE || "https://api.giftedtech.co.ke/api"
).trim().replace(/\/+$/, "");
const MEDIA_PROVIDER_KEY = String(
  process.env.TALKLESS_MEDIA_API_KEY || process.env.GIFTED_API_KEY || "gifted"
).trim();
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;

function getInput(context, args) {
  return args.join(" ").trim() || context.quoted?.text?.trim() || context.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation?.trim() || "";
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function getAdultSite(value) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return null;
    const host = url.hostname.toLowerCase();
    const matches = domain => host === domain || host.endsWith(`.${domain}`);
    if (matches("xvideos.com")) return "xvideos";
    if (matches("xhamster.com") || matches("xhamster.desi")) return "xhamster";
    if (matches("xnxx.com") || matches("xnxx3.com")) return "xnxx";
    if (["pornhub.com", "pornhub.net", "pornhub.org", "pornhubpremium.com"].some(matches)) return "pornhub";
  } catch {}
  return null;
}

function formatDuration(value) {
  const seconds = parseInt(value, 10);
  if (Number.isNaN(seconds)) return value || "N/A";
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function safeFileName(value, fallback) {
  const name = String(value || fallback).replace(/[^a-zA-Z0-9 ]/g, "").trim().slice(0, 50);
  return `${name || fallback}.mp4`;
}

function sanitizePublicError(error) {
  return String(error || "Unknown error")
    .replace(/https?:\/\/[^\s)]+/gi, "media service")
    .replace(/gift(?:edtech)?/gi, "media service");
}

async function downloadVideoBuffer(url, timeout = 120000) {
  const response = await axios.get(url, {
    responseType: "arraybuffer",
    timeout,
    maxRedirects: 5,
    maxContentLength: MAX_VIDEO_BYTES,
    maxBodyLength: MAX_VIDEO_BYTES,
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "video/mp4,video/*;q=0.9,*/*;q=0.8"
    }
  });
  const buffer = Buffer.from(response.data || []);
  if (buffer.length < 5000) throw new Error("Received invalid or empty video data");
  if (buffer.length > MAX_VIDEO_BYTES) throw new Error("The video is larger than the 64 MB WhatsApp limit");
  const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
  if (contentType && !contentType.includes("video") && !contentType.includes("mp4") && !contentType.includes("octet-stream")) {
    throw new Error("The media provider returned a non-video response");
  }
  return buffer;
}

async function fetchXvideos(url) {
  const response = await axios.get(`${MEDIA_PROVIDER_BASE}/download/xvideosdl`, {
    params: { apikey: MEDIA_PROVIDER_KEY, url },
    timeout: 30000,
    headers: { "User-Agent": USER_AGENT }
  });
  const result = response.data?.result;
  if (!response.data?.success || !result?.download_url) return null;
  return { title: result.title, duration: result.duration, downloadUrl: result.download_url };
}

async function fetchXhamster(url) {
  const response = await axios.get(`${MEDIA_PROVIDER_BASE}/download/xhamsterdl`, {
    params: { apikey: MEDIA_PROVIDER_KEY, url },
    timeout: 30000,
    headers: { "User-Agent": USER_AGENT }
  });
  const result = response.data?.result || response.data?.data || {};
  const downloadUrl = result.download_url || result.url || result.hd || result.sd;
  if (!response.data?.success || !downloadUrl) return null;
  return { title: result.title, duration: result.duration, downloadUrl };
}

async function searchXvideos(query) {
  const response = await axios.get(`${MEDIA_PROVIDER_BASE}/search/xvideossearch`, {
    params: { apikey: MEDIA_PROVIDER_KEY, query },
    timeout: 20000,
    headers: { "User-Agent": USER_AGENT }
  });
  return response.data?.success && response.data?.results?.[0] || null;
}

async function downloadAdultVideo(url, title = "Adult video") {
  const site = getAdultSite(url);
  if (!site) throw new Error("Unsupported URL. Use a direct XVideos, XHamster, XNXX, or Pornhub link.");

  let localError;
  try {
    const { downloadYoutube } = require("../../utils/youtubeMedia");
    const result = await downloadYoutube(url, "video", title || site);
    if (!result?.buffer?.length) throw new Error("The local downloader returned an empty video.");
    return { title: result.title || title || "Adult video", duration: null, buffer: result.buffer, site, method: "yt-dlp" };
  } catch (error) {
    localError = error;
  }

  if (site === "xvideos" || site === "xhamster") {
    try {
      const result = site === "xvideos" ? await fetchXvideos(url) : await fetchXhamster(url);
      if (!result?.downloadUrl) throw new Error("The media provider did not return a download link.");
      const buffer = await downloadVideoBuffer(result.downloadUrl);
      return { title: result.title || title || "Adult video", duration: result.duration || null, buffer, site, method: "provider" };
    } catch (error) {
      throw new Error(`Direct download failed; provider fallback also failed: ${sanitizePublicError(error.message || error)}. ${sanitizePublicError(localError?.message || "yt-dlp failed")}`);
    }
  }

  throw localError;
}

module.exports = {
  getInput,
  isHttpUrl,
  getAdultSite,
  formatDuration,
  sanitizePublicError,
  safeFileName,
  downloadVideoBuffer,
  downloadAdultVideo,
  fetchXvideos,
  fetchXhamster,
  searchXvideos
};
