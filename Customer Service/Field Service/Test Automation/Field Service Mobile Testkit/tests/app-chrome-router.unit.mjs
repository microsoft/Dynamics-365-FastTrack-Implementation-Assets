import assert from 'node:assert/strict';
import {
  AppChromeRouter,
  AppHeaderHandler,
  GlobalSearchHandler,
  NavigationDrawerHandler,
  QuickCreateHandler,
  SitemapHandler,
} from '../src/lib/index.mjs';

for (const [surface, route, Handler] of [
  ['header', 'app-header', AppHeaderHandler],
  ['sitemap', 'app-sitemap', SitemapHandler],
  ['search', 'global-categorized-search', GlobalSearchHandler],
  ['create', 'app-quick-create', QuickCreateHandler],
  ['navigation', 'app-navigation-drawer', NavigationDrawerHandler],
]) {
  const router = new AppChromeRouter({
    page: {},
    chromeReader: async () => ({ ok: true, elements: [] }),
  });
  const result = await router.route({ surface });
  assert.equal(result.ok, true, `${surface} routes`);
  assert.equal(result.route, route);
  assert.equal(result.handler instanceof Handler, true);
}

const unsupported = await new AppChromeRouter({
  page: {},
  chromeReader: async () => ({ ok: true, elements: [] }),
}).route({ surface: 'unknown' });
assert.equal(unsupported.ok, false);
assert.equal(unsupported.reason, 'unsupported-chrome-surface');

console.log('app-chrome-router unit checks passed');
