const LRCLIB_API = 'https://lrclib.net/api';

function cleanTitle(title) {
  return title
    .replace(/\(official\s*(music)?\s*video\)/gi, '')
    .replace(/\(official\s*audio\)/gi, '')
    .replace(/\(audio\)/gi, '')
    .replace(/\(lyrics?\s*video\)/gi, '')
    .replace(/\(visualizer\)/gi, '')
    .replace(/\[.*?\]/g, '')
    .replace(/\|.*?\|/g, '')
    .trim();
}

async function searchSyncedLyrics(artist, title) {
  const query = `${artist} ${title}`.trim();
  const url = `${LRCLIB_API}/search?q=${encodeURIComponent(query)}`;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'RaspbotDiscordBot/1.0' },
  });

  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`LRCLIB HTTP ${response.status}`);
  }

  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) return null;

  const withSynced = results.filter(r => r.syncedLyrics && r.syncedLyrics.trim().length > 0);
  return withSynced.length > 0 ? withSynced[0] : null;
}

function parseLRC(lrcText) {
  const lines = lrcText.split('\n');
  const entries = [];
  const timeRegex = /\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)/;

  for (const line of lines) {
    const match = line.match(timeRegex);
    if (match) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const fracStr = match[3];
      const frac = parseInt(fracStr, 10);
      const ms = fracStr.length === 2 ? frac * 10 : frac;
      const time = minutes * 60 * 1000 + seconds * 1000 + ms;
      const text = match[4].trim();
      if (text) {
        entries.push({ time, text });
      }
    }
  }

  return entries.sort((a, b) => a.time - b.time);
}

function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function buildLyricsDisplay(entries, currentMs) {
  if (!entries || entries.length === 0) return '🎵 *Waiting for lyrics...*';

  let idx = 0;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].time <= currentMs) {
      idx = i;
    } else {
      break;
    }
  }

  const context = 3;
  const start = Math.max(0, idx - context);
  const end = Math.min(entries.length, idx + context + 1);

  const lines = [];
  for (let i = start; i < end; i++) {
    const entry = entries[i];
    const timeStr = `\`${formatTime(entry.time)}\``;
    if (i === idx) {
      lines.push(`▶️ **${entry.text}**  ${timeStr}`);
    } else if (i < idx) {
      lines.push(`~~${entry.text}~~  ${timeStr}`);
    } else {
      lines.push(`⬜ ${entry.text}  ${timeStr}`);
    }
  }

  return lines.join('\n');
}

function buildFooter(offsetMs) {
  const offsetStr = offsetMs !== 0 ? ` (offset: ${offsetMs > 0 ? '+' : ''}${offsetMs}ms)` : '';
  return `\n\n⏱️ Use \`!stopsl\` to stop the synced lyrics.${offsetStr}\n\n💡 Tip: \`!sl 5000\` = lyrics show **5s earlier** (ahead). \`!sl -3000\` = lyrics show **3s later** (behind).`;
}

function stopSession(player, guildId) {
  const session = player.activeLyrics.get(guildId);
  if (session) {
    clearInterval(session.interval);
    player.activeLyrics.delete(guildId);
  }
}

