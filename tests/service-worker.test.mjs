import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

function loadServiceWorkerTestHooks(scope) {
  const scopeUrl = new URL(scope);
  const context = {
    URL,
    console,
    Promise,
    caches: {},
    fetch: () => Promise.reject(new Error('not used')),
    self: {
      registration: { scope },
      location: new URL('sw.js', scopeUrl),
      clients: { claim: () => undefined },
      skipWaiting: () => undefined,
      addEventListener: () => undefined,
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context.self.__deficitDropTest;
}

test('service worker recognizes app shell files under a GitHub Pages repo path', () => {
  const hooks = loadServiceWorkerTestHooks('https://matt.example/deficit-drop/');

  assert.equal(hooks.scopedShellPath('https://matt.example/deficit-drop/'), './');
  assert.equal(
    hooks.scopedShellPath('https://matt.example/deficit-drop/index.html'),
    './index.html',
  );
  assert.equal(
    hooks.scopedShellPath('https://matt.example/deficit-drop/app.js'),
    './app.js',
  );
  assert.equal(hooks.scopedShellPath('https://matt.example/other/app.js'), null);
});
