import type { Listing } from '@competitor-pulse/contracts';
import type { SummaryText, WriteSummaryTextRequest, WriteSummaryTextResponse } from '../../domain/summary/summary-text.js';
import en from './locales/en.json' with { type: 'json' };

export class SummaryTextImpl implements SummaryText {
  write(req: WriteSummaryTextRequest): WriteSummaryTextResponse {
    const from = this.priceText(req.before);
    const to = this.priceText(req.after);
    // A replacer function, so a `$` pattern in a price text stays as written.
    const sentences = req.kinds.map((kind) =>
      en.kind[kind].replace('{{from}}', () => from).replace('{{to}}', () => to),
    );
    return { text: sentences.join(' ') };
  }

  private priceText(listing: Listing | null): string {
    return listing?.price.text ?? en.noPrice;
  }
}
