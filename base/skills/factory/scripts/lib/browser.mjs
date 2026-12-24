import { spawn } from 'node:child_process';

const DEFAULT_OPENER = Object.freeze(['xdg-open']);
const OPENERS = Object.freeze({
  win32: Object.freeze(['rundll32', 'url.dll,FileProtocolHandler']),
  darwin: Object.freeze(['open']),
});

/**
 * Opens an address in the default browser, without a shell.
 * @param {string} url
 * @param {{platform?: string, start?: typeof spawn}} [system] replaced in tests
 * @returns {Promise<boolean>} false when nothing could be started, as in a container without a desktop
 */
export function openBrowser(url, { platform = process.platform, start = spawn } = {}) {
  const [file, ...args] = OPENERS[platform] ?? DEFAULT_OPENER;
  return new Promise((resolve) => {
    const child = start(file, [...args, url], { stdio: 'ignore', detached: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}
