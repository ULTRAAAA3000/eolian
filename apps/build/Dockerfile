FROM node:22-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates unzip git \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY container/server.mjs container/entrypoint.sh /app/
EXPOSE 8080
CMD ["sh", "/app/entrypoint.sh"]
