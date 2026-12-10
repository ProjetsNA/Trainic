# Trainic

Indoor cycling web app for Chrome on desktop. Controls smart trainers over Web Bluetooth (FTMS).

## Develop

```sh
npm install
npm run dev
```

Web Bluetooth needs a secure context: `localhost` works for development, and deploys are served over HTTPS.

## Deploy

Hosted on Vercel. Every push to `main` deploys to production, and every pull request gets its own preview URL.
