# HHR Hack Workbench (`hack/`)

Security-focused desktop workbench (`hhr --hack`) built on a C++17 GTK4 / WebKitGTK6 Node-API addon (`hack/native/hhr_hack_gui.node`) and an isolated Node bridge (`hack/bridge.js`).

## Capabilities

- **Offense Security Persona**: Wraps `src/gui-bridge.js` (`createHackBridgeSession`) with `persona: 'offense'` and `gui/sys_prompts/security-auditor.md`.
- **Interactive Topology Graph (`topology_graph.cpp`, `buildTopologySnapshot`)**: Aggregates `security-scanner`, `ast-queries` call-graph hubs, `dep-audit` cycles/undeclared packages, and `port-inspector` sockets.
- **Crypto Codec (`crypto_codec.cpp`, `decodeCodec`)**: Offline Base64, Hex, URL encode/decode, SHA-256 digest, and JWT header/payload inspection.
- **Agent Console & Audit Panels**: Direct shell execution, execution plan panel, workspace audit, and AI-assisted findings triage.

## Usage & Build

```bash
hhr --hack
hhr --hack compact
hhr --hack selftest

# Rebuild native addon explicitly
npm run build:hack
node hack/native/build.js --force
```

See [Workbenches & GUIs](../docs/workbenches-and-gui.md) and [Building Native Components](../docs/building-native.md).
