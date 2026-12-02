import type { ChangeKind, Listing } from '@competitor-pulse/contracts';
import type {
  ChangeClassifier,
  ClassifyChangeClassifierRequest,
  ClassifyChangeClassifierResponse,
} from '../../domain/summary/change-classifier.js';

const REMOVED_KINDS: Record<'tagline' | 'description', ChangeKind> = {
  tagline: 'TAGLINE_REMOVED',
  description: 'DESCRIPTION_REMOVED',
};

export class ChangeClassifierImpl implements ChangeClassifier {
  classify(req: ClassifyChangeClassifierRequest): ClassifyChangeClassifierResponse {
    const { listing, before, returned } = req;
    if (listing === null) {
      return { source: 'RULE', kinds: ['DELISTED'] };
    }
    if (before === null) {
      return { source: 'RULE', kinds: ['NOW_LISTED'] };
    }

    const kinds: ChangeKind[] = returned ? ['BACK'] : [];
    if (listing.title !== before.title) {
      return { source: 'LLM' };
    }
    if (!this.samePrice(listing, before)) {
      kinds.push('PRICE_CHANGED');
    }
    for (const field of ['tagline', 'description'] as const) {
      if (listing[field] === before[field]) {
        continue;
      }
      if (listing[field] !== null) {
        return { source: 'LLM' };
      }
      kinds.push(REMOVED_KINDS[field]);
    }
    // A change code has no line for (a reworded price text with the same amount) is the LLM's to describe.
    return kinds.length === 0 ? { source: 'LLM' } : { source: 'RULE', kinds };
  }

  /** Prices are the same by their read parts, or by their text when neither was read. */
  private samePrice(a: Listing, b: Listing): boolean {
    const [x, y] = [a.price, b.price];
    const sameParts = x.amount === y.amount && x.currency === y.currency && x.period === y.period;
    return sameParts && (x.amount !== null || x.text === y.text);
  }
}
