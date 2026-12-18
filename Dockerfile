FROM node:20-bookworm-slim

# Install ffmpeg, build tools for native Node modules, and yt-dlp.
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
        ffmpeg \
        python3 \
        make \
        g++ \
        ca-certificates \
        wget \
        && wget -qO /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
        && chmod +x /usr/local/bin/yt-dlp \
        && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Create a non-root user to run the bot.
RUN groupadd -r raspbot && useradd -r -g raspbot raspbot

# Copy dependency manifests first for better layer caching.
COPY package*.json ./

# Install production dependencies and compile native modules.
# Use npm install instead of npm ci because lockfile native platform packages
# may not match the container's architecture.
RUN npm install --legacy-peer-deps --omit=dev

# Copy application code.
COPY . .

# Remove package-lock.json if it was copied, since npm install regenerated it
# and we don't want platform-specific lockfiles to confuse future builds.
RUN rm -f package-lock.json

# Run as the non-root user.
USER raspbot

CMD ["node", "index.js"]
