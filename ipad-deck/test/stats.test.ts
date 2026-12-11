import { describe, expect, test } from "bun:test";

import {
  StatsCollector,
  acerTemps,
  batteryMinutes,
  chooseTemps,
  classifyTempName,
  cpuLoadBetween,
  parseMeminfo,
  parseNvidiaTemp,
  parseProcStat,
} from "../src/stats.ts";

describe("CPU times", () => {
  test("reads the aggregate cpu line without counting guest time twice", () => {
    const fixture = [
      "cpu  100 0 50 800 50 0 0 0 40 0",
      "cpu0 50 0 25 400 25 0 0 0 20 0",
      "intr 123",
    ].join("\n");
    expect(parseProcStat(fixture)).toEqual({ idle: 850, total: 1000 });
  });

  test("a bad or missing cpu line is null", () => {
    expect(parseProcStat("intr 1\n")).toBeNull();
    expect(parseProcStat("cpu nope")).toBeNull();
    expect(parseProcStat("cpu 1 2 3")).toBeNull();
  });

  test("computes busy percentage from the deltas", () => {
    expect(cpuLoadBetween({ idle: 800, total: 1000 }, { idle: 850, total: 1100 })).toBe(50);
    expect(cpuLoadBetween({ idle: 800, total: 1000 }, { idle: 800, total: 1000 })).toBe(0);
    expect(cpuLoadBetween(null, { idle: 10, total: 100 })).toBe(0);
  });
});

describe("memory", () => {
  test("reads MemTotal and MemAvailable", () => {
    const fixture = "MemTotal:       16000000 kB\nMemAvailable:    4000000 kB\n";
    const memory = parseMeminfo(fixture);
    expect(memory).not.toBeNull();
    expect(memory!.totalGb).toBeCloseTo(15.3, 1);
    expect(memory!.usedGb).toBeCloseTo(11.4, 1);
    expect(memory!.percent).toBe(75);
    expect(memory!.totalBytes).toBe(16_000_000 * 1024);
  });

  test("falls back to free plus buffers plus cache", () => {
    const fixture = "MemTotal: 1000 kB\nMemFree: 200 kB\nBuffers: 100 kB\nCached: 300 kB\n";
    expect(parseMeminfo(fixture)?.percent).toBe(40);
  });

  test("a missing total is null", () => {
    expect(parseMeminfo("MemFree: 100 kB\n")).toBeNull();
  });
});

describe("battery estimate", () => {
  test("converts seconds and energy ratios to minutes", () => {
    expect(batteryMinutes({ status: "Discharging", timeToEmptySec: 7200 })).toBe(120);
    expect(
      batteryMinutes({ status: "Discharging", energyNow: 50_000_000, powerNow: 10_000_000 }),
    ).toBe(300);
    expect(
      batteryMinutes({ status: "Discharging", chargeNow: 2_000_000, currentNow: 500_000 }),
    ).toBe(240);
  });

  test("does not estimate while charging or full", () => {
    expect(batteryMinutes({ status: "Charging", timeToEmptySec: 7200 })).toBeUndefined();
    expect(batteryMinutes({ status: "Full", energyNow: 50, powerNow: 10 })).toBeUndefined();
  });

  test("no readings means no estimate", () => {
    expect(batteryMinutes({ status: "Discharging" })).toBeUndefined();
  });
});

describe("temperature names", () => {
  test("classifies CPU and GPU sensors", () => {
    expect(classifyTempName("acer")).toBe("other");
    expect(classifyTempName("coretemp")).toBe("cpu");
    expect(classifyTempName("k10temp")).toBe("cpu");
    expect(classifyTempName("x86_pkg_temp")).toBe("cpu");
    expect(classifyTempName("TCPU")).toBe("cpu");
    expect(classifyTempName("acpitz")).toBe("cpu");
    expect(classifyTempName("amdgpu")).toBe("gpu");
    expect(classifyTempName("NVIDIA GPU")).toBe("gpu");
    expect(classifyTempName("nouveau")).toBe("gpu");
    expect(classifyTempName("nvme")).toBe("other");
    expect(classifyTempName("iwlwifi_1")).toBe("other");
  });
});

describe("GPU fallback", () => {
  test("maps the Acer EC channels and keeps a driver sensor first", () => {
    const acer = acerTemps({ temp1: "61000", temp2: "55000", temp3: "83000" });
    expect(acer).toEqual({ cpu: 61, gpu: 55, external: 83 });
    expect(chooseTemps({ acerCpu: acer.cpu, acerGpu: acer.gpu })).toEqual({
      cpuTemp: 61,
      gpuTemp: 55,
      gpuTempSource: "acer",
    });
    expect(chooseTemps({ gpuTemp: 50, gpuSource: "hwmon", acerGpu: 55 })).toEqual({
      gpuTemp: 50,
      gpuTempSource: "hwmon",
    });
    expect(chooseTemps({ cpuTemp: 70, acerCpu: 61 })).toEqual({ cpuTemp: 70 });
    expect(acerTemps({ temp1: "0", temp2: "" })).toEqual({});
  });

  test("reads the NVIDIA sensor and ignores N/A and zero", () => {
    expect(parseNvidiaTemp("55\n")).toBe(55);
    expect(parseNvidiaTemp("61\n63\n")).toBe(61);
    expect(parseNvidiaTemp("[N/A]\n")).toBeUndefined();
    expect(parseNvidiaTemp("0\n")).toBeUndefined();
    expect(chooseTemps({ gpuTemp: 50, gpuSource: "nvidia", acerGpu: 55 })).toEqual({
      gpuTemp: 50,
      gpuTempSource: "nvidia",
    });
  });
});

describe("history", () => {
  test("keeps only the newest samples and returns a copy", async () => {
    const collector = new StatsCollector(3);
    for (let index = 0; index < 5; index++) await collector.sample();
    const history = collector.history();
    expect(history).toHaveLength(3);
    expect(history[2]!.at).toBeGreaterThanOrEqual(history[0]!.at);
    history.length = 0;
    expect(collector.history()).toHaveLength(3);
  });
});
