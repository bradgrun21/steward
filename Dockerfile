# Runs the app as one long-lived server (needed for thermostat checks and vendor reminders).
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
# Uploaded photos and files live here; mount a persistent disk at this path.
ENV DATA_DIR=/data
# keep Node well inside a 512 MB instance: collect garbage before the host kills the app
ENV NODE_OPTIONS=--max-old-space-size=320
EXPOSE 3000
# Hosts such as Render say which port to listen on through PORT.
CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
