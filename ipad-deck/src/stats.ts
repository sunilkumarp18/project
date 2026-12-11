/**
 * Live system readings for the deck's Stats page. Everything here is a
 * dependency-free reader of /proc and /sys: no shell commands, no packages,
 * and a missing sensor is a missing value rather than a failed page.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";

export interface BatteryStat {
  percent: number;
  charging: boolean;
  minutes?: number;
}

export type GpuTempSource = "hwmon" | "thermal" | "acer" | "nvidia";

export interface SystemStats {
  at: number;
  cpuLoad: number;
  cpuTemp?: number;
  gpuTemp?: number;
  /** Where the GPU reading came from: NVIDIA, driver hwmon, ACPI, or Acer's EC. */
  gpuTempSource?: GpuTempSource;
  /** The NVIDIA GPU is present, but no driver is loaded for this kernel. */
  gpuOff?: boolean;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  battery?: BatteryStat;
  uptimeSec: number;
}

export interface StatsSample {
  at: number;
  cpuLoad: number;
  cpuTemp?: number;
  gpuTemp?: number;
  ramPercent: number;
  batteryPercent?: number;
}

export interface CpuTimes {
  idle: number;
  total: number;
}

export interface MemInfo {
  totalBytes: number;
  availableBytes: number;
  totalGb: number;
  usedGb: number;
  percent: number;
}

export interface BatteryEstimateInput {
  status?: string;
  timeToEmptySec?: number;
  energyNow?: number;
  powerNow?: number;
  chargeNow?: number;
  currentNow?: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Read the aggregate `cpu` line. Guest time is already inside user time. */
export function parseProcStat(text: string): CpuTimes | null {
  const line = text.split("\n").find((row) => /^cpu\s/.test(row));
  if (!line) return null;
  const values = line
    .trim()
    .split(/\s+/)
    .slice(1, 9)
    .map(Number);
  if (values.length < 4 || values.some((value) => !Number.isFinite(value))) return null;
  const idle = (values[3] ?? 0) + (values[4] ?? 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  return total > 0 ? { idle, total } : null;
}

/** CPU busy percentage between two /proc/stat readings. */
export function cpuLoadBetween(previous: CpuTimes | null, current: CpuTimes): number {
  if (!previous) return 0;
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100)));
}

export function parseMeminfo(text: string): MemInfo | null {
  const values = new Map<string, number>();
  for (const line of text.split("\n")) {
    const match = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)(?:\s+kB)?\s*$/);
    if (match) values.set(match[1], Number(match[2]));
  }
  const total = values.get("MemTotal");
  if (!total || total <= 0) return null;
  const available = values.get("MemAvailable") ?? (values.get("MemFree") ?? 0) + (values.get("Buffers") ?? 0) + (values.get("Cached") ?? 0);
  const totalBytes = total * 1024;
  const availableBytes = Math.max(0, Math.min(total, available)) * 1024;
  const usedBytes = totalBytes - availableBytes;
  return {
    totalBytes,
    availableBytes,
    totalGb: round1(totalBytes / 1024 ** 3),
    usedGb: round1(usedBytes / 1024 ** 3),
    percent: Math.max(0, Math.min(100, Math.round((usedBytes / totalBytes) * 100))),
  };
}

/** Estimate minutes left. Charging or full batteries have no estimate. */
export function batteryMinutes(input: BatteryEstimateInput): number | undefined {
  if (/\b(charging|full)\b/i.test(input.status ?? "")) return undefined;
  if (Number.isFinite(input.timeToEmptySec) && (input.timeToEmptySec ?? 0) > 0) {
    return Math.max(1, Math.round((input.timeToEmptySec as number) / 60));
  }
  if ((input.energyNow ?? 0) > 0 && (input.powerNow ?? 0) > 0) {
    return Math.max(1, Math.round(((input.energyNow as number) / (input.powerNow as number)) * 60));
  }
  if ((input.chargeNow ?? 0) > 0 && (input.currentNow ?? 0) > 0) {
    return Math.max(1, Math.round(((input.chargeNow as number) / (input.currentNow as number)) * 60));
  }
  return undefined;
}

export type TempKind = "cpu" | "gpu" | "other";

export function classifyTempName(name: string): TempKind {
  const value = name.toLowerCase();
  if (/(amdgpu|nvidia|nouveau|radeon|gpu|drm)/.test(value)) return "gpu";
  if (/(coretemp|k10temp|zenpower|x86_pkg_temp|cpu|acpitz)/.test(value)) return "cpu";
  return "other";
}

async function readText(path: string): Promise<string> {
  return readFile(path, "utf8").catch(() => "");
}

function millidegrees(text: string): number | undefined {
  const value = Number(text.trim());
  if (!Number.isFinite(value) || value <= 0) return undefined;
  // hwmon and thermal zones normally use millidegrees; tolerate a plain °C.
  return value > 1000 ? value / 1000 : value;
}

export interface AcerTemps {
  cpu?: number;
  external?: number;
  gpu?: number;
}

