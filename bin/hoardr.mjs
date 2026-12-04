#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { defaultRoots } from '../lib/scan.mjs';
import { createHoardrServer } from '../lib/server.mjs';

const source = 'https://codeload.github.com/vidhupv/hoardr/tar.gz/refs/heads/main';

const help = `Usage: hoardr [--root PATH] [--port PORT] [--no-open] [--demo]
       hoardr update

  --root PATH   Scan this directory. Repeat for multiple roots.
                Defaults to Downloads, Desktop, Documents, Pictures, Movies and Music.
  --port PORT   Use a specific local port. Defaults to an available port.
  --no-open     Print the local address without opening a browser.
  --demo        Use sample files without scanning the Mac.
  --help        Show this help.
`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: 'string', multiple: true },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      demo: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(help);
  } else if (positionals[0] === 'update' && positionals.length === 1 && !Object.keys(values).some(key => key !== 'demo' || values.demo)) {
    const installer = spawn('npm', ['install', '--global', '--prefer-online', '--foreground-scripts', source], { stdio: 'inherit' });
    const [code, signal] = await once(installer, 'exit');
    if (code !== 0) throw new Error('Update failed (' + (signal || code) + ').');
    console.log('Hoardr updated. Restart any open Hoardr session to use this version.');
  } else {
    if (positionals.length) throw new Error('Unknown command. Run hoardr --help.');
    const requestedPort = values.port ?? '0';
    if (!/^\d+$/.test(requestedPort) || Number(requestedPort) > 65535) {
      throw new Error('--port must be an integer between 0 and 65535.');
    }
    if (values.root?.some((path) => !path.trim())) throw new Error('--root requires a directory path.');
    const { server, launchPath } = createHoardrServer({ roots: values.root ?? defaultRoots, demo: values.demo });
    server.listen(Number(requestedPort), '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + launchPath;
    console.log('Hoardr is ready at ' + url);
    console.error(values.demo ? 'Demo session using sample files. Run hoardr to review your Mac.' : 'Scanning your folders automatically. Review the Trash queue before moving any files.');
    if (!values['no-open']) {
      const launcher = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? null : 'xdg-open';
      if (launcher) {
        const browser = spawn(launcher, [url], { stdio: 'ignore' });
        browser.on('error', () => { console.error('Open the local address in your browser.'); });
        browser.unref();
      }
    }
  }
} catch (error) {
  console.error('Hoardr: ' + error.message);
  process.exitCode = 1;
}
