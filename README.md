# project

A collection of small, local-first tools and apps. Each folder is a separate project with its own code and README.

## Projects

| Folder | What it does | Stack |
| --- | --- | --- |
| [`ambient-keys`](ambient-keys/README.md) | Screen-reactive ambient lighting for the four-zone RGB keyboard on Linux (Acer Nitro 5). Samples the screen about 15 times a second and lights each keyboard zone with the colour of the screen band above it. | Python, GStreamer |
| [`expense-tracker`](expense-tracker/README.md) | Saldo, a private expense tracker for Germany. Add expenses by hand, split bills, set budgets and read insights. Runs locally or as a hosted site. | Node.js, Cloudflare Workers |
| [`face-unlock`](face-unlock/README.md) | Windows Hello style face authentication on Ubuntu. Uses Howdy as a PAM module for `sudo`, the lock screen and the login screen, with a hardware audit and a safe install. | Python, shell |
| [`ipad-deck`](ipad-deck/README.md) | Turns an idle iPad into a Stream Deck for the laptop over local Wi-Fi. No app, no cloud and no account. | TypeScript, Bun |
| [`kbd-dashboard`](kbd-dashboard/README.md) | Uses the four-zone RGB keyboard as a battery and system dashboard: charge bar, CPU and GPU heat, fan changes, notifications and the water reminder. | Python |
| [`pokedex-vault`](pokedex-vault/README.md) | Pokédex Vault, a local-first collector's album for Pokémon pages. Data stays in the browser. Includes a binder, a Kanto world and a sprite studio. | TypeScript, React, Vite |
| [`voice-assistant`](voice-assistant/README.md) | `nec`, an always-listening local voice assistant. Speech recognition, speech synthesis and the language model run on the machine. | TypeScript, Bun |
| [`water-bottle-tracker`](water-bottle-tracker/README.md) | Water Log, a daily water tracker in 350 ml glasses. Works offline in the browser and syncs through a Cloudflare Worker. | JavaScript, Cloudflare Workers |

## Hardware and platform

Some projects need specific hardware or Linux:

- `ambient-keys`, `kbd-dashboard`, `face-unlock`, `ipad-deck` and `voice-assistant` control laptop hardware or system settings, so they run on Linux.
- `expense-tracker`, `pokedex-vault` and `water-bottle-tracker` run in a browser or with Node.js or Bun.

Open the README in each folder for setup steps, commands and limits.

## License

MIT. See [LICENSE](LICENSE).
