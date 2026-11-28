# Library of Babel

A SvelteKit and Three.js exploration of a deterministic hexagonal library.

Walk between generated rooms, open volumes, search pages, and share a room with other connected readers through WebSocket presence and chat.

## Run

```sh
bun i
bun run dev
```

Open `http://127.0.0.1:5173/`.

Multiplayer is enabled by default. To start without chat or reader presence, set `BABEL_WEBSOCKET=0`.

```sh
BABEL_WEBSOCKET=0 bun run dev
```

The same flag works with `bun run preview`.

## Scripts

```sh
bun run check
bun run build
bun run preview
```

## Notes

- Rooms use axial hex coordinates: `q`, `r`, and calculated `s`.
- Book text is generated from room, wall, shelf, volume, and page address.
- When enabled, room presence and chat use the Vite server's `/babel-ws` endpoint.
