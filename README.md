# OculusMining · Pit-to-Port Digital Twin

Interactive 3D command center for an open-pit coal operation: terraced pit → haul road → CPP → coal hauling road → port stockpiles → barge jetty, laid out on real satellite imagery and terrain. The mine itself is fictional. Built with React, TypeScript, Vite, Tailwind CSS v4 and vanilla Three.js.

```bash
npm install
npm run dev          # Vision http://localhost:5173/ and Studio http://localhost:5173/studio/ (next free port if taken)
npm run build        # typecheck + production bundle
node scripts/verify.mjs http://localhost:5173/ verify-out   # browser check (needs Chrome)
```

## Controls

**Moving the 3D map** works like Google Maps / Google Earth (`apps/console/src/scene/SceneManager.ts`, on-screen controls in `components/HUD/MapNav.tsx`):

| Mouse / touch | Action |
| --- | --- |
| Drag (one finger) | Move the map |
| Scroll, trackpad pinch (two-finger pinch) | Zoom toward the pointer |
| Double-click / Shift + double-click | Zoom in / out on that spot |
| Right-drag, Ctrl + drag or Shift + drag (two-finger drag) | Turn and tilt |
| Compass (right edge): click / drag | North up / turn |
| 2D / 3D button | Look straight down ↔ tilted view |
| + / − buttons, ? | Zoom; the list of map controls |

Right-click without dragging still opens the menu for what is under the pointer; a plain click still selects.

| Key | Action |
| --- | --- |
| Arrow keys | Move the map |
| `Shift` + arrow keys | Turn (←/→) and tilt (↑/↓) |
| `+` / `−` | Zoom in / out |
| `R` / `U` | North up / 2D ↔ 3D |
| --- | --- |
| `0`–`5` | Camera presets (overview, pit, haul, plant, coal haul road, port) |
| `M` | Focus on assets (on by default): mute the surroundings, emphasise monitored machines, plant, conveyors and vehicles |
| `S` / `X` / `E` / `T` / `F` | Standard, X-ray, exploded CPP, thermal, CCTV cones |
| `Space` | Pause / resume simulation |
| `Esc` | Clear selection |

**KPI cards** can be arranged freely, and the layout is saved per browser:
- Drag a card to reorder it. Drag it out of the top bar to float it anywhere on screen; drag it back in to dock it.
- Hover a card for its own controls: smaller / larger (four steps), minimise to a one-line chip, and float / dock.
- **S / M / L / XL** in the top bar sizes every card at once, and the reset button restores the default layout.
- Keyboard: focus a card with Tab, then ←/→ reorders it, +/− resizes it and M minimises it.
- Small docked cards sit beside the title while they fit; otherwise they wrap onto their own row.

**Editing objects.** Right-click a machine, truck, barge or stockpile (or use the pencil on its card, or Edit › Edit selected object…) to change its shown ID, name, area, position and other properties. Right-click an area label in the 3D view (or Edit › Rename an area…) to rename an area: every object in it, the 3D labels and the camera presets take the new name, for example *Bunati Port* → *Port XXX*.
- Edited values are pinned. They stay over what sources send until someone reverts them, and the dialog shows who changed each value and what the source sends now.
- The shown ID is for display; sources, links and history keep the original key.
- Calculated properties can't be edited. Neither can properties the ERP owns once an ERP source sends them: change those in the ERP.
- Every edit goes in the audit log. Edits are kept in this browser (`platform.edits.<workspace>`) and shared by its tabs.
- Demo limit: changing a position changes the data only. The built-in 3D models of fixed assets don't move; place your own models in Studio › Site & 3D.

Click a truck, machine, barge or stockpile to see live telemetry. Click a CCTV cone, a camera button in the alert feed, or a tile in the **Live cameras** wall (bottom right) to open the AI video picture-in-picture. Expand it for a large view, and step through cameras with the arrow buttons.

The top bar tracks coal mined, overburden removed (bcm) and the **stripping ratio**: overburden (bcm) ÷ coal (t), against a 4.8 bcm/t plan.

The **AI analytics** tab (top bar) is a violations dashboard covering 11 detection classes: overspeed, ritase/cycle time, illegal access, left overtaking, person near machine, no PPE, machine proximity, overheat, smoke, fire and oil spill. It shows KPIs, a stacked trend, a ranking by type, a site-plan density heatmap, an hour × weekday heatmap, a zone × category matrix, live truck cycle times and the latest detections. Its 60-day history is seeded synthetic data and is labelled as simulated in the UI. Live detections from the twin are appended during the session.

## Site: imagery, terrain and coordinates

The twin is built on a 6.8 × 17 km area on the South Kalimantan coast (south of the pit, down to the Bunati coast). The mine is fictional: only the ground under it is real.

