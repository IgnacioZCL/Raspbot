const { Client, GatewayIntentBits, Collection } = require("discord.js");
const { Player } = require("discord-player");
const { DistubeYoutubeExtractor } = require("./extractors/distube-youtube");
const { SpotifyExtractor } = require("discord-player-spotify");
const fs = require("fs");
const path = require("path");

// Load .env file if present (useful for local development; Docker uses env_file)
if (fs.existsSync(path.join(__dirname, ".env"))) {
  require("dotenv").config();
}

// config.json is optional; fallback values are used if it is missing.
let config = { prefix: "!" };
try {
  config = require("./config.json");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") {
    console.error("Error loading config.json:", error);
    process.exit(1);
  }
  console.log("No config.json found, using default prefix: !");
}

const DEBUG = process.env.DEBUG === "TRUE";
const PREFIX = DEBUG ? "#" : (process.env.PREFIX || config.prefix || "!");
console.log(`DEBUG=${DEBUG ? "TRUE" : "FALSE"}, using prefix: ${PREFIX}`);

const DISCORD_TOKEN = process.env.DISCORD_TOKEN || config.token;
if (!DISCORD_TOKEN) {
  console.error(
    "Error: DISCORD_TOKEN is not set. Provide it via environment variable or config.json.",
  );
  process.exit(1);
}

function loadYouTubeCookies() {
  // Support both YOUTUBE_COOKIES (our custom name) and YOUTUBE_COOKIE (discord-player-youtube default).
  const envCookie = process.env.YOUTUBE_COOKIES || process.env.YOUTUBE_COOKIE;
  if (envCookie) {
    return envCookie;
  }
  const cookiePath = path.join(__dirname, "yt-cookies.txt");
  if (fs.existsSync(cookiePath)) {
    return fs.readFileSync(cookiePath, "utf-8").trim();
  }
  return undefined;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.commands = new Collection();

const commandsPath = path.join(__dirname, "commands");
const commandFiles = fs
  .readdirSync(commandsPath)
  .filter((file) => file.endsWith(".js"));

for (const file of commandFiles) {
  const command = require(path.join(commandsPath, file));
  client.commands.set(command.name, command);
}

const player = new Player(client, {
  useLegacyFFmpeg: false,
});

// Remember the last played query per guild for the !again command
player.lastQueries = new Map();

// Track active synced lyrics sessions per guild
player.activeLyrics = new Map();

// Saved lyrics offset per guild (persists across sessions)
player.guildLyricsOffsets = new Map();

const youtubeCookies = loadYouTubeCookies();
if (youtubeCookies) {
  console.log("[YouTube] Cookies loaded for YouTube extractor.");
} else {
  console.warn(
    "[YouTube] WARNING: No YouTube cookies found. " +
      "Set YOUTUBE_COOKIES (or YOUTUBE_COOKIE) env var, or create yt-cookies.txt. " +
      "Streaming from YouTube usually fails without cookies on server IPs."
  );
}
const youtubeExtractorOptions = youtubeCookies
  ? { cookie: youtubeCookies }
  : {};

player.extractors
  .register(DistubeYoutubeExtractor, youtubeExtractorOptions)
  .catch((err) => {
    console.error("Failed to register YouTube extractor:", err);
  });

const spotifyExtractorOptions = {};
const hasSpotifyCredentials =
  process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET;
if (hasSpotifyCredentials) {
  spotifyExtractorOptions.clientId = process.env.SPOTIFY_CLIENT_ID;
  spotifyExtractorOptions.clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  console.log(
    "Spotify credentials loaded, registering discord-player-spotify extractor...",
  );
} else {
  console.log(
    "Spotify credentials not found; Spotify extractor will use anonymous mode (rate-limited).",
  );
}

player.extractors
  .register(SpotifyExtractor, spotifyExtractorOptions)
  .catch((err) => {
    console.error("Failed to register Spotify extractor:", err);
  });

player.events.on("playerStart", (queue, track) => {
  queue.metadata.channel.send(`▶️ Now playing: **${track.title}**`);

  // Clean up any active synced lyrics session for this guild
  const guildId = queue.guild?.id || queue.metadata?.channel?.guildId;
  if (guildId && player.activeLyrics.has(guildId)) {
    const session = player.activeLyrics.get(guildId);
    clearInterval(session.interval);
    player.activeLyrics.delete(guildId);
  }
});

player.events.on("playerError", (queue, error) => {
  console.error("Player error:", error);
  queue.metadata.channel.send("❌ Player error. Skipping...");
  queue.node.skip();
});

player.events.on("error", (queue, error) => {
  console.error("Queue error:", error);
  queue.metadata.channel.send("❌ Queue error.");
});

client.once("clientReady", () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const commandName = args.shift().toLowerCase();

  const command = client.commands.get(commandName);
  if (!command) return;

  try {
    await command.execute(message, args, player, PREFIX);
  } catch (error) {
    console.error(error);
    await message.reply("❌ There was an error executing that command.");
  }
});

client.login(DISCORD_TOKEN);
