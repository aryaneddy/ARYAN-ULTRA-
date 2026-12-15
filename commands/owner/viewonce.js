"use strict";

const { downloadMediaMessage, downloadContentFromMessage } = require("@whiskeysockets/baileys");
const voCache = require("../../utils/viewOnceCache");

const WRAPPERS = ["viewOnceMessageV2Extension", "viewOnceMessageV2", "viewOnceMessage"];
const MEDIA = { imageMessage: "image", videoMessage: "video", audioMessage: "audio" };

function unwrapEphemeral(message) {
  let current = message || {};
  for (let i = 0; i < 4; i++) {
    const inner = current.ephemeralMessage?.message || current.documentWithCaptionMessage?.message || current.editedMessage?.message;
    if (!inner) break;
    current = inner;
  }
  return current;
}

// Returns { media, type, dlType } for a view-once message, or null.
function extractViewOnce(message) {
  const base = unwrapEphemeral(message);
  for (const wrapper of WRAPPERS) {
    const inner = base[wrapper]?.message;
    if (inner) {
      const type = Object.keys(inner).find(key => MEDIA[key]);
      if (type) return { media: inner[type], type, dlType: MEDIA[type] };
    }
  }
  for (const type of Object.keys(MEDIA)) {
    if (base[type]?.viewOnce) return { media: base[type], type, dlType: MEDIA[type] };
  }
  return null;
}

async function toBuffer(sources, sock) {
  const failures = [];
  for (const { original, media, type } of sources) {
    if (original?.message) {
      try {
        const buffer = await downloadMediaMessage(original, "buffer", {}, {
          logger: undefined,
          reuploadRequest: typeof sock.updateMediaMessage === "function" ? sock.updateMediaMessage.bind(sock) : undefined
        });
        if (buffer?.length) return buffer;
        failures.push(new Error("Message downloader returned an empty buffer"));
      } catch (error) { failures.push(error); }
    }
    if (media && type) {
      try {
        const stream = await downloadContentFromMessage(media, MEDIA[type]);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        if (buffer.length) return buffer;
        failures.push(new Error("Content downloader returned an empty buffer"));
      } catch (error) { failures.push(error); }
    }
  }
  const detail = failures.map(error => error?.message).filter(Boolean).join("; ");
  throw new Error(detail || "No downloadable view-once media copy was found");
}

function getContextInfo(message) {
  const base = unwrapEphemeral(message);
  return base.extendedTextMessage?.contextInfo || base.imageMessage?.contextInfo || base.videoMessage?.contextInfo || base.audioMessage?.contextInfo || base.stickerMessage?.contextInfo || base.buttonsResponseMessage?.contextInfo || base.listResponseMessage?.contextInfo || null;
}

function asPrivateNumberJid(value) {
  const raw = String(value || "").trim();
  if (!raw || /@(?!s\.whatsapp\.net$|c\.us$)/i.test(raw)) return null;
  const user = raw.split("@")[0].split(":")[0];
  const number = user.replace(/\D/g, "");
  return number.length >= 7 && number.length <= 15 ? `${number}@s.whatsapp.net` : null;
}

async function pairedNumberJid(sock) {
  const user = sock?.user || {};
  for (const candidate of [user.phoneNumber, user.id]) {
    const jid = asPrivateNumberJid(candidate);
    if (jid) return jid;
  }

  const lid = [user.id, user.lid].find(value => /@(lid|hosted\.lid)$/i.test(String(value || "")));
  if (lid) {
    try {
      const { resolvePhone } = require("../../utils/jidHelper");
      const number = await resolvePhone(sock, lid);
      const jid = asPrivateNumberJid(number);
      if (jid) return jid;
    } catch {}
  }
  return null;
}

const digits = jid => String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");