- **Site points** live in [`src/data/sitePoints.ts`](apps/console/src/data/sitePoints.ts) as WGS84 lat/lon: the pit crest outline, the Pos Martani and Simpang Telkom checkpoints, North Stockpile, Bunati stockpile, the port conveyor and the barge jetty. Everything else (pit benches and ramp, haul roads, pads, conveyors, cameras) is derived from them in [`src/data/siteLayout.ts`](apps/console/src/data/siteLayout.ts).
- **Assumed, not surveyed:** the CPP location (the cleared compound between the pit's south-east corner and Pos Martani), the hauling-road route between the checkpoints (it follows existing plantation tracks), the pit design (8 benches × 10 m, then a deeper central cut) and the seabed (the elevation data has no bathymetry, so the sea floor is modelled).
- **Scene frame:** origin at the pit centroid, +X east, +Z south, metres; y = 0 is the CPP pad level (≈ 15 m above sea level).
- **Streamed ground:** the 3D ground streams as map tiles at run time ([`src/scene/terrain/Terrain.ts`](apps/console/src/scene/terrain/Terrain.ts)): Esri World Imagery draped on AWS Terrain Tiles elevation, about 230 km across, refined around the camera and the CCTV cameras down to ~1.2 m imagery. Nothing is pre-built: the app needs internet access, and tiles load as you fly.
- **Site area** (`SITE_BOUNDS` in [`siteData.ts`](apps/console/src/scene/terrain/siteData.ts)): at start-up the elevation and imagery tiles covering it (~40 small tiles) are resampled onto a 10 m grid. Every asset, road and the pit is placed on that grid, and the streamed tiles take their heights from it inside the site, so the earthworks are cut into the streamed ground. Outside it, a 0 m elevation reading counts as sea unless the imagery shows vegetation there.
- **Your own survey data:** dated orthophotos and elevation surveys (GeoTIFF) are uploaded in the Studio under Site. The chosen orthophoto is draped over the ground and the chosen survey is shaded over it. In this demo the ground's shape still comes from the online elevation; replacing the terrain mesh with a survey is not built yet.

Imagery © Esri, Maxar, Earthstar Geographics and the GIS user community. Elevation: AWS Terrain Tiles (Mapzen terrarium; SRTM and other sources). For a commercial deployment, use the imagery through an ArcGIS account under Esri's terms.

## Alert history database (Supabase)

Every alert the twin raises, and how it closed (auto-cleared when its condition
ended, or acknowledged by an operator), is stored in a Supabase Postgres table
and shown under **AI analytics → Alert history**. The schema and its row-level
security rules are in `supabase/migrations/`: the public key can read and add
alerts and close an open alert once, but cannot edit or delete anything.

Without configuration the site still runs; alerts then live only until reload.

- Local: `supabase start`, then put the printed API URL and publishable key in
  `.env.local` as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- Hosted: `supabase link --project-ref <ref>` and `supabase db push`, then set
  the same two variables for the production build (`.env.production`). The
  public key is meant to ship in the browser bundle; never use the secret key.

## Screen layouts

Every side panel can be dragged by its title bar, docked to the left or right
column, floated anywhere, resized from its corner, minimised, maximised or
closed; top-bar KPI cards can be floated, resized, minimised and docked back.
The **Layout** menu switches between role layouts (Operator / Dispatcher, HSE
officer, Manager). Each role keeps its own arrangement, saved in the browser,
and the menu re-opens closed panels and cards or resets the role's default.

## Deploying to GitHub Pages

The build uses relative asset paths (`base: './'` in `apps/console/vite.config.ts`) and writes to `dist/` at the repository root, so it runs from any sub-path, and `.github/workflows/deploy-pages.yml` builds and publishes it on every push to `main`.

1. Create a GitHub repository and push this folder to its `main` branch.
2. In the repository, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. The next push (or **Actions → Deploy to GitHub Pages → Run workflow**) publishes the twin to `https://<user>.github.io/<repo>/`.

On a free GitHub plan, Pages requires the repository to be public, so the source code is visible. All data in the demo is simulated.

The published site has no relay of its own. To connect on-site agents to it, host the relay (`services/relay/Dockerfile`) behind TLS and enter its `wss://` address in the Studio under Source › Site agents: an https page cannot open a plain `ws://` connection, except to localhost.

## Architecture

**Names.** **Source**: the systems the twin reads (with site agents and the relay). **Atlas**: what exists on the site and how it connects (twin types, their values, relations and data folders). **Twins**: the live copies of real assets (a truck, a router). **Vision**: the 3D twin dashboard (`apps/console`). **Intelligence**: rules, AI detections and alerts. A family of assets, such as Vehicles or Network, is a domain. Code keeps its older names (`objectTypes`, `apps/console`).

The repository is a small platform (npm workspaces). Apps never read sources directly: sources produce records, published mappings turn them into **objects** of the **ontology**, and apps read objects and run **actions** through the SDK.

```
apps/
  console/                 the operating app: 3D twin, dashboards, alerts (this is the live site)
    src/twin/              platform bootstrap, SceneData (objects → what the scene animates), alert/KPI views
    src/demo/              site simulator + its connector (the demo source; nothing else reads it)
    src/scene/             renderer, zones, terrain, surveillance overlays
    src/components/        HUD panels and analytics
  studio/                  where sources, mappings and the Atlas are set up (served at /studio/)
    src/tabs/              Overview, Sources (+ add-source wizard, quick mapper), Pipelines (builder), Ontology, Cameras & AI, Site & 3D, Integrations
packages/
  contracts/               shared shapes: object/link/action types, sources, mappings, packages, envelopes
  runtime/                 object store, mapping engine, connector host, registry (versions), actions + audit
  sdk/                     what apps use: useObject, useObjects, useObjectCard, useDefinition, platform()
  coal-mining/             the Coal Mining package: ontology, demo source + mappings, KPIs, functions
  connectors/              connector plugins (REST, MQTT over WebSocket, CSV/JSON files, ERP) and the catalogue; ERP client, sandbox and recipes
  ui/                      shared theme and icons
agent/                     the on-site agent (Node, Docker): OPC UA, Modbus TCP, SQL, REST/MQTT, RTSP cameras
services/relay/            the relay where agents and the platform meet (WebSocket + HLS from memory)
```

- **Definitions are data.** Twin types, properties (units, thresholds, who owns the value), mappings, actions and KPIs are plain JSON in `packages/coal-mining`. The registry keeps published versions; in the demo they are stored in the browser (`BrowserRegistryStorage`) and a server adapter can replace that without app changes.
- **Object cards** (inspector, vehicle tags) are generated from the type definitions by `describeObject`, so a label, unit or threshold changed in the definitions shows everywhere.
- **Actions** (e.g. acknowledge alert) are validated and audited by the runtime (`platform.audit`).
- **Studio** (`/studio/` next to Vision, in development and in the build): edit the Atlas, add sources, test them, preview their records and map them to objects. Changes go into one draft; Publish runs checks, shows the diff and makes a new version that open Consoles pick up live; every version can be rolled back. Vision reports source health, samples and actions back to the Studio.
- **Sources and secrets.** Connector settings forms are generated from each connector's JSON Schema. Passwords, tokens and keys are stored apart from the definitions (in the browser demo: this browser's storage) and referenced by name, so publishing or exporting definitions never includes them. In the browser, REST APIs must allow cross-origin requests. SQL, OPC UA and Modbus sources run on an on-site agent (see below); a source's "Runs on" setting chooses the browser, an agent or the server runtime.
- **Pipelines.** Each mapping runs the same steps in order: filter, calculated fields, quality checks, field mapping. Expressions use a small safe language (`packages/runtime/src/expr.ts`: no `eval`) with functions such as `round`, `distance` and `obj(id, "property")` to read other objects. A check can count a failure, skip the field (and anything calculated from it) or drop the record. The Studio previews the draft on recent records and shows live counters per step; the runtime keeps them per published version.
- **Lineage.** Click any number on a Vision object card to see where it comes from: source and its health, stream, field or formula, filter, checks and failures, and who owns the value, with a link to it in the Studio.
- **Integrations** (Studio, Outputs › API, ERP & sharing). Outbound links for other systems, all following the published ontology:
  - **API.** Each system gets its own key (shown once; only its SHA-256 fingerprint is stored) and scopes: `read:*` or `read:<type>`, `act:<action>`, `lineage`. Routes: `GET /v1/types`, `GET /v1/objects/{type}?filter=…&fields=…&limit=…`, `GET /v1/objects/{type}/{id}`, `…/lineage/{prop}`, `GET /v1/kpis`, `POST /v1/actions/{id}`. In the demo Vision serves it to the Studio's "Try it" panel over a browser channel; a server runtime serves the same handler (`ApiHandler`) over HTTPS.
  - **API descriptions** generated from the Atlas: OpenAPI 3.1, GraphQL schema, OData metadata and a typed TypeScript client. Only REST runs in the demo; GraphQL and OData need the server runtime.
  - **Webhooks** for `level.changed`, `alert.opened`, `alert.closed`, `action.executed`, `object.created` and `object.changed` (CloudEvents 1.0 envelope), filtered by twin type and an expression, throttled per object, signed with `X-Signature: sha256=<HMAC>`, retried after 5 s and 30 s. A status level must hold for 3 s before `level.changed` is sent, so a value hovering at a limit does not flap. From the browser the receiver must allow cross-origin requests; otherwise delivery is sent blind and the answer cannot be read.
  - **Primary Vision.** With several Vision tabs open, one (the holder of a Web Lock) delivers webhooks, answers API calls and reports to the Studio; the others only display. When it closes the next takes over.
  - **Embeds.** `?embed=card&id=HT-01`, `?embed=kpis`, `?embed=table&type=haul-truck&fields=fuel,speedKmh` show a live widget without the 3D scene; it reports its height (`twin-embed-size` message) so the host page can fit the iframe. The Studio builds the snippet and previews it.
