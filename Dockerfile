FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    SAFARNAMA_DB_PATH=/data/safarnama.db

WORKDIR /app
COPY --chown=node:node . .
USER node

EXPOSE 3000
CMD ["node", "server.js"]
