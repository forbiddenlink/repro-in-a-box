import { type Page } from '@playwright/test';
import { readLinks } from '../utils/links.js';

/**
 * Configuration for crawler
 */
export interface CrawlerConfig {
  /** Maximum number of pages to crawl */
  maxPages?: number;
  /** Maximum depth to crawl (0 = only start URL) */
  maxDepth?: number;
  /** Delay between requests in milliseconds */
  rateLimitMs?: number;
  /** Whether to stay within the same domain */
  sameDomain?: boolean;
  /** URL patterns to include (regex strings) */
  includePatterns?: string[];
  /** URL patterns to exclude (regex strings) */
  excludePatterns?: string[];
  /** Navigation timeout in milliseconds (default: 30000) */
  navigationTimeoutMs?: number;
}

/**
 * A crawled page result
 */
/**
 * True when Playwright reports that the page, its renderer, or the browser died.
 * These failures are per-page and recoverable with a fresh page, unlike DNS or TLS errors.
 */
export function isPageCrashError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Page crashed|Target crashed|Target page, context or browser has been closed|Target closed/i.test(message);
}

/** True when a navigation hit its timeout (for example networkidle never settles). */
export function isNavigationTimeoutError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /page\.goto: Timeout \d+ms exceeded/i.test(message);
}

export interface CrawledPage {
  url: string;
  depth: number;
  statusCode: number;
  timestamp: number;
  /** Content-Type of the response, when the server sent one */
  contentType?: string;
  /** Set when the page could not be loaded; the scanner records it as a finding and recovers */
  failure?: 'crash' | 'timeout';
  /** Error message for a failed page */
  error?: string;
}

/**
 * Simple web crawler for multi-page scanning
 */
export class Crawler {
  private visited = new Set<string>();
  private queue: Array<{ url: string; depth: number }> = [];
  private config: Required<CrawlerConfig>;
  
  constructor(config: CrawlerConfig = {}) {
    this.config = {
      maxPages: config.maxPages ?? 10,
      maxDepth: config.maxDepth ?? 2,
      rateLimitMs: config.rateLimitMs ?? 1000,
      sameDomain: config.sameDomain ?? true,
      navigationTimeoutMs: config.navigationTimeoutMs ?? 30000,
      includePatterns: config.includePatterns ?? [],
      excludePatterns: config.excludePatterns ?? [
        '\\.(pdf|zip|gz|tar|jpg|jpeg|png|gif|svg|ico|woff|woff2|ttf|eot)$',
        '#',
        'mailto:',
        'tel:',
        'javascript:',
      ],
    };
  }
  
  /**
   * Normalize a URL (remove fragment, trailing slash, etc.)
   */
  private normalizeUrl(url: string): string {
    try {
      const parsed = new URL(url);
      // Remove fragment
      parsed.hash = '';
      // Remove trailing slash (except for root)
      if (parsed.pathname !== '/') {
        parsed.pathname = parsed.pathname.replace(/\/$/, '');
      }
      return parsed.href;
    } catch {
      return url;
    }
  }
  
  /**
   * Check if URL should be crawled
   */
  private shouldCrawl(url: string, baseUrl: string, depth: number): boolean {
    // Check depth limit
    if (depth > this.config.maxDepth) {
      return false;
    }
    
    // Check max pages limit
    if (this.visited.size >= this.config.maxPages) {
      return false;
    }
    
    // Normalize URL
    const normalized = this.normalizeUrl(url);
    
    // Check if already visited
    if (this.visited.has(normalized)) {
      return false;
    }
    
    try {
      const urlObj = new URL(normalized);
      const baseObj = new URL(baseUrl);
      
      // Check same domain if required
      if (this.config.sameDomain && urlObj.hostname !== baseObj.hostname) {
        return false;
      }
      
      // Check exclude patterns
      for (const pattern of this.config.excludePatterns) {
        if (new RegExp(pattern, 'i').test(normalized)) {
          return false;
        }
      }
      
      // Check include patterns (if any)
      if (this.config.includePatterns.length > 0) {
        let matches = false;
        for (const pattern of this.config.includePatterns) {
          if (new RegExp(pattern, 'i').test(normalized)) {
            matches = true;
            break;
          }
        }
        if (!matches) {
          return false;
        }
      }
      
      return true;
    } catch {
      return false;
    }
  }
  
