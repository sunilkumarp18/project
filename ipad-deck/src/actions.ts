import { Applications } from "./apps.ts";
import { browserLabel, resolveBrowser } from "./browsers.ts";
import { exec, firstLine } from "./exec.ts";
import * as mpris from "./mpris.ts";
import { System } from "./system.ts";
import { ACTION_ARGS } from "./types.ts";
import type { ActionResult, Tile } from "./types.ts";

/** Runs one tile. The server serialises calls, so two taps never interleave. */
export class ActionRunner {
  constructor(
    private system: System,
    private apps: Applications,
  ) {}

  async run(tile: Tile): Promise<ActionResult> {
    try {
      return await this.dispatch(tile);
    } catch (error) {
      return { ok: false, message: `The action failed: ${String(error)}` };
    }
  }

  private async dispatch(tile: Tile): Promise<ActionResult> {
    const arg = tile.arg ?? "";
    const allowed = ACTION_ARGS[tile.action] ?? [];
    if (allowed.length > 0 && arg !== "" && !allowed.includes(arg)) {
      return { ok: false, message: `Unknown ${tile.action} action "${arg}"` };
    }

    switch (tile.action) {
      case "volume": {
        const step = tile.step ?? 5;
        if (arg === "up" || arg === "down") return this.system.volumeStep(arg, step);
        if (arg === "mute" || arg === "unmute" || arg === "toggle") return this.system.volumeMute(arg);
        return { ok: false, message: `Unknown volume action "${arg}"` };
      }

      case "brightness": {
        const step = tile.step ?? 10;
        if (arg === "up" || arg === "down") return this.system.brightnessStep(arg, step);
        return { ok: false, message: `Unknown brightness action "${arg}"` };
      }

      case "media": {
        const result = await mpris.command(arg);
        return result;
      }

      case "toggle": {
        if (arg === "dark_mode") return this.system.toggleDarkMode();
        if (arg === "dnd") return this.system.toggleDnd();
        if (arg === "night_light") return this.system.toggleNightLight();
        return { ok: false, message: `Unknown toggle "${arg}"` };
      }

      case "wifi": {
        if (arg === "on") return this.system.setWifi(true);
        if (arg === "off") return this.system.setWifi(false);
        return this.system.toggleWifi();
      }

      case "bluetooth": {
        if (arg === "on") return this.system.setBluetooth(true);
        if (arg === "off") return this.system.setBluetooth(false);
        return this.system.toggleBluetooth();
      }

      case "keyboard": {
        if (arg === "on" || arg === "off") return this.system.setKeyboardLight(arg);
        return this.system.setKeyboardLight("toggle");
      }

      case "fader":
        // The iPad opens the touch fader locally; this keeps a direct API
        // press harmless and gives it a useful answer.
        return { ok: true, message: "Faders" };

      case "performance":
        if (arg === "quiet" || arg === "balanced" || arg === "turbo") return this.system.setPerformance(arg);
        return this.system.cyclePerformance();

      case "lock":
        return this.system.lock();

      case "sleep":
        return this.system.suspend();

      case "app": {
        if (!tile.app) return { ok: false, message: "This tile has no app" };
        return this.apps.launch(tile.app);
      }

      case "url": {
        let url: URL;
        try {
          url = new URL(arg);
        } catch {
          return { ok: false, message: `Not a URL: ${arg}` };
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          return { ok: false, message: "Only http and https links can be opened" };
        }
        const host = url.hostname.replace(/^www\./, "");
        const name = tile.browser ?? "default";
        let command: string[];
        let where = "";

        if (name === "default") {
          if (!Bun.which("xdg-open")) return { ok: false, message: "xdg-open is not installed" };
          command = ["xdg-open", url.toString()];
        } else {
          const launch = resolveBrowser(name, url.toString());
          if (!launch) return { ok: false, message: `${browserLabel(name)} is not installed` };
          command = launch.args;
          where = ` in ${launch.label}`;
        }

        try {
          const proc = Bun.spawn({
            cmd: command,
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
            detached: true,
          });
          try {
            proc.unref();
          } catch {
            /* fine */
          }
        } catch (error) {
          return { ok: false, message: `Could not open the browser: ${String(error)}` };
        }
        return { ok: true, message: `Opening ${host}${where}` };
      }

      case "command":
        return this.runCommand(tile);

      case "keys":
        return this.pressKeys(arg);

      case "page":
        return { ok: true, message: `Page ${tile.page ?? arg}`, page: tile.page ?? arg };

      default:
        return { ok: false, message: `Unknown action "${tile.action}"` };
    }
  }

  private async runCommand(tile: Tile): Promise<ActionResult> {
    const command = tile.arg ?? "";
    if (!command.trim()) return { ok: false, message: "This tile has no command" };
    const result = await exec(["bash", "-lc", command], { timeoutMs: 10000, cwd: process.env.HOME });
    if (result.timedOut) return { ok: false, message: "The command timed out after 10 seconds" };
    if (!result.ok) {
      const reason = firstLine(result.err) || `exit code ${result.code}`;
      return { ok: false, message: reason };
    }
    return { ok: true, message: firstLine(result.out) || `Ran ${tile.label}` };
  }

  private async pressKeys(combo: string): Promise<ActionResult> {
    if (!combo.trim()) return { ok: false, message: "This tile has no key combination" };
    if (Bun.which("ydotool")) {
      const result = await exec(["ydotool", "key", combo], { timeoutMs: 4000 });
      return result.ok
        ? { ok: true, message: `Pressed ${combo}` }
        : { ok: false, message: firstLine(result.err) || "ydotool refused the keys" };
    }
    const isX11 = Boolean(process.env.DISPLAY) && !process.env.WAYLAND_DISPLAY;
    if (isX11 && Bun.which("xdotool")) {
      const result = await exec(["xdotool", "key", combo], { timeoutMs: 4000 });
      return result.ok
        ? { ok: true, message: `Pressed ${combo}` }
        : { ok: false, message: firstLine(result.err) || "xdotool refused the keys" };
    }
    return {
      ok: false,
      message: "Key presses are not available: this session can be driven with ydotool (Wayland) or xdotool (X11)",
    };
  }
}
