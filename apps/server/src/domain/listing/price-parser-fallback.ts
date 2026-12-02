export interface ParsePriceParserFallbackRequest {
  /** A price text the strict parser could not read. */
  text: string;
}

export interface ParsePriceParserFallbackResponse {
  amount: number;
  currency: string;
  period: 'MONTH' | 'YEAR';
}

/** Reads a price the strict parser cannot. */
export interface PriceParserFallback {
  /** @throws when it cannot read the text, or is not implemented; the caller keeps the price as its text. */
  parse(req: ParsePriceParserFallbackRequest): ParsePriceParserFallbackResponse;
}

export const PRICE_PARSER_FALLBACK = Symbol('PriceParserFallback');
