module.exports = {
  name: 'stopsl',
  description: 'Stop the synced lyrics display',
  async execute(message, args, player) {
    const session = player.activeLyrics.get(message.guild.id);
    if (!session) {
      return message.reply('❌ No synced lyrics session is active.');
    }

    clearInterval(session.interval);
    player.activeLyrics.delete(message.guild.id);

    // Try to update the message to show it stopped
    try {
      const channel = await message.client.channels.fetch(session.channelId);
      const msg = await channel.messages.fetch(session.messageId);
      await msg.edit({ content: msg.content + '\n\n*⏹️ Synced lyrics stopped.*' });
    } catch {
      // Ignore if message is gone
    }

    return message.reply('⏹️ Synced lyrics stopped.');
  },
};
