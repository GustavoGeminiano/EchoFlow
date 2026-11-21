import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCodexBrowserLaunchOptions,
  buildCodexCliArgs,
  buildCodexDesktopConfig,
  buildCodexDesktopEnv,
  buildCodexDesktopPrompt,
} from '../scripts/codex-desktop-autonomous.mjs';
import { parseWindowsTopology } from '../scripts/desktop-autonomous-scenario.mjs';

test('Codex desktop runner prepares valid MCP TOML config and env for both Linux and Windows', () => {
  const winEnv = buildCodexDesktopEnv({
    platform: 'win32',
    auditDir: 'C:\\EchoFlow\\artifacts\\audit',
    baseEnv: {
      SYSTEMROOT: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\Tester',
      PATH: 'C:\\Windows\\System32',
      WAYLAND_DISPLAY: 'wayland-0',
    },
  });
  assert.equal(winEnv.ECHOFLOW_DESKTOP, '1');
  assert.equal(winEnv.ECHOFLOW_HARNESS, 'codex-exec-desktop');
  assert.equal(winEnv.SYSTEMROOT, 'C:\\Windows');
  assert.equal(winEnv.WAYLAND_DISPLAY, undefined);

  const winCfg = buildCodexDesktopConfig({
    rootDir: 'C:\\EchoFlow',
    auditDir: 'C:\\EchoFlow\\artifacts\\audit',
    platform: 'win32',
    nodeBin: 'C:\\Program Files\\nodejs\\node.exe',
    baseEnv: { SYSTEMROOT: 'C:\\Windows' },
  });
  assert.equal(winCfg['mcp_servers.echoflow.enabled_tools'], '["desktop"]');
  assert.equal(winCfg['mcp_servers.echoflow.tools.desktop.approval_mode'], '"approve"');
  assert.match(winCfg['mcp_servers.echoflow.env'], /ECHOFLOW_DESKTOP = "1"/);
  assert.match(winCfg['mcp_servers.echoflow.env'], /SYSTEMROOT =/);

  const linuxCfg = buildCodexDesktopConfig({
    rootDir: '/srv/EchoFlow',
    auditDir: '/tmp/audit',
    platform: 'linux',
    nodeBin: '/usr/bin/node',
    baseEnv: { WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' },
  });
  assert.match(linuxCfg['mcp_servers.echoflow.env'], /WAYLAND_DISPLAY = "wayland-0"/);

  const cliArgs = buildCodexCliArgs({ workDir: '/tmp/work', config: linuxCfg });
  assert.ok(cliArgs.includes('--disable'));
  assert.ok(cliArgs.includes('shell_tool'));
  assert.ok(cliArgs.includes('multi_agent'));
  assert.equal(cliArgs.at(-1), '-');
});

test('Codex browser launch options and prompts adapt cleanly to Windows and Linux', () => {
  const winDual = buildCodexBrowserLaunchOptions({ dual: true, platform: 'win32' });
  assert.equal(winDual.headless, false);
  assert.equal(winDual.args.includes('--ozone-platform=x11'), false);
  assert.ok(winDual.args.includes('--window-size=1000,650'));

  const linuxDual = buildCodexBrowserLaunchOptions({ dual: true, platform: 'linux' });
  assert.ok(linuxDual.args.includes('--ozone-platform=x11'));

  const winPromptSingle = buildCodexDesktopPrompt({ dual: false, platform: 'win32' });
  const winPromptDual = buildCodexDesktopPrompt({ dual: true, platform: 'win32' });
  assert.match(winPromptSingle, /Windows/);
  assert.match(winPromptSingle, /call action="open" FIRST/i);
  assert.match(winPromptDual, /Windows/);
  assert.doesNotMatch(winPromptDual, /Ubuntu portal/i);

  const topo = parseWindowsTopology(JSON.stringify([
    { x: 0, y: 0, scale: 1, connectors: ['\\\\.\\DISPLAY1'], width: 1920, height: 1080 },
    { x: 1920, y: 120, scale: 1, connectors: ['\\\\.\\DISPLAY2'], width: 1360, height: 768 },
  ]));
  assert.equal(topo.length, 2);
  assert.equal(topo[1].x, 1920);
});
