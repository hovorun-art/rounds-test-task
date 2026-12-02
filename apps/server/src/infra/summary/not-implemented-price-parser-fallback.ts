import type {
  ParsePriceParserFallbackRequest,
  ParsePriceParserFallbackResponse,
  PriceParserFallback,
} from '../../domain/listing/price-parser-fallback.js';

/** The fallback until something smarter than the strict parser reads prices: it reads nothing. */
export class NotImplementedPriceParserFallback implements PriceParserFallback {
  parse(req: ParsePriceParserFallbackRequest): ParsePriceParserFallbackResponse {
    throw new Error(`Price parser fallback is not implemented, cannot read "${req.text}"`);
  }
}
