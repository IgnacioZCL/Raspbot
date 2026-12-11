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
  // Match [mm:ss.xx] or [mm:ss.xxx] — xx can be 2 or 3 digits
  const timeRegex = /\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)/;

  for (const line of lines) {
    const match = line.match(timeRegex);
    if (match) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const fracStr = match[3];
      const frac = parseInt(fracStr, 10);
      // If 2 digits it's hundredths (centiseconds), if 3 it's milliseconds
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

  // Find current line index
  let idx = 0;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].time <= currentMs) {
      idx = i;
    } else {
      break;
    }
  }

  const context = 3; // lines before and after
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
    const queue = player.nodes.get(message.guild.id);
    if (!queue || !queue.isPlaying()) {
      return message.reply('❌ Nothing is playing right now.');
    }

    const track = queue.currentTrack;
    const artist = track.author || 'Unknown Artist';
    const rawTitle = track.title || 'Unknown Title';
    const title = cleanTitle(rawTitle);

    // Stop any existing session for this guild
    stopSession(player, message.guild.id);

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
      const footer = `\n\n⏱️ Use \`!stopsl\` to stop the synced lyrics.`;
      const timingCompensation = () => Math.max(0, (q.node.streamTime || 0) + 5000);


      // Send initial display (advance by 5s to compensate connection delay)
      const initialMs = timingCompensation();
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
      };

      // Update interval every 1.5s
      session.interval = setInterval(async () => {
        try {
          const q = player.nodes.get(message.guild.id);
          if (!q || !q.isPlaying()) {
            stopSession(player, message.guild.id);
            return;
          }

          // If track changed, stop
          if (q.currentTrack && q.currentTrack.title !== session.trackTitle) {
            stopSession(player, message.guild.id);
            return;
          }

          // Advance by 5s to compensate connection delay so lyrics show early
          const currentMs = timingCompensation();
          
          const display = buildLyricsDisplay(session.entries, currentMs);

          // Find current index to avoid unnecessary edits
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
            await msg.edit({
              content: header + display + footer,
            });
          }
        } catch (err) {
          // Message probably deleted or channel inaccessible
          console.error('Synced lyrics update error:', err);
          stopSession(player, message.guild.id);
        }
      }, 1500);

      player.activeLyrics.set(message.guild.id, session);
    } catch (error) {
      console.error('Error fetching synced lyrics:', error);
      return searchingMsg.edit(`❌ Error fetching synced lyrics: ${error.message}`);
    }
  },
};