// Builds "👤 From: Name (+number)" for the person who sent the view-once.
function describeSender(sock, original, ctxInfo, chatJid) {
  const key = original?.key || {};
  const isGroup = String(chatJid).endsWith("@g.us");
  let jid = key.participantAlt || key.participant || ctxInfo?.participant || (isGroup ? "" : key.remoteJidAlt || key.remoteJid || chatJid);
  if (key.fromMe) jid = sock.user?.id || jid;
  const name = original?.pushName || "";
  const number = digits(jid);
  const isPhone = String(jid).includes("@s.whatsapp.net") || (number.length >= 7 && number.length <= 15 && !String(jid).includes("@lid"));
  const shown = isPhone && number ? "+" + number : "";
  if (name && shown) return name + " (" + shown + ")";
  return name || shown || "Unknown";
}

module.exports = {
  name: "viewonce",
  aliases: ["vv", "vv2", "rvo", "readvo", "readviewonce"],
  category: "owner",
  ownerOnly: true,
  silentOwnerOnly: true,
  description: "Silently send replied-to view-once media to the paired number's private chat",
  usage: ".vv (reply to a view-once or its emoji reply)",
  extractViewOnce,
  getContextInfo,
  pairedNumberJid,
  async execute(sock, message, args, context = {}) {
    const chat = context.from || message.key.remoteJid;
    try {
      const destination = await pairedNumberJid(sock);
      if (!destination) throw new Error("Could not resolve the paired account's phone-number JID.");

      const firstContext = getContextInfo(message.message);
      const referenceIds = [];
      const quotedMessages = [];
      let current = firstContext;
      for (let depth = 0; current && depth < 6; depth++) {
        if (current.stanzaId && !referenceIds.includes(current.stanzaId)) referenceIds.push(current.stanzaId);
        if (current.quotedMessage) {
          quotedMessages.push({
            key: { remoteJid: current.remoteJid || chat, id: current.stanzaId, participant: current.participant, fromMe: false },
            message: current.quotedMessage
          });
          current = getContextInfo(current.quotedMessage);
        } else {
          current = null;
        }
      }
      if (!referenceIds.length && !quotedMessages.length) return;

      let found = null;
      let original = null;
      const downloadSources = [];
      const addSource = candidateMessage => {
        if (!candidateMessage?.message) return;
        const candidate = extractViewOnce(candidateMessage.message);
        if (!candidate) return;
        downloadSources.push({ original: candidateMessage, media: candidate.media, type: candidate.type });
        if (!found) { found = candidate; original = candidateMessage; }
      };
      for (const id of referenceIds) {
        const cached = voCache.get(id);
        if (cached?.msg && (!cached.expires || cached.expires > Date.now())) addSource(cached.msg);
        if (sock.botStore?.loadMessage) {
          const jids = [...new Set([firstContext?.remoteJid, chat, message.key.remoteJid, message.key.remoteJidAlt].filter(Boolean))];
          for (const jid of jids) {
            const stored = await sock.botStore.loadMessage(jid, id).catch(() => null);
            if (stored) addSource(stored);
          }
        }
      }
      for (const candidateMessage of quotedMessages) addSource(candidateMessage);
      if (!found) return;

      const buffer = await toBuffer(downloadSources, sock);
      const sender = describeSender(sock, original, firstContext, chat);
      const originalCaption = found.media.caption ? "\n\n" + found.media.caption : "";
      const label = found.type === "imageMessage" ? "🖼️ *ViewOnce Image*" : found.type === "videoMessage" ? "🎬 *ViewOnce Video*" : "🎙️ *ViewOnce Audio*";
      const caption = label + "\n👤 *From:* " + sender + originalCaption;

      if (found.type === "imageMessage") {
        await sock.sendMessage(destination, { image: buffer, caption });
      } else if (found.type === "videoMessage") {
        await sock.sendMessage(destination, { video: buffer, caption, mimetype: "video/mp4" });
      } else {
        await sock.sendMessage(destination, { text: caption });
        await sock.sendMessage(destination, { audio: buffer, mimetype: found.media.mimetype || "audio/mp4", ptt: !!found.media.ptt });
      }
    } catch (error) {
      console.error("[VV]", error.message);
    }
  }
};
