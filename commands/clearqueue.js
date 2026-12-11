module.exports = {
  name: 'clearqueue',
  description: 'Clear all upcoming songs from the queue',
  async execute(message, args, player) {
    const queue = player.nodes.get(message.guild.id);
    if (!queue || !queue.isPlaying()) {
      return message.reply('❌ Nothing is playing right now.');
    }

    const upcoming = queue.tracks.toArray().length;
    if (upcoming === 0) {
      return message.reply('ℹ️ The queue is already empty.');
    }

    queue.tracks.clear();
    return message.reply(`🧹 Cleared **${upcoming}** songs from the queue.`);
  },
};
