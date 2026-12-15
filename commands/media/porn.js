const database = require("../../database");
const {
  getInput,
  isHttpUrl,
  getAdultSite,
  formatDuration,
  sanitizePublicError,
  safeFileName,
  downloadAdultVideo,
  searchXvideos
} = require("./adultVideoHelpers");

module.exports = {
  name: "porn",
  aliases: ["pornhub", "porno", "adultvid", "18plus"],
  category: "media",
  description: "Search XVideos or download a supported adult video URL",
  usage: `${database.getBotSetting("prefix") || "."}porn <XVideos search or supported URL>`,
  async execute(sock, message, args, context = {}) {
    const chat = message.key.remoteJid;
    const input = getInput(context, args);
    if (!input) {
      return sock.sendMessage(chat, {
        text: `Usage: ${context.prefix || database.getBotSetting("prefix") || "."}porn <XVideos search or URL>\nSearches XVideos by name. Direct URLs supported: XVideos, XHamster, XNXX, and Pornhub.`
      }, { quoted: message });
    }

    try {
      let video;
      if (isHttpUrl(input)) {
        if (!getAdultSite(input)) {
          return sock.sendMessage(chat, {
            text: "Unsupported URL. Use a direct XVideos, XHamster, XNXX, or Pornhub link."
          }, { quoted: message });
        }
        video = await downloadAdultVideo(input, "Adult video");
      } else {
        if (String(context.command || "").toLowerCase() === "pornhub") {
          return sock.sendMessage(chat, {
            text: "Pornhub keyword search is not configured. Send a direct Pornhub video URL, or use `.porn <search>` to search XVideos."
          }, { quoted: message });
        }
        const result = await searchXvideos(input);
        if (!result?.url) {
          return sock.sendMessage(chat, {
            text: "No XVideos result was found. Try another search or send a direct video URL."
          }, { quoted: message });
        }
        video = await downloadAdultVideo(result.url, result.title || "Adult video");
        video.title = result.title || video.title;
        video.duration = result.duration || video.duration;
      }

      const details = [video.title || "Adult video", video.duration ? formatDuration(video.duration) : null].filter(Boolean).join("\n");
      await sock.sendMessage(chat, {
        video: video.buffer,
        caption: `${details}\n\n> BY TALKLESS`,
        mimetype: "video/mp4",
        fileName: safeFileName(video.title, "adult-video")
      }, { quoted: message });
    } catch (error) {
      console.error("[PORN] Download error:", error);
      await sock.sendMessage(chat, {
        text: `Download failed: ${sanitizePublicError(error.message || error)}`
      }, { quoted: message });
    }
  }
};
