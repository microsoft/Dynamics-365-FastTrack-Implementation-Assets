import { HandlerRegistry } from '../handler-registry.mjs';
import { AppHeaderHandler } from './app-header.mjs';
import { GlobalSearchHandler } from './global-search.mjs';
import { NavigationDrawerHandler } from './navigation-drawer.mjs';
import { QuickCreateHandler } from './quick-create.mjs';
import { SitemapHandler } from './sitemap-handler.mjs';

export const BUILT_IN_CHROME_HANDLERS = [
  registration('chrome.header', 'app-header', AppHeaderHandler),
  registration('chrome.sitemap', 'app-sitemap', SitemapHandler),
  registration('chrome.search', 'global-categorized-search', GlobalSearchHandler),
  registration('chrome.create', 'app-quick-create', QuickCreateHandler),
  registration('chrome.navigation', 'app-navigation-drawer', NavigationDrawerHandler),
];

export function createChromeHandlerRegistry(customerAdapters = []) {
  return new HandlerRegistry([
    ...BUILT_IN_CHROME_HANDLERS,
    ...customerAdapters.map((adapter, index) => ({
      priority: 100,
      source: 'customer',
      id: adapter.id || `customer.chrome.${index}`,
      ...adapter,
    })),
  ]);
}

function registration(id, route, Handler) {
  return {
    id,
    match: { route },
    createHandler: (context) => new Handler(context),
  };
}
