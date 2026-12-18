export class SitemapHandler {
  constructor({ sitemap }) {
    this.sitemap = sitemap;
    this.route = 'app-sitemap';
  }

  inventory() {
    return this.sitemap.inventory();
  }

  openTable(table, options = {}) {
    return this.sitemap.openTable(table, options);
  }
}