module.exports = {
  name: 'syncedlyrics',
  description: 'Show synced lyrics for the current song (experimental)',
  aliases: ['sl'],
  async execute(message, args, player) {
    const guildId = message.guild.id;
    const queue = player.nodes.get(guildId);
    if (!queue || !queue.isPlaying()) {
      return message.reply('❌ Nothing is playing right now.');
    }

    const track = queue.currentTrack;
    const artist = track.author || 'Unknown Artist';
    const rawTitle = track.title || 'Unknown Title';
    const title = cleanTitle(rawTitle);

    const rawArg = args[0];

    // Fine-tune offset on the fly if a session is already active
    if (rawArg && /^[+-]\d+$/.test(rawArg)) {
      const session = player.activeLyrics.get(guildId);
      if (session) {
        const delta = parseInt(rawArg, 10);
        session.offsetMs += delta;
        player.guildLyricsOffsets.set(guildId, session.offsetMs);

        // Force immediate refresh
        const q = player.nodes.get(guildId);
        if (q && q.isPlaying()) {
          const currentMs = Math.max(0, (q.node.streamTime || 0) + session.offsetMs);
          let idx = 0;
          for (let i = 0; i < session.entries.length; i++) {
            if (session.entries[i].time <= currentMs) idx = i;
            else break;
          }
          session.lastIndex = idx;
          const display = buildLyricsDisplay(session.entries, currentMs);
          const footer = buildFooter(session.offsetMs);
          const channel = await message.client.channels.fetch(session.channelId);
          const msg = await channel.messages.fetch(session.messageId);
          await msg.edit({ content: session.header + display + footer });
        }

        const direction = delta > 0 ? 'adelantó' : 'retrasó';
        return message.reply(`🎤 Lyrics ${direction} ${Math.abs(delta)}ms. Offset actual: **${session.offsetMs}ms**. La próxima vez usa \`!sl\` para usar este valor.`);
      } else {
        return message.reply('❌ No hay letras activas para ajustar. Usa `!sl` primero.');
      }
    }

    // Stop any existing session for this guild
    stopSession(player, guildId);

    const searchingMsg = await message.channel.send(
      `🔎 Searching synced lyrics for **${artist} — ${title}**...`
    );

    try {
      const result = await searchSyncedLyrics(artist, title);
      if (!result || !result.syncedLyrics) {
        return searchingMsg.edit(`❌ No synced lyrics found for **${artist} — ${title}**.`);
      }

      const entries = parseLRC(result.syncedLyrics);
      if (entries.length === 0) {
        return searchingMsg.edit(`❌ Synced lyrics found but could not be parsed.`);
      }

      const header = `🎤 **${result.artistName} — ${result.trackName}**\n`;

      // Determine offset: from arg, saved preference, or 0
      let offsetMs = 0;
      if (rawArg !== undefined) {
        const parsed = parseInt(rawArg, 10);
        if (!isNaN(parsed)) offsetMs = parsed;
      } else {
        offsetMs = player.guildLyricsOffsets.get(guildId) || 0;
      }
      // Save this as the guild's preference
      player.guildLyricsOffsets.set(guildId, offsetMs);

      const initialMs = Math.max(0, (queue.node.streamTime || 0) + offsetMs);
      const footer = buildFooter(offsetMs);
      await searchingMsg.edit({
        content: header + buildLyricsDisplay(entries, initialMs) + footer,
      });

      // Store session state
      const session = {
        messageId: searchingMsg.id,
        channelId: searchingMsg.channel.id,
        trackTitle: track.title,
        entries,
        lastIndex: -1,
        offsetMs,
        header,
      };

      // Update interval every 800ms
      session.interval = setInterval(async () => {
        try {
          const q = player.nodes.get(guildId);
          if (!q || !q.isPlaying()) {
            stopSession(player, guildId);
            return;
          }

          // If track changed, stop
          if (q.currentTrack && q.currentTrack.title !== session.trackTitle) {
            stopSession(player, guildId);
            return;
          }

          const currentMs = Math.max(0, (q.node.streamTime || 0) + session.offsetMs);
          const display = buildLyricsDisplay(session.entries, currentMs);

          let idx = 0;
          for (let i = 0; i < session.entries.length; i++) {
            if (session.entries[i].time <= currentMs) {
              idx = i;
            } else {
              break;
            }
          }

          if (idx !== session.lastIndex) {
            session.lastIndex = idx;
            const channel = await message.client.channels.fetch(session.channelId);
            const msg = await channel.messages.fetch(session.messageId);
            const liveFooter = buildFooter(session.offsetMs);
            await msg.edit({
              content: session.header + display + liveFooter,
            });
          }
        } catch (err) {
          console.error('Synced lyrics update error:', err);
          stopSession(player, guildId);
        }
      }, 800);

      player.activeLyrics.set(guildId, session);
    } catch (error) {
      console.error('Error fetching synced lyrics:', error);
      return searchingMsg.edit(`❌ Error fetching synced lyrics: ${error.message}`);
    }
  },
};
