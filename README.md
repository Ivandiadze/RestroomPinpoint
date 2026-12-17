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

## Owner moderation (optional)

Disabled unless both variables are configured. On the host, set
MODERATOR_ORIGIN to the exact HTTPS origin (no trailing slash or path) and
MODERATOR_KEY to a secret made from 32 random bytes, encoded as 64 hex
characters. Generate and store the key in a password manager; do not commit it
or pass it around. Sign in under **About → Site owner moderation**. A login
expires after one hour or when the service restarts. In this mode, the regular
add-place form posts with a public **Added by a moderator** label; the place
details have a separate **Remove as moderator** action.

Removal is reversible: the spot (including its original owner key hash,
photos and reviews) remains on the volume but is excluded from public
listing, edits, reviews and its image URLs. Clients may still have copies of
photos cached before rollout. Owner sessions can restore a removed ID through
POST /api/moderation/spots/:id/restore. The authenticated request must come
from MODERATOR_ORIGIN; the moderator actions are audited in the data file.
The moderator UI does not currently list removed places or restore them.
There is no impersonation, new public registration, or permanent purge.

Use a volume snapshot and staging clone before rollout. Keep one replica for
the JSON store and in-memory sessions. To turn off moderation, remove
MODERATOR_KEY and restart; this build still honors removed entries. Do not
revert directly to a pre-moderation build with hidden entries in spots.json:
older builds would publish them again. Change keys and restart to invalidate
all sessions. Run node --test test/moderation.test.js against a temporary
local data directory before enabling live writes.

### Optional community accounts (next phase)

Do not require an account to read the map. A small opt-in rollout can use an
OIDC identity provider, beginning with sign-in and verified email or external
provider identity. Persist users and role bindings server-side; never grant a
moderator role through signup or treat a supplied email as proof of ownership.
Keep emails out of the public map. Plan report handling, rate limits, privacy
disclosure and account deletion before opening public signup.

Keep old browser keys working during migration. To claim an existing spot,
require both the signed-in user and that spot's existing browser key, then
bind a stable user ID to the spot. Keep separate fields for contributor/owner
and staff actor. If a moderator adds a spot from another person's suggestion,
credit the moderator by default. After accounts exist, allow attribution to,
or transfer to, a specific consenting user without changing the audit actor.
Keep one service replica initially; use a transactional database before
running multiple writers or opening registration at scale.
