const database = require("../../database");
const {
  getInput,
  isHttpUrl,
  getAdultSite,
  formatDuration,
  safeFileName,
  downloadAdultVideo,
  searchXvideos,
  sanitizePublicError
} = require("./adultVideoHelpers");

module.exports = {
  name: "xvideos",
  aliases: ["xvdl", "xnxx", "xvid"],
  category: "media",
  description: "Search XVideos or download an XVideos/XNXX video URL",
  usage: `${database.getBotSetting("prefix") || "."}xvideos <URL or search>`,
  async execute(sock, message, args, context = {}) {
    const chat = message.key.remoteJid;
    const input = getInput(context, args);
    const xnxxCommand = String(context.command || "").toLowerCase() === "xnxx";

    if (!input) {
      return sock.sendMessage(chat, {
        text: xnxxCommand
          ? `Usage: ${context.prefix || database.getBotSetting("prefix") || "."}xnxx <direct XNXX video URL>`
          : `Usage: ${context.prefix || database.getBotSetting("prefix") || "."}xvideos <URL or search>`
      }, { quoted: message });
    }

    if (xnxxCommand && !isHttpUrl(input)) {
      return sock.sendMessage(chat, {
        text: "XNXX keyword search is not configured. Send a direct XNXX video URL, or use `.porn <search>` to search XVideos."
      }, { quoted: message });
    }

    try {
      let url = input;
      let title = "XVideos video";
      let duration = null;

      if (!isHttpUrl(input)) {
        const result = await searchXvideos(input);
        if (!result?.url) {
          return sock.sendMessage(chat, {
            text: "No XVideos result was found. Try another search or send a direct video URL."
          }, { quoted: message });
        }
        url = result.url;
        title = result.title || title;
        duration = result.duration || null;
      } else {
        const site = getAdultSite(input);
        const expectedSite = xnxxCommand ? "xnxx" : "xvideos";
        if (site !== expectedSite) {
          const siteLabel = xnxxCommand ? "XNXX" : "XVideos";
          return sock.sendMessage(chat, {
            text: `Please send a direct ${siteLabel} video URL. Use ".porn <URL>" for Pornhub or XHamster links.`
          }, { quoted: message });
        }
      }

      const video = await downloadAdultVideo(url, title);
      await sock.sendMessage(chat, {
        video: video.buffer,
        caption: `${video.title || title}${(duration || video.duration) ? `\n${formatDuration(duration || video.duration)}` : ""}\n\n> BY TALKLESS`,
        mimetype: "video/mp4",
        fileName: safeFileName(video.title || title, xnxxCommand ? "xnxx" : "xvideos")
      }, { quoted: message });
    } catch (error) {
      console.error("[XVIDEOS/XNXX] Download error:", error);
      await sock.sendMessage(chat, {
        text: `Download failed: ${sanitizePublicError(error.message || error)}`
      }, { quoted: message });
    }
  }
};
