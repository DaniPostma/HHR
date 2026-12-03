# HHR Desktop GUI (`gui/`)

Desktop graphical interface for **HHR (`hhr --gui`)**, supporting both a **C++17 GTK4 / WebKitGTK6 Node-API addon** (default on Linux) and a **Python Tkinter fallback** (`hhr --gui tk`).

## Layout

| Path | Role |
| :--- | :--- |
| `gui/native/` | C++17 Node-API addon (`hhr_native_gui.node`) compiled via `gui/native/build.js` (`-pipe`, 90s compile budget), hosted by `gui/native/native-host.js`, including visual workflow DAG step chips in `workflow_modal.cpp`. |
| `gui/app.py`, `gui/widgets.py`, `gui/theme.py` | Python Tkinter desktop application (dynamic `package.json` version, GFM callouts/checkboxes/headings/links/strike in `AssistantTurnCard`, horizontal code scrollbars in `CodeBlockCard`) and theming. |
| `gui/bridge_client.py` | JSONL IPC client speaking to `src/gui-bridge.js`. |
| `gui/launcher.py` | Python entrypoint supporting `launcher`, `compact`, and `selftest`. |
| `gui/sys_prompts/` | Custom user-selectable `.md`/`.txt` system prompt profiles (`default.md`, `architect.md`, `concise-hacker.md`, `mentor.md`, `security-auditor.md`). |

## Usage & Build

```bash
# Launch desktop GUI (auto-builds native addon if missing/stale)
hhr --gui
hhr --gui compact
hhr --gui tk              # Force Python Tkinter backend

# Rebuild native GTK4 addon explicitly
npm run build:gui
node gui/native/build.js --force

# Self-tests
hhr --gui selftest
python3 gui/launcher.py selftest
```

See [Workbenches & GUIs](../docs/workbenches-and-gui.md), [Building Native Components](../docs/building-native.md), and [`gui/sys_prompts/README.md`](./sys_prompts/README.md).
