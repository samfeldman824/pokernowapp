declare module 'pokersolver' {
  export class Hand {
    /** Human-readable hand name, e.g. "Flush, Ace High" */
    name: string;
    /** Numeric rank — higher is better (1 = high card … 9 = straight flush) */
    rank: number;
    descr: string;
    cards: string[];

    static solve(cards: string[], game?: string, canDisqualify?: boolean): Hand;
    static winners(hands: Hand[]): Hand[];

    toString(): string;
    compare(hand: Hand): number;
  }
}
