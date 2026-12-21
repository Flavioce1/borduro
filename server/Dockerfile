FROM node:22-alpine
WORKDIR /app

# The server and src/ import nothing but Node's own modules: tsx, which runs their TypeScript, is the only package to
# install, at the version of the lockfile. The rest of package.json belongs to the desktop app (its postinstall
# script fetches Electron), so `npm ci` has no place here.
COPY package-lock.json /tmp/lock/
RUN npm install --no-save --ignore-scripts --no-audit --no-fund \
    "tsx@$(node -p "require('/tmp/lock/package-lock.json').packages['node_modules/tsx'].version")"

COPY package.json tsconfig.json ./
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
