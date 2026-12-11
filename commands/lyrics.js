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

async function searchLyrics(artist, title) {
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

  // Prefer results that have plain lyrics and match closest
  const withLyrics = results.filter(r => r.plainLyrics && r.plainLyrics.trim().length > 0);
  return withLyrics.length > 0 ? withLyrics[0] : results[0];
}

module.exports = {
  name: 'lyrics',
  description: 'Show lyrics for the currently playing song (via lrclib.net)',
  async execute(message, args, player) {
    const queue = player.nodes.get(message.guild.id);
    if (!queue || !queue.isPlaying()) {
      return message.reply('❌ Nothing is playing right now.');
    }

    const track = queue.currentTrack;
    const artist = track.author || 'Unknown Artist';
    const rawTitle = track.title || 'Unknown Title';
    const title = cleanTitle(rawTitle);

    const searchingMsg = await message.channel.send(`🔎 Searching lyrics for **${artist} — ${title}**...`);

    try {
      const result = await searchLyrics(artist, title);

      if (!result || !result.plainLyrics) {
        return searchingMsg.edit(`❌ No lyrics found for **${artist} — ${title}**.`);
      }

      const lyrics = result.plainLyrics.trim();
      const header = `📜 **${result.artistName} — ${result.trackName}**\n\n`;

      // Discord messages have a 2000 char limit; split if needed
      const maxLen = 1950;
      if (header.length + lyrics.length <= maxLen) {
        return searchingMsg.edit(header + lyrics);
      }

      // Split into chunks
      await searchingMsg.edit(header);
      const chunks = [];
      let current = '';
      for (const line of lyrics.split('\n')) {
        if (current.length + line.length + 1 > maxLen) {
          chunks.push(current);
          current = line + '\n';
        } else {
          current += line + '\n';
        }
      }
      if (current) chunks.push(current);

      for (const chunk of chunks) {
        await message.channel.send(chunk);
      }
    } catch (error) {
      console.error('Error fetching lyrics:', error);
      return searchingMsg.edit(`❌ Error fetching lyrics: ${error.message}`);
    }
  },
};
