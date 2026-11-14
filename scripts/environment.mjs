import { platform, release, arch } from 'node:os';
import { readFile } from 'node:fs/promises';
const os = platform();
let distro = null;
if (os === 'linux') {
  const text = await readFile('/etc/os-release', 'utf8').catch(() => '');
  distro = text.match(/^PRETTY_NAME="(.*)"$/m)?.[1] ?? null;
}
console.log(JSON.stringify({ kind: 'environment-inventory', platform: os, release: release(),
  architecture: arch(), distribution: distro, node: process.version,
  session: { type: process.env.XDG_SESSION_TYPE ?? null,
    displayAvailable: Boolean(process.env.DISPLAY), waylandAvailable: Boolean(process.env.WAYLAND_DISPLAY) },
  desktopControlVerified: false,
  manualChecks: ['monitor count and scaling', 'capture permission', 'input permission', 'restorable test environment']
}, null, 2));
