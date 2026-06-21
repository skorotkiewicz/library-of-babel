# Library of Babel

A SvelteKit and Three.js exploration of a deterministic hexagonal library.

Walk between generated rooms, open volumes, search pages, and share a room with other connected readers through Gun-powered presence and chat.

## Run

```sh
bun i
bun run dev
```

Open `http://127.0.0.1:5173/`.

## Scripts

```sh
bun run check
bun run build
bun run preview
```

## Notes

- Rooms use axial hex coordinates: `q`, `r`, and calculated `s`.
- Book text is generated from room, wall, shelf, volume, and page address.
- Room presence and chat sync through Gun, with a local relay mounted on the Vite server at `/gun`.
