const { BaseExtractor, QueryType, Track } = require('discord-player');
const { Ytdl, Quality } = require('@distube/ytdl-core');

const YT_URL_REGEX = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([\w-]{11})/;

/**
 * Extractor personalizado de YouTube para discord-player v7.
 * Usa @distube/ytdl-core que gestiona automaticamente los tokens
 * anti-bot (po_token, visitor_data) que YouTube exige desde finales de 2025.
 */
class DistubeYoutubeExtractor extends BaseExtractor {
  static identifier = 'distube-youtube';

  constructor(player, options) {
    super(player, options);
    this.yt = new Ytdl();
    this.requestOpts = this._buildRequestOptions();
  }

  _buildRequestOptions() {
    if (this.options?.cookie) {
      return {
        requestOptions: {
          headers: {
            cookie: this.options.cookie,
          },
        },
      };
    }
    return {};
  }

  validate(query, type) {
    return (
      [QueryType.YOUTUBE, QueryType.YOUTUBE_SEARCH, QueryType.YOUTUBE_PLAYLIST, QueryType.AUTO].includes(type) ||
      query.includes('youtube.com') ||
      query.includes('youtu.be')
    );
  }

  async handle(query, context) {
    const requestedBy = context.requestedBy;

    try {
      // Playlist de YouTube
      if (query.includes('list=')) {
        return await this.handlePlaylist(query, requestedBy);
      }

      // URL directa de video
      if (query.includes('youtube.com') || query.includes('youtu.be') || YT_URL_REGEX.test(query)) {
        const videoId = this.extractVideoId(query);
        const info = await this.yt.getInfo(videoId, this.requestOpts);
        const track = this.buildTrack(info, requestedBy);
        return { tracks: [track] };
      }

      // Busqueda por texto
      const results = await this.yt.search(query, { limit: 10 });
      if (!results || results.length === 0) {
        return { tracks: [] };
      }

      const tracks = results.map((r) => this.buildTrackFromSearch(r, requestedBy));
      return { tracks };
    } catch (error) {
      console.error('[DistubeYouTubeExtractor] handle error:', error.message);
      return { tracks: [] };
    }
  }

  async handlePlaylist(query, requestedBy) {
    try {
      const playlist = await this.yt.getPlaylist(query);
      const tracks = playlist.videos.map((v) => this.buildTrackFromPlaylist(v, requestedBy));
      return {
        tracks,
        playlist: {
          title: playlist.title,
          thumbnail: playlist.thumbnails?.[0]?.url || '',
          author: playlist.author?.name || 'Unknown',
          description: playlist.description || '',
          type: 'playlist',
          source: 'youtube',
          tracks,
        },
      };
    } catch (error) {
      console.error('[DistubeYouTubeExtractor] playlist error:', error.message);
      return { tracks: [] };
    }
  }

  async stream(track) {
    try {
      const videoId = track.raw?.id || this.extractVideoId(track.url);
      const info = await this.yt.getInfo(videoId, this.requestOpts);
      return this.yt.download(info, {
        quality: Quality.HighestAudio,
        filter: { hasAudio: true, hasVideo: false },
        ...this.requestOpts,
      });
    } catch (error) {
      console.error('[DistubeYouTubeExtractor] stream error:', error.message);
      throw error;
    }
  }

  extractVideoId(input) {
    if (!input) return input;
    const match = input.match(YT_URL_REGEX);
    return match ? match[1] : input;
  }

  buildTrack(info, requestedBy) {
    const video = info.videoDetails || info;
    const durationSec = parseInt(video.lengthSeconds) || 0;

    return new Track(this.player, {
      title: video.title || 'Unknown',
      author: video.author?.name || video.author || 'Unknown',
      url: `https://www.youtube.com/watch?v=${video.videoId}`,
      thumbnail: video.thumbnails?.[0]?.url || '',
      duration: this.formatDuration(durationSec),
      views: parseInt(video.viewCount) || 0,
      requestedBy,
      raw: {
        id: video.videoId,
        duration: durationSec * 1000,
      },
    });
  }

  buildTrackFromSearch(result, requestedBy) {
    const videoId = result.id || result.videoId;
    const durationSec = this.parseDuration(result.duration);

    return new Track(this.player, {
      title: result.title || 'Unknown',
      author: result.author?.name || result.author || 'Unknown',
      url: result.url || `https://www.youtube.com/watch?v=${videoId}`,
      thumbnail: result.thumbnails?.[0]?.url || '',
      duration: this.formatDuration(durationSec),
      views: parseInt(result.viewCount) || 0,
      requestedBy,
      raw: {
        id: videoId,
        duration: durationSec * 1000,
      },
    });
  }

  buildTrackFromPlaylist(video, requestedBy) {
    const durationSec = this.parseDuration(video.duration);
    return new Track(this.player, {
      title: video.title || 'Unknown',
      author: video.author?.name || video.author || 'Unknown',
      url: video.url || `https://www.youtube.com/watch?v=${video.id}`,
      thumbnail: video.thumbnails?.[0]?.url || '',
      duration: this.formatDuration(durationSec),
      views: parseInt(video.viewCount) || 0,
      requestedBy,
      raw: {
        id: video.id,
        duration: durationSec * 1000,
      },
    });
  }

  formatDuration(seconds) {
    if (!seconds || seconds === 0) return '0:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  parseDuration(duration) {
    if (typeof duration === 'number') return duration;
    if (!duration) return 0;

    if (typeof duration === 'string') {
      // ISO 8601 (PT3M39S)
      if (duration.startsWith('PT')) {
        const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
        if (match) {
          const h = parseInt(match[1]) || 0;
          const m = parseInt(match[2]) || 0;
          const s = parseInt(match[3]) || 0;
          return h * 3600 + m * 60 + s;
        }
      }
      // MM:SS o HH:MM:SS
      const parts = duration.split(':').map(Number);
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }

    return parseInt(duration) || 0;
  }
}

module.exports = { DistubeYoutubeExtractor };
