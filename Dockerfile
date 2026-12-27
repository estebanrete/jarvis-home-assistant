FROM node:22-alpine

WORKDIR /app

COPY package.json ./
COPY server ./server
COPY web ./web
COPY prompts ./prompts

RUN mkdir -p /app/data

EXPOSE 8787

ENV NODE_ENV=production
ENV JARVIS_PORT=8787
ENV JARVIS_HOST=0.0.0.0

CMD ["node", "server/jarvis-server.mjs"]
