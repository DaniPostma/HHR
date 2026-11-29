# HHR Custom System Prompts

Drop any `.md` or `.txt` file into this folder (`gui/sys_prompts/`) — or drag & drop a `.md` / `.txt` file directly onto the HHR desktop window — and switch between them live in the sidebar without restarting.

Optional frontmatter at the top of a file sets a custom display title and summary:

```md
---
name: Rust Systems Minimal
description: Zero-allocation systems engineer focused on ownership and unsafe invariants.
---

Your custom instructions here...
```

- `default.md` leaves HHR's built-in core engineering instructions unmodified.
- Any other `.md` / `.txt` file injects its body into the active system prompt on every turn.
- Custom files placed here are preserved automatically across `hhr --update`.
