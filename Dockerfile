# Dev-style image: builds the web app, runs the API with tsx.
# Milestone 3 replaces this with a multi-stage build that runs compiled JS.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json drizzle.config.ts ./
COPY src ./src
COPY drizzle ./drizzle
COPY web ./web
RUN npm run build:web
ENV NODE_ENV=production
EXPOSE 3000
CMD ["sh", "-c", "npm run db:migrate && npm start"]