- **Cameras & AI** (Studio, Source › Cameras & AI). Cameras are definitions like everything else: position (site metres), mast or structure height, compass heading, tilt, field of view, range, PTZ, stream and masks. After publishing, Vision rebuilds the masts and view cones, the camera wall and alert positions.
  - **Placement map.** A top-down picture rendered by Vision from the 3D site; drag a camera to move it, drag the handle to aim it and set its range.
  - **Streams.** The live view and camera wall play WebRTC (WHEP), HLS (native or hls.js, loaded only when needed), MJPEG and JPEG snapshot cameras. Simulated cameras show the 3D site. RTSP cameras play through an on-site agent, which relays them as HLS.
  - **AI engines.** An engine is any source whose records are detections (camera, class, confidence, box). Each class becomes an alert, a record or is ignored, above a confidence threshold (per-camera overrides), outside the camera's masks, with a cooldown between alerts. Records count on the Camera object and are sent as `detection.created` events (webhooks); alerts appear in Vision feed. The demo engine reports what the simulated cameras really see, plus typical false alarms (dust as smoke, signs as people).
  - **Review.** Vision keeps a still for a sample of detections; reviewers mark them correct or wrong, and the Studio shows accuracy per class and the threshold that would remove most false alarms without losing more than a fifth of the real ones, or points to the camera where a mask would help.
  - Vision keeps its data running in a background tab (about once a second), so the Studio, webhooks and the API stay live while it is not in front. Browsers slow background timers further after a few minutes.
