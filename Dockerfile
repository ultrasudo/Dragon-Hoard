FROM node:24-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends blender && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node dist ./dist
ENV HOARD_ROOT=/library HOARD_HOST=0.0.0.0
RUN chmod 755 dist/7zip/linux/*/7zz && mkdir /data && chown node:node /data
ENV HOARD_DATA=/data
USER node
EXPOSE 3210
CMD ["node","dist/server.mjs"]
