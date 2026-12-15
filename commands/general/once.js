"use strict";

const { downloadContentFromMessage } = require("@whiskeysockets/baileys");

const MEDIA_TYPES = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio"
};

function unwrapMessage(message) {
  let current = message || {};
  for (let depth = 0; depth < 5; depth++) {
    const inner = current.ephemeralMessage?.message
      || current.viewOnceMessageV2Extension?.message
      || current.viewOnceMessageV2?.message
      || current.viewOnceMessage?.message
      || current.documentWithCaptionMessage?.message;
    if (!inner) break;
    current = inner;
  }
  return current;
}

function findMedia(message) {
  const content = unwrapMessage(message);
  const type = Object.keys(MEDIA_TYPES).find(key => content[key]);
  return type ? { type, media: content[type] } : null;
}

async function downloadMedia(media, type) {
  const stream = await downloadContentFromMessage(media, MEDIA_TYPES[type]);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  if (!buffer.length) throw new Error("WhatsApp returned an empty media file.");
  return buffer;
}

module.exports = {
  name: "once",
  aliases: ["vo", "sendonce"],
  category: "general",
  description: "Send an image, video, or audio as view-once media",
  usage: ".once (reply to media) | send media with .once in its caption",
  async execute(sock, message, args, context) {
    const ownContent = unwrapMessage(message.message);
    const contextInfo = ownContent.extendedTextMessage?.contextInfo
      || ownContent.imageMessage?.contextInfo
      || ownContent.videoMessage?.contextInfo
      || ownContent.audioMessage?.contextInfo;
    const replied = contextInfo?.quotedMessage ? findMedia(contextInfo.quotedMessage) : null;
    const target = replied || findMedia(ownContent);

    if (!target) {
      return context.reply(
        "Reply to an image, video, or audio message with .once to send it as view once, or send media with .once in its caption. WhatsApp view-once supports media, not text messages."
      );
    }

    try {
      const buffer = await downloadMedia(target.media, target.type);
      const caption = args.join(" ").trim() || target.media.caption || "";
      const options = { quoted: message };

      if (target.type === "imageMessage") {
        return await sock.sendMessage(context.from, {
          image: buffer,
          mimetype: target.media.mimetype || "image/jpeg",
          caption,
          viewOnce: true
        }, options);
      }

      if (target.type === "videoMessage") {
        return await sock.sendMessage(context.from, {
          video: buffer,
          mimetype: target.media.mimetype || "video/mp4",
          caption,
          gifPlayback: target.media.gifPlayback === true,
          viewOnce: true
        }, options);
      }

      return await sock.sendMessage(context.from, {
        audio: buffer,
        mimetype: target.media.mimetype || (target.media.ptt ? "audio/ogg; codecs=opus" : "audio/mpeg"),
        ptt: target.media.ptt === true,
        viewOnce: true
      }, options);
    } catch (error) {
      return context.reply(`Could not send the media as view once: ${error.message || String(error)}`);
    }
  },
  findMedia,
  unwrapMessage
};
