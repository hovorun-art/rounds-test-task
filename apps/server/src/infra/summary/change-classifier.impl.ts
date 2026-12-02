import type { ChangeKind, Listing } from '@competitor-pulse/contracts';
import type {
  ChangeClassifier,
  ClassifyChangeClassifierRequest,
  ClassifyChangeClassifierResponse,
} from '../../domain/summary/change-classifier.js';

type TextField = 'tagline' | 'description';

const TEXT_KINDS: Record<TextField, { removed: ChangeKind; reverted: ChangeKind }> = {
  tagline: { removed: 'TAGLINE_REMOVED', reverted: 'TAGLINE_REVERTED' },
  description: {
    removed: 'DESCRIPTION_REMOVED',
    reverted: 'DESCRIPTION_REVERTED',
  },
};

interface TextChangeRequest {
  field: TextField;
  listing: Listing;
  base: Listing;
  earlier: Listing[];
}

export class ChangeClassifierImpl implements ChangeClassifier {
  classify(req: ClassifyChangeClassifierRequest): ClassifyChangeClassifierResponse {
    const { listing, previous, lastListed, earlier } = req;
    if (listing === null) {
      return { source: 'RULE', kinds: ['DELISTED'] };
    }
    const returned = previous?.outcome === 'NOT_LISTED';
    const base = returned ? lastListed : (previous?.listing ?? null);
    if (base === null) {
      return { source: 'RULE', kinds: ['NOW_LISTED'] };
    }

    const kinds: ChangeKind[] = returned ? ['BACK'] : [];
    if (listing.title !== base.title) {
      kinds.push('RENAMED');
    }
    if (!this.samePrice(listing, base)) {
      kinds.push('PRICE_CHANGED');
    }
    for (const field of ['tagline', 'description'] as const) {
      const change = this.textChange({ field, listing, base, earlier });
      if (change === 'NEW') {
        return { source: 'LLM' };
      }
      if (change !== null) {
        kinds.push(change);
      }
    }
    return { source: 'RULE', kinds };
  }

  /** Prices are the same by their read parts, or by their text when neither was read. */
  private samePrice(a: Listing, b: Listing): boolean {
    const [x, y] = [a.price, b.price];
    const sameParts = x.amount === y.amount && x.currency === y.currency && x.period === y.period;
    return sameParts && (x.amount !== null || x.text === y.text);
  }

  /** The kind code writes for a changed text, `NEW` when the text was never seen, null when it did not change. */
  private textChange(req: TextChangeRequest): ChangeKind | 'NEW' | null {
    const { field, listing, base, earlier } = req;
    const text = listing[field];
    if (text === base[field]) {
      return null;
    }
    if (text === null) {
      return TEXT_KINDS[field].removed;
    }
    return earlier.some((state) => state[field] === text) ? TEXT_KINDS[field].reverted : 'NEW';
  }
}