- **On-site agents** (Studio, Source › Site agents; `agent/`, `services/relay/`). A small program at the mine or port that reads what the cloud cannot reach and dials out, so the site network needs no inbound ports or VPN:
  - **Relay.** Agents and the platform both connect out to the relay (`wss://…/agent`, `/platform`). It trusts nothing itself: messages from an agent reach the platform, but nothing reaches the agent and no video is accepted until the platform has verified it. The platform needs the workspace key (`RELAY_KEYS="workspace:key"`); without keys the relay runs open, for local development only. `npm run dev` starts one on `ws://localhost:8787`.
  - **Pairing.** Adding an agent makes a one-time code (8 characters, valid 24 h; only its SHA-256 is stored). The agent makes an ECDSA P-256 key in its data volume and presents the code with its public key. The Studio shows the request with the key fingerprint (also in the agent's log); approving stores the fingerprint and publishing lets it in. From then on the agent proves itself by signing a fresh challenge on every connection. A replaced machine needs a new code.
  - **Sources on an agent.** OPC UA (subscriptions, browse to list tags; security None / Sign / Sign and encrypt, the agent's certificate in its data volume), Modbus TCP (holding/input registers, coils, discrete inputs; int16 to float32, word order, scale), SQL (PostgreSQL, SQL Server, MySQL; `:since` reads only new rows, and the position survives restarts), plus REST and MQTT on the site network. Test and Find streams in the Studio run on the agent, through Vision that holds the link. Moving a source to another agent is one choice under Site agents.
  - **Linux servers over SSH** (`agent/src/connectors/ssh.ts`; New object › Network devices › Linux server). The agent signs in with a key (the system `ssh`, batch mode, its own known_hosts: trusted on first use), runs one read-only command (two `/proc/stat` samples, `/proc/meminfo`, loadavg, uptime, `df`) and signs out: CPU %, load, RAM, swap, the main and the fullest disk, uptime, plus a health stream. No sudo and nothing installed on the server; the private key stays on the agent's computer and Studio keeps only its path. The wizard shows the commands for a monitoring user, makes a Linux server twin type with card values, colour limits and alerts (CPU, memory, disk filling, disk almost full, not answering), and pins it on the site. Test: `npm run test:ssh` (with `SSH_TEST_HOST`… it also signs in to a real server).
  - **Secrets stay on site.** A source on an agent only names its passwords; they are set on the agent (`/data/secrets.json`, or `TWIN_SECRET_<NAME>` variables) and never pass through the platform. A missing one is reported by name.
  - **Buffer.** Records go to disk first (JSONL segments, numbered) and leave when the platform acknowledges them, so a link outage or a restart loses nothing up to the buffer size (500 MB default; the oldest go first when full, and are counted). The platform takes each batch once, in order, and only for the sources that agent runs.
  - **Cameras.** ffmpeg pulls each RTSP camera and cuts 2 s HLS segments, copying the video (or converting H.265 to H.264 when asked). Segments go up the agent's link; the relay keeps the last 12 in memory and serves them to Vision. "Find cameras" lists ONVIF cameras by WS-Discovery (needs host networking in Docker).
  - **Health.** Every 5 s: version, CPU and memory, buffer (records, size, oldest, dropped), each source's state, each camera's state and codec, link uptime, reconnects and round trip. Tools: network check (name lookup and TCP connect to every source, camera and the relay), the last 300 log lines, restart.
  - **Install.** `docker build -f agent/Dockerfile -t twin-agent:0.6.0 .` then the `docker run` or compose snippet the Studio shows (`agent/docker-compose.example.yml`). The image is Node 22 on Alpine with ffmpeg, runs as a non-root user, and has a health check. Updating is pulling a new image and recreating the container; the volume keeps the key, buffer and settings. The Studio flags agents older than the platform.
  - **Test plant.** `npx tsx agent/test/fixtures.mts` starts an OPC UA server (crusher tags) on 4841 and a Modbus device (sump pump) on 5020.
- **Objects table** (Vision: View › Objects table…, the Table switch in the data browser, `?table=<type>`, or Studio's Objects page › "Values as a table"; `apps/console/src/components/HUD/DataTable.tsx`). One row per object of a twin type and one column per property, with card values first, live every second.
- **Flow as a table** (Studio: Flow › Canvas, the Diagram / Table switch; `apps/studio/src/flow/FlowTable.tsx`, rows from `flow/rows.ts`). Every step of the canvas with all sources and domains open, one row each, in stage order: kind, status, activity, what feeds it and what it feeds (click one to jump to its row). Filter by text or stage, sort by column, export CSV; a row opens its details, Settings, its page, or "Show in diagram". The switch is remembered.
- **Simpler Add (preview, mock-up)** (Studio: "Try the simpler Add" next to New object, or open `studio/#add`; `apps/studio/src/preview/`). A clickable sketch of a four-step Add for any object: What is it? (search or pick from 19 ready-made recipes), Where is it? (follows its GPS, or a click on the map / a landmark), Connect it (one thing to type or copy: a tracker's IMEI and server settings, a PLC address, or one command for a server), then Live with its card. Nothing is saved and the connection is simulated; the device settings point at a site gateway that is not built yet.
- **Industry-neutral Studio** (`apps/studio/src/lib/industry.ts`, `IndustryVocabulary` in `packages/contracts`, `packages/coal-mining/src/vocabulary.ts`). Studio and the shared packages speak in general terms: asset, vehicle, equipment, site, site grid. Vehicles are the types with the `vehicle` interface, not named types. Each industry package brings its starting definition, functions and words: search synonyms and examples, Add recipes, landmarks, camera areas, id prefixes, the types people drive and which vehicles use OBD-II. To use the platform for another industry, write that industry's package and point `apps/studio/src/lib/industry.ts` and `apps/console/src/industry.ts` at it. Vision's top bar is built from the definition's KPIs (`KpiDef` now carries a value expression, a sub-line with {expressions}, an about text, a plan gauge, warn/alarm conditions and the roles that see it); areas, vehicles, the site's name and time zone, the product name and the demo's faults come from the definition, the vocabulary or `apps/console/src/industries/<industry>/`. Still mining-specific: Vision's 3D scene (being moved into `industries/coal-mining`) and the demo simulators.
  - Click a header to sort. Filter rows by any text, and hide columns (or keep only the card values).
  - Values past a threshold show in amber or red. Export CSV saves what is shown.
  - Click an object to fly to it in the twin.
- **Light and dark theme** (the sun/moon switch at the top right of Studio and Vision; `packages/ui/src/theme.tsx`, palette in `packages/ui/theme.css`). Dark is the default. The choice is kept in the browser and shared: switching in one app switches every open Studio and Vision tab.
  - The light theme turns the `ink-*` scale over and darkens the accents so they read on white. Text greys and accents reach at least 4.5:1 on the page and on white, and primary amber buttons carry white text.
  - Maps (`.map-ground`: ground, grid, label and halo colours), the flow canvas and the model viewer follow the theme; satellite imagery and video do not change.
  - The camera wall stays dark in both themes (`keep-dark`), and so do the 3D scene and its labels.
- **Objects** (Atlas › Objects, `apps/studio/src/tabs/Objects.tsx`, `apps/studio/src/lib/objects.ts`; deep link `studio/#objects/<id>`). One row per object, with a state:
  - **In the draft**: only in the draft, not published yet.
  - **Published · Vision not open**: published, but no running Vision to check.
  - **Waiting for data**: published, but no record has arrived for it yet.
  - **Live**: Vision holds it and its data changed in the last 2 minutes.
  - **No data lately**: Vision holds it, but nothing changed for 2 minutes or more.

  It lists the objects the definitions name, so a truck added with the tracker guide shows before its first message:
  - a tracker's IMEI → truck lookup;
  - "always one object" pipelines;
  - per-device sources;
  - placed pins.

  **Remove** (in the object's panel) shows what it will change before changing anything:
  - **Tracker truck:** its IMEI comes out of the tracker lookups and out of the demo tracker's lists. Removing the last truck takes the tracker source with it.
  - **Wizard object:** its own source goes, or its "always this object" pipeline.
  - **Placed pin:** the pin goes.

  Everything goes into the draft. After publishing, the runtime drops objects the new version no longer names (`namedObjects` in `packages/runtime/src/named.ts`; `ObjectStore.remove`, with `removed` in the change set), and Vision takes the truck out of the 3D fleet. Objects a source sends under their own id, such as the simulator's trucks, can't be removed this way: the panel explains why.
  It also lists the objects the running Vision reports; the runtime report now carries `seen`, each object's last change. The side panel shows how the object is named, where its data comes from and how it shows, with links to its pipeline, source and type and to open it in Vision. The search finds these objects too, even with Vision closed. Run `npm run test:objects` to test it.
- **Search or ask** (Studio header, ⌘K; `apps/studio/src/lib/search.ts`, palette in `apps/studio/src/components/SearchPalette.tsx`). People type in their own words: "integrate a dump truck OBD", "OBD + dump truck", "where does truck speed come from", "how is the crusher defined", "show pumps on the map", "alert when a PLC is offline", or an object id like DT-05. The search reads what they want (add, explain, show, alert, find) and what about, with synonyms (dump truck → Haul truck and Coal tipper, OBD → J1939 and engine data) and near spellings. Results come in four groups:
  - **Do it**: the right wizard option, guide or page. A result opens the wizard with the name and kind already filled in, or the truck tracker guide on the right truck type.
  - **Answers**: how a type is defined, which sources and streams feed it, how it shows in Vision, its alerts and live objects. For a value: its source, stream, field and transform, and where it is used.
  - **Found**: twin types, sources, streams, pipelines, rules, KPIs, cameras and objects of the running twin.
  - **Guides**: short how-tos (add an object, OBD trucks, cameras, PLC monitoring, data flow, Vision display, alerts, publishing, site agents).
  It works from the model in the browser, with fixed rules and word lists and no AI service. Run `npm run test:search` to test it.
- **New object wizard** (Studio header › New object, the Guides menu, the canvas "+", Vision's menu, or `studio/#new`; `apps/studio/src/wizard/`, catalog in `apps/studio/src/lib/families.ts`). Adds a thing the way people think of it, in five steps:
  1. What it is: its name and id, or "several of the same kind"; words like "pump", "truck OBD" or "core switch" suggest the kind.
  2. Kind, in six families: industrial & field devices, IoT & telemetry, network devices (with TR-069), applications & data, cameras & video AI, people. Templates come with their settings filled in: pump, power meter, weighbridge, conveyor, LoRaWAN, weather. The truck tracker and driver monitoring open their guided setups, and IP cameras open the Cameras page. Network devices (ping, SNMP, traps, NETCONF, TR-069, syslog) and forms list what to have ready; they come with the site server and with forms.
  3. How to reach it: the connector's form, starting from an existing connection's address and sign-in if wanted. For several objects of a one-device connector (Modbus, OPC UA), paste rows of id, name, host and unit. Each row becomes its own connection, and `{id}` in settings is filled in per row.
  4. Connection and data: tested and looked at right away when it can be done from here; otherwise the fields expected from the settings (Modbus registers, OPC UA tags). "Test all" checks each row.
  5. Into the Atlas: a new or existing twin type (grouped by family), which object a record is about (a field, the record's id, or always one object), and which values it keeps. On an existing type, values with no matching property become new properties.
  6. How it shows in Vision (`apps/studio/src/wizard/DisplayEditor.tsx`, logic in `apps/studio/src/lib/display.ts`):
     - Look: a 3D shape (pin, cabinet, mast, pole, tank, pump or block, with a colour and height), a library model, or not on the site.
     - Where: a fixed place, clicked on the site map or typed as lat, lon (`site.pins`); from GPS (adds a `site(lat, lon)` computed field and a `position` value to each pipeline); or from a position value.
     - The value on its 3D tag, its layer, and the card values in order (the first gets the trend), with a card preview.

     Then "Add to draft" or "Add and publish". Atlas › Twin types › Show in Vision opens the same editor for any type.

  Vision draws these types with `ObjectMarkers` (`apps/console/src/scene/site/ObjectMarkers.ts`):
  - each object stands at its pin or its live position, with a status light (green / amber / red, grey without data for 2 minutes) and a tag showing its id and one value;
  - clicking one opens its card, and fly-to and alerts find it;
  - View › Layers shows or hides each layer.

  The card hides the status and health tiles when the type has neither.

- **PLC monitoring** (OPC UA and Modbus TCP, on the site agent). Besides tags and registers, both connectors send a `health` stream for the PLC itself. It carries online, response time, error counts, the last error, the last good read and time online. OPC UA adds the server state, clock drift, uptime, product and version from the server's status node; Modbus adds the last exception code. A Modbus exception counts as "answering". The stream keeps coming while the PLC is down, so a twin can show it offline. "Report the PLC's health" is on by default, with "Health every" defaulting to 10 s. Tags and registers can be left empty to monitor only. The wizard has two "PLC monitoring" templates (OPC UA, Modbus). It can keep health on the same twin as the values, and add a critical "not answering for 30 s" alert that clears itself. Test against the fixtures: `OPC_PORT=4851 MB_PORT=5030 npx tsx agent/test/fixtures.mts`, then `npm run test:plc-health`. Agent 0.7.0.

  Mappings can now name a fixed object (`key: { from: 'fixed', id }`) for a connection that describes one thing.
- **Flow canvas** (Studio's main screen, Flow › Canvas; `apps/studio/src/flow/`, React Flow). The whole twin as nodes and lines in lanes, left to right: Site agents › Source › Pipelines › Atlas › Intelligence › Vision › Outputs. Every line is something the definition says: a pipeline from a stream to a twin type, a relation between types (dashed), a rule on a type, alerts into Vision's feed, an API client's or webhook's access, an action's ERP write-back. Lines move and show records per second while data flows (from Vision's reports). Sources and Atlas domains start collapsed, one node each, with one line per pair summarising the pipelines between them; open one (chevron, double-click, or Expand all) to see its streams, its twin types and a node per pipeline. Click a node for its details (for a source: connector, where it runs, owner, streams, rate, where its data is kept) and a button to its page.
  - **Drawing lines** (`flow/actions.ts`). Drag from a dot on a node's right edge to another node; a line only connects pairs that mean something, and a refused one says why. A stream onto a twin type opens the mapper with that type chosen (and creates the pipeline). A twin type onto a rule makes the rule watch it. A twin type onto an API client lets the client read it; onto a webhook, the webhook sends that type's level changes. Alerts onto a webhook sends alerts. A site agent onto a source runs the source on the agent. Anything that changes what already works asks first.
  - **"+"** after an output (on hover) and dropping a line on empty canvas list what can follow: map a stream; an alert rule on a twin type (off until turned on, with a limit taken from the type's thresholds); a webhook (off until it has a URL); an API client (on the API page, because its key is shown once). **Add** (top left) adds a source, a twin type (name and domain), a site agent or an API client.
  - **Settings** (double-click, or Settings in the details) open in three columns: what comes in, the settings, what comes out. A pipeline shows recent records, its four steps (filter, calculate, check quality, map fields) and the twins they would write; a rule shows a live twin's values, its condition, time, severity and message, and whether it holds on that twin now, with the alert text it would show. Sources and twin types show their streams or properties and the latest values.
  - **Deleting**: select a node or a line and press Delete (or the Delete button). Deleting a line removes what it stands for (the pipelines it summarises, a client's access, a relation). Things still in use (a twin type with pipelines or rules, a source an AI engine reads) are refused with the reason.
  - Moved nodes keep their place: positions are saved with the definition (`canvas.positions`, published like everything else). **Tidy up** lays them out again.
  - **After an alert** (chains). Draw a line from a rule to a webhook: it sends only that rule's alerts (`WebhookDef.rules`). From a rule to an ERP system: every alert the rule opens creates that ERP action, e.g. a maintenance request (`RuleDef.then`), with values filled from the alert (`{title}: {detail}`, a priority from the severity); the action's approval rules still apply, and it is audited as `automation · <rule>`. The rule's details count how many ran or failed. "+" after a rule offers both.
  - **Historian** (Outputs lane; `packages/runtime/src/historian.ts`). Draw a line from a twin type (or a domain) to it, or use "+" › Keep the history: Vision keeps that type's number values, one per property every N seconds for N hours (default 10 s, 6 h; at most 10,000 values per property). Click a value on a twin's card in Vision to see its trend (15 min, 1 h, all), with its limits; the API serves `GET /v1/objects/<type>/<id>/history/<property>?since=`. In the demo the values are kept in the browser running Vision (IndexedDB, saved every minute, so they survive a reload of that browser); a server runtime would use a time-series database.
  - **Settings panels** also for the Historian (which types, how often, how long, what it costs) and webhooks (URL, on/off, events, throttle, condition, the body it sends, recent deliveries).
  - **Templates** in Add: the truck GPS tracker guide and the driver monitoring kit.
  - Lines run under nodes, so a crossing line never blocks a click.
  - **Paths**: clicking a node lights everything that feeds it and everything it feeds (sources, pipelines, rules, alerts, Vision, outputs) and dims the rest; **Show its path** (P) zooms to it. Esc clears it.
  - **Find** (/ or Ctrl/⌘ F): any node by name, including twin types inside closed domains (the domain opens).
  - **Undo / redo** (Ctrl/⌘ Z, Ctrl/⌘ Shift Z, or the toolbar arrows): every change to the draft since the last publish, from any page; a burst of typing is one step.
  - **Test** in a source's or pipeline's settings: test the connection and fetch records now (the pipeline preview runs on them). Sources that only run elsewhere (the demo simulator in Vision) say so and show Vision's latest records.
  - **Shortcuts** (? lists them): Enter opens settings, E opens a source or domain, N adds, F fits, Delete deletes, Esc closes.
  - Every change goes to the draft; Vision follows when you publish. The publish review now also lists alert rules and the historian.
- **Studio layout.** Five steps that follow the data, after Flow (Canvas, Checklist): **Source** (Sources, Site agents, Cameras & AI), **Atlas** (Mappings, Twin types), **Site** (3D site), **Intelligence** (Alert rules) and **Outputs** (API, ERP & sharing). A step opens the page last used in it. Links to the former tabs (`#sources`, `#ontology/<type>`, `#pipelines/rules`, …) still work.
- **Site network** (`packages/coal-mining/src/network.ts`; Vision › View modes › Network, **N**). Routers, switches, radios (LTE and Wi-Fi mesh base stations), microwave radio links and fibre links, from the device on a truck to the core router, as objects with their own readings: CPU, temperature, traffic, clients; utilisation, latency, packet loss; radio signal and signal-to-noise; fibre light sent and received. Every connected thing has an `uplink` (the next hop towards the core), so the twin knows each device's path, e.g. `HT-03 → RD-PIT-01 → RL-01 → SW-PIT-01 → FO-02 → R-CORE-01` (shown in Browse data › Get Info), what each element carries ("devices behind it"), and what a failure cuts off. Trucks roam to the strongest reachable radio and report their signal; plant equipment and cameras say which switch they are on, and whether they are online.
  - The demo's network management system runs a 10-minute cycle of incidents: rain fade on the port microwave (signal weakens, then the link drops and the port is cut off for ~30 s), a fibre cut at the pit office (the pit goes dark for ~70 s), and a hot plant switch with a congested link. Five alert rules (element down with what is cut off, weak radio signal, low fibre light, congested link, hot equipment) raise and clear alerts.
  - In 3D: masts and cabinets with a status light, fibre along the ground, microwave hops between mast tops; teal up, amber degraded, blinking red down, grey cut off. Click one for its card.
  - Definitions published before the network existed get it added on load (types, values on existing types, streams, mappings, rules, folders); nothing already there is changed.
- **Browse data** (Vision › View › Browse data…, the folder button on an object card, right-click › Browse data…, or **B**; `packages/runtime/src/tree.ts`). The twin as folders, in columns like a file browser: `Vehicles › Coal tippers › DT-21 › GPS Tracker › Location › Position`. Categories and types come from the Atlas. Inside an object, values are filed by **data package** (`dataPackages` in the definition: GPS, Engine, Payload system, Fatigue monitor; kits add GPS Tracker, OBD, Driver camera, Operator). A package backed by a device (the GPS tracker, its own object under Devices with IMEI, model, last seen) is named after the device. A package can replace a built-in one (the tracker replaces the built-in GPS). Whatever is left goes to Details, Status or Readings. Every node, folders included, has its own properties in the info pane: an object shows its type, area, status and ERP data; a value shows its limits, its source (source › stream › field) and who owns it. Paths use ids, so renaming never breaks them; search finds values anywhere ("dt-21 rpm"). Values stay on the asset they describe. Read-only for now: adding objects and changing folders come next.
- **Simple view and Guides** (Studio). The Studio opens in a simple view: the main page of each step only (Sources, Mappings, 3D site, Alert rules). **Guides** (bottom left, always there) opens the step-by-step setups and the "Show all options" switch, kept in this browser.
- **Truck GPS tracker guide** (Studio › Guides; `packages/connectors/src/tracker/`). From fitting a tracker on a truck's OBD-II / J1939 port to watching the truck move in the twin, in seven steps: before you start (at the truck), connect (demo tracker, or MQTT) and see a real message, which truck (a new id, or an existing truck; the guide offers the next free id), what the values mean (matched for you, with a preview), alerts (speeding with your limit, overheating, fault codes, low fuel; only on trucks with a tracker), check and publish, and live checks with a link to the truck in the twin.
  - GPS to the site: pipelines have `site(lat, lon, altitude?)` (site metres with the site's coordinates) and `headingDir(degrees)` (the direction the 3D model faces). Trucks from a tracker drive on the ground (GPS altitude is not trusted).
  - The demo tracker sends what a typical tracker sends (IMEI, fix, speed, heading, satellites, ignition, RPM, load, coolant, fuel, battery, odometer, fault codes) and drives a simulated truck's route 40 s behind it; one overheats every 5 min and about 1 fix in 100 is invalid (0, 0), which the mapping's checks handle.
  - Vision draws trucks that join after start-up (up to 24 more per fleet).
- **Guided setup** (Studio). With nothing selected, the strip under the steps shows the next step and a button that does it. The stages are Source › Atlas › Check › Publish › Live. Steps count as done from live data, not because something exists:
  - A source is *connected* when records arrive.
  - It is *mapped* when a pipeline reads it.
  - It is *published* when the live version has it as drafted.
  - It is *live* when its records change objects in a running Vision.

  Each source shows these four stages, with the reason any of them isn't done. After publishing, the review shows whether Vision runs the new version and links to Vision at an object of the changed type (`?object=HT-03`; `?panel=drivers` opens a panel).
- **Rules → alerts** (Studio, Intelligence › Alert rules; `packages/runtime/src/rules.ts`). A rule watches a twin type, or an interface (every type that has it), with an expression over its properties, e.g. `coolantTemp >= 105`.
  - When the expression has held for the given time, an alert opens in Vision's feed about that object, with a message filled from its values.
  - Auto-clearing rules close the alert when the condition ends.
  - A condition that keeps holding opens one alert, even if someone closes it. The same object gets at most one new alert from the same rule every 30 s.
  - The running Vision reports counters per rule.
- **Driver behaviour monitoring** (Studio, Sources › Add a system; `packages/connectors/src/dms/`). A kit for in-cab systems, set up as six steps:
  1. **Source.** The demo feed, an MQTT gateway, or a webhook from the vendor's cloud (server only), with the payload each one must send.
  2. **Ontology.** The *In-cab monitoring* interface on the chosen trucks and machines:
     - Driver: state, seatbelt, PERCLOS, camera status, last event.
     - Engine (OBD-II / J1939): RPM, load, coolant, oil, fuel rate, battery, check-engine lamp, fault codes.

     Plus a new *Operator* type, linked to the vehicle (*Driven by*).
  3. **Pipeline.** Four mappings. Camera events below a chosen confidence are dropped as likely false alarms; "no reading" coolant values (255) are skipped.
  4. **Rules.** Eyes closed, drowsy, phone, looking away, smoking, no seatbelt, camera blocked, overheating, low oil pressure, fault code, operator needs a rest.
  5. **Review & publish.**
  6. **Live.** Checks against Vision.

  Vision's **Drivers** panel lists operators, open alerts first, then what the cab camera sees now, then fatigue; a row flies to the vehicle. The demo feed follows the simulated fleet: busier than a real fleet, one truck overheating now and then, one with a fault lamp on, and some low-confidence false alarms.
- **ERP & maintenance** (Studio, Integrations › ERP & maintenance; `packages/connectors/src/erp/`, `packages/runtime/src/outbox.ts`). Two-way links with SAP S/4HANA (OData v2, plant maintenance), IBM Maximo (OSLC REST) or any JSON API / the site's middleware:
  - **Systems** are defined once: address, SAP client, sign-in (user and password, bearer token, API key, OAuth2 client credentials; secrets kept apart as for sources), and whether calls go from the platform or through an on-site agent (the agent applies its own secrets). From a browser an ERP must allow cross-origin requests; most do not, so real systems go through an agent or the middleware. SAP changes fetch a CSRF token first and retry once when it expires; other systems get an `Idempotency-Key`.
  - **Reading.** The `erp` connector reads SAP equipment, notifications and maintenance orders, or Maximo assets, work orders and service requests (or any path), follows paging, and after the first read asks only for records changed since the newest it has seen (`$filter=… gt datetimeoffset'…'`, `oslc.where=changedate>"…"`); every 30th check reads everything again.
  - **Recipes** add ready definitions to the draft for one system: *Equipment master data* (equipment number, manufacturer, serial number, cost centre onto every equipment object, through a mapping to the `equipment` interface), *Work orders* (a Work order type linked to its equipment, with a common stage; SAP equipment numbers are matched with the expression function `find("erpEquipment", Equipment)`), *Alert → maintenance request* (one approver: HSE or manager), *Equipment → maintenance request* (no approval) and *Production → ERP confirmation* (SAP, two people). Everything they add stays editable.
  - **Write-back.** An action can carry a request: system, kind (SAP notification / order / production confirmation, Maximo service request, or REST), a JSON body with `{param.x}`, `{target.prop}`, `{link.prop}` (the object the target links to, e.g. an alert's equipment), `{actor}`, `{now}`, `{today}`, the approval rule, and the properties that show its progress and the ERP's number. The Studio previews the body with a live twin. A missing value refuses the action before anything is queued.
  - **Outbox.** Each request is an item whose id is its idempotency key: awaiting approval → queued → sending → sent (with the ERP's number), or failed (server errors retry after 30 s, 2 min, 10 min), rejected, or *unknown* when SAP gave no answer (it is never resent by itself: a person checks the ERP, then marks it sent or sends it again). Approval checks the approver's role, and two-person approval needs someone other than the requester. Every step is audited. In the browser demo the outbox is shared by every tab and the Studio; only the primary Vision sends. In Vision, alerts and machine cards have the request buttons, machine cards list their work orders (with an "Open in ERP" link when the system has one), and **ERP requests** (top right) lists what waits for approval. The demo has no sign-in: the role comes from the Settings menu and the name is typed per tab, so two tabs can be two people.
  - **System of record.** Each property names its owner (sensor, platform, ERP, person). When a source that is not the owner writes a property the owner also feeds, the owner's value is kept (counted per pipeline), the latest write wins, or the value is held for review, per the property's rule in the Ontology. Actions cannot change ERP- or sensor-owned values.
  - **Demo sandbox** (`sandbox://sap`, `sandbox://maximo`): a stand-in that runs in the browser, answers like the APIs above and turns requests into work orders after about 45 s, moving them through their statuses. It is labelled as a sandbox wherever it appears. Its field names follow the public APIs; a real system has more, often custom ones. Tests: `npm run test:erp` (sandbox over real HTTP with CSRF, owner rules, recipes, approvals, both flavours).
- **Site & 3D** (Studio, Site; loaded only when opened). The site's models, what stands where, its imagery and areas:
  - **Model library.** Upload GLB, glTF (with its .bin and textures), OBJ (with .mtl), STL or FBX, or start from a sample. The model is shown next to a 1.8 m person with an arrow for its front. Set its units (mm, cm, m, in, ft), up axis and front axis, and put its origin on the ground. It is then optimised in the browser: exported to glTF with textures capped at 2048 px, duplicate data merged, parts that share a material joined, and geometry compressed with meshopt. Models over 3,000 triangles also get a light copy at about a quarter of the triangles, which the twin draws from a distance. New versions keep the old files. IFC, DWG, Revit and other BIM/CAD formats must be converted to glTF first (a server conversion step is planned).
  - **Files.** Definitions only name files. In the demo the files are stored in this browser's IndexedDB (`BrowserAssetStore`), which the Studio and Vision share on the same site. A server runtime keeps them in object storage. A definition opened in another browser shows "file not here" until the file is uploaded there too.
  - **Fleet models.** A library model can replace the built-in haul truck or tipper for the whole fleet. It is drawn as one instanced mesh per material. "Fit length to real size" scales it to the type's real dimensions (the yellow box). Dust, tags, beacons and picking still work. Alert tinting and the tipping bed are drawn only on the built-in models.
  - **Placed assets.** Click the map to place a model, drag it to move, drag its handle to turn it, or type its position in site metres, UTM, latitude/longitude or the mine grid. Elevation, tilt and scale are optional. Assets stand on the lowest ground under their footprint unless given an elevation. Link an asset to an object id and clicking it in the twin opens that object. CSV import (label, model, two coordinates, heading, scale, elevation, object) detects the coordinate system and refuses rows more than 50 km from the site.
  - **Imagery and surveys.** GeoTIFFs place themselves if they are in UTM (any zone) or WGS 84. JPG and PNG need a world file or typed corners. Pictures are stored as JPEG up to 4096 px. An elevation survey is stored twice: as a hillshade picture for the twin, and as a height grid of up to 1024 px for **cut and fill** between two dated surveys (volumes in m³ and a change map).
  - **Geofences.** Draw exclusion zones, speed zones and named areas. The runtime (`GeofenceMonitor`) checks every position as it changes. A vehicle entering an exclusion zone, or going over the limit in a speed zone, opens an alert, once per pass through the area. The Studio shows who is inside now. Speeding must last 3 s before it alerts, so braking at the edge of a zone or GPS jitter does not. The demo ships a 25 km/h zone on the pit ramp (the in-pit limit the simulated trucks keep to) and a blast exclusion zone.
  - **Coordinates.** UTM zone and hemisphere, the scene origin (E/N/elevation), and an optional mine grid (tie point, rotation and scale), with a converter between all of them. The conversions are in `packages/runtime/src/geo.ts` (Krüger series, sub-millimetre within a zone).
- **Id conflicts.** A mapping never writes into an object of another type: records whose id already belongs to another type are skipped and reported in the Studio.
- **Dev helpers:** `window.__platform` (runtime), `window.__sim` (demo simulator), `window.__twin` (scene), `window.__store` (Vision state). In a built site add `?debug` to Vision's URL.

- **Grounding.** Terrain and every placed asset come from the same `heightAt()` function. `window.__twin.audit()` (dev only) reports how far any asset sits from the terrain.
- **Floating origin.** Survey coordinates (UTM 50S) are rebased to a site origin in `core/geo.ts`, and the world root re-centers itself if the camera drifts past 4 km.
- **Performance.** Static meshes are merged per material (`core/staticBatcher.ts`), and the truck fleet is instanced. The scene runs at about 540 draw calls.
- **Graphics quality** (View modes panel; saved per browser):
  - **Balanced:** no post-processing, lighter terrain shading, and trees that cast no shadows. Use it on laptops.
  - **High** (default): ambient occlusion from the depth buffer, a filmic grade, 4K shadows and full terrain detail.
  - **Ultra:** sharper AO, 8K shadows, a higher pixel ratio and a longer tree LOD range.
  - The pipeline is in `core/postfx.ts`. It makes one MSAA scene pass, computes half-resolution GTAO, then composites in a single pass.
- **Terrain realism.** The heightfield adds irregular bench crests, safety windrows, rough pit walls and micro-relief. `terrain/terrainShader.ts` adds strata, erosion gullies, tyre ruts, wet patches, scrub mottling and drifting cloud shadows. It is driven by a baked noise texture.
- **Vegetation** (`terrain/vegetation.ts`): about 2,400 instanced rainforest trees with near/far LOD, oil palms, shrubs and a far-ring canopy that runs to the horizon. Crowns sway in the wind. The forest is held back from the pit, pads and roads, so the operation sits in open, cleared land.
- **Fleets.** Two simulated fleets share one queue/load/tip model in `apps/console/src/demo/simulator.ts`:
  - **HT-01…14**, mine haul trucks (`zones/truckModel.ts`) on HR-1: pit loading face → ROM hopper.
  - **DT-01…10**, contractor 30 t 6×4 tippers (`zones/tipperModel.ts`) on the coal haul road CHR-1: the clean coal stockpile at the CPP, loaded by wheel loader WL-01, to the port stockyard. The port sits further east than the plant (`PORT_SHIFT` in `terrain/heightfield.ts`), so CHR-1 is a fairly direct road about 1.5× the length of HR-1 (≈ 590 m vs ≈ 400 m one way). It replaces the former overland conveyor CV-03.
  - Both models are generic designs, not any manufacturer's. They are drawn at a shared scale (`TRUCK_SCALE`) that suits this compact pit, and both fleets kick up speed-driven dust (`zones/dust.ts`).
- **Focus view** (`core/focusGrade.ts`). Every material is tagged as environment or monitored asset when the scene is built. One shared uniform then desaturates and flattens the environment, and lifts saturation and contrast on the assets, with no shader recompiles. CCTV feeds stay natural.
- **Camera feeds.** Each camera-wall tile refreshes about 3 times a second, and the large live view about 20 times a second. Both are rendered offscreen and composited every frame.
