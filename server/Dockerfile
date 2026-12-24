FROM node:22-alpine
WORKDIR /app

# The server and src/ import nothing but Node's own modules: tsx, which runs their TypeScript, is the only package to
# install. The rest of package.json belongs to the desktop app (its postinstall script fetches Electron), so `npm ci`
# gets a lockfile cut down to tsx: same versions, same hashes. npm skips an optional package whose hash is wrong
# without failing, and esbuild's program is one: starting esbuild once stops the build instead of the server.
COPY package-lock.json server/lock-tsx.mjs /tmp/lock/
RUN node /tmp/lock/lock-tsx.mjs /tmp/lock/package-lock.json . \
  && npm ci --ignore-scripts --no-audit --no-fund \
  && node node_modules/esbuild/bin/esbuild --version \
  && rm -r /tmp/lock

COPY tsconfig.json ./
COPY src ./src
COPY server ./server

ENV HOST=0.0.0.0
ENV PORT=8787
EXPOSE 8787

# Not root: the server only reads its own files and listens on a high port.
USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" || exit 1

# Extra arguments go to the server: `docker run ... borduro-server --fake` answers with a simulated model.
ENTRYPOINT ["node", "--import", "tsx", "server/index.ts"]