  /**
   * Extract links from a page
   */
  private async extractLinks(page: Page): Promise<string[]> {
    const links = await page.$$eval('a[href]', readLinks);
    return links.map((link) => link.href).filter((href) => href.trim() !== '');
  }
  
  /**
   * Crawl a single page and extract links
   */
  async crawlPage(
    page: Page,
    url: string,
    depth: number,
    onPage?: (result: CrawledPage) => Promise<void>
  ): Promise<CrawledPage> {
    const normalized = this.normalizeUrl(url);
    this.visited.add(normalized);
    
    // Navigate to the page with configured timeout
    const response = await page.goto(normalized, { 
      waitUntil: 'networkidle',
      timeout: this.config.navigationTimeoutMs
    });
    
    const statusCode = response?.status() ?? 0;
    const timestamp = Date.now();
    
    const result: CrawledPage = {
      url: normalized,
      depth,
      statusCode,
      timestamp,
      contentType: response?.headers?.()['content-type'],
    };
    
    // Call the onPage callback if provided
    if (onPage) {
      await onPage(result);
    }
    
    // Extract links if we haven't reached max depth
    if (depth < this.config.maxDepth) {
      const links = await this.extractLinks(page);
      
      // Add links to queue
      for (const link of links) {
        if (this.shouldCrawl(link, url, depth + 1)) {
          this.queue.push({ url: link, depth: depth + 1 });
        }
      }
    }
    
    return result;
  }
  
  /**
   * Crawl starting from a URL
   */
  async *crawl(
    pageOrGetter: Page | (() => Page),
    startUrl: string,
    /** Supplies a page in a clean browser, so a crash is only reported when it happens twice */
    recoverFromCrash?: () => Promise<Page>
  ): AsyncGenerator<CrawledPage, void, unknown> {
    // Reset state
    this.visited.clear();
    this.queue = [{ url: startUrl, depth: 0 }];
    
    while (this.queue.length > 0 && this.visited.size < this.config.maxPages) {
      const { url, depth } = this.queue.shift()!;
      
      // Skip if already visited (could have been added multiple times)
      if (this.visited.has(this.normalizeUrl(url))) {
        continue;
      }
      
      // Rate limiting
      if (this.visited.size > 0) {
        await new Promise(resolve => setTimeout(resolve, this.config.rateLimitMs));
      }
      
      // Crawl the page
      // The scanner may swap in a fresh page after a crash, so resolve it per navigation
      const page = typeof pageOrGetter === 'function' ? pageOrGetter() : pageOrGetter;
      try {
        let result: CrawledPage;
        try {
          result = await this.crawlPage(page, url, depth);
        } catch (error) {
          if (!recoverFromCrash || !isPageCrashError(error)) throw error;
          result = await this.crawlPage(await recoverFromCrash(), url, depth);
        }
        yield result;
      } catch (error) {
        const crashed = isPageCrashError(error);
        if (crashed || isNavigationTimeoutError(error)) {
          yield {
            url: this.normalizeUrl(url),
            depth,
            statusCode: 0,
            timestamp: Date.now(),
            failure: crashed ? 'crash' : 'timeout',
            error: error instanceof Error ? error.message : String(error),
          };
          continue;
        }
        throw new Error(`Failed to crawl ${url}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    }
  }
  
  /**
   * Get crawl statistics
   */
  getStats() {
    return {
      visitedCount: this.visited.size,
      queueSize: this.queue.length,
      visited: Array.from(this.visited),
    };
  }
}