/** The Acer hwmon driver has no labels: temp1 CPU, temp2 GPU, temp3 external. */
export function acerTemps(input: { temp1?: string; temp2?: string; temp3?: string }): AcerTemps {
  const cpu = millidegrees(input.temp1 ?? "");
  const gpu = millidegrees(input.temp2 ?? "");
  const external = millidegrees(input.temp3 ?? "");
  return {
    ...(cpu == null ? {} : { cpu }),
    ...(gpu == null ? {} : { gpu }),
    ...(external == null ? {} : { external }),
  };
}

export interface TempInputs {
  acerCpu?: number;
  acerGpu?: number;
  cpuTemp?: number;
  gpuSource?: GpuTempSource;
  gpuTemp?: number;
}

export function chooseTemps(input: TempInputs): { cpuTemp?: number; gpuTemp?: number; gpuTempSource?: GpuTempSource } {
  const cpuTemp = input.cpuTemp ?? input.acerCpu;
  const gpuTemp = input.gpuTemp ?? input.acerGpu;
  const gpuSource = input.gpuTemp == null && input.acerGpu != null ? "acer" : input.gpuSource;
  return {
    ...(cpuTemp == null ? {} : { cpuTemp: round1(cpuTemp) }),
    ...(gpuTemp == null ? {} : { gpuTemp: round1(gpuTemp) }),
    ...(gpuSource == null ? {} : { gpuTempSource: gpuSource }),
  };
}

let nvidiaProbe: { at: number; temp?: number } | null = null;
let nvidiaPresence: { at: number; off: boolean } | null = null;

/** nvidia-smi prints one integer per GPU; N/A and 0 mean "no reading". */
export function parseNvidiaTemp(text: string): number | undefined {
  for (const line of String(text ?? "").split("\n")) {
    const value = Number(line.trim());
    if (Number.isFinite(value) && value > 0 && value < 150) return value;
  }
  return undefined;
}

