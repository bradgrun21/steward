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
EXPOSE 3000
CMD ["npm", "run", "start", "--", "-p", "3000", "-H", "0.0.0.0"]
