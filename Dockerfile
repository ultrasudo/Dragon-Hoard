FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node dist ./dist
ENV HOARD_ROOT=/library HOARD_HOST=0.0.0.0
RUN mkdir /data && chown node:node /data
ENV HOARD_DATA=/data
USER node
EXPOSE 3210
CMD ["node","dist/server.mjs"]
