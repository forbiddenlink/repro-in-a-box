import type { Page } from '@playwright/test';
import { readLinks } from '../utils/links.js';
import { BaseDetector, IssueCategory, IssueSeverity, type DetectorConfig, type Issue } from './base.js';

/** Drop the `#section` part, which is never sent to the server */
function withoutSection(url: string): string {
  return url.split('#', 1)[0] ?? url;
}

/**
 * Detector for broken internal and external links
 */
export class BrokenLinksDetector extends BaseDetector {
  readonly id = 'broken-links';
  readonly name = 'Broken Links';
  readonly description = 'Detects broken internal and external links on the page';
  readonly category = IssueCategory.LINKS;
  
  private checkedLinks = new Set<string>();
  
  attach(page: Page, _config?: DetectorConfig): Promise<void> {
    // Listen for navigation responses to catch link clicks
    page.on('response', (response) => {
      const url = response.url();
      const status = response.status();
      const request = response.request();
      
      // Only check navigation requests (document loads)
      if (request.resourceType() === 'document' && status >= 400) {
        this.addIssue(
          this.createIssue(
            `broken-link-${status}`,
            `Broken link: ${url} (HTTP ${status})`,
            status >= 500 ? IssueSeverity.ERROR : IssueSeverity.WARNING,
            page.url(),
            {
              details: JSON.stringify({
                linkUrl: url,
                statusCode: status,
                statusText: response.statusText()
              }, null, 2)
            }
          )
        );
      }
    });

    return Promise.resolve();
  }

  async scan(page: Page, _config?: DetectorConfig): Promise<Issue[]> {
    try {
      const links = await page.$$eval('a[href]', readLinks);
      
      // Check each link (limited to avoid long scan times)
      const linksToCheck = links.slice(0, 50); // Limit to first 50 links
      const currentPage = withoutSection(page.url());
      
      for (const link of linksToCheck) {
        // Skip pages already checked, and links to a section of this page, which has already loaded
        const target = withoutSection(link.href);
        if (target === currentPage || this.checkedLinks.has(target)) {
          continue;
        }
        
        this.checkedLinks.add(target);
        
        // Skip non-HTTP/HTTPS links
        if (!link.href.startsWith('http://') && !link.href.startsWith('https://')) {
          continue;
        }
        
        try {
          // Make a HEAD request to check if link is alive
          const response = await page.request.head(link.href, {
            timeout: 5000,
            maxRedirects: 5,
            // A connection kept open from an earlier page can be dead by now, and would time out
            headers: { connection: 'close' }
          });
          
          const status = response.status();
          
          // Report broken links (4xx, 5xx)
          if (status >= 400) {
            this.addIssue(
              this.createIssue(
                `broken-link-${status}`,
                `Broken link: "${link.text}" → ${link.href} (HTTP ${status})`,
                status >= 500 ? IssueSeverity.ERROR : IssueSeverity.WARNING,
                page.url(),
                {
                  details: JSON.stringify({
                    linkText: link.text,
                    linkUrl: link.href,
                    statusCode: status,
                    statusText: response.statusText()
                  }, null, 2)
                }
              )
            );
          }
        } catch (err: unknown) {
          // Network error, timeout, or DNS failure
          this.addIssue(
            this.createIssue(
              'broken-link-unreachable',
              `Unreachable link: "${link.text}" → ${link.href}`,
              IssueSeverity.ERROR,
              page.url(),
              {
                details: JSON.stringify({
                  linkText: link.text,
                  linkUrl: link.href,
                  error: err instanceof Error ? err.message : String(err)
                }, null, 2)
              }
            )
          );
        }
      }
      
      return this.issues;
    } catch (err: unknown) {
      console.error('Failed to check links:', err);
      return this.issues;
    }
  }
  
  async cleanup(): Promise<void> {
    await super.cleanup();
    this.checkedLinks.clear();
  }
}
