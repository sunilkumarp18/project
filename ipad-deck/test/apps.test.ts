import { describe, expect, test } from "bun:test";

import { parseDesktopEntry, parseExecLine } from "../src/apps.ts";

describe("Exec lines", () => {
  test("drops URL and file placeholders", () => {
    expect(parseExecLine("/usr/bin/google-chrome-stable %U")).toEqual(["/usr/bin/google-chrome-stable"]);
    expect(parseExecLine("firefox %u")).toEqual(["firefox"]);
  });

  test("keeps quoted arguments together", () => {
    expect(parseExecLine('sh -c "echo hello world" %F')).toEqual(["sh", "-c", "echo hello world"]);
  });

  test("removes the --icon flag that %i expands into", () => {
    expect(parseExecLine("app --icon %i --new-window %U")).toEqual(["app", "--new-window"]);
  });

  test("handles single quotes", () => {
    expect(parseExecLine("env FOO='a b' app")).toEqual(["env", "FOO=a b", "app"]);
  });
});

describe("desktop entries", () => {
  const sample = `[Desktop Entry]
Type=Application
Name=Test App
Exec=/usr/bin/test-app %U
Icon=test-app
Terminal=false
NoDisplay=true

[Desktop Action New]
Name=New Window
Exec=/usr/bin/test-app --new-window
`;

  test("parses the main group only", () => {
    const entry = parseDesktopEntry(sample, "test", "/tmp/test.desktop");
    expect(entry?.name).toBe("Test App");
    expect(entry?.exec).toEqual(["/usr/bin/test-app"]);
    expect(entry?.icon).toBe("test-app");
    expect(entry?.nodisplay).toBe(true);
  });

  test("terminal apps are marked", () => {
    const entry = parseDesktopEntry("[Desktop Entry]\nName=T\nExec=t\nTerminal=true", "t", "t.desktop");
    expect(entry?.terminal).toBe(true);
  });

  test("non-application entries are skipped", () => {
    expect(parseDesktopEntry("[Desktop Entry]\nType=Link\nName=L\nURL=https://x", "l", "l.desktop")).toBeNull();
  });

  test("a file without the group is skipped", () => {
    expect(parseDesktopEntry("[Other]\nName=x", "x", "x.desktop")).toBeNull();
  });
});
