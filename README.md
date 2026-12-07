# RestroomPinpoint

A small community restroom map. The site uses Leaflet and OpenStreetMap tiles; the same Railway service serves the app and its JSON API.

## Deploy on Railway

1. Create a new Railway project/service and connect this repository. Do not attach this app to an unrelated service.
2. In the RestroomPinpoint service, add a Volume mounted at `/data`.
3. Set `DATA_DIR=/data` in the service variables.
4. Generate a public domain. Railway reads `railway.toml`, starts `npm start`, and checks `/api/health`.

The volume stores `spots.json` and uploaded photos. Without a mounted volume the service can run, but its data may be lost during a redeploy or restart. The free Railway plan currently allows one 0.5 GB volume; photo uploads are limited to four files of 5 MB each per place.

## Features

- Shared map entries with access notes, restroom availability, step-free access, and photos.
- Community feedback for cleanliness, accessibility, and overall experience. One feedback entry per browser profile and place; it can be updated later.
- Only the browser that created a place can edit or delete it. The site stores an unguessable owner key in that browser; the server stores only its hash.
- Search and export, plus an optional one-time migration prompt for locally saved entries from the original MVP.
- Responsive installable web app with a small offline shell. Map tiles and live map data require a connection.

## Notes

Map tiles are served by the community-funded OpenStreetMap tile service. Keep the visible attribution, avoid bulk/offline tile downloads, and move to an OSM-derived tile provider if traffic grows. Place descriptions, photos, and feedback are public. Do not include private entry codes or personal information.

The JSON file store is intended for a small MVP with one running replica. For a larger community, move places and feedback to PostgreSQL and photos to object storage.