function nvidiaOutput(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("nvidia-smi", args, { timeout: 1500, maxBuffer: 4096 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

/**
 * The NVIDIA sensor is the best GPU reading, but a kernel update can leave the
 * driver without a module for the running kernel. Only ask when the driver
 * device exists; a failed probe is cached for a minute so the page stays fast.
 */
async function readNvidiaTemp(): Promise<number | undefined> {
  const now = Date.now();
  const ttl = nvidiaProbe?.temp == null ? 60_000 : 10_000;
  if (nvidiaProbe && now - nvidiaProbe.at < ttl) return nvidiaProbe.temp;
  let temp: number | undefined;
  if (existsSync("/dev/nvidiactl") || existsSync("/proc/driver/nvidia/version")) {
    try {
      temp = parseNvidiaTemp(
        await nvidiaOutput(["--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"]),
      );
    } catch {
      /* driver absent or busy */
    }
  }
  nvidiaProbe = { at: now, temp };
  return temp;
}

/** True when the NVIDIA GPU is present but no driver is bound to it. */
async function nvidiaWithoutDriver(): Promise<boolean> {
  const now = Date.now();
  if (nvidiaPresence && now - nvidiaPresence.at < 60_000) return nvidiaPresence.off;
  let off = false;
  let devices: string[] = [];
  try {
    devices = await readdir("/sys/bus/pci/devices");
  } catch {
    /* no PCI on this machine */
  }
  for (const device of devices) {
    const base = `/sys/bus/pci/devices/${device}`;
    if ((await readText(`${base}/vendor`)).trim() !== "0x10de") continue;
    if (!/^0x03/.test((await readText(`${base}/class`)).trim())) continue;
    if (!existsSync(`${base}/driver`)) {
      off = true;
      break;
    }
  }
  nvidiaPresence = { at: now, off };
  return off;
}

async function readTemps(): Promise<{
  cpuTemp?: number;
  gpuTemp?: number;
  gpuTempSource?: GpuTempSource;
  gpuOff?: boolean;
}> {
  let cpuTemp: number | undefined;
  let gpuTemp: number | undefined;
  let gpuSource: GpuTempSource | undefined;
  // Acer's EC often knows the GPU even when the NVIDIA driver is not loaded.
  // On the Nitro channel map: temp1 = CPU, temp2 = GPU, temp3 = external.
  let acerCpu: number | undefined;
  let acerGpu: number | undefined;

  let hwmons: string[] = [];
  try {
    hwmons = await readdir("/sys/class/hwmon");
  } catch {
    /* no hwmon on this machine */
  }
  for (const hwmon of hwmons) {
    const base = `/sys/class/hwmon/${hwmon}`;
    const name = (await readText(`${base}/name`)).trim();
    if (name === "acer") {
      const [temp1, temp2, temp3] = await Promise.all([
        readText(`${base}/temp1_input`),
        readText(`${base}/temp2_input`),
        readText(`${base}/temp3_input`),
      ]);
      const acer = acerTemps({ temp1, temp2, temp3 });
      acerCpu = acer.cpu;
      acerGpu = acer.gpu;
      continue;
    }
    const kind = classifyTempName(name);
    if (kind === "other") continue;
    const files = await readdir(base).catch(() => [] as string[]);
    for (const file of files) {
      if (!/^temp\d+_input$/.test(file)) continue;
      const value = millidegrees(await readText(`${base}/${file}`));
      if (value == null) continue;
      if (kind === "gpu") {
        gpuTemp = Math.max(gpuTemp ?? 0, value);
        gpuSource = "hwmon";
      } else {
        cpuTemp = Math.max(cpuTemp ?? 0, value);
      }
    }
  }

  // Some laptops expose TCPU/acpitz only through thermal zones.
  if (cpuTemp == null || gpuTemp == null) {
    let zones: string[] = [];
    try {
      zones = await readdir("/sys/class/thermal");
    } catch {
      /* no thermal zones */
    }
    for (const zone of zones.filter((entry) => entry.startsWith("thermal_zone"))) {
      const base = `/sys/class/thermal/${zone}`;
      const type = (await readText(`${base}/type`)).trim();
      const kind = classifyTempName(type);
      if (kind === "other") continue;
      const value = millidegrees(await readText(`${base}/temp`));
      if (value == null) continue;
      if (kind === "gpu") {
        gpuTemp = Math.max(gpuTemp ?? 0, value);
        gpuSource = "thermal";
      } else {
        cpuTemp = Math.max(cpuTemp ?? 0, value);
      }
    }
  }

  const nvidia = await readNvidiaTemp();
  const temps = chooseTemps({
    cpuTemp,
    gpuTemp: nvidia ?? gpuTemp,
    gpuSource: nvidia != null ? "nvidia" : gpuSource,
    acerCpu,
    acerGpu,
  });
  const gpuOff = temps.gpuTemp == null && (await nvidiaWithoutDriver());
  return { ...temps, ...(gpuOff ? { gpuOff: true } : {}) };
}

function numberOf(text: string): number | undefined {
  const value = Number(text.trim());
  return Number.isFinite(value) ? value : undefined;
}

async function readBattery(): Promise<BatteryStat | undefined> {
  let names: string[] = [];
  try {
    names = await readdir("/sys/class/power_supply");
  } catch {
    return undefined;
  }
  const name = names.find((entry) => /^BAT/i.test(entry));
  if (!name) return undefined;
  const base = `/sys/class/power_supply/${name}`;
  const percent = numberOf(await readText(`${base}/capacity`));
  if (percent == null) return undefined;

  const status = (await readText(`${base}/status`)).trim();
  let adapterOnline = false;
  for (const adapter of names.filter((entry) => /^(AC|ADP|ACAD)/i.test(entry))) {
    adapterOnline ||= (await readText(`/sys/class/power_supply/${adapter}/online`)).trim() === "1";
  }
  const charging = adapterOnline || /charging|full/i.test(status);
  const minutes = batteryMinutes({
    status: charging ? "Charging" : status,
    timeToEmptySec: numberOf(await readText(`${base}/time_to_empty_now`)),
    energyNow: numberOf(await readText(`${base}/energy_now`)),
    powerNow: numberOf(await readText(`${base}/power_now`)),
    chargeNow: numberOf(await readText(`${base}/charge_now`)),
    currentNow: numberOf(await readText(`${base}/current_now`)),
  });

  return {
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    charging,
    ...(minutes == null ? {} : { minutes }),
  };
}

export class StatsCollector {
  private readonly maxSamples: number;
  private readonly samples: StatsSample[] = [];
  private previousCpu: CpuTimes | null = null;

  constructor(maxSamples = 90) {
    this.maxSamples = Math.max(1, Math.floor(Number.isFinite(maxSamples) ? maxSamples : 90));
  }

  async sample(): Promise<SystemStats> {
    const [statText, memText, uptimeText] = await Promise.all([
      readText("/proc/stat"),
      readText("/proc/meminfo"),
      readText("/proc/uptime"),
    ]);
    const currentCpu = parseProcStat(statText);
    const cpuLoad = currentCpu ? cpuLoadBetween(this.previousCpu, currentCpu) : 0;
    if (currentCpu) this.previousCpu = currentCpu;

    const memory = parseMeminfo(memText);
    const uptime = Number(uptimeText.trim().split(/\s+/)[0] ?? 0);
    const [temps, battery] = await Promise.all([readTemps(), readBattery()]);
    const at = Date.now();
    const stats: SystemStats = {
      at,
      cpuLoad,
      ramPercent: memory?.percent ?? 0,
      ramUsedGb: memory?.usedGb ?? 0,
      ramTotalGb: memory?.totalGb ?? 0,
      uptimeSec: Number.isFinite(uptime) ? Math.max(0, Math.round(uptime)) : 0,
      ...temps,
      ...(battery ? { battery } : {}),
    };

    this.samples.push({
      at,
      cpuLoad,
      ramPercent: stats.ramPercent,
      ...(stats.cpuTemp == null ? {} : { cpuTemp: stats.cpuTemp }),
      ...(stats.gpuTemp == null ? {} : { gpuTemp: stats.gpuTemp }),
      ...(battery ? { batteryPercent: battery.percent } : {}),
    });
    while (this.samples.length > this.maxSamples) this.samples.shift();

    return stats;
  }

  history(): StatsSample[] {
    return this.samples.slice();
  }
}
