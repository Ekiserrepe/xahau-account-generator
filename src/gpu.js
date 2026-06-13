'use strict';

// Cross-platform, multi-vendor GPU detection (NVIDIA, AMD/Radeon, Intel, Apple).
// Works on macOS, Windows and Linux. Detection only: it reports which GPUs are
// present so the user can decide how to run. The heavy ed25519 + address
// derivation still runs on CPU worker threads (see the note in the README),
// so this never affects the correctness of the generated seeds.

const { execFileSync } = require('child_process');

function run(cmd, args, timeout = 3000) {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
    });
  } catch (_) {
    return null;
  }
}

// Map a raw GPU name string to a normalized vendor tag.
function vendorOf(name) {
  const n = name.toLowerCase();
  if (/nvidia|geforce|quadro|tesla|rtx|gtx/.test(n)) return 'NVIDIA';
  if (/amd|radeon|\bati\b|firepro|instinct/.test(n)) return 'AMD';
  if (/intel|\biris\b|\buhd\b|\bhd graphics\b|arc/.test(n)) return 'Intel';
  if (/apple|m1|m2|m3|m4/.test(n)) return 'Apple';
  return 'Unknown';
}

function dedupe(gpus) {
  const seen = new Set();
  const out = [];
  for (const g of gpus) {
    const key = `${g.vendor}|${g.name}`;
    if (g.name && !seen.has(key)) {
      seen.add(key);
      out.push(g);
    }
  }
  return out;
}

function detectMac() {
  const out = run('system_profiler', ['SPDisplaysDataType']);
  if (!out) return [];
  const gpus = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*Chipset Model:\s*(.+?)\s*$/);
    if (m) gpus.push({ name: m[1], vendor: vendorOf(m[1]) });
  }
  return gpus;
}

function detectWindows() {
  const gpus = [];

  // Prefer PowerShell CIM (wmic is deprecated/removed on newer Windows).
  const ps = run('powershell', [
    '-NoProfile',
    '-Command',
    "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name",
  ]);
  const wmic = ps ? null : run('wmic', ['path', 'win32_VideoController', 'get', 'name']);
  const source = ps || wmic;
  if (source) {
    for (const line of source.split(/\r?\n/)) {
      const name = line.trim();
      if (name && !/^name$/i.test(name)) gpus.push({ name, vendor: vendorOf(name) });
    }
  }
  return gpus;
}

function detectLinux() {
  const gpus = [];
  const lspci = run('sh', ['-c', 'lspci 2>/dev/null']);
  if (lspci) {
    for (const line of lspci.split(/\r?\n/)) {
      if (/\b(VGA compatible controller|3D controller|Display controller)\b/i.test(line)) {
        const name = line.replace(/^.*:\s*/, '').trim();
        if (name) gpus.push({ name, vendor: vendorOf(name) });
      }
    }
  }
  return gpus;
}

// Vendor-specific tools that confirm a usable compute device, queried on every
// platform as a fallback / extra signal.
function detectVendorTools() {
  const gpus = [];
  const nvidia = run('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader']);
  if (nvidia) {
    for (const line of nvidia.split(/\r?\n/)) {
      const name = line.trim();
      if (name) gpus.push({ name, vendor: 'NVIDIA' });
    }
  }
  const rocm = run('rocm-smi', ['--showproductname']);
  if (rocm) {
    for (const line of rocm.split(/\r?\n/)) {
      const m = line.match(/Card series:\s*(.+?)\s*$/i) || line.match(/Card model:\s*(.+?)\s*$/i);
      if (m) gpus.push({ name: m[1], vendor: 'AMD' });
    }
  }
  return gpus;
}

// Returns an array of { name, vendor } for every GPU found, or [] if none.
function detectGpus() {
  let gpus = [];
  if (process.platform === 'darwin') gpus = detectMac();
  else if (process.platform === 'win32') gpus = detectWindows();
  else gpus = detectLinux();

  if (gpus.length === 0) gpus = detectVendorTools();
  else gpus = gpus.concat(detectVendorTools());

  return dedupe(gpus);
}

module.exports = { detectGpus, vendorOf };
